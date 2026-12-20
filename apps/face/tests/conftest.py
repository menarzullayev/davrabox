import base64

import cv2
import numpy as np
import pytest
from starlette.testclient import TestClient

from app.engine import Face
from app.server import create_app
from app.settings import Settings

TOKEN = "t" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def settings(**kw) -> Settings:
    return Settings(token=TOKEN, **kw)


def img_b64(seed: int = 0, size: int = 96, fmt: str = ".jpg") -> str:
    rng = np.random.default_rng(seed)
    ok, buf = cv2.imencode(fmt, rng.integers(0, 255, (size, size, 3), dtype=np.uint8))
    assert ok
    return base64.b64encode(buf.tobytes()).decode()


def kps_for(yaw_shift: float = 0.0, nose_y: float = 0.6):
    """Synthetic landmarks: eye distance 40, nose shifted sideways by yaw_shift * 20 px, nose at nose_y of eye-mouth height."""
    return np.array([[80, 100], [120, 100], [100 + 20 * yaw_shift, 100 + 40 * nose_y], [85, 140], [115, 140]], dtype=np.float32)


def unit(seed: int) -> np.ndarray:
    v = np.random.default_rng(seed).normal(size=512).astype(np.float32)
    return v / np.linalg.norm(v)


def face(emb, kps=None, quality=0.9) -> Face:
    return Face((10, 10, 100, 100), 0.9, kps if kps is not None else kps_for(), quality, emb)


class FakeEngine:
    """Hands out prepared (count, face) answers, one per analysed image."""

    def __init__(self, answers=()):
        self.answers = list(answers)

    def analyze(self, img):
        return self.answers.pop(0)

    def info(self):
        return {"detector": "fake", "recognizer": "fake"}


@pytest.fixture
def make_client():
    def _make(answers=(), **kw):
        eng = FakeEngine(answers)
        return TestClient(create_app(eng, settings(**kw))), eng

    return _make
