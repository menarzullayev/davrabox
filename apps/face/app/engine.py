"""ONNX Runtime CPU engine: SCRFD-500M detection + MobileFaceNet (w600k_mbf) embedding. Own code, no `insightface` package."""
import os
from dataclasses import dataclass

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(40_000_000))  # decompression-bomb cap, read when cv2 loads

import cv2
import numpy as np
import onnxruntime as ort

from . import antispoof
from .settings import Settings

DET_FILE, REC_FILE = "det_500m.onnx", "w600k_mbf.onnx"
DET_SIZE = 640
STRIDES = (8, 16, 32)
# The reference 5-point layout of a 112x112 ArcFace crop (the one InsightFace aligns to).
ARCFACE_DST = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], dtype=np.float32
)


@dataclass
class Face:
    bbox: tuple[int, int, int, int]  # x, y, w, h in source pixels
    det_score: float
    kps: np.ndarray  # 5x2, source pixels
    quality: float
    embedding: np.ndarray  # 512, L2-normalised


def models_present(model_dir: str) -> bool:
    return all(os.path.isfile(os.path.join(model_dir, f)) for f in (DET_FILE, REC_FILE))


def _nms(dets: np.ndarray, thr: float) -> list[int]:
    x1, y1, x2, y2, sc = dets.T
    areas = (x2 - x1 + 1) * (y2 - y1 + 1)
    order, keep = sc.argsort()[::-1], []
    while order.size:
        i = order[0]
        keep.append(int(i))
        xx1, yy1 = np.maximum(x1[i], x1[order[1:]]), np.maximum(y1[i], y1[order[1:]])
        xx2, yy2 = np.minimum(x2[i], x2[order[1:]]), np.minimum(y2[i], y2[order[1:]])
        inter = np.maximum(0, xx2 - xx1 + 1) * np.maximum(0, yy2 - yy1 + 1)
        order = order[1:][inter / (areas[i] + areas[order[1:]] - inter) <= thr]
    return keep


def is_dark(img: np.ndarray, limit: float) -> bool:
    """Mean brightness (0..255) of a small grey copy under `limit`."""
    small = cv2.resize(img, (64, 64), interpolation=cv2.INTER_AREA)
    return float(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).mean()) < limit


def enhance_low_light(img: np.ndarray) -> np.ndarray:
    """Brightens a dark frame: a light blur first (dark frames are mostly sensor noise, which brightening would amplify into
    false edges), gamma toward a mid-grey mean, then local contrast (CLAHE) on the lightness channel only, so colours keep their
    hue. Used only as a second try when the frame as taken gave no usable face. Measured (bench, very dark condition): without the
    blur dark-skinned faces were the ones not found at all."""
    img = cv2.GaussianBlur(img, (0, 0), 1.2)
    mean = max(1.0, float(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).mean()))
    exponent = min(1.0, max(1 / 3, np.log(110 / 255) / np.log(min(mean, 254) / 255)))  # < 1 brightens; mean -> ~110
    lut = (np.clip(((np.arange(256) / 255.0) ** exponent) * 255, 0, 255)).astype(np.uint8)
    lab = cv2.cvtColor(cv2.LUT(img, lut), cv2.COLOR_BGR2LAB)
    lab[..., 0] = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(lab[..., 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


class Engine:
    def __init__(self, s: Settings):
        self.s = s
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = s.threads
        opts.inter_op_num_threads = 1
        mk = lambda f: ort.InferenceSession(os.path.join(s.model_dir, f), opts, providers=["CPUExecutionProvider"])
        self.det, self.rec = mk(DET_FILE), mk(REC_FILE)
        self.det_in = self.det.get_inputs()[0].name
        self.rec_in = self.rec.get_inputs()[0].name
        self._anchors: dict[tuple[int, int], np.ndarray] = {}
        self.spoof = antispoof.AntiSpoof.load(s.model_dir, opts) if antispoof.models_present(s.model_dir) else None

    def info(self) -> dict:
        return {
            "detector": DET_FILE,
            "recognizer": REC_FILE,
            "antiSpoof": {"available": self.spoof is not None, "required": self.s.antispoof_required},
            "runtime": "onnxruntime-cpu",
        }

    @property
    def antispoof_available(self) -> bool:
        return self.spoof is not None

    def antispoof_score(self, img: np.ndarray, bbox) -> float:
        return self.spoof.score(img, bbox)

    def _centers(self, h: int, w: int, stride: int) -> np.ndarray:
        key = (h, stride)
        if key not in self._anchors:
            g = np.stack(np.mgrid[:h, :w][::-1], axis=-1).astype(np.float32)  # (x, y)
            self._anchors[key] = np.repeat((g * stride).reshape(-1, 2), 2, axis=0)  # 2 anchors per cell
        return self._anchors[key]

    def detect(self, img: np.ndarray) -> list[tuple[np.ndarray, float, np.ndarray]]:
        ih, iw = img.shape[:2]
        scale = DET_SIZE / max(ih, iw)
        resized = cv2.resize(img, (max(1, round(iw * scale)), max(1, round(ih * scale))))
        canvas = np.zeros((DET_SIZE, DET_SIZE, 3), np.uint8)
        canvas[: resized.shape[0], : resized.shape[1]] = resized
        blob = cv2.dnn.blobFromImage(canvas, 1 / 128.0, (DET_SIZE, DET_SIZE), (127.5, 127.5, 127.5), swapRB=True)
        outs = self.det.run(None, {self.det_in: blob})
        boxes, scores, kpss = [], [], []
        for idx, stride in enumerate(STRIDES):
            sc = outs[idx].reshape(-1)
            bb = outs[idx + 3].reshape(-1, 4) * stride
            kp = outs[idx + 6].reshape(-1, 10) * stride
            c = self._centers(DET_SIZE // stride, DET_SIZE // stride, stride)
            keep = sc >= self.s.det_threshold
            if not keep.any():
                continue
            c, bb, kp, sc = c[keep], bb[keep], kp[keep], sc[keep]
            boxes.append(np.hstack([c - bb[:, :2], c + bb[:, 2:]]))
            kpss.append((kp.reshape(-1, 5, 2) + c[:, None, :]))
            scores.append(sc)
        if not scores:
            return []
        boxes, scores, kpss = np.vstack(boxes) / scale, np.concatenate(scores), np.concatenate(kpss) / scale
        keep = _nms(np.hstack([boxes, scores[:, None]]), 0.4)
        return [(boxes[i], float(scores[i]), kpss[i]) for i in keep]

    def embed(self, img: np.ndarray, kps: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        m, _ = cv2.estimateAffinePartial2D(kps.astype(np.float32), ARCFACE_DST, method=cv2.LMEDS)
        crop = cv2.warpAffine(img, m, (112, 112), borderValue=0)
        blob = cv2.dnn.blobFromImage(crop, 1 / 127.5, (112, 112), (127.5, 127.5, 127.5), swapRB=True)
        e = self.rec.run(None, {self.rec_in: blob})[0].reshape(-1).astype(np.float32)
        return e / (np.linalg.norm(e) + 1e-9), crop

    def analyze(self, img: np.ndarray) -> tuple[int, Face | None]:
        """(number of real faces, the biggest one or None). Tiny background faces do not count. A dark frame in which nothing
        usable is found is tried once more after low-light enhancement (dim rooms, evening shifts, backlit faces)."""
        n, face = self._analyze(img)
        if (face is None or face.quality < self.s.min_quality) and is_dark(img, self.s.dark_mean):
            n2, face2 = self._analyze(enhance_low_light(img))
            if face2 is not None and (face is None or face2.quality > face.quality):
                return n2, face2
        return n, face

    def _analyze(self, img: np.ndarray) -> tuple[int, Face | None]:
        dets = [d for d in self.detect(img) if min(d[0][2] - d[0][0], d[0][3] - d[0][1]) > 0]
        if not dets:
            return 0, None
        area = lambda d: (d[0][2] - d[0][0]) * (d[0][3] - d[0][1])
        dets.sort(key=area, reverse=True)
        n = sum(1 for d in dets if area(d) >= self.s.other_face_area_ratio * area(dets[0]))
        box, sc, kps = dets[0]
        emb, crop = self.embed(img, kps)
        x1, y1 = max(0, int(box[0])), max(0, int(box[1]))
        w, h = int(box[2] - box[0]), int(box[3] - box[1])
        size_f = min(1.0, min(w, h) / 112.0)
        sharp_f = min(1.0, cv2.Laplacian(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var() / 60.0)
        quality = float(min(sc, size_f, sharp_f)) if min(w, h) >= self.s.min_face_px else 0.0
        return n, Face((x1, y1, w, h), sc, kps, quality, emb)
