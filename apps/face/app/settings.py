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
    # A frame darker than this mean brightness (0..255) that gives no usable face is tried again after low-light enhancement.
    dark_mean: float = 70.0
    # A second face counts as "many faces" only when it is at least this share of the biggest one's area (ignores tiny background faces).
    other_face_area_ratio: float = 0.25
    # PROVISIONAL, UNMEASURED: passive anti-spoof live score (mean MiniFASNet class-1 probability) at or above which a frame is live.
    # 0.5 equals the original repo's argmax rule for two models; calibrate on real bona fide / attack captures.
    antispoof_threshold: float = 0.5
    # The same score on the turned frames. The model is made for faces seen from the front, so by default these scores are only
    # logged (0 = never refuse); set it once real check-ins show what live turned heads score.
    antispoof_threshold_turned: float = 0.0
    # True: verify/identify refuse (reason antispoof_unavailable) when the model is missing, instead of silently skipping.
    antispoof_required: bool = True
    # PROVISIONAL: identify accepts only when best - second-best cosine is at least this; a smaller gap asks for confirmation.
    identify_margin: float = 0.08
    max_gallery_ids: int = 2000
    max_gallery_embeddings: int = 6000  # total, and at most 10 per id
    max_identify_body_bytes: int = 48 * 1024 * 1024
    # Pose thresholds in estimated degrees (rough, from 5 landmarks; see logic.estimate_pose). Provisional.
    yaw_front_max: float = 12.0
    pitch_front_max: float = 12.0
    yaw_turn_min: float = 15.0
    pitch_turn_min: float = 10.0
    # Mean absolute grey difference (0..255) of two 64x64 thumbnails below which two frames are "the same picture".
    dup_mad: float = 3.0
    # True when the device sends mirrored (selfie-preview) frames. left/right always mean the person's own directions; this tells
    # the service which way the picture is flipped. The web capture sends unmirrored frames (default False).
    mirror: bool = False
    threads: int = 1  # per check; with two checks at a time on two cores, 1 gives 12.8 checks/s and 2 only 8 (docs/capacity.md)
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
            antispoof_threshold=_f("FACE_ANTISPOOF_THRESHOLD", 0.5),
            antispoof_threshold_turned=_f("FACE_ANTISPOOF_THRESHOLD_TURNED", 0.0),
            antispoof_required=os.environ.get("FACE_ANTISPOOF_REQUIRED", "1").lower() not in ("0", "false", "no"),
            identify_margin=_f("FACE_IDENTIFY_MARGIN", 0.08),
            max_identify_body_bytes=int(os.environ.get("FACE_MAX_IDENTIFY_BODY_BYTES", 48 * 1024 * 1024)),
            mirror=os.environ.get("FACE_MIRROR", "") in ("1", "true"),
            threads=int(os.environ.get("FACE_THREADS", 1)),
            max_concurrency=int(os.environ.get("FACE_MAX_CONCURRENCY", 2)),
        )
