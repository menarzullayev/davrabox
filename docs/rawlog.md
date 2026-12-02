# RAW step log (device tests)

One timeline of what a person did on a phone or PC and what the API answered. Built for owner-run tests (Android, iPhone, PC).
Off by default everywhere; nothing is sent and the endpoint answers 404 unless both sides are switched on.

## Switch on
1. API (the machine that should keep the file, for example the PC staging stack): set `RAWLOG_TOKEN` (24+ random characters,
   `openssl rand -base64 36`) and optionally `RAWLOG_DIR` (default `./rawlog` next to the API process), then restart the API.
2. Device: open the app once with `?rawlog=<token>&dev=<label>`, for example
   `https://davrabox-staging.bugvector.uz/app?rawlog=<token>&dev=iphone`. The token is stored in `localStorage` and removed from the
   address bar. `?rawlog=off` turns it off on that device. The device must reach the API over the network (tunnel or LAN): no cable.

## What is written (`rawlog-YYYY-MM-DD.jsonl`, one JSON object per line)
- `src:"device"`: `start` (user agent, viewport, language, online, native shell), `tap` (tag, id, role, aria-label, test id, 40 chars of own text),
  `nav` (route path), `net` (method, path, status, ms, `rid`), `console` (warn/error), `error`, `rejection`, `vis`, `net-state`.
- `src:"api"`: the API's own request line (`requestId`, method, route template, status, latency). The device sends `x-request-id: <sid>-<n>`
  on every `/api/` call, so a `net` line's `rid` equals the API line's `requestId`.
- Never logged: input values, query strings, URL fragments (E2EE key), headers, request/response bodies. Secrets in messages are redacted on the
  device and again on the server. 200 MB per day, 200 events per batch.

## Read it
```
Get-Content rawlog\rawlog-2026-12-02.jsonl -Wait | ForEach-Object { $_ | ConvertFrom-Json | Select recvTs,src,dev,k,path,status,rid,msg }
```
Android system log in parallel: `adb logcat -v time chromium:I *:S` and `scrcpy` for the screen.
