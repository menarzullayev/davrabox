# 0009. Every new meeting is end-to-end encrypted, without a key in the link

Status: Accepted, 2026-12-24. Changes how stage 2 of [ADR 0003](0003-e2ee-in-stages.md) starts; stage 3 (MLS, independent review) stays open.

## Context
Encryption was a switch in the new-meeting form. Its key lived in the link, so a person who typed the code, or opened the meeting
on another device, could not enter. The owner asked for encryption that is always on, with nothing to switch and with the code
working as well as the link.

## Decision
1. Every meeting made in the app, and every personal room, is encrypted. There is no switch and no personal or organisation setting.
2. The browsers exchange the keys themselves through the existing relay. Nobody has to hold a key, so the link and the code are equal.
3. What the server keeps for 24 hours is sealed with a random history key that the people in the call hand to each newcomer.
4. A newcomer gets the sender keys in use at once; only a leave makes new ones. Big rooms fold several leaves together.
5. Meetings made before keep working as they were: with the key in the link, or plain. The API still makes a plain meeting when asked.

## Consequences
- The server cannot read what it relays or stores. It could, if it deliberately substituted public keys, sit between people;
  that shows in the security code and nowhere else. With a key in the link it could not. The texts say so.
- Files cannot be sent in new meetings: they pass through the server, which scans them. Sealing them in the browser is possible
  later, without the antivirus check.
- A browser that cannot encrypt media cannot join; it says which browsers can.
- If everybody leaves and nobody's tab is kept, the chat kept on the server can no longer be opened.
