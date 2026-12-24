# End-to-end encrypted meetings

**Every new meeting is end-to-end encrypted (E2EE)**, without a switch ([ADR 0009](adr/0009-automatic-e2ee.md)): video, audio, screen
share and in-call chat are encrypted in the participants' browsers with keys the server never sees. This page says what that
protects, what it does not, and how it works. There are three kinds of meeting:

| `meetings.e2ee` | `e2ee_auto` | Kind |
|---|---|---|
| true | true | **automatic**: every meeting made in the app since 2026-12-24 and every personal room; the link and the code both work |
| true | false | **link key**: made before that with the switch on; the key is in the link, the code alone is not enough |
| false | false | **plain**: made before that, or through the API with `e2ee: false`; shown as "Not encrypted" |

## Automatic meetings

1. The server says `e2ee: true, e2eeAuto: true` when a person joins. The browser makes a key pair and a sender key for this call and
   turns encryption on **before** connecting, exactly as in steps 4 to 4c below; there is no plaintext fallback.
2. **Announcements are not authenticated by a link key**, because there is none: the hello carries an empty tag. The server only
   relays public keys and sealed copies, so it can read nothing. A server that **deliberately swapped public keys** could sit in the
   middle; the only sign of that is the security code (4c), which would differ between people. Comparing it is the check.
3. **A newcomer gets the sender keys in use** as soon as the others see the announcement, so nobody's picture pauses when someone
   joins. A new sender key is made when someone **leaves** (they never get it). In a room with more than ten others, leaves are folded
   together for up to 30 seconds, and the new key is used once it was handed to everybody and they had time to fetch it. Until then
   newcomers get both, and no further key is started.
4. **History key.** Chat, polls, Q&A and the whiteboard are kept 24 hours sealed with a random key the people in the call share
   (`group-keys.ts`). Whoever is alone in the meeting makes one; everyone hands the newest three to each newcomer inside the sealed
   copies, the newest one seals, older ones still open. It lives in `sessionStorage` of the tab, so a reload reads the chat again. If
   everybody leaves and no tab is kept, what the server stored can no longer be opened by anyone.
5. A tab that holds a **link key** for a meeting keeps to it whatever the server says, so a link-key meeting cannot be turned into an
   automatic one for somebody who has the full link.

The relay answers `GET …/e2ee?since=<at>` with only what changed after an earlier answer, so many people joining at once stays cheap.

## How it works with a key in the link

1. **Key.** When the host creates an E2EE meeting, the browser makes a random 256-bit key (`crypto.getRandomValues`,
   32 bytes, base64url, 43 characters). The server is told only `e2ee: true`.
2. **Link.** The key travels in the fragment of the share link: `https://<host>/app?join=<code>#k=<key>`. Browsers never
   send the fragment to a server (not in the request line, not in `Referer`; the production web server also sets `Referrer-Policy:
   no-referrer`). The reverse proxy, the API, the media server and our logs therefore cannot see it.
3. **Keeping it.** As soon as the app loads, it moves the key into `sessionStorage` (per tab, gone when the tab closes)
   and replaces the history entry with the address without the fragment. A reload keeps working; a sign-in redirect keeps
   working (the key is stored before the browser leaves for Keycloak). Old-style links (`/j/<code>#k=...`) keep the key
   through the redirect to `/app`.
4. **Joining.** A participant with the key makes a key pair for this call session (ECDH P-256, the private half cannot be
   exported) and a random **sender key**, and turns encryption on with that sender key **before** connecting and before any
   track is published. LiveKit encrypts every audio and video frame in a worker through insertable streams (frame-level,
   SFrame-style) and every data-channel message (chat, reactions, raised hands), each sender with its own key. If any step
   fails, nothing connects: there is no plaintext fallback.
4b. **Key exchange (stage 2, decision 185).** Once connected, the browser announces its session (identity, public key,
   session id) with an authentication tag made from the link key, so the server, which relays it, cannot insert a key of its
   own. For every announced participant it seals its sender key with a key the two sessions share (ECDH, then HKDF bound to
   the meeting and both sessions; AES-GCM) and hands the sealed copies to the API, which stores ciphertext only and gives each
   person the copies addressed to them (`PUT/GET /v1/meetings/:code/e2ee`, guests `/v1/guest/e2ee`). When someone joins or
   leaves, everyone makes a new sender key (joins and leaves within one second are folded together) and seals it only for
   the people now present; the new key is used for sending two seconds later, when the others have it. A newcomer never gets
   a key made before they arrived, and someone who left gets none of the new ones.
4c. **Security code.** Behind the E2EE badge every participant sees the same code (three groups of four digits, a hash of
   everyone's identity and public key). Comparing it out loud shows whether someone sits in the middle; it changes when
   someone joins or leaves.
5. **No key, no call.** A participant who joins by code without the key sees a page that explains why and offers a field to
   paste the full link. No room is created, no connection is opened and no camera or microphone is requested until a valid
   key is present. A browser that cannot encrypt media gets a clear message instead of an unencrypted call.

### What the installed SDK supports (livekit-client 2.26.3, checked in `node_modules`)

- `BaseKeyProvider` with `sharedKey: false` (one keyring of 16 keys per participant identity; frames carry the slot index,
  so frames sent either side of a key change both open), `failureTolerance: -1` (a key stays valid while a sender's newest key
  is on its way); the worker `livekit-client/e2ee-worker`; `Room.setE2EEEnabled(true)`.
- Data-channel encryption is **on** with the `encryption` room option and **off** with the deprecated `e2ee` option
  (`dcEncryptionEnabled = !room.options.e2ee` in the SDK). We use `encryption`. A unit test builds a real `Room` with
  both options and asserts the difference, so an SDK change that breaks this is noticed.
- Each incoming data packet and data stream reports its `encryptionType`. Version 2.26.3 sends encrypted packets without
  that field, so the receiver sees `NONE` even for encrypted ones; `patches/livekit-client@2.26.3.patch` sets `GCM` on the
  sending side, as upstream `main` already does. Drop the patch with the next release (the e2e suite proves it either way).
- `Room` throws on a browser without insertable streams or `RTCRtpScriptTransform`; the call screen turns that into
  the "your browser does not support encrypted meetings" message.
- The worker is bundled by Vite from the installed package as a same-origin classic worker (`/assets/livekit-client.e2ee.worker-*.js`), which the
  existing CSP (`worker-src 'self' blob:`) already allows. No CSP change was needed.

## Rules the product enforces

- E2EE is fixed at creation and **cannot be changed**. The UI has no switch for a running meeting and the API answers `PATCH
  /v1/meetings/:code` with `e2ee` in the body with **409** (audited as `meeting.e2ee.change.denied`).
- **No server-side recording.** The server recorder was removed for every meeting (the old endpoints answer 410); recording
  happens in the recorder's own browser after decryption, with the consent badge shown to everyone, and the file stays on
  that device.
- **File sharing is refused** (409 on upload, and the attach button is replaced by an explanation): files pass through the
  server and are encrypted there with a server key, which would contradict the promise.
- The meeting key never goes into a request. The browser API client checks every request (URL, headers, string body)
  against the keys the tab holds and against the `k=<key>` shape, and throws before sending; the API rejects unknown
  fields on meeting creation (400), so a client that ever sent a key by mistake fails loudly instead of the server
  silently dropping it.
- A visible **E2EE badge** with a polite `aria-live` announcement shows when encryption is confirmed active on this
  browser. A meeting without E2EE shows a muted **Not encrypted** marker instead, so the plain state is visible rather than
  just a missing badge.
- **The tab, not the server, decides that a call is encrypted** (decision 142). A tab that holds a key for the meeting code
  encrypts even if the server's join answer says `e2ee: false`, and shows a red badge plus a notice that the server and the
  link disagree (E2EE cannot be switched off after creation, so the server is wrong or hostile). Creating a
  meeting fails, and the plain meeting the server made is cancelled, if the server answers without `e2ee: true`.
- **Plaintext data is dropped in an encrypted meeting.** Chat, signals, polls and Q&A, whiteboard and recording-state
  messages that did not arrive encrypted are ignored before they are decoded (`apps/web/src/e2ee/inbound.ts`), so the media
  server cannot inject messages of its own. Who sent a message (identity, role) is still asserted by the server.
- **Stored chat history is sealed per sender.** The 24-hour history for reloads is AES-GCM ciphertext whose authenticated data include the meeting id, message id, sender identity, kind and recipient, so the server cannot re-attribute a stored item to another sender (it then fails to open). Items written before this change do not open; they are at most 24 hours old.
- **Polls are sealed, counted by the API.** The poll definition is encrypted in the browser with the chat-history key (the poll id and its creator are bound in); the API stores it as opaque text and counts ballots by option number only. The option count and the single/multiple and anonymous flags are visible to the server.

## Threat model (what you get, what you do not)

**Protected against**
- The DavraBox server, the reverse proxy, the database and its backups, the media server (SFU/TURN), a hosting provider and an
  organisation administrator: none of them can decrypt media or chat, because none of them has the key.
- A passive network attacker (already blocked by TLS; E2EE adds a layer if TLS is terminated or inspected).
- A participant who is removed from the meeting and did not copy the key cannot rejoin (the server bans them); see the
  limits below for one who did.

**Not protected against / honest limits**
- **Automatic meetings: the relay is trusted not to swap keys**, unless people compare the security code (see above).
- **The link is the trust root (link-key meetings).** Anyone who has the full link has the key. If the link leaks (chat, mail archive,
  browser history sync, a screenshot of the address bar, a calendar invite), the meeting is readable by whoever can also
  join it. Joining still passes the server's checks (organisation membership, passcode, lock, waiting room), which is a
  second barrier but not a cryptographic one. Treat the link like a password and send it over a channel you trust.
- **Key change when members change, but the link stays a key.** Since stage 2 the media keys change whenever someone joins
  or leaves, so a person who left cannot open what is sent afterwards, even with recorded traffic, and a newcomer cannot
  open what was sent before. The link key still authenticates announcements: someone who keeps the link and can also get
  between the participants (for example by controlling the server) could announce a key of their own. The security code
  is how people notice that. There is no forward secrecy within one membership (one sender key per person until the next
  join or leave) and no post-compromise security against a participant who is still in the call. MLS and an independent
  review are stage 3.
- **Identities come from the server.** The key proves "has the link", not "is Alice": names and roles come from SSO through
  the server; the security code covers the public keys and identities, not the names shown.
- **Chat history and polls stay on the link key.** The 24-hour history and sealed poll definitions are encrypted with a key
  derived from the link (late joiners must be able to read them); someone who left and keeps the link could open them if
  the server handed them out, which it does only to members and admitted guests who are not removed.
- **Metadata is visible to the server:** who joined which meeting and when, how long, from which IP, the meeting title,
  passcode hash, waiting-room events, room metadata, track counts and sizes, bitrate and the approximate size and timing
  of chat messages. Meeting titles are not encrypted.
- **A malicious or compromised web server could serve a modified web app** that steals the key (the usual limit of
  browser-based E2EE). The desktop and Android apps load the same hosted client. Signed desktop builds reduce but do not
  remove this.
- **Key at rest on the endpoint:** the key lives in `sessionStorage` while the tab is open and in the address bar until
  the app replaces it; browser extensions, a compromised endpoint or screen sharing of the browser window can expose it.
- **Wrong key.** A participant with a wrong or outdated link is not blocked by the server. Their announcement does not
  verify with the others' key, so nobody hands them a sender key; the others see the message ("some participants' video and
  audio could not be decrypted") instead of unexplained tiles. Right after someone joins or leaves, video can pause for
  about two seconds while the new keys arrive; that is not reported as a wrong key.
- **No transcripts, recording, or server-side features** (recording, file sharing, anything that needs plaintext) in an
  E2EE meeting.
- **Screen sharing** is encrypted like camera video. Shared **audio** is part of the screen-share track.
- The audio and video that a participant *publishes* before encryption is enabled does not exist: encryption is on before
  the first track is published. A participant who opens the meeting in two tabs needs the key in each tab.

## Background blur

Background blur (MediaPipe) processes the camera track before it reaches the encoder, and E2EE encrypts the encoded
frames afterwards, so they do not interfere by design. This is verified by the real-browser script `apps/e2e/e2ee.e2e.mjs`
(host enables blur in an E2EE meeting; a second browser must still receive live video and see a measurably softer
picture). Unit tests cannot prove it: it needs real WebRTC, which only the integrator's stack run provides.

## Verification map

| Claim | Where it is checked |
|---|---|
| key format, parsing, link building, no key in the query, sessionStorage only | `apps/web/src/e2ee/keys.test.ts` |
| SDK options: `encryption` (data channel on), a key per participant, own first key installed before connecting, fail on invalid key, unsupported browser throws | `apps/web/src/e2ee/provider.test.ts` (real livekit-client, fake worker) |
| hello authenticated by the link key (swapped public key, other link, other identity refused); sealed key opens only for its session; security code order-independent and sensitive to a substituted key | `apps/web/src/e2ee/sender-crypto.test.ts` (real WebCrypto) |
| three browsers through an in-memory relay: keys exchanged, re-key on join and on leave, newcomer gets no older key, leaver gets no newer key, rejoin works, wrong link reported, old copy never replaces a newer key | `apps/web/src/e2ee/sender-keys.test.ts` |
| automatic meetings: keys exchanged without a link key, a newcomer gets the key in use, a leaver none of the new ones, history keys agree and reach a third person, retry, incremental reads, no downgrade of a link-key meeting | `apps/web/src/e2ee/sender-keys.test.ts`, `group-keys.test.ts`, `apps/web/src/Call.e2ee.test.tsx` |
| relay: writer is always the caller, recipient-only reads, input limits, members who never entered / removed / other organization refused, RLS, ended meeting, rate limit, 24 h purge | `apps/api/test/e2ee-relay.test.ts` |
| key never in any request; guard refuses a key in URL/header/body | `apps/web/src/e2ee/guard.test.ts` |
| gate without key, no `Room` built, order install-key / enable / connect / publish, fail closed, badge, no console leak, key in the tab wins over `e2ee: false`, plain marker | `apps/web/src/Call.e2ee.test.tsx` |
| plaintext data and streams dropped in an E2EE meeting, kept in a plain one | `apps/web/src/e2ee/inbound.test.ts`; end to end by the poll, vote and whiteboard checks of `apps/e2e/e2ee.e2e.mjs` |
| create dialog without a switch, a plain answer cancelled, copy link with key, paste link into join field | `apps/web/src/e2ee/home.e2ee.test.tsx` |
| automatic by default over HTTP and for personal rooms; `e2ee` persisted, returned on create/list/join, 409 on change, strict body, 409 file upload and recording | `apps/api/test/e2ee.test.ts` |
| real browsers: pixel check of decrypted video, a third person by code alone, chat back after a reload, no message text or link key on the wire, blur; a link-key meeting with its gate, a plain one; stage 2: the same security code for three people, a new common code and live video after one leaves | `apps/e2e/e2ee.e2e.mjs` (real stack, Chromium; `.github/workflows/e2e.yml` on every pull request, nightly and after each merge to main) |
