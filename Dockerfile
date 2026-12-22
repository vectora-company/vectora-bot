FROM oven/bun:1.4.5 AS bun
FROM node:24-bookworm AS build
ARG ENGINE_REV=820702027886aa7f0a3e5d395ba511c17ac54f24
ENV CARGO_INCREMENTAL=0 CARGO_PROFILE_RELEASE_DEBUG=0
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git build-essential clang cmake pkg-config libssl-dev protobuf-compiler python3 \
    && rm -rf /var/lib/apt/lists/*
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.95.0
ENV PATH="/root/.cargo/bin:${PATH}"
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN npm install -g pnpm@11.5.0
WORKDIR /workspace
RUN git init engine && cd engine && git remote add origin https://github.com/vectora-company/engine.git \
    && git fetch --depth 1 origin "${ENGINE_REV}" && git checkout --detach FETCH_HEAD
RUN pnpm --dir engine/bindings/typescript install --frozen-lockfile \
    && pnpm --dir engine/bindings/typescript run build
COPY . /workspace/vectora-bot
WORKDIR /workspace/vectora-bot
RUN bun install --frozen-lockfile --ignore-scripts && bun run bot:package

FROM node:24-bookworm-slim
ENV NODE_ENV=production VECTORA_WEBHOOK_HOST=0.0.0.0 VECTORA_WEBHOOK_PORT=3000 VECTORA_BOT_DB_PATH=/data/vectora-bot.sqlite
WORKDIR /app
COPY --from=build /workspace/vectora-bot/.vectora-build/vectora-bot/ /app/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
VOLUME ["/data"]
ENTRYPOINT ["node", "/app/bin/vectora-bot.js"]
