# syntax=docker/dockerfile:1

# The build output is plain JavaScript, so it is built once on the native platform.
FROM --platform=$BUILDPLATFORM node:26-slim AS builder
WORKDIR /app

RUN npm install -g pnpm@12

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

# Only sharp has native code. This gets the files for the platform of the image, still natively.
ARG TARGETARCH
RUN rm -rf node_modules && pnpm install --prod --frozen-lockfile --os=linux --libc=glibc \
    --cpu="$(echo "$TARGETARCH" | sed 's/^amd64$/x64/')"

FROM node:26-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    BODY_SIZE_LIMIT=256M \
    DATABASE_PATH=/app/data/matryo.db

COPY --from=builder --chown=node:node /app/build ./build
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/scripts/backup.mjs /app/scripts/create-backup.mjs /app/scripts/reset-password.mjs ./scripts/

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir -p /app/data/uploads && chown -R node:node /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/auth/status').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "build"]
