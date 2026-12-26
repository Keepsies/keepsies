# Keepsies: a released Lattice node, restic, Hearth, and the program in src/ that
# runs them. Dependabot proposes each new release.
#   docker build .               any processor
#   docker build --target gpu .  with the NVIDIA miner, amd64 only
FROM restic/restic:0.20.0 AS restic
FROM restic/rest-server:0.15.0 AS rest-server
FROM node:26-bookworm-slim AS hearth
RUN npm install --global --omit=dev @hearthnet/hearth@4.0.2

FROM ghcr.io/0xlattice/lattice-node:7.1.1 AS node

FROM scratch AS parts
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
COPY --from=rest-server /usr/bin/rest-server /usr/local/bin/rest-server
COPY --from=hearth /usr/local/bin/node /usr/local/bin/node
COPY --from=hearth /usr/local/lib/node_modules/@hearthnet /usr/local/lib/node_modules/@hearthnet
ADD https://github.com/keepsies/keepsies-dashboard.git#82def4627a75b1a5d7a23ee5be46ac35cbbde004 /usr/share/keepsies-dashboard
COPY src /usr/local/lib/keepsies

FROM ghcr.io/0xlattice/lattice-miner-gpu:main@sha256:7c9446c8d2f64c2613c2dffc67204ff11743d1757e29a712636e72bbfc7f7c18 AS gpu
RUN useradd --uid 1000 --create-home lattice
COPY --from=node /usr/local/bin/lattice /usr/local/bin/lattice-node /usr/local/bin/
COPY --from=parts / /
RUN ln -sf ../lib/node_modules/@hearthnet/hearth/bin/hearth.mjs /usr/local/bin/hearth
# Root reads the apps' files, whoever owns them. The node, the miner, Hearth and
# the friends' storage run as this user instead.
ENV RUN_AS=1000:1000 MALLOC_ARENA_MAX=2 BOX_MINER=lattice-miner
VOLUME /data
EXPOSE 8088 8089 4001 4002 4002/udp
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:8088/api/hello >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/node", "--no-warnings", "/usr/local/lib/keepsies/main.mjs"]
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
EXPOSE 8088 8089 4001 4002 4002/udp
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:8088/api/hello >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/node", "--no-warnings", "/usr/local/lib/keepsies/main.mjs"]
CMD []
