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

# ── builder stage: generate the Prisma client ────────────────────────────────
# The app runs its TypeScript source through tsx at runtime (see package.json
# "start"), so there is no tsc compile step here — only the Prisma client needs
# generating ahead of time.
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

# ── runner stage: run the TypeScript source via tsx ──────────────────────────
FROM node:20-alpine AS runner
# WORKDIR is apps/backend so `node --import tsx` resolves tsx from
# apps/backend/node_modules (a pnpm symlink into the root .pnpm store, which is
# why both node_modules trees are copied). The app's relative imports, e.g.
# ../../../generated/prisma from src/shared/db/, resolve against this layout.
WORKDIR /app/apps/backend
ENV NODE_ENV=production

COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/apps/backend/node_modules /app/apps/backend/node_modules
COPY --from=builder /app/apps/backend/src /app/apps/backend/src
COPY --from=builder /app/apps/backend/generated /app/apps/backend/generated
COPY --from=builder /app/apps/backend/package.json /app/apps/backend/package.json
COPY --from=builder /app/apps/backend/tsconfig.json /app/apps/backend/tsconfig.json
COPY --from=builder /app/tsconfig.base.json /app/tsconfig.base.json

EXPOSE 3000
CMD ["node", "--import", "tsx", "src/server.ts"]
