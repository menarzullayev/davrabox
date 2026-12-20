import os

import cv2
import numpy as np
import pytest

from app.engine import Engine, models_present
from tests.conftest import settings

MODEL_DIR = os.environ.get("FACE_MODEL_DIR", "")

pytestmark = pytest.mark.skipif(not (MODEL_DIR and models_present(MODEL_DIR)), reason="set FACE_MODEL_DIR to a folder with det_500m.onnx and w600k_mbf.onnx")


def test_both_models_load_and_a_non_face_image_has_no_face():
    eng = Engine(settings(model_dir=MODEL_DIR))
    img = cv2.GaussianBlur(np.random.default_rng(0).integers(0, 255, (480, 640, 3), dtype=np.uint8), (0, 0), 8)
    assert eng.analyze(img)[0] == 0


def test_embedding_is_unit_512():
    eng = Engine(settings(model_dir=MODEL_DIR))
    img = np.random.default_rng(1).integers(0, 255, (200, 200, 3), dtype=np.uint8)
    e, crop = eng.embed(img, np.array([[38, 52], [73, 51], [56, 72], [41, 92], [70, 92]], np.float32))
    assert e.shape == (512,) and abs(np.linalg.norm(e) - 1) < 1e-4 and crop.shape == (112, 112, 3)


def test_antispoof_onnx_loads_and_scores():
    from app import antispoof

    if not antispoof.models_present(MODEL_DIR):
        pytest.skip("antispoof_*.onnx not present")
    import onnxruntime as ort

    m = antispoof.AntiSpoof.load(MODEL_DIR, ort.SessionOptions())
    img = np.random.default_rng(2).integers(0, 255, (480, 640, 3), dtype=np.uint8)
    assert 0.0 <= m.score(img, (200, 100, 200, 250)) <= 1.0
