import numpy as np
import pytest

from app import antispoof, logic
from tests.conftest import settings


def test_crop_box_scales_around_centre():
    # 100x100 box centred at (500, 400) in a 1000x800 image, scale 2.7 -> 270 wide box around the same centre
    assert antispoof.crop_box(1000, 800, (450, 350, 100, 100), 2.7) == (365, 265, 635, 535)


def test_crop_box_shifts_inside_image_instead_of_shrinking():
    lx, ly, rx, ry = antispoof.crop_box(640, 480, (0, 0, 100, 100), 4.0)
    assert (lx, ly) == (0, 0) and (rx, ry) == (400, 400)  # 4x box kept whole, pushed to the corner
    lx, ly, rx, ry = antispoof.crop_box(640, 480, (590, 380, 100, 100), 2.0)
    assert (rx, ry) == (639, 479) and (rx - lx, ry - ly) == (200, 200)


def test_crop_scale_is_capped_by_image_size():
    lx, ly, rx, ry = antispoof.crop_box(200, 200, (50, 50, 100, 100), 4.0)
    assert (lx, ly, rx, ry) == (0, 0, 199, 199)


def test_patch_is_bgr_raw_float_nchw_80():
    img = np.zeros((480, 640, 3), np.uint8)
    img[..., 0], img[..., 1], img[..., 2] = 10, 20, 30  # B, G, R
    p = antispoof.patch(img, (270, 190, 100, 100), 2.7)
    assert p.shape == (1, 3, 80, 80) and p.dtype == np.float32
    assert (p[0, 0] == 10).all() and (p[0, 1] == 20).all() and (p[0, 2] == 30).all()  # channel order kept, no /255


class Stub:
    def __init__(self, logits):
        self.logits, self.seen = np.array(logits, np.float32), None

    def get_inputs(self):
        return [type("I", (), {"name": "input"})()]

    def run(self, _, feed):
        self.seen = feed["input"]
        return [self.logits[None]]


def test_score_is_mean_of_live_class_probability():
    a, b = Stub([0, 5, 0]), Stub([0, 0, 0])
    model = antispoof.AntiSpoof([(a, 2.7), (b, 4.0)])
    p1 = np.exp(5) / (np.exp(5) + 2)
    assert model.score(np.zeros((480, 640, 3), np.uint8), (200, 100, 120, 150)) == pytest.approx((p1 + 1 / 3) / 2, abs=1e-6)
    assert a.seen.shape == b.seen.shape == (1, 3, 80, 80)


def test_class_zero_and_two_are_not_live():
    model = antispoof.AntiSpoof([(Stub([9, 0, 0]), 2.7), (Stub([0, 0, 9]), 4.0)])
    assert model.score(np.zeros((480, 640, 3), np.uint8), (200, 100, 120, 150)) < 0.01


def test_threshold_logic():
    s = settings(antispoof_threshold=0.6)
    assert logic.spoof_verdict(0.6, s) == {"live": True, "score": 0.6}
    assert logic.spoof_verdict(0.59, s)["live"] is False
    assert logic.spoof_verdict(None, s)["skipped"] is True
