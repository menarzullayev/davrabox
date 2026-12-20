import os
from dataclasses import dataclass


def _f(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


@dataclass(frozen=True)
class Settings:
    token: str
    model_dir: str = "/models"
    max_body_bytes: int = 6 * 1024 * 1024
    # PROVISIONAL: a common starting point for cosine similarity of w600k_mbf embeddings; must be calibrated with
    # tools/measure.py on real enrolment data (target FAR) before it is trusted.
    match_threshold: float = 0.40
    # Turned heads lose similarity, so the side/up/down frames get a slightly lower bar. Also provisional.
    match_threshold_turned: float = 0.35
    min_quality: float = 0.35
    det_threshold: float = 0.5
    min_face_px: int = 60
    # A second face counts as "many faces" only when it is at least this share of the biggest one's area (ignores tiny background faces).
    other_face_area_ratio: float = 0.25
    # Pose thresholds in estimated degrees (rough, from 5 landmarks; see logic.estimate_pose). Provisional.
    yaw_front_max: float = 12.0
    pitch_front_max: float = 12.0
    yaw_turn_min: float = 15.0
    pitch_turn_min: float = 10.0
    # Mean absolute grey difference (0..255) of two 64x64 thumbnails below which two frames are "the same picture".
    dup_mad: float = 3.0
    # True when the device sends mirrored (selfie-preview) frames: swaps left/right.
    mirror: bool = False
    threads: int = 2
    max_concurrency: int = 2
    max_pixels: int = 40_000_000

    @staticmethod
    def from_env() -> "Settings":
        token = os.environ.get("FACE_SERVICE_TOKEN", "")
        if len(token) < 16:
            raise RuntimeError("FACE_SERVICE_TOKEN must be set (at least 16 characters)")
        return Settings(
            token=token,
            model_dir=os.environ.get("FACE_MODEL_DIR", "/models"),
            max_body_bytes=int(os.environ.get("FACE_MAX_BODY_BYTES", 6 * 1024 * 1024)),
            match_threshold=_f("FACE_MATCH_THRESHOLD", 0.40),
            match_threshold_turned=_f("FACE_MATCH_THRESHOLD_TURNED", 0.35),
            min_quality=_f("FACE_MIN_QUALITY", 0.35),
            mirror=os.environ.get("FACE_MIRROR", "") in ("1", "true"),
            threads=int(os.environ.get("FACE_THREADS", 2)),
            max_concurrency=int(os.environ.get("FACE_MAX_CONCURRENCY", 2)),
        )
