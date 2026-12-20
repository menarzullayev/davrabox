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

    async def body(request: Request) -> dict:
        if not hmac.compare_digest((request.headers.get("authorization") or "").encode(), b"Bearer " + token):
            raise PermissionError
        cl = request.headers.get("content-length", "")
        if cl.isdigit() and int(cl) > s.max_body_bytes:
            raise OverflowError
        buf = bytearray()
        async for chunk in request.stream():
            buf += chunk
            if len(buf) > s.max_body_bytes:
                raise OverflowError
        try:
            data = json.loads(buf)
        except ValueError:
            raise Bad("body is not JSON")
        if not isinstance(data, dict):
            raise Bad("body must be an object")
        return data

    def guarded(fn):
        async def handler(request: Request):
            try:
                data = await body(request)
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

    def verify(data: dict) -> dict:
        frames, challenge, refs = data.get("frames"), data.get("challenge"), data.get("references")
        if not isinstance(frames, list) or not 2 <= len(frames) <= 4:
            raise Bad("frames must hold 2 to 4 images")
        if not isinstance(challenge, list) or len(challenge) != len(frames) or any(c not in logic.CHALLENGES for c in challenge):
            raise Bad("challenge must match frames and use front|left|right|up|down")
        if "front" not in challenge:
            raise Bad("challenge must contain a front item")
        if not isinstance(refs, list) or not 1 <= len(refs) <= 10:
            raise Bad("references must hold 1 to 10 embeddings")
        refs = [_vec(r) for r in refs]
        imgs = [decode_image(f, s) for f in frames]

        results, thumbs = [], []
        for img in imgs:
            thumbs.append(cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (64, 64), interpolation=cv2.INTER_AREA))
            n, face = engine.analyze(img)
            if n == 0 or face is None:
                results.append(logic.FrameResult(False, reasons=["no_face"]))
            elif n > 1:
                results.append(logic.FrameResult(False, reasons=["many_faces"]))
            elif face.quality < s.min_quality:
                results.append(logic.FrameResult(False, quality=face.quality, reasons=["low_quality"]))
            else:
                yaw, pitch = logic.estimate_pose(face.kps)
                label = logic.pose_label(yaw, pitch, s)
                results.append(logic.FrameResult(True, logic.best_score(face.embedding, refs), yaw, pitch, label, face.quality))
        out = logic.decide(results, challenge, logic.near_duplicates(thumbs, s.dup_mad), s)
        log.info("verify decision=%s frames=%d", out["decision"], len(frames))  # no identifiers, no image data
        return out

    async def healthz(_: Request):
        return JSONResponse({"ok": True, "models": engine.info()})

    app = Starlette(
        routes=[
            Route("/healthz", healthz),
            Route("/v1/enroll", guarded(enroll), methods=["POST"]),
            Route("/v1/verify", guarded(verify), methods=["POST"]),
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
