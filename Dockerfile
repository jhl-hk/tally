FROM oven/bun:1
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/extension/package.json packages/extension/
COPY packages/server/package.json packages/server/
RUN bun install --frozen-lockfile --production
COPY packages/shared packages/shared
COPY packages/server packages/server
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 3000
CMD ["bun", "packages/server/src/main.ts"]
