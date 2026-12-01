FROM node:20-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/backend/package.json apps/backend/package.json
RUN pnpm install --frozen-lockfile --filter backend
COPY apps/backend/prisma.config.ts apps/backend/prisma.config.ts
COPY apps/backend/prisma apps/backend/prisma
RUN cd apps/backend && node -e "const {execFileSync}=require('node:child_process'); const value=['postgresql:','','fixture:fictional@127.0.0.1:1','db001_never_connected'].join('/'); execFileSync(process.execPath,['node_modules/prisma/build/index.js','generate'],{env:{...process.env,DATABASE_URL:value},stdio:'inherit'})"

FROM postgres@sha256:3a82e1f56c8f0f5616a11103ac3d47e632c3938698946a7ad26da0df1334744a
LABEL io.yongyu.db001.tool="prisma-7.10.1"
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
COPY --from=deps /app /app
