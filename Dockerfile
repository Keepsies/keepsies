# Acorndrop: a released Lattice node, restic, Hearth, and the program in src/ that
# runs them. Dependabot proposes each new release.
#   docker build .               any processor
#   docker build --target gpu .  with the NVIDIA miner, amd64 only
ARG TARGETARCH
FROM restic/restic:0.20.0 AS restic
FROM restic/rest-server:0.15.0 AS rest-server
FROM node:22-bookworm-slim AS hearth
RUN npm install --global --omit=dev @hearthnet/hearth@4.0.2

# Connects boxes to each other from behind their routers.
FROM scratch AS dumbpipe-amd64
ADD --checksum=sha256:579cca9f0a52fe5ffff4e5872afa70c5d7c35f9400e271d5fdfc2f2eb0799d46 https://github.com/n0-computer/dumbpipe/releases/download/v0.40.4/dumbpipe-v0.40.4-linux-x86_64.tar.gz /dumbpipe.tar.gz
FROM scratch AS dumbpipe-arm64
ADD --checksum=sha256:71da64f13fec9f429626ea42df36d91fbed3b3b8e8dedd4038f41661d0eed9d7 https://github.com/n0-computer/dumbpipe/releases/download/v0.40.4/dumbpipe-v0.40.4-linux-aarch64.tar.gz /dumbpipe.tar.gz
FROM dumbpipe-${TARGETARCH} AS dumbpipe-archive
FROM node:22-bookworm-slim AS dumbpipe
COPY --from=dumbpipe-archive /dumbpipe.tar.gz /tmp/
RUN mkdir /tmp/d && tar -xzf /tmp/dumbpipe.tar.gz -C /tmp/d && install -m 755 "$(find /tmp/d -type f -name dumbpipe)" /dumbpipe

# Gives a box behind a router an address for the public files it serves.
FROM scratch AS cloudflared-amd64
ADD --checksum=sha256:1f99fb518b83dec2ba8d870a7cc991d82a77e6196295a3d2754ba17ab9f91872 --chmod=755 https://github.com/cloudflare/cloudflared/releases/download/2026.10.7/cloudflared-linux-amd64 /cloudflared
FROM scratch AS cloudflared-arm64
ADD --checksum=sha256:3df43aedc9ff291d1735b5cb576cb97e0b157488796db2e32b28aecabb445775 --chmod=755 https://github.com/cloudflare/cloudflared/releases/download/2026.10.7/cloudflared-linux-arm64 /cloudflared
FROM cloudflared-${TARGETARCH} AS cloudflared

FROM ghcr.io/0xlattice/lattice-node:7.2.1 AS node

FROM scratch AS parts
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
COPY --from=rest-server /usr/bin/rest-server /usr/local/bin/rest-server
COPY --from=dumbpipe /dumbpipe /usr/local/bin/dumbpipe
COPY --from=cloudflared /cloudflared /usr/local/bin/cloudflared
COPY --from=hearth /usr/local/bin/node /usr/local/bin/node
COPY --from=hearth /usr/local/lib/node_modules/@hearthnet /usr/local/lib/node_modules/@hearthnet
ADD https://github.com/acorndrop/acorndrop-dashboard.git#4c633f4c942422b511875f8b69b8d314e2d39c4e /usr/share/acorndrop-dashboard
COPY src /usr/local/lib/acorndrop

FROM ghcr.io/0xlattice/lattice-miner-gpu:main@sha256:7c9446c8d2f64c2613c2dffc67204ff11743d1757e29a712636e72bbfc7f7c18 AS gpu
RUN useradd --uid 1000 --create-home lattice
COPY --from=node /usr/local/bin/lattice /usr/local/bin/lattice-node /usr/local/bin/
COPY --from=parts / /
RUN ln -sf ../lib/node_modules/@hearthnet/hearth/bin/hearth.mjs /usr/local/bin/hearth
# Root reads the apps' files, whoever owns them. The node, the miner, Hearth and
# the storage kept for others run as this user instead.
ENV RUN_AS=1000:1000 MALLOC_ARENA_MAX=2 BOX_MINER=lattice-miner
VOLUME /data
EXPOSE 8087 8088 8089 4001 4002 4002/udp
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:8088/api/hello >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/node", "--no-warnings", "/usr/local/lib/acorndrop/main.mjs"]
CMD []

FROM node
USER root
# Hearth looks for its own processes with ps.
RUN apt-get update && apt-get install -y --no-install-recommends procps && rm -rf /var/lib/apt/lists/*
COPY --from=parts / /
RUN ln -sf ../lib/node_modules/@hearthnet/hearth/bin/hearth.mjs /usr/local/bin/hearth && mkdir -p /data
WORKDIR /data
ENV RUN_AS=1000:1000 MALLOC_ARENA_MAX=2
VOLUME /data
EXPOSE 8087 8088 8089 4001 4002 4002/udp
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:8088/api/hello >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/node", "--no-warnings", "/usr/local/lib/acorndrop/main.mjs"]
CMD []
