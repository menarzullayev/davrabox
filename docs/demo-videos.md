# Landing demo clips

Owner decision 7 of `2026-11-26-landing-vs-zoom.md`: 3-4 short silent looping clips recorded automatically, with
synthetic media only (call-lab canvases and a generated camera picture, never a real face), lazy-loaded in the
"See it in action" cards of the landing page.

| Clip | Scenes |
|---|---|
| `join` | landing: the meeting code is typed -> pre-join with the synthetic camera -> the call (davra layout) |
| `waiting` | a guest's waiting screen -> the host admits two people from the requests tray |
| `share` | the share button in the call -> a participant presenting |
| `admin` | admin console (`/lab/admin`, fake data): overview -> users -> policies -> audit log |

Files: `apps/web/public/landing/demo/<clip>-<lang>.mp4` (H.264, 960x540, 24 fps, no audio track, `+faststart`) and
`<clip>-<lang>.webp` posters, for `uz`, `ru` and `en` (the clips show interface text).

The page sets no `src` until a card is near the viewport (`preload="none"`), plays only while visible, never autoplays
for `prefers-reduced-motion`, and every clip has a pause button.

## Regenerate

The recording script (`apps/e2e/demo.videos.mjs`) was retired with the other non-core browser suites (only the call, guest, e2ee and admin suites remain in `apps/e2e`). It stays in git history: restore it from there (`git log --diff-filter=D -- apps/e2e/demo.videos.mjs`) when the clips must be re-recorded. The clip files and the lab build (`VITE_CALL_LAB=1 VITE_HOME_LAB=1 pnpm exec vite build --outDir dist-lab`) are unchanged.
