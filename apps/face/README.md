# FACE service (employee attendance)

Internal HTTP service: SCRFD-500M detection + MobileFaceNet (`w600k_mbf`) recognition on ONNX Runtime (CPU). Hybrid flow: the device
captures, the server decides. Runs on the internal `data` network only; the API calls it with a bearer token.
Images are decoded in memory and never written to disk or logged.

## Endpoints (`Authorization: Bearer $FACE_SERVICE_TOKEN`, except `/healthz`)

- `POST /v1/enroll` `{image}` -> `{embedding[512], quality, bbox:[x,y,w,h]}` or 422 `{reason: no_face|many_faces|low_quality}`.
- `POST /v1/verify` `{frames[2..4], challenge[], references[1..10][512]}` -> `{match, score, perFrame[], liveness{active,reasons}, decision, reasons}`.
  Malformed input: 422 `{error:"invalid_input"}`. Body over `FACE_MAX_BODY_BYTES` (6 MB): 413. Bad token: 401.
- `GET /healthz` -> `{ok:true, models:{...}}`.

## How verify decides

Accept only if every frame has exactly one face of acceptable quality, matches a reference (cosine similarity; `FACE_MATCH_THRESHOLD`
for `front`, `FACE_MATCH_THRESHOLD_TURNED` for side/up/down frames), its head pose fits its challenge item, and no two frames are
near-identical. `score` is the best similarity of the (first) `front` frame; the challenge must contain a `front` item.

Pose: yaw/pitch are estimated geometrically from the 5 landmarks (nose shift against the eye midpoint for yaw; nose position between
eye line and mouth line for pitch). `left`/`right` are as seen in the received image (nose toward image-left = `left`);
set `FACE_MIRROR=1` if the device sends mirrored selfie frames. Thresholds (degrees, rough): front within 12, turn at least 15 (yaw) / 10 (pitch).

Liveness is the active random challenge only. Extension point for a passive anti-spoof model: add a check next to the pose/duplicate
checks in `app/logic.py:decide` (it receives per-frame results; extend `FrameResult`) and fill `liveness.reasons`.

## Provisional values

`FACE_MATCH_THRESHOLD=0.40`, `FACE_MATCH_THRESHOLD_TURNED=0.35`, quality and pose limits are starting points, not measured.
Measure on real, consented enrolments with `tools/measure.py` (a local folder outside the repo) and set the threshold for the target FAR.

## Run / test

```
pip install -r requirements-dev.txt
FACE_MODEL_DIR=/path/to/models python -m pytest -q     # the model smoke test skips without det_500m.onnx + w600k_mbf.onnx
docker build -t davra-face apps/face                    # models are downloaded and sha256-verified in the build (see Dockerfile)
```

Env: `FACE_SERVICE_TOKEN` (required, 16+ chars), `FACE_MODEL_DIR`, `FACE_THREADS`, `FACE_MAX_CONCURRENCY`, `FACE_MIN_QUALITY`.
