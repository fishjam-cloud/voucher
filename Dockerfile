# The Fishjam voucher page: built with Node and pnpm, then served as static files by Caddy.

# The build runs on the build machine's own platform, whatever the image's platform: its output
# is plain files, so an image for an amd64 VM builds natively, without emulation, on an arm64 Mac.
FROM --platform=$BUILDPLATFORM node:22.24.0-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS build
RUN npm install --global --no-fund --no-audit pnpm@10.29.2
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# The voucher server's origin, baked into the page: the build fails without it
ARG VITE_VOUCHER_SERVER
RUN pnpm build && node scripts/precompress.mjs dist

# Caddy 2.11 or newer: 2.10.2 answers precompressed files with 206 Partial Content (caddy#7250).
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
