# SamMeet

Security-first corporate video conferencing platform (web, desktop, Android). Public site: sammeet.uz (formerly DavraBox).

**Status (2026-12-21):** staging only, no real users yet. Launch is planned for 2028-2029. The Docker Compose bundle in `deploy/prod` is the only supported deployment.
Current status: `docs/STATUS.md`. Decisions: `docs/adr/`.
All rights reserved. See `docs/GOAL.md` for scope and rules.

## Run the dev stack (Windows + Docker Desktop)
1. `cp deploy/compose/dev.env.example deploy/compose/dev.env` and fill in values (git-ignored).
2. `cd deploy/compose && docker compose --env-file dev.env up -d`
3. After the first Keycloak start: `. scripts/devenv.sh && KEYCLOAK_URL=http://$LAN_IP:8180/auth node scripts/keycloak-onboarding.mjs` (sign-in settings; two-step sign-in is optional and asked only of people who turned it on; idempotent).
3b. `. scripts/devenv.sh` (exports API/test variables), then `pnpm install`, `pnpm --filter @davrabox/api migrate`
4. API: `API_PORT=3000 pnpm --filter @davrabox/api start`; web: `pnpm --filter @davrabox/web dev`
5. Open `https://localhost:8443` (accept the local certificate).
6. Tests: `pnpm --filter @davrabox/api test`, `pnpm --filter @davrabox/web test`, `pnpm --filter @davrabox/e2e test` (core browser suites: call, guest, E2EE, admin; CI runs them nightly).

## Staging flow
A green CI run on `main` publishes `ghcr.io/menarzullayev/davrabox-{api,web}:sha-<commit>` (multi-arch, plus `:main`). Nothing is
committed back to `main` (it is protected). The compose deployment picks a tag through `DAVRA_TAG` in `deploy/prod/.env`. The Helm
chart, Terraform and ArgoCD files are frozen and not production-ready (`docs/adr/0001-compose-is-the-deployment.md`).
