# syntax=docker/dockerfile:1

# ---------- Build: the same production server that the desktop app ships ----------
FROM node:22-bookworm AS build
# The desktop build replaces this path in its output, so it has to be a distinctive one.
WORKDIR /azulejo-build
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
# Electron's own download isn't needed: only the server is built here.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
RUN node scripts/desktop-build.mjs

# ---------- Tests: `./run.sh test` runs the unit tests in this stage ----------
FROM build AS test
ENV NODE_ENV=test
# Some tests check what happens without permission, which root always has.
RUN mkdir -p node_modules/.vite node_modules/.vitest && chown node:node . node_modules/.vite node_modules/.vitest
USER node
CMD ["npm", "test"]

# ---------- Runtime: Ubuntu 24.04, because the AI engine is built for it ----------
FROM ubuntu:24.04 AS runtime
# libegl1 is what NVIDIA's Vulkan driver loads without a screen. No other Vulkan
# driver is installed, so the engine can only ever see the NVIDIA card or the CPU.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl libegl1 libgomp1 libstdc++6 libvulkan1 libx11-6 libxext6 python3 util-linux \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /azulejo-build/desktop/.stage/server /app/server
COPY --from=build /azulejo-build/desktop/.stage/engine /app/engine
COPY --from=build /azulejo-build/desktop/.stage/azulejo /app/azulejo
COPY --from=build /azulejo-build/desktop/.stage/training /app/training
COPY --from=build /azulejo-build/desktop/.stage/THIRD_PARTY_NOTICES.txt /app/
COPY --chmod=755 docker/ /app/docker/
ARG SOURCE_FINGERPRINT=unknown
LABEL studio.azulejo.source=$SOURCE_FINGERPRINT
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=4321 AZULEJO_TRAINING_SCRIPTS=/app/training \
    AZULEJO_DATA_DIR=/data AZULEJO_ENGINE_DIR=/app/engine AZULEJO_RESOURCES_DIR=/app \
    HOME=/cache/home XDG_CACHE_HOME=/cache
USER 1000:1000
WORKDIR /app/server
EXPOSE 4321
HEALTHCHECK --interval=10s --timeout=8s --start-period=60s --retries=3 CMD ["/app/docker/healthcheck.sh"]
ENTRYPOINT ["/app/docker/entrypoint.sh"]
