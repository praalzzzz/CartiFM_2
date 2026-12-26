# syntax=docker/dockerfile:1
#
# Single-process deployment: Node 22 serves the API, the built SPA, artwork and the
# audio proxy from one origin, so cookies, WebSockets and media all stay same-origin.

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/mobile/package.json apps/mobile/package.json
# Only the server + web workspaces are needed for a deployment image.
RUN npm ci --ignore-scripts --no-audit --no-fund --workspace @cartifm/api --workspace @cartifm/web --include-workspace-root
COPY . .
RUN node scripts/generate-era-art.mjs && node scripts/generate-icons.mjs && npm run build -w @cartifm/web && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    DB_PATH=/data/cartifm.db \
    UPLOAD_DIR=/data/uploads
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && \
    rm -rf /var/lib/apt/lists/* && \
    useradd --system --uid 10001 --create-home cartifm
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/data ./data
COPY --from=build /app/scripts ./scripts
RUN mkdir -p /data/uploads && chown -R cartifm:cartifm /data /app
USER cartifm
EXPOSE 4000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4000/api/health || exit 1
CMD ["node", "--experimental-sqlite", "apps/api/src/index.ts"]
