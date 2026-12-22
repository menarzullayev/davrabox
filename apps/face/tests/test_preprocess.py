import struct

import cv2
import numpy as np

from app.engine import enhance_low_light, is_dark
from app.server import decode_image
from tests.conftest import settings


def test_dark_frames_are_detected_and_brightened():
    rng = np.random.default_rng(0)
    dark = np.clip(rng.normal(25, 6, (120, 160, 3)), 0, 255).astype(np.uint8)
    assert is_dark(dark, 70.0)
    out = enhance_low_light(dark)
    assert out.shape == dark.shape and out.dtype == np.uint8
    assert cv2.cvtColor(out, cv2.COLOR_BGR2GRAY).mean() > 2 * cv2.cvtColor(dark, cv2.COLOR_BGR2GRAY).mean()
    assert not is_dark(np.full((50, 50, 3), 180, np.uint8), 70.0)


def test_exif_orientation_is_applied_on_decode():
    # A phone photo stored sideways (landscape pixels) with EXIF Orientation=6 must reach the detector upright (portrait).
    import base64

    img = np.zeros((100, 200, 3), np.uint8)
    img[:, :100] = 255
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    tiff = b"MM\x00*\x00\x00\x00\x08" + struct.pack(">H", 1) + struct.pack(">HHIHH", 0x0112, 3, 1, 6, 0) + struct.pack(">I", 0)
    payload = b"Exif\x00\x00" + tiff
    jpg = buf.tobytes()
    tagged = jpg[:2] + b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload + jpg[2:]
    assert decode_image(base64.b64encode(tagged).decode(), settings()).shape[:2] == (200, 100)
