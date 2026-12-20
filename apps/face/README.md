# FACE service (employee attendance)

Internal HTTP service: SCRFD-500M detection + MobileFaceNet (`w600k_mbf`) recognition on ONNX Runtime (CPU). Hybrid flow: the device
captures, the server decides. Runs on the internal `data` network only; the API calls it with a bearer token.
Images are decoded in memory and never written to disk or logged.

## Endpoints (`Authorization: Bearer $FACE_SERVICE_TOKEN`, except `/healthz`)

- `POST /v1/enroll` `{image}` -> `{embedding[512], quality, bbox:[x,y,w,h]}` or 422 `{reason: no_face|many_faces|low_quality}`.
- `POST /v1/verify` `{frames[2..4], challenge[], references[1..10][512]}` -> `{match, score, perFrame[], liveness{active,reasons}, antiSpoof{live,score}, decision, reasons}`.
  Malformed input: 422 `{error:"invalid_input"}`. Body over `FACE_MAX_BODY_BYTES` (6 MB): 413. Bad token: 401.
- `POST /v1/identify` `{frames[2..4], challenge[], gallery[{id, embeddings[1..10][512]}] (1..2000 ids, 6000 embeddings)}` ->
  `{match:{id,score}|null, second:{id,score}|null, perFrame[], liveness, antiSpoof, decision: accept|reject|confirm, reasons}`.
  Own body cap `FACE_MAX_IDENTIFY_BODY_BYTES` (48 MB). Best id = max cosine over its embeddings on the first `front` frame (one matrix
  product); the other frames must match that same id. `accept`: best >= `FACE_MATCH_THRESHOLD`, all verify checks pass and
  best - second >= `FACE_IDENTIFY_MARGIN`; `confirm`: same but the margin is smaller (the kiosk asks the person to pick from
  `match`/`second`); otherwise `reject`. `match` is null when the front score is under the threshold.
- `GET /healthz` -> `{ok:true, models:{..., antiSpoof:{available,required}}}`.

## How verify decides

Accept only if every frame has exactly one face of acceptable quality, matches a reference (cosine similarity; `FACE_MATCH_THRESHOLD`
for `front`, `FACE_MATCH_THRESHOLD_TURNED` for side/up/down frames), its head pose fits its challenge item, and no two frames are
near-identical. `score` is the best similarity of the (first) `front` frame; the challenge must contain a `front` item.

Pose: yaw/pitch are estimated geometrically from the 5 landmarks (nose shift against the eye midpoint for yaw; nose position between
eye line and mouth line for pitch). `left`/`right` are as seen in the received image (nose toward image-left = `left`);
set `FACE_MIRROR=1` if the device sends mirrored selfie frames. Thresholds (degrees, rough): front within 12, turn at least 15 (yaw) / 10 (pitch).

Liveness = the active random challenge plus a passive anti-spoof on the `front` frame. Model: MiniFASNetV2 (crop scale 2.7) and
MiniFASNetV1SE (scale 4.0) from github.com/minivision-ai/Silent-Face-Anti-Spoofing (commit b6d5f04a), exported to ONNX in a
Docker builder stage (`export/export_antispoof.py`; torch is not in the final image; files are sha256-pinned in the Dockerfile).
Preprocessing is the original's: crop around the SCRFD face box scaled by the model factor (shifted, not shrunk, at image edges),
resize 80x80, BGR, raw 0..255, NCHW; live score = mean softmax(class 1) of the two models. `FACE_ANTISPOOF_THRESHOLD` (default
0.5, PROVISIONAL, unmeasured) decides `antiSpoof.live`; `FACE_ANTISPOOF_REQUIRED` (default true) makes verify/identify reject with
`antispoof_unavailable` when `antispoof_*.onnx` is missing (healthz shows `available:false`). Set it to 0 only for development.
Not measured on real attacks (print, screen replay, mask): the score is a screening layer, not proof.

## Provisional values

`FACE_MATCH_THRESHOLD=0.40`, `FACE_IDENTIFY_MARGIN=0.08`, `FACE_ANTISPOOF_THRESHOLD=0.5`, `FACE_MATCH_THRESHOLD_TURNED=0.35`, quality and pose limits are starting points, not measured.
Measure on real, consented enrolments with `tools/measure.py` (a local folder outside the repo) and set the threshold for the target FAR.

## Run / test

```
pip install -r requirements-dev.txt
FACE_MODEL_DIR=/path/to/models python -m pytest -q     # the model smoke tests skip without det_500m.onnx + w600k_mbf.onnx + antispoof_*.onnx
docker build -t davra-face apps/face                    # models are downloaded and sha256-verified in the build (see Dockerfile)
```

Env: `FACE_SERVICE_TOKEN` (required, 16+ chars), `FACE_MODEL_DIR`, `FACE_THREADS`, `FACE_MAX_CONCURRENCY`, `FACE_MIN_QUALITY`.
