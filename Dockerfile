FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/extension/package.json packages/extension/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN bun install --frozen-lockfile
COPY packages/shared packages/shared
COPY packages/server packages/server
COPY packages/web packages/web
RUN bun --filter @tally/web build

FROM oven/bun:1
WORKDIR /app
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY packages/extension/package.json packages/extension/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN bun install --frozen-lockfile --production
COPY packages/shared packages/shared
COPY packages/server packages/server
COPY --from=build /app/packages/web/dist packages/web/dist
COPY packages/web/start.ts packages/web/
RUN mkdir -p /data && chown bun:bun /data
ENV PORT=3000 HOST=0.0.0.0
USER bun
VOLUME /data
EXPOSE 3000
CMD ["bun", "packages/web/start.ts"]
