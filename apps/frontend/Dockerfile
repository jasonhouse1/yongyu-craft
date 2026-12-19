# Build context: monorepo root (repo root must be Docker build context)
FROM node:20-alpine AS base
RUN npm install -g pnpm@10.34.9

# ── deps stage: install workspace dependencies ──────────────────────────────
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/frontend/package.json ./apps/frontend/
RUN pnpm install --frozen-lockfile --filter frontend

# ── builder stage: next build ────────────────────────────────────────────────
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/frontend/node_modules ./apps/frontend/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY apps/frontend/ ./apps/frontend/
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN pnpm --filter frontend build

# ── runner stage ─────────────────────────────────────────────────────────────
FROM builder AS media-test
WORKDIR /app/apps/frontend
CMD ["node", "--conditions=react-server", "--import", "tsx", "--test", "tests/media.test.ts", "tests/media-access.test.ts"]

FROM node:20-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Run next start from the frontend package directory
WORKDIR /app/apps/frontend
COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/apps/frontend/node_modules ./node_modules
COPY --from=builder /app/apps/frontend/.next ./.next
# 逐檔允許。核准素材只由受控 /media 路由提供。
COPY --from=builder /app/apps/frontend/public/robots.txt ./public/robots.txt
COPY --from=builder /app/apps/frontend/package.json ./package.json
COPY --from=builder /app/apps/frontend/next.config.ts ./next.config.ts
COPY --from=builder /app/apps/frontend/messages ./messages
COPY --from=builder /app/apps/frontend/lib/server/media/decoder.mjs ./lib/server/media/decoder.mjs

EXPOSE 3000
# Ensure the media upload directory exists inside the mounted Volume before starting.
# The storage adapter never creates it; a freshly mounted Volume has no media/ subdir,
# so uploads would fail with 503 until the directory exists. mkdir -p is idempotent.
CMD ["sh", "-c", "mkdir -p \"${MEDIA_STORAGE_DIR:-/data/media}\" && exec node_modules/.bin/next start"]
