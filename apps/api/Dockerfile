FROM docker.io/oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/protocol/package.json ./packages/protocol/
RUN bun install --frozen-lockfile --production --filter @angel/api
COPY packages/protocol/src ./packages/protocol/src
COPY apps/api/src ./apps/api/src
WORKDIR /app/apps/api
ENV TURSO_DATABASE_URL=file:/data/angel.db
ENV RECORDING_DIR=/data/.recordings
EXPOSE 3001
CMD ["sh", "-c", "install -d -m 700 -o bun -g bun /data && exec setpriv --reuid=bun --regid=bun --clear-groups bun src/index.ts"]
