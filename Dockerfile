# A released node, its dashboard, and the proxy that serves both at one address.
# Dependabot proposes each new node and Caddy release.
FROM caddy:2.10 AS caddy

FROM ghcr.io/0xlattice/lattice-node:7.1.1
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
ADD https://github.com/0xLattice/lattice-dashboard.git#c9162025bf797cbb69716e7a24815a40ddf2f87c /usr/share/lattice-dashboard
COPY --chmod=644 nodes.json /usr/share/lattice-dashboard/nodes.json
COPY --chmod=644 Caddyfile /etc/caddy/Caddyfile
COPY --chmod=755 entrypoint.sh /usr/local/bin/lattice-homelab
WORKDIR /home/lattice/.lattice
EXPOSE 8088
ENTRYPOINT ["/usr/local/bin/lattice-homelab"]
CMD []
