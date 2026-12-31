FROM oven/bun:1.5.0-slim AS build
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY packages/core/package.json packages/core/
COPY packages/data/package.json packages/data/
COPY packages/api/package.json packages/api/
COPY packages/ui/package.json packages/ui/
COPY apps/server/package.json apps/server/
RUN bun install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN bun run build

FROM oven/bun:1.5.0-slim
WORKDIR /app
ENV NODE_ENV=production PIGGYBENKI_DATA=/data PORT=8080
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/packages/ui/dist packages/ui/dist
COPY packages/data/migrations packages/data/migrations
RUN mkdir /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["bun", "-e", "const r = await fetch(`http://localhost:${process.env.PORT}/health`); process.exit(r.ok ? 0 : 1)"]
CMD ["bun", "apps/server/dist/server.js"]
