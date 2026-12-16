# Meeting recording

Since 2026-12-15 (owner decision) meetings are recorded in the recorder's own browser and saved on their computer
(`apps/web/src/call/local-recording/`). The server never receives or stores a recording.

## Who may record
- The host's setting "Who may record" (`whoMayRecord`, recording group of My settings; an organization may set a default or lock
  it): `host` (only the host), `cohost` (host and co-hosts, the default) or `all` (every signed-in participant). An organization
  admin counts as the host. Guests never record (the consent flag needs an account).
- During a meeting the host side can allow one more person ("Allow to record", room metadata `perm.allow.<id>.record`). Under
  `host` only the host may hand that out (`403 record_host_only` for a co-host).
- The server checks the same rule (`mayRecordLocally` in `meetings/meeting-policy.ts`) on `POST /v1/meetings/:code/recording/local`
  and answers `403 record_not_allowed` otherwise; the rule reaches the clients as `policy.record` in the room metadata.
- Someone who may not record sees the record control with a lock; pressing it says to ask the host.

## Consent
`POST /v1/meetings/:code/recording/local { state: recording | paused | off }` writes who records into the room metadata (`rec`,
plus the old `recording` flag while anybody does). Every client, also a late joiner, shows the badge with the recorder's name.
Start and stop are audited (`meeting.recording.local.start` / `.stop`), never any content. A browser recording always starts
with the recorder's own confirmation and save location, which is why "record automatically" and "confirm before recording" were
removed (migration 035).

## Recordings stored before the change
The server recorder (LiveKit Egress) is gone; `POST .../recording/start` and `.../recording/stop` answer `410
server_recording_removed`. What it stored stays available until retention removes it:
- `GET /v1/recordings` (the Library page), `GET /v1/meetings/:code/recordings`, `GET /v1/recordings/:id/download`,
  `DELETE /v1/recordings/:id`: host, co-host or org admin only; every action and refusal is audited.
- Each object is encrypted in 4 MiB AES-256-GCM frames (`recording-crypto.ts`, data key wrapped by `FILE_MASTER_KEY` or the
  organization's own key); it is decrypted while streaming and an altered or truncated object aborts the download.
- Configuration: `RECORDING_BUCKET` (default `davra-recordings`), `RECORDING_S3_REGION`, plus the existing `S3_*` and
  `FILE_MASTER_KEY`. Without them the list says so (`enabled: false`) and the rest answers 503. `RECORDING_ENABLED` and
  `RECORDING_S3_ENDPOINT` no longer exist.
- Retention: the organization's saved `recordingRetentionDays` (hidden setting), at most `RETENTION_RECORDINGS_DAYS`.
  Migration 035 marked recordings that never finished as failed so the host can delete them and retention removes them.

## History: Egress check, 2026-11-24
The section below documents the retired server recorder.

Egress `livekit/egress:v1.15.0`, LiveKit `v1.13.11`, MinIO, Redis, all in the compose project `davra-egress-test` with random
throwaway keys, using the committed `deploy/compose/livekit.yaml` and `deploy/compose/egress.yaml`:

```
docker compose -p davra-egress-test up -d
# a demo publisher in the room:
docker run -d --rm --network davra-egress-test_default livekit/livekit-cli:latest room join --url http://livekit:7880 \
  --api-key <key> --api-secret <secret> --identity demo-bot --publish-demo <room>
# the real RecordingService + LiveKitMedia + S3Store start, wait 20 s, stop, encrypt, download
docker compose -p davra-egress-test down -v
```
Result: room metadata `{"recording":true}` while recording and `{}` after stop; Egress wrote a 6,045,905 byte MP4 to
`staging/...`; after processing the bucket held only `<org>/<meeting>/<id>.enc` (6,786,973 bytes) and the staging object was gone;
the downloaded file was 6,786,907 bytes, starts with an `ftyp` box and `gst-discoverer-1.0` reports 18 s, H.264 Main 1280x720 30 fps
plus AAC stereo. The Egress container made no request outside the compose network. Egress needs `cap_add: SYS_ADMIN`, `shm_size: 1gb`
and 4 CPUs (with 3 it logs "not enough cpu for some egress types").

## Not verified here
- The shared dev stack (it runs LiveKit with `--node-ip` of the LAN address and the dev LiveKit config has no `redis:` until it is
  recreated): Egress media connectivity through the host's LAN address is untested. In the throwaway stack LiveKit advertised its
  container address.
- Production: Egress to a LiveKit that uses `use_external_ip: true` (hairpin to the host's public address).
