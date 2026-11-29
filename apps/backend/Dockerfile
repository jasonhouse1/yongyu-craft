# Build context: monorepo root (repo root must be Docker build context)
FROM node:20-alpine AS base
RUN npm install -g pnpm@10

# ── deps stage: install workspace dependencies ──────────────────────────────
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY tsconfig.base.json ./
COPY apps/backend/package.json ./apps/backend/
RUN pnpm install --frozen-lockfile --filter backend

# ── builder stage: generate Prisma client + compile TypeScript ───────────────
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/backend/node_modules ./apps/backend/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY tsconfig.base.json ./
COPY apps/backend/ ./apps/backend/
# prisma generate loads prisma.config.ts, which resolves DATABASE_URL via env().
# It never connects during generate, so a placeholder is enough here — this
# mirrors the CI "Generate Prisma client" step and only applies to this RUN.
RUN DATABASE_URL="postgresql://ci:ci@localhost:5432/ci" pnpm --filter backend db:generate
RUN pnpm --filter backend build

# ── runner stage: minimal production image ───────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Preserve apps/backend/ directory structure so compiled JS relative imports
# (e.g. ../../../generated/prisma from dist/shared/db/) resolve correctly.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=builder /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=builder /app/apps/backend/tsconfig.json ./apps/backend/tsconfig.json
COPY --from=builder /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=builder /app/apps/backend/src ./apps/backend/src
COPY --from=builder /app/apps/backend/generated ./apps/backend/generated

EXPOSE 3000
# The package is "type": "module" but sources use extensionless relative imports
# (valid for tsc "bundler" resolution, not for Node ESM), so tsc's dist/ output
# crashes with ERR_MODULE_NOT_FOUND. Run the sources through tsx instead.
WORKDIR /app/apps/backend
CMD ["node_modules/.bin/tsx", "src/server.ts"]
