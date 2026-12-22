# Face benchmark (CI: `.github/workflows/face-bench.yml`)

Runs the real face service image (the same Dockerfile Publish ships, models included) with production limits (arm64, 2 CPUs,
768 MB, read-only) and measures it over HTTP: enrolment, 1:1 similarity per capture condition (FAR / FRR at the configured
thresholds plus a threshold sweep), end-to-end `/v1/verify` (front + head-turn challenge, liveness and anti-spoof included),
end-to-end `/v1/identify` (kiosk, 1:N, including "person not in the gallery"), latency p50/p95 and the container's peak memory.
`gates.json` holds the limits; a breach fails the job. The numbers land in the job summary and the `face-bench` artifact.

## Test set and licence

Face Research Lab London Set: DeBruine, L. & Jones, B. (2017). *Face Research Lab London Set*. figshare.
https://doi.org/10.6084/m9.figshare.5047666.v5 — licence **Creative Commons Attribution 4.0 International (CC BY 4.0)** (per the
DOI's DataCite record). 102 adults photographed in London in 2012 who gave signed consent for their images to be used in research
and in altered forms; self-reported age, gender and ethnicity (white 69, black 13, west Asian 10, east Asian 9, mixed 1).

Nothing from it is committed. `bench.py prepare` downloads four photo zips and the info CSV from figshare, checks each file's
sha256 (pinned in `bench.py`) and extracts only the JPEGs into a cache folder (CI caches it).

Used per person: neutral front (enrolment), smiling front (probe), left and right 3/4 views (head-turn frames). Probe conditions are
derived from the smiling photo as a phone would deliver it (portrait 480x640 JPEG): `phone`, `dark`, `very_dark`, `backlit`,
`blur`, `lowend` (360x480, JPEG q35), `far` (face half size), `exif_rotated` (stored sideways with an EXIF Orientation tag).

## Limits of this set (read before trusting the numbers)

- Studio light and a plain background: real phones are worse. The derived conditions approximate dim rooms, windows behind,
  shake and cheap cameras; they are not real captures.
- Same day, same camera for both photos of a person: no ageing, no new haircut or beard, no glasses on/off, no headscarf.
- 102 people, about 10,000 impostor pairs: FAR can be resolved to about 0.01 %, not to 1 in a million.
- Anti-spoof is only seen on bona fide (real) photos here; no print, screen or mask attacks are in the set.
- Run a check on real, consented enrolments of your own staff with `tools/measure.py` before tightening thresholds.

## Run locally (no Docker needed)

```
python -I bench/bench.py prepare --cache /some/folder
FACE_SERVICE_TOKEN=... FACE_MODEL_DIR=/models FACE_ANTISPOOF_REQUIRED=0 python -m uvicorn app.server:main_app --factory --port 8080
python -I bench/bench.py run --cache /some/folder --url http://127.0.0.1:8080 --token ...
```
