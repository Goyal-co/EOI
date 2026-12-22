# syntax=docker/dockerfile:1.7
# Production image for VM / ECS. Build from the EOI_CP repo root:
#   docker build -t goyal-eoi-web .
#   docker run --env-file .env.production -p 3000:3000 goyal-eoi-web
#
# Runtime env (DATABASE_URL, REDIS_URL, S3_*, APP_URL, NEXTAUTH_URL, …)
# is injected at run time. Do not COPY .env.production into the image.

ARG NODE_VERSION=20

FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl

# --- install (lockfile layer; busts only when manifests change) ---
FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/ecosystem-contracts/package.json packages/ecosystem-contracts/package.json
COPY packages/email/package.json packages/email/package.json
COPY packages/integration-hub/package.json packages/integration-hub/package.json
COPY packages/integrations/package.json packages/integrations/package.json
COPY packages/types/package.json packages/types/package.json
COPY packages/ui/package.json packages/ui/package.json
# postinstall runs prisma generate; schema is not in this layer yet.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund --prefer-offline

# --- build Next standalone (linux-musl Prisma engine) ---
FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=4096
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json /app/package-lock.json ./
COPY . .
# generate uses a placeholder URL; it does not connect to RDS.
RUN --mount=type=cache,target=/app/apps/web/.next/cache \
    npm run db:generate \
    && npm run build --workspace=@goyal/web \
    && test -f apps/web/.next/standalone/apps/web/server.js

# Prisma CLI bundle (full dependency tree for migrate deploy at boot).
# Keep this off the Next standalone node_modules so runtime modules stay intact.
FROM base AS prisma-boot
WORKDIR /prisma-cli
RUN --mount=type=cache,target=/root/.npm \
    npm install prisma@6.19.3 @prisma/client@6.19.3 bcryptjs@2.4.3 --ignore-scripts --no-audit --no-fund --prefer-offline

# --- runtime: traced server only ---
FROM base AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NODE_PATH=/opt/prisma-cli/node_modules
RUN apk add --no-cache tini wget ca-certificates \
    && addgroup -S nodejs \
    && adduser -S nextjs -G nodejs
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public
COPY --chown=nextjs:nodejs scripts/docker-start.cjs ./docker-start.cjs
COPY --chown=nextjs:nodejs scripts/docker-bootstrap.cjs ./docker-bootstrap.cjs
COPY certs/ap-south-1-bundle.pem /ap-south-1-bundle.pem
COPY --from=prisma-boot --chown=nextjs:nodejs /prisma-cli /opt/prisma-cli
COPY --from=builder --chown=nextjs:nodejs /app/packages/db/prisma ./packages/db/prisma
COPY --from=builder --chown=nextjs:nodejs /app/packages/db/scripts/prisma-env.cjs ./packages/db/scripts/prisma-env.cjs
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=prisma-boot --chown=nextjs:nodejs /prisma-cli/node_modules/bcryptjs ./node_modules/bcryptjs
RUN chmod 644 /ap-south-1-bundle.pem \
    && chmod -R a+rX /opt/prisma-cli /app/node_modules/@prisma /app/node_modules/.prisma /app/node_modules/bcryptjs /app/packages/db \
    && test -f /app/node_modules/.prisma/client/libquery_engine-linux-musl-openssl-3.0.x.so.node
USER nextjs
EXPOSE 3000
STOPSIGNAL SIGTERM
# Liveness only. Full /health still checks DB, S3, Redis.
# migrate deploy against RDS can take a while on cold start.
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
    CMD wget -qO- "http://127.0.0.1:3000/health?live=1" || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "docker-start.cjs"]
