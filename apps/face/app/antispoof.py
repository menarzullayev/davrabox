"""Passive anti-spoof: MiniFASNet (Silent-Face-Anti-Spoofing, official repo) exported to ONNX at image build time.

Preprocessing is a port of the original repo (src/generate_patches.py + test.py): crop a square-ish patch around the face box
scaled by the model's own factor (2.7 for V2, 4.0 for V1SE), resize to 80x80, BGR, raw 0..255 float (no normalisation), NCHW.
Each model outputs 3 logits (class 1 = live); score = mean softmax(class 1) over the models.
"""
import os

import cv2
import numpy as np

SIZE = 80
LIVE_CLASS = 1
# (onnx file, crop scale around the face box); file names are produced by export/export_antispoof.py.
SPECS = (("antispoof_2.7_v2.onnx", 2.7), ("antispoof_4.0_v1se.onnx", 4.0))


def models_present(model_dir: str) -> bool:
    return all(os.path.isfile(os.path.join(model_dir, f)) for f, _ in SPECS)


def crop_box(src_w: int, src_h: int, bbox, scale: float) -> tuple[int, int, int, int]:
    """Port of CropImage._get_new_box: scale the box around its centre, shift (not shrink) it back inside the image."""
    x, y, bw, bh = bbox
    scale = min((src_h - 1) / bh, (src_w - 1) / bw, scale)
    nw, nh = bw * scale, bh * scale
    cx, cy = bw / 2 + x, bh / 2 + y
    lx, ly, rx, ry = cx - nw / 2, cy - nh / 2, cx + nw / 2, cy + nh / 2
    if lx < 0:
        rx, lx = rx - lx, 0
    if ly < 0:
        ry, ly = ry - ly, 0
    if rx > src_w - 1:
        lx, rx = lx - (rx - src_w + 1), src_w - 1
    if ry > src_h - 1:
        ly, ry = ly - (ry - src_h + 1), src_h - 1
    return int(lx), int(ly), int(rx), int(ry)


def patch(img: np.ndarray, bbox, scale: float) -> np.ndarray:
    """1x3x80x80 float32 model input (BGR, 0..255) for one crop scale."""
    lx, ly, rx, ry = crop_box(img.shape[1], img.shape[0], bbox, scale)
    crop = cv2.resize(img[ly : ry + 1, lx : rx + 1], (SIZE, SIZE))
    return crop.transpose(2, 0, 1)[None].astype(np.float32)


def softmax(z: np.ndarray) -> np.ndarray:
    e = np.exp(z - z.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


class AntiSpoof:
    def __init__(self, sessions):
        """sessions: [(object with .run(None, {name: arr}) and .name, scale)]; injectable so tests need no model."""
        self.sessions = sessions

    @classmethod
    def load(cls, model_dir: str, opts) -> "AntiSpoof":
        import onnxruntime as ort

        return cls([(ort.InferenceSession(os.path.join(model_dir, f), opts, providers=["CPUExecutionProvider"]), sc) for f, sc in SPECS])

    def score(self, img: np.ndarray, bbox) -> float:
        probs = []
        for sess, scale in self.sessions:
            logits = sess.run(None, {sess.get_inputs()[0].name: patch(img, bbox, scale)})[0].reshape(-1)
            probs.append(softmax(logits.astype(np.float64))[LIVE_CLASS])
        return float(np.mean(probs))
