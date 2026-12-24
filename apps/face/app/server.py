import asyncio
import base64
import binascii
import hmac
import json
import logging
from typing import Any

import cv2
import numpy as np
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from . import logic
from .settings import Settings

log = logging.getLogger("face")


class Bad(Exception):
    """Malformed input: becomes a 422 with a fixed, image-free message."""


def decode_image(b64: Any, s: Settings) -> np.ndarray:
    if not isinstance(b64, str) or not b64:
        raise Bad("image must be a base64 string")
    try:
        raw = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise Bad("image is not valid base64")
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None or img.shape[0] * img.shape[1] > s.max_pixels:
        raise Bad("image cannot be decoded")
    return img


def small_photo(img: np.ndarray, side: int = 320) -> str:
    """The picture kept with a check-in: the frame at most `side` pixels long, about 15 kB. The API encrypts and stores it."""
    k = side / max(img.shape[:2])
    if k < 1:
        img = cv2.resize(img, (max(1, round(img.shape[1] * k)), max(1, round(img.shape[0] * k))), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 75])
    return base64.b64encode(buf.tobytes()).decode() if ok else ""


def _vec(v: Any) -> np.ndarray:
    if not isinstance(v, list) or len(v) != 512 or not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
        raise Bad("each reference must be 512 numbers")
    a = np.asarray(v, dtype=np.float32)
    if not np.isfinite(a).all() or np.linalg.norm(a) < 1e-6:
        raise Bad("each reference must be 512 finite, non-zero numbers")
    return a


def create_app(engine, s: Settings) -> Starlette:
    gate = asyncio.Semaphore(s.max_concurrency)
    token = s.token.encode()

    async def body(request: Request, limit: int) -> dict:
        if not hmac.compare_digest((request.headers.get("authorization") or "").encode(), b"Bearer " + token):
            raise PermissionError
        cl = request.headers.get("content-length", "")
        if cl.isdigit() and int(cl) > limit:
            raise OverflowError
        buf = bytearray()
        async for chunk in request.stream():
            buf += chunk
            if len(buf) > limit:
                raise OverflowError
        try:
            data = json.loads(buf)
        except ValueError:
            raise Bad("body is not JSON")
        if not isinstance(data, dict):
            raise Bad("body must be an object")
        return data

    def guarded(fn, limit: int):
        async def handler(request: Request):
            try:
                data = await body(request, limit)
                async with gate:
                    return JSONResponse(await run_in_threadpool(fn, data))
            except PermissionError:
                return JSONResponse({"error": "unauthorized"}, 401)
            except OverflowError:
                return JSONResponse({"error": "body too large"}, 413)
            except Bad as e:
                return JSONResponse({"error": "invalid_input", "detail": str(e)}, 422)
            except Reject as e:
                return JSONResponse({"reason": e.reason}, 422)
            except Exception:  # never echo anything about the input
                log.exception("internal error")
                return JSONResponse({"error": "internal"}, 500)

        return handler

    def enroll(data: dict) -> dict:
        n, face = engine.analyze(decode_image(data.get("image"), s))
        if n == 0 or face is None:
            raise Reject("no_face")
        if n > 1:
            raise Reject("many_faces")
        if face.quality < s.min_quality:
            raise Reject("low_quality")
        return {"embedding": [float(x) for x in face.embedding], "quality": round(face.quality, 4), "bbox": list(face.bbox)}

    def scan(frames: list) -> tuple[list, list]:
        """Decode and analyse each frame: [(img, face | None, reason | None)], plus grey thumbnails for the duplicate check."""
        items, thumbs = [], []
        for f in frames:
            img = decode_image(f, s)
            thumbs.append(cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (64, 64), interpolation=cv2.INTER_AREA))
            n, face = engine.analyze(img)
            if n == 0 or face is None:
                items.append((img, None, "no_face"))
            elif n > 1:
                items.append((img, None, "many_faces"))
            elif face.quality < s.min_quality:
                items.append((img, None, "low_quality"))
            else:
                items.append((img, face, None))
        return items, thumbs

    def front_spoof(items: list, challenge: list) -> dict:
        i = challenge.index("front")
        img, face, _ = items[i]
        if face is None or not engine.antispoof_available:
            return logic.spoof_verdict(None, s) if face is not None else {"live": False, "score": 0.0}
        return logic.spoof_verdict(engine.antispoof_score(img, face.bbox), s)

    def turned_spoof(items: list, challenge: list) -> list:
        """The live score of every frame but the front one: [(index, score)]. Logged, and refused only below the set bar."""
        if not engine.antispoof_available:
            return []
        out = [(i, engine.antispoof_score(img, face.bbox)) for i, (img, face, _) in enumerate(items) if face is not None and challenge[i] != "front"]
        log.info("turned antispoof %s", " ".join(f"{challenge[i]}={v:.3f}" for i, v in out))
        return out

    def check_challenge(frames, challenge) -> None:
        if not isinstance(frames, list) or not 2 <= len(frames) <= 4:
            raise Bad("frames must hold 2 to 4 images")
        if not isinstance(challenge, list) or len(challenge) != len(frames) or any(c not in logic.CHALLENGES for c in challenge):
            raise Bad("challenge must match frames and use front|left|right|up|down")
        if "front" not in challenge:
            raise Bad("challenge must contain a front item")

    def refused() -> dict:
        return {
            "match": None, "second": None, "score": 0.0, "perFrame": [],
            "liveness": {"active": False, "reasons": []}, "antiSpoof": {"live": False, "score": 0.0},
            "decision": "reject", "reasons": ["antispoof_unavailable"],
        }  # fmt: skip

    def missing_model() -> bool:
        return s.antispoof_required and not engine.antispoof_available

    def verify(data: dict) -> dict:
        frames, challenge, refs = data.get("frames"), data.get("challenge"), data.get("references")
        check_challenge(frames, challenge)
        if not isinstance(refs, list) or not 1 <= len(refs) <= 10:
            raise Bad("references must hold 1 to 10 embeddings")
        refs = [_vec(r) for r in refs]
        if missing_model():
            return {k: v for k, v in refused().items() if k != "second"} | {"match": False}
        items, thumbs = scan(frames)
        results = []
        for img, face, why in items:
            if face is None:
                results.append(logic.FrameResult(False, reasons=[why]))
            else:
                yaw, pitch = logic.estimate_pose(face.kps)
                label = logic.pose_label(yaw, pitch, s)
                results.append(logic.FrameResult(True, logic.best_score(face.embedding, refs), yaw, pitch, label, face.quality))
        out = logic.decide(results, challenge, logic.near_duplicates(thumbs, s.dup_mad), s, front_spoof(items, challenge), turned_spoof(items, challenge))
        if out["decision"] == "accept":
            out["photo"] = small_photo(items[challenge.index("front")][0])
        log.info("verify decision=%s frames=%d", out["decision"], len(frames))  # no identifiers, no image data
        return out

    def parse_gallery(g) -> tuple[list[str], np.ndarray, np.ndarray]:
        if not isinstance(g, list) or not 1 <= len(g) <= s.max_gallery_ids:
            raise Bad(f"gallery must hold 1 to {s.max_gallery_ids} ids")
        ids, blocks = [], []
        for e in g:
            if not isinstance(e, dict) or not isinstance(e.get("id"), str) or not e["id"] or not isinstance(e.get("embeddings"), list):
                raise Bad("each gallery item needs id and embeddings")
            try:  # shortcut: bools pass as 0/1 here, unlike _vec; harmless for a trusted caller
                m = np.asarray(e["embeddings"], dtype=np.float32)
            except (ValueError, TypeError):
                raise Bad("gallery embeddings must be numbers")
            if m.ndim != 2 or m.shape[1] != 512 or not 1 <= m.shape[0] <= 10:
                raise Bad("each gallery id needs 1 to 10 embeddings of 512 numbers")
            norms = np.linalg.norm(m, axis=1)
            if not np.isfinite(m).all() or (norms < 1e-6).any():
                raise Bad("gallery embeddings must be finite and non-zero")
            ids.append(e["id"])
            blocks.append(m / norms[:, None])
        if len(set(ids)) != len(ids):
            raise Bad("gallery ids must be unique")
        counts = np.array([len(b) for b in blocks])
        if counts.sum() > s.max_gallery_embeddings:
            raise Bad(f"gallery holds more than {s.max_gallery_embeddings} embeddings")
        return ids, np.vstack(blocks), np.concatenate([[0], np.cumsum(counts)[:-1]])

    def identify(data: dict) -> dict:
        frames, challenge = data.get("frames"), data.get("challenge")
        check_challenge(frames, challenge)
        ids, matrix, starts = parse_gallery(data.get("gallery"))
        if missing_model():
            return refused()
        items, thumbs = scan(frames)
        fi = challenge.index("front")
        front = items[fi][1]
        best = second = None  # (index, score)
        if front is not None:
            sc = logic.score_gallery(front.embedding, matrix, starts)
            bi, si = logic.top_two(sc)
            best, second = (bi, float(sc[bi])), (None if si is None else (si, float(sc[si])))
        ends = np.append(starts[1:], len(matrix))
        rows = None if best is None else slice(int(starts[best[0]]), int(ends[best[0]]))
        results = []
        for i, (img, face, why) in enumerate(items):
            if face is None:
                results.append(logic.FrameResult(False, reasons=[why]))
                continue
            yaw, pitch = logic.estimate_pose(face.kps)
            label = logic.pose_label(yaw, pitch, s)
            score = best[1] if i == fi else (logic.best_score(face.embedding, matrix[rows]) if rows is not None else 0.0)
            results.append(logic.FrameResult(True, score, yaw, pitch, label, face.quality))
        out = logic.decide(results, challenge, logic.near_duplicates(thumbs, s.dup_mad), s, front_spoof(items, challenge), turned_spoof(items, challenge))
        out["decision"] = logic.identify_decision(out, best[1] if best else 0.0, second[1] if second else None, s)
        hit = best is not None and best[1] >= s.match_threshold
        out["match"] = {"id": ids[best[0]], "score": round(best[1], 4)} if hit else None
        out["second"] = {"id": ids[second[0]], "score": round(second[1], 4)} if second else None
        out.pop("score")
        if out["decision"] == "accept":
            out["photo"] = small_photo(items[fi][0])
        log.info("identify decision=%s frames=%d gallery=%d", out["decision"], len(frames), len(ids))  # no ids, no image data
        return out

    async def healthz(_: Request):
        return JSONResponse({"ok": True, "models": engine.info()})

    app = Starlette(
        routes=[
            Route("/healthz", healthz),
            Route("/v1/enroll", guarded(enroll, s.max_body_bytes), methods=["POST"]),
            Route("/v1/verify", guarded(verify, s.max_body_bytes), methods=["POST"]),
            Route("/v1/identify", guarded(identify, s.max_identify_body_bytes), methods=["POST"]),
        ]
    )
    return app


class Reject(Exception):
    def __init__(self, reason: str):
        self.reason = reason


def main_app() -> Starlette:
    from .engine import Engine

    s = Settings.from_env()
    return create_app(Engine(s), s)
