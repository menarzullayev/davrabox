# syntax=docker/dockerfile:1
FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build
RUN npm install -g pnpm@12.23.0 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/design-tokens/package.json packages/design-tokens/
COPY packages/help-content/package.json packages/help-content/
RUN pnpm install --frozen-lockfile --filter @davrabox/web...
COPY packages/design-tokens packages/design-tokens
COPY packages/help-content packages/help-content
COPY apps/web apps/web
ARG ANDROID_SHA256_CERT_FINGERPRINT=""
ENV ANDROID_SHA256_CERT_FINGERPRINT=$ANDROID_SHA256_CERT_FINGERPRINT
# Public origin for absolute URLs in index.html (og:image); empty keeps them relative.
ARG VITE_PUBLIC_URL=""
ENV VITE_PUBLIC_URL=$VITE_PUBLIC_URL
RUN pnpm --filter @davrabox/design-tokens build && pnpm --filter @davrabox/web build

FROM nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
COPY --chmod=755 apps/web/docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
LABEL org.opencontainers.image.source="https://github.com/menarzullayev/davrabox"
EXPOSE 8080
USER 101
