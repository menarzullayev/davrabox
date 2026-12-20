"""Optional accuracy measurement on a LOCAL labelled folder (never inside the repo, never committed).

Layout: <dir>/<person_id>/*.jpg|png   (at least 2 images per person, 2+ people)
Usage:  FACE_MODEL_DIR=/path/to/models python tools/measure.py /path/to/faces [--far 0.001 0.01]
Prints TAR at the given FAR using genuine pairs (same person) and impostor pairs (different people).
"""
import argparse
import itertools
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.engine import Engine  # noqa: E402
from app.settings import Settings  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dir", nargs="?", default=os.environ.get("FACE_MEASURE_DIR", ""))
    ap.add_argument("--far", type=float, nargs="+", default=[0.001, 0.01])
    a = ap.parse_args()
    if not a.dir or os.path.abspath(a.dir).startswith(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))):
        sys.exit("give a local image folder outside the repository (argument or FACE_MEASURE_DIR)")
    eng = Engine(Settings(token="x" * 16, model_dir=os.environ["FACE_MODEL_DIR"]))
    embs: dict[str, list[np.ndarray]] = {}
    for person in sorted(os.listdir(a.dir)):
        pdir = os.path.join(a.dir, person)
        for f in sorted(os.listdir(pdir)) if os.path.isdir(pdir) else []:
            img = cv2.imread(os.path.join(pdir, f))
            n, face = eng.analyze(img) if img is not None else (0, None)
            if n == 1 and face is not None:
                embs.setdefault(person, []).append(face.embedding)
    gen = [float(x @ y) for v in embs.values() for x, y in itertools.combinations(v, 2)]
    imp = [float(x @ y) for (_, p), (_, q) in itertools.combinations(embs.items(), 2) for x in p for y in q]
    if not gen or not imp:
        sys.exit("need genuine and impostor pairs")
    imp_s = np.sort(imp)
    print(f"people={len(embs)} genuine_pairs={len(gen)} impostor_pairs={len(imp)}")
    for far in a.far:
        thr = float(imp_s[min(len(imp_s) - 1, int(np.ceil((1 - far) * len(imp_s))))])
        print(f"FAR={far}: threshold={thr:.3f} TAR={np.mean(np.array(gen) > thr):.4f}")


if __name__ == "__main__":
    main()
