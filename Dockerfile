FROM oven/bun:1.4.5 AS bun
FROM node:24-bookworm AS build
ENV CARGO_INCREMENTAL=0 CARGO_PROFILE_RELEASE_DEBUG=0
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git build-essential clang cmake pkg-config libssl-dev python3 protobuf-compiler libprotobuf-dev \
    && rm -rf /var/lib/apt/lists/*
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.95.0
ENV PATH="/root/.cargo/bin:${PATH}"
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /workspace
# Sibling Engine checkout, pinned like CI. Owner: Bruno Soares; update this
# SHA together with ENGINE_REV in .github/workflows/ci.yml when Engine main
# passes binding and runtime conformance tests.
ARG ENGINE_REV=697e4548665a339e514f44f3230d3e237daa2757
ARG ENGINE_REPO=https://github.com/vectora-company/engine.git
RUN git init engine && cd engine && git remote add origin "${ENGINE_REPO}" \
    && git fetch --depth 1 origin "${ENGINE_REV}" && git checkout --detach FETCH_HEAD
RUN npm --prefix engine/bindings/typescript install --ignore-scripts --no-audit --no-fund --package-lock=false \
    && npm --prefix engine/bindings/typescript run build
COPY . /workspace/vectora-bot
WORKDIR /workspace/vectora-bot
RUN bun install --frozen-lockfile --ignore-scripts && VECTORA_ENGINE_PATH=/workspace/engine bun run bot:package

FROM node:24-bookworm-slim
ENV NODE_ENV=production VECTORA_WEBHOOK_HOST=0.0.0.0 VECTORA_WEBHOOK_PORT=3000 VECTORA_BOT_DB_PATH=/data/vectora-bot.sqlite VECTORA_BOT_CONFIG_PATH=/data/vectora-bot.json
WORKDIR /app
COPY --from=build /workspace/vectora-bot/.vectora-build/vectora-bot/ /app/
# AWS deploy assets travel inside the immutable image; the EC2 bootstrap
# extracts them from the image it is about to run (deploy/aws/README.md).
COPY deploy/aws/deploy-instance.sh deploy/aws/docker-compose.aws.yml deploy/aws/Caddyfile /opt/vectora-bot/deploy-assets/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.VECTORA_WEBHOOK_PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "/app/bin/vectora-bot.js"]
