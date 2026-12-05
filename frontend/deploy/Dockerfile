FROM node:22-alpine AS base
RUN corepack enable

FROM base AS builder
ARG APP=web
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api/package.json packages/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @zomeli/${APP} build

FROM node:22-alpine AS runner
ARG APP=web
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=builder /app/apps/${APP}/.next/standalone ./
COPY --from=builder /app/apps/${APP}/.next/static ./apps/${APP}/.next/static
EXPOSE 3100 3101
CMD ["sh", "-c", "node apps/${APP}/server.js"]
