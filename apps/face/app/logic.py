"""Pure decision logic: no models, no I/O. Everything here is unit-tested with synthetic data."""
import math
from dataclasses import dataclass, field

import numpy as np

from .settings import Settings

CHALLENGES = ("front", "left", "right", "up", "down")
# Frontal nose position between the eye line (0) and the mouth line (1); real faces sit around 0.6.
_PITCH_BASE = 0.6


def cosine(a, b) -> float:
    a = np.asarray(a, dtype=np.float32)
    b = np.asarray(b, dtype=np.float32)
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9))


def best_score(embedding, references) -> float:
    return max(cosine(embedding, r) for r in references)


def estimate_pose(kps) -> tuple[float, float]:
    """(yaw, pitch) in rough degrees from InsightFace-ordered landmarks: left eye, right eye, nose, left mouth, right mouth
    (image left/right). Yaw > 0: the nose moves to the image right. Pitch > 0: looking up.
    shortcut: a geometric estimate, not a fitted head model; accurate to a few degrees at best, fine for 'turned / not turned'."""
    le, re, nose, lm, rm = (np.asarray(p, dtype=np.float64) for p in kps)
    eye_mid, mouth_mid = (le + re) / 2, (lm + rm) / 2
    eye_dist = max(np.linalg.norm(re - le), 1e-6)
    # The nose sticks out about half an eye distance, so its sideways shift is ~0.5 * sin(yaw) eye distances.
    yaw = math.degrees(math.asin(max(-1.0, min(1.0, (nose[0] - eye_mid[0]) / (0.5 * eye_dist)))))
    face_h = max(mouth_mid[1] - eye_mid[1], 1e-6)
    pitch = (_PITCH_BASE - (nose[1] - eye_mid[1]) / face_h) * 60.0
    return float(yaw), float(pitch)


def pose_label(yaw: float, pitch: float, s: Settings, mirror: bool | None = None) -> str:
    """front / left / right / up / down. left and right are the PERSON'S OWN directions, the ones the check-in prompt names
    ("turn your head left"). `yaw` is in image terms (nose toward image right > 0); in an unmirrored camera frame (what the web
    capture sends) a turn to the person's own left moves the nose toward image RIGHT, so the sign flips. Mirrored (selfie-preview)
    frames already show it the way the person sees it."""
    mirror = s.mirror if mirror is None else mirror
    if not mirror:
        yaw = -yaw
    if abs(yaw) <= s.yaw_front_max and abs(pitch) <= s.pitch_front_max:
        return "front"
    # The larger normalised excursion wins, so a diagonal head turn still gets exactly one label.
    if abs(yaw) / s.yaw_turn_min >= abs(pitch) / s.pitch_turn_min:
        return "right" if yaw > 0 else "left"
    return "up" if pitch > 0 else "down"


def pose_matches(challenge: str, yaw: float, pitch: float, s: Settings) -> bool:
    return pose_label(yaw, pitch, s) == challenge and (
        challenge == "front"
        or (challenge in ("left", "right") and abs(yaw) >= s.yaw_turn_min)
        or (challenge in ("up", "down") and abs(pitch) >= s.pitch_turn_min)
    )


def near_duplicates(thumbs: list[np.ndarray], mad: float) -> list[tuple[int, int]]:
    """Index pairs whose 64x64 grey thumbnails are practically identical (a single still replayed as several frames)."""
    return [
        (i, j)
        for i in range(len(thumbs))
        for j in range(i + 1, len(thumbs))
        if float(np.mean(np.abs(thumbs[i].astype(np.float32) - thumbs[j].astype(np.float32)))) < mad
    ]


@dataclass
class FrameResult:
    face: bool
    score: float = 0.0
    yaw: float = 0.0
    pitch: float = 0.0
    pose: str = "none"
    quality: float = 0.0
    reasons: list[str] = field(default_factory=list)


def score_gallery(emb: np.ndarray, matrix: np.ndarray, starts: np.ndarray) -> np.ndarray:
    """Best cosine per id. matrix: all gallery embeddings, L2-normalised, rows grouped by id; starts: first row of each id.
    One matrix-vector product, then a segmented max: no per-id Python loop."""
    sims = matrix @ (emb / (np.linalg.norm(emb) + 1e-9)).astype(matrix.dtype)
    return np.maximum.reduceat(sims, starts)


def top_two(scores: np.ndarray) -> tuple[int, int | None]:
    if scores.size == 1:
        return 0, None
    a, b = np.argpartition(scores, -2)[-2:]
    return (int(a), int(b)) if scores[a] >= scores[b] else (int(b), int(a))


def spoof_verdict(score: float | None, s: Settings) -> dict:
    """antiSpoof block. score None = no model: only possible when it is not required, then the check is skipped."""
    if score is None:
        return {"live": True, "score": 0.0, "skipped": True}
    return {"live": bool(score >= s.antispoof_threshold), "score": round(score, 4)}


def identify_decision(out: dict, best: float, second: float | None, s: Settings) -> str:
    """out = decide() result computed against the best id. accept / confirm (best id likely but margin small) / reject."""
    if out["decision"] != "accept":
        return "reject"
    return "accept" if best - (second if second is not None else -1.0) >= s.identify_margin else "confirm"


def decide(
    frames: list[FrameResult], challenge: list[str], dups: list[tuple[int, int]], s: Settings, spoof: dict | None = None,
    turned: list[tuple[int, float]] | None = None,
) -> dict:
    reasons: list[str] = []
    liveness_reasons: list[str] = []
    for i, (f, c) in enumerate(zip(frames, challenge)):
        if not f.face:
            reasons.append(f"frame{i}:{f.reasons[0] if f.reasons else 'no_face'}")
            continue
        if not pose_matches(c, f.yaw, f.pitch, s):
            liveness_reasons.append(f"frame{i}:pose_mismatch:{c}")
        if f.score < (s.match_threshold if c == "front" else s.match_threshold_turned):
            reasons.append(f"frame{i}:no_match")
    for i, j in dups:
        liveness_reasons.append(f"frame{i}_frame{j}:duplicate")
    spoof = spoof or {"live": True, "score": 0.0, "skipped": True}
    front_f = next((f for f, c in zip(frames, challenge) if c == "front"), None)
    if not spoof["live"] and front_f is not None and front_f.face:  # a missing face is already reported as no_face
        liveness_reasons.append("front:antispoof")
    liveness_reasons += [f"frame{i}:antispoof" for i, v in turned or [] if v < s.antispoof_threshold_turned]
    liveness_ok = not liveness_reasons and all(f.face for f in frames)
    reasons += liveness_reasons
    front = next((f for f, c in zip(frames, challenge) if c == "front"), None)
    score = front.score if front else 0.0
    accept = not reasons
    return {
        "match": bool(front and front.face and not any(r.endswith(":no_match") for r in reasons)),
        "score": round(score, 4),
        "perFrame": [
            {"face": f.face, "score": round(f.score, 4), "yaw": round(f.yaw, 1), "pitch": round(f.pitch, 1), "pose": f.pose}
            for f in frames
        ],
        "liveness": {"active": liveness_ok, "reasons": liveness_reasons},
        "antiSpoof": spoof,
        "decision": "accept" if accept else "reject",
        "reasons": reasons,
    }
