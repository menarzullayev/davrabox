# syntax=docker/dockerfile:1
# Node 26.13.1 or newer is required (CVE-2026-111497, Brotli decoder out-of-bounds write); the distroless image ships the same patched build on Debian 13.
FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
RUN npm install -g pnpm@12.23.0 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/help-content/package.json packages/help-content/
RUN pnpm install --frozen-lockfile --filter @davrabox/api...
# The FAQ the help assistant answers from (shared with the web /help page).
COPY packages/help-content packages/help-content
COPY apps/api apps/api
RUN pnpm --filter @davrabox/api build \
 && pnpm --filter @davrabox/api deploy --prod --legacy /out

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/migrations ./migrations
COPY --from=build /repo/apps/api/package.json ./package.json
ENV NODE_ENV=production API_PORT=3000
LABEL org.opencontainers.image.source="https://github.com/menarzullayev/davrabox"
EXPOSE 3000
USER 65532:65532
CMD ["dist/main.js"]
