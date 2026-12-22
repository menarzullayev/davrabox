"""Accuracy and speed benchmark of the REAL face service (the built image, over HTTP) on a licence-clean public face set.

Data: Face Research Lab London Set (DeBruine & Jones 2017, https://doi.org/10.6084/m9.figshare.5047666.v5), licence CC BY 4.0
(see bench/README.md). 102 consenting adults, studio photos, self-reported ethnicity. Nothing of it is committed: `prepare`
downloads the zips by URL, checks their sha256 and extracts the JPEGs into a cache folder.

What it measures, at the thresholds the service runs with (FACE_MATCH_THRESHOLD and friends, read from the same env vars):
  * enrolment: neutral front photo of each person -> reference embedding (failure to enrol counted);
  * 1:1 similarity: probes (smiling front photo, re-shot as phone-like frames under several conditions) against every reference:
    FRR (genuine below threshold or probe refused) and FAR (impostor at or above threshold) per condition, plus a threshold sweep;
  * end-to-end /v1/verify: frames [front, head turned] with a matching challenge, genuine (own references) and impostor
    (someone else's): accept rates, including the liveness pose check and the passive anti-spoof;
  * end-to-end /v1/identify: 1:N against the whole gallery, and against the gallery without the person (must not pick anyone);
  * latency per call (p50/p95) and, with --container, the container's peak memory.
`gates.json` holds the limits; any breach exits 1 (the CI job fails). Usage:
  python -I bench/bench.py prepare --cache DIR
  python -I bench/bench.py run --cache DIR --url http://127.0.0.1:8080 --token T [--container NAME] [--out result.json]
"""
import argparse
import base64
import csv
import hashlib
import json
import os
import random
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FIGSHARE = "https://ndownloader.figshare.com/files/"
# name -> (figshare file id, sha256 of the download)
SOURCES = {
    "neutral_front": ("8541961", "9fe8aa6f722008edfdec2dd956572316a107590573b1239c080ae0a89d2fa001"),
    "smiling_front": ("8541964", "69d3d80023345e358b9a5eac47ad9481dbb98985c84b5c56214b149f05690fca"),
    "neutral_left_3quarter": ("8545675", "bd9868d810672cf099217fa9da6df58c3b94ef7584aa5443cd3c18ed7ec49503"),
    "neutral_right_3quarter": ("8545681", "d2f41656824e3cc4c31c1a528059864c4dc5521383877286529c7640d8797a97"),
    "info": ("27397184", "a804aeb33661872269e0dd23a2aae1b60a97dd213f93ca6a59a2d9730192fd65"),
}
# In these photos "left_3quarter" is the person turned to their OWN right (nose toward image left), and the other way round.
# Challenges name the person's own direction (what the check-in prompt says), so:
TURN_LABEL = {"neutral_left_3quarter": "right", "neutral_right_3quarter": "left"}


# ---------------------------------------------------------------- data
def _download(url: str, dst: str, sha: str) -> None:
    if os.path.isfile(dst) and _sha(dst) == sha:
        return
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "face-bench"})
            with urllib.request.urlopen(req, timeout=120) as r, open(dst + ".part", "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))
    got = _sha(dst + ".part")
    if got != sha:
        os.remove(dst + ".part")
        sys.exit(f"sha256 mismatch for {url}: {got}")
    os.replace(dst + ".part", dst)


def _sha(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def prepare(cache: str) -> None:
    os.makedirs(os.path.join(cache, "dl"), exist_ok=True)
    for name, (fid, sha) in SOURCES.items():
        dst = os.path.join(cache, "dl", name + (".csv" if name == "info" else ".zip"))
        _download(FIGSHARE + fid, dst, sha)
        if name == "info":
            continue
        out = os.path.join(cache, name)
        os.makedirs(out, exist_ok=True)
        with zipfile.ZipFile(dst) as z:
            for m in z.namelist():
                base = os.path.basename(m)
                # Only the photos (NNN_xx.jpg); macOS metadata and the landmark templates are skipped. Read, never executed.
                if m.startswith(name + "/") and base.endswith(".jpg") and base[:3].isdigit():
                    with open(os.path.join(out, base), "wb") as f:
                        f.write(z.read(m))
    print("dataset ready in", cache)


def load_people(cache: str) -> dict:
    """person id -> {set name: path}, ethnicity; only people present in every set."""
    people: dict[str, dict] = {}
    for name in SOURCES:
        if name == "info":
            continue
        for f in sorted(os.listdir(os.path.join(cache, name))):
            people.setdefault(f[:3], {})[name] = os.path.join(cache, name, f)
    with open(os.path.join(cache, "dl", "info.csv"), newline="", encoding="utf-8") as f:
        eth = {r["face_id"]: r["face_eth"] for r in csv.DictReader(f)}
    sets = [n for n in SOURCES if n != "info"]
    return {p: {"paths": v, "eth": eth.get(p, "unknown")} for p, v in people.items() if all(s in v for s in sets)}


# ---------------------------------------------------------------- phone-like frames
def phone_frame(img: np.ndarray, width: int = 480, height: int = 640) -> np.ndarray:
    """A portrait front-camera frame: the square studio photo scaled to the width, the rest filled from the photo's edges."""
    sq = cv2.resize(img, (width, width), interpolation=cv2.INTER_AREA)
    pad = height - width
    return cv2.copyMakeBorder(sq, pad // 2, pad - pad // 2, 0, 0, cv2.BORDER_REPLICATE)


def jpeg(img: np.ndarray, q: int = 85) -> bytes:
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, q])
    assert ok
    return buf.tobytes()


def with_exif_orientation(jpg: bytes, orientation: int) -> bytes:
    """Inserts a minimal EXIF APP1 segment carrying only the Orientation tag (big-endian TIFF, one IFD entry)."""
    tiff = b"MM\x00*\x00\x00\x00\x08" + struct.pack(">H", 1) + struct.pack(">HHIHH", 0x0112, 3, 1, orientation, 0) + struct.pack(">I", 0)
    payload = b"Exif\x00\x00" + tiff
    return jpg[:2] + b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload + jpg[2:]


def condition(img: np.ndarray, name: str, rng: np.random.Generator) -> bytes:
    """One probe frame under a capture condition seen on real phones."""
    f = phone_frame(img)
    if name == "phone":  # what the web capture sends: <= 640 px, JPEG 0.85
        return jpeg(f)
    if name == "dark":  # dim room: gamma, low exposure, sensor noise
        x = 255.0 * (f / 255.0) ** 1.8 * 0.45 + rng.normal(0, 4, f.shape)
        return jpeg(np.clip(x, 0, 255).astype(np.uint8))
    if name == "very_dark":  # evening, one weak lamp: mean brightness ~30 of 255 (below the web capture's "too dark" hint)
        x = 255.0 * (f / 255.0) ** 2.2 * 0.22 + rng.normal(0, 5, f.shape)
        return jpeg(np.clip(x, 0, 255).astype(np.uint8))
    if name == "backlit":  # window behind: the bright studio background blown out, the face underexposed
        g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
        bg = cv2.GaussianBlur((g > 200).astype(np.float32), (31, 31), 0)[..., None]
        x = f * 0.3 * (1 - bg) + 255 * bg
        return jpeg(np.clip(x, 0, 255).astype(np.uint8))
    if name == "blur":  # hand shake / autofocus miss
        return jpeg(cv2.GaussianBlur(f, (0, 0), 2.0))
    if name == "lowend":  # cheap phone: 360x480, heavy JPEG
        return jpeg(cv2.resize(f, (360, 480), interpolation=cv2.INTER_AREA), 35)
    if name == "far":  # held at arm's length and more: the face about half its usual size
        canvas = np.full_like(f, 128)
        small = cv2.resize(f, (f.shape[1] // 2, f.shape[0] // 2), interpolation=cv2.INTER_AREA)
        y, x0 = (f.shape[0] - small.shape[0]) // 2, (f.shape[1] - small.shape[1]) // 2
        canvas[y : y + small.shape[0], x0 : x0 + small.shape[1]] = small
        return jpeg(canvas)
    if name == "exif_rotated":  # a phone photo stored sideways with an EXIF Orientation=6 tag (how enrolment uploads arrive)
        return with_exif_orientation(jpeg(cv2.rotate(f, cv2.ROTATE_90_COUNTERCLOCKWISE)), 6)
    raise ValueError(name)


CONDITIONS = ("phone", "dark", "very_dark", "backlit", "blur", "lowend", "far", "exif_rotated")


# ---------------------------------------------------------------- service calls
class Client:
    def __init__(self, url: str, token: str):
        self.url, self.token = url.rstrip("/"), token
        self.lat: dict[str, list[float]] = {}

    def post(self, path: str, body: dict) -> tuple[int, dict]:
        data = json.dumps(body).encode()
        req = urllib.request.Request(self.url + path, data=data, method="POST", headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        t = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                code, out = r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            code, out = e.code, json.loads(e.read() or b"{}")
        self.lat.setdefault(path, []).append((time.perf_counter() - t) * 1000)
        if code not in (200, 422):
            raise RuntimeError(f"{path}: HTTP {code} {out}")
        return code, out

    def embed(self, jpg: bytes) -> tuple[np.ndarray | None, str | None]:
        code, out = self.post("/v1/enroll", {"image": base64.b64encode(jpg).decode()})
        if code == 200:
            return np.asarray(out["embedding"], np.float32), None
        return None, out.get("reason") or out.get("error")


def b64(jpg: bytes) -> str:
    return base64.b64encode(jpg).decode()


def pct(xs: list[float], p: float) -> float:
    return float(np.percentile(xs, p)) if xs else 0.0


# ---------------------------------------------------------------- run
def run(a) -> int:
    thr = float(os.environ.get("FACE_MATCH_THRESHOLD", 0.40))
    thr_turned = float(os.environ.get("FACE_MATCH_THRESHOLD_TURNED", 0.35))
    people = load_people(a.cache)
    ids = sorted(people)
    if a.limit:
        ids = ids[: a.limit]
    rng = np.random.default_rng(7)
    cl = Client(a.url, a.token)
    imgs = {p: {k: cv2.imread(v) for k, v in people[p]["paths"].items()} for p in ids}

    # Enrolment: the neutral front photo, as an admin would upload it (phone-like frame, good light).
    refs: dict[str, np.ndarray] = {}
    enrol_fail: dict[str, str] = {}
    for p in ids:
        e, why = cl.embed(jpeg(phone_frame(imgs[p]["neutral_front"])))
        if e is None:
            enrol_fail[p] = why or "?"
        else:
            refs[p] = e
    enrolled = [p for p in ids if p in refs]
    R = np.stack([refs[p] for p in enrolled])

    # 1:1 similarity per condition (smiling front photo as the probe; it differs from the reference in expression).
    cond_out, genuine_phone, impostor_phone = {}, [], []
    for c in CONDITIONS:
        gen, imp, fta = [], [], 0
        for i, p in enumerate(enrolled):
            e, why = cl.embed(condition(imgs[p]["smiling_front"], c, rng))
            if e is None:
                fta += 1
                continue
            sims = R @ e
            gen.append(float(sims[i]))
            imp.extend(float(s) for j, s in enumerate(sims) if j != i)
        n = len(enrolled)
        frr = (fta + sum(1 for g in gen if g < thr)) / n
        far = sum(1 for s in imp if s >= thr) / max(1, len(imp))
        cond_out[c] = {"probes": n, "refused": fta, "frr": round(frr, 4), "far": round(far, 6), "genuine_min": round(min(gen), 3) if gen else None,
                       "genuine_p05": round(pct(gen, 5), 3), "impostor_max": round(max(imp), 3) if imp else None, "impostor_p999": round(pct(imp, 99.9), 3)}
        if c == "phone":
            genuine_phone, impostor_phone = gen, imp

    # Turned heads (3/4 views) against the turned-frame threshold.
    tg = []
    tfta = 0
    for set_ in TURN_LABEL:
        for i, p in enumerate(enrolled):
            e, _ = cl.embed(jpeg(phone_frame(imgs[p][set_])))
            if e is None:
                tfta += 1
                continue
            tg.append(float(R[i] @ e))
    turned = {"probes": 2 * len(enrolled), "refused": tfta, "frr": round((tfta + sum(1 for g in tg if g < thr_turned)) / (2 * len(enrolled)), 4),
              "genuine_p05": round(pct(tg, 5), 3)}

    # Threshold sweep on the phone condition.
    sweep = []
    for t in np.arange(0.25, 0.651, 0.05):
        sweep.append({"threshold": round(float(t), 2), "frr": round(sum(1 for g in genuine_phone if g < t) / max(1, len(genuine_phone)), 4),
                      "far": round(sum(1 for s in impostor_phone if s >= t) / max(1, len(impostor_phone)), 6)})
    imp_sorted = np.sort(impostor_phone)
    thr_far_1e3 = float(imp_sorted[min(len(imp_sorted) - 1, int(np.ceil(0.999 * len(imp_sorted))))])

    # Fairness view: phone-condition FRR per self-reported ethnicity.
    by_eth: dict[str, list[float]] = {}
    for i, p in enumerate(enrolled):
        e, _ = cl.embed(condition(imgs[p]["smiling_front"], "phone", rng))
        by_eth.setdefault(people[p]["eth"], []).append(-1.0 if e is None else float(R[i] @ e))
    eth_out = {k: {"n": len(v), "frr": round(sum(1 for g in v if g < thr) / len(v), 4), "genuine_min": round(min(v), 3)} for k, v in sorted(by_eth.items())}

    # End-to-end verify: [front smiling, head turned] with the matching challenge.
    def verify_frames(p: str, set_: str) -> tuple[list[str], list[str]]:
        return [b64(jpeg(phone_frame(imgs[p]["smiling_front"]))), b64(jpeg(phone_frame(imgs[p][set_])))], ["front", TURN_LABEL[set_]]

    ver = {"genuine": 0, "genuine_accept": 0, "impostor": 0, "impostor_accept": 0, "reasons": {}}
    for i, p in enumerate(enrolled):
        set_ = list(TURN_LABEL)[i % 2]
        frames, ch = verify_frames(p, set_)
        _, out = cl.post("/v1/verify", {"frames": frames, "challenge": ch, "references": [refs[p].tolist()]})
        ver["genuine"] += 1
        ver["genuine_accept"] += out.get("decision") == "accept"
        for r in out.get("reasons", []):
            key = r.split(":", 1)[-1]
            ver["reasons"][key] = ver["reasons"].get(key, 0) + 1
    pairs = random.Random(11).sample([(p, q) for p in enrolled for q in enrolled if p != q], min(a.impostor_verifies, len(enrolled) * (len(enrolled) - 1)))
    for p, q in pairs:
        frames, ch = verify_frames(p, "neutral_left_3quarter")
        _, out = cl.post("/v1/verify", {"frames": frames, "challenge": ch, "references": [refs[q].tolist()]})
        ver["impostor"] += 1
        ver["impostor_accept"] += out.get("decision") == "accept"
    ver["genuine_accept_rate"] = round(ver["genuine_accept"] / max(1, ver["genuine"]), 4)
    ver["impostor_accept_rate"] = round(ver["impostor_accept"] / max(1, ver["impostor"]), 6)

    # End-to-end identify (kiosk, 1:N): the whole gallery, then the gallery without the person.
    gallery = [{"id": p, "embeddings": [refs[p].tolist()]} for p in enrolled]
    idn = {"n": 0, "accept_correct": 0, "confirm": 0, "wrong_id": 0, "absent_n": 0, "absent_accept": 0, "absent_confirm": 0}
    for i, p in enumerate(enrolled):
        set_ = list(TURN_LABEL)[i % 2]
        frames, ch = verify_frames(p, set_)
        _, out = cl.post("/v1/identify", {"frames": frames, "challenge": ch, "gallery": gallery})
        idn["n"] += 1
        m = (out.get("match") or {}).get("id")
        if out.get("decision") == "accept":
            idn["accept_correct" if m == p else "wrong_id"] += 1
        elif out.get("decision") == "confirm":
            idn["confirm"] += 1
            if m != p and (out.get("second") or {}).get("id") != p:
                idn["wrong_id"] += 1
        if i < a.absent_identifies:
            _, out = cl.post("/v1/identify", {"frames": frames, "challenge": ch, "gallery": [g for g in gallery if g["id"] != p]})
            idn["absent_n"] += 1
            idn["absent_accept"] += out.get("decision") == "accept"
            idn["absent_confirm"] += out.get("decision") == "confirm"
    idn["accept_rate"] = round(idn["accept_correct"] / max(1, idn["n"]), 4)

    latency = {k.rsplit("/", 1)[-1]: {"n": len(v), "p50_ms": round(pct(v, 50), 1), "p95_ms": round(pct(v, 95), 1)} for k, v in cl.lat.items()}
    mem_peak_mb = container_peak_mb(a.container) if a.container else None

    result = {
        "dataset": "Face Research Lab London Set (CC BY 4.0)", "people": len(ids), "enrolled": len(enrolled), "enrol_failures": enrol_fail,
        "thresholds": {"match": thr, "match_turned": thr_turned, "identify_margin": float(os.environ.get("FACE_IDENTIFY_MARGIN", 0.08)),
                       "antispoof": float(os.environ.get("FACE_ANTISPOOF_THRESHOLD", 0.5))},
        "similarity": cond_out, "turned": turned, "sweep_phone": sweep, "threshold_at_far_1e-3_phone": round(thr_far_1e3, 3),
        "by_ethnicity_phone": eth_out, "verify": ver, "identify": idn, "latency": latency, "memory_peak_mb": mem_peak_mb,
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    breaches = check_gates(result, json.load(open(os.path.join(HERE, "gates.json"), encoding="utf-8")))
    report = markdown(result, breaches)
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(report + "\n")
    return 1 if breaches else 0


def load(a) -> int:
    """Check-ins per second when many people arrive together: verify requests from `n` phones that never pause."""
    from concurrent.futures import ThreadPoolExecutor

    people = load_people(a.cache)
    ids = sorted(people)[:24]
    cl = Client(a.url, a.token)
    jobs = []
    for i, p in enumerate(ids):
        img = {k: cv2.imread(v) for k, v in people[p]["paths"].items()}
        ref, _ = cl.embed(jpeg(phone_frame(img["neutral_front"])))
        set_ = list(TURN_LABEL)[i % 2]
        if ref is not None:
            jobs.append({"frames": [b64(jpeg(phone_frame(img["smiling_front"]))), b64(jpeg(phone_frame(img[set_])))], "challenge": ["front", TURN_LABEL[set_]], "references": [ref.tolist()]})
    lines = ["### Face check-in", "", "| at the same time | check-ins per second | p50 | p95 | slowest |", "|--:|--:|--:|--:|--:|"]
    slowest = 0.0
    for width in (1, 5, 20, 50):
        n = max(60, width * 3)
        cl.lat.clear()
        t = time.perf_counter()
        with ThreadPoolExecutor(width) as ex:
            list(ex.map(lambda i: cl.post("/v1/verify", jobs[i % len(jobs)]), range(n)))
        took, lat = time.perf_counter() - t, cl.lat["/v1/verify"]
        slowest = max(slowest, max(lat))
        lines.append(f"| {width} | {n / took:.1f} | {pct(lat, 50):.0f} ms | {pct(lat, 95):.0f} ms | {max(lat):.0f} ms |")
    text = "\n".join(lines) + "\n\nThe API gives up on the face service after 15 seconds.\n"
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text)
    return 0 if slowest < 15_000 else 1


def container_peak_mb(name: str) -> float | None:
    for path in ("/sys/fs/cgroup/memory.peak", "/sys/fs/cgroup/memory/memory.max_usage_in_bytes"):
        try:
            out = subprocess.run(["docker", "exec", name, "cat", path], capture_output=True, text=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired):
            return None
        if out.returncode == 0 and out.stdout.strip().isdigit():
            return round(int(out.stdout.strip()) / 2**20, 1)
    return None


def check_gates(r: dict, g: dict) -> list[str]:
    out = []
    def lim(name: str, value, limit, worse_if_greater=True):
        if value is None or limit is None:
            return
        if (value > limit) if worse_if_greater else (value < limit):
            out.append(f"{name} = {value} (limit {limit})")
    lim("enrol failures", len(r["enrol_failures"]), g["max_enrol_failures"])
    for c, limit in g["max_frr"].items():
        lim(f"FRR[{c}]", r["similarity"][c]["frr"], limit)
    for c, s in r["similarity"].items():
        lim(f"FAR[{c}]", s["far"], g["max_far"])
    lim("FRR[turned]", r["turned"]["frr"], g["max_frr_turned"])
    lim("verify genuine accept", r["verify"]["genuine_accept_rate"], g["min_verify_genuine_accept"], worse_if_greater=False)
    lim("verify impostor accept", r["verify"]["impostor_accept"], g["max_verify_impostor_accept"])
    lim("identify accept", r["identify"]["accept_rate"], g["min_identify_accept"], worse_if_greater=False)
    lim("identify wrong id", r["identify"]["wrong_id"], g["max_identify_wrong_id"])
    lim("identify absent person accepted", r["identify"]["absent_accept"], g["max_identify_absent_accept"])
    for k, limit in g["max_p95_ms"].items():
        lim(f"p95 {k}", r["latency"].get(k, {}).get("p95_ms"), limit)
    lim("memory peak MB", r["memory_peak_mb"], g["max_memory_mb"])
    return out


def markdown(r: dict, breaches: list[str]) -> str:
    t = r["thresholds"]
    lines = [f"## Face benchmark ({r['dataset']}, {r['people']} people)", "",
             f"Thresholds: match {t['match']}, turned {t['match_turned']}, identify margin {t['identify_margin']}, anti-spoof {t['antispoof']}. "
             f"Enrolled {r['enrolled']}/{r['people']}.", "",
             "| condition | FRR | FAR | refused | genuine p05 | impostor max |", "|---|---|---|---|---|---|"]
    for c, s in r["similarity"].items():
        lines.append(f"| {c} | {s['frr']:.2%} | {s['far']:.4%} | {s['refused']} | {s['genuine_p05']} | {s['impostor_max']} |")
    lines.append(f"| turned 3/4 (thr {t['match_turned']}) | {r['turned']['frr']:.2%} | | {r['turned']['refused']} | {r['turned']['genuine_p05']} | |")
    lines += ["", "Threshold sweep (phone): " + ", ".join(f"{s['threshold']}: FRR {s['frr']:.1%} / FAR {s['far']:.3%}" for s in r["sweep_phone"]),
              f"Threshold for FAR 0.1% (phone): {r['threshold_at_far_1e-3_phone']}", "",
              "By ethnicity (phone): " + ", ".join(f"{k} n={v['n']} FRR {v['frr']:.1%}" for k, v in r["by_ethnicity_phone"].items()), ""]
    v, i = r["verify"], r["identify"]
    lines += [f"Verify end to end: genuine accept {v['genuine_accept_rate']:.1%} ({v['genuine_accept']}/{v['genuine']}), impostor accept {v['impostor_accept']}/{v['impostor']}; "
              f"reject reasons {v['reasons']}",
              f"Identify end to end: accept {i['accept_rate']:.1%}, confirm {i['confirm']}, wrong id {i['wrong_id']}; person not in gallery: accept {i['absent_accept']}/{i['absent_n']}, confirm {i['absent_confirm']}", "",
              "Latency: " + ", ".join(f"{k} p50 {x['p50_ms']} ms / p95 {x['p95_ms']} ms" for k, x in r["latency"].items())
              + (f"; memory peak {r['memory_peak_mb']} MB" if r["memory_peak_mb"] is not None else ""), ""]
    lines.append("**Gates breached:** " + "; ".join(breaches) if breaches else "All gates passed.")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--cache", required=True)
    r = sub.add_parser("run")
    r.add_argument("--cache", required=True)
    r.add_argument("--url", default="http://127.0.0.1:8080")
    r.add_argument("--token", default=os.environ.get("FACE_SERVICE_TOKEN", ""))
    r.add_argument("--container", default="")
    r.add_argument("--out", default="face-bench.json")
    r.add_argument("--limit", type=int, default=0, help="only the first N people (quick local runs)")
    r.add_argument("--impostor-verifies", type=int, default=300)
    r.add_argument("--absent-identifies", type=int, default=102)
    q = sub.add_parser("load")
    q.add_argument("--cache", required=True)
    q.add_argument("--url", default="http://127.0.0.1:8080")
    q.add_argument("--token", default=os.environ.get("FACE_SERVICE_TOKEN", ""))
    a = ap.parse_args()
    if a.cmd == "prepare":
        prepare(a.cache)
    elif a.cmd == "load":
        sys.exit(load(a))
    else:
        sys.exit(run(a))


if __name__ == "__main__":
    main()
