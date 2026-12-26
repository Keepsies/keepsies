# Lattice Homelab

Run a [Lattice](https://lattice.build) node on a home server from one
container, and control it from a web page. It works on any 64-bit Intel, AMD or ARM machine with Docker, a
Raspberry Pi 4 or 5 with a 64-bit system included.

## Install

```bash
mkdir lattice && cd lattice
curl -fsSLO https://raw.githubusercontent.com/0xLattice/lattice-homelab/main/compose.yaml
docker compose up -d
docker logs lattice
```

The log shows the dashboard's address and a token:

```text
Dashboard: http://<this machine>:8088
Token:     <64 characters>
```

Open the address from any computer on your network and sign in with the
token. The node finds its peers and syncs by itself.

In Portainer, Dockge, CasaOS or another app that takes a Compose file, paste
[`compose.yaml`](compose.yaml)
and read the token in the container's log.

## Control it

| To | Do |
|---|---|
| See sync, peers, disk and logs | The dashboard. |
| Host another chain, change settings | **Settings** in the dashboard. It says when a restart is needed. |
| Restart, stop or wipe | **Restart and wipe** in the dashboard. |
| Start a node you stopped | `docker restart lattice` |
| Give someone read-only access | **Access** in the dashboard: make a token that can look, not change. |
| Make a token when you lost yours | `docker exec lattice lattice tokens create <name> --role admin` |
| Use the command line | `docker exec lattice lattice status`, or any other [`lattice` command](https://lattice.build/docs/run/operator-cli/). |

## Ports

| Port | For | Forward it on your router? |
|---|---|---|
| 8088 | The dashboard. | **No.** It is plain HTTP, and its token controls the node. |
| 4001 | Other nodes. | Optional. The node works without it; with it, others can connect to you. |
| 4002 (TCP and UDP) | Browsers, as peers. | Optional, the same. |

To use the dashboard away from home, reach your network through a VPN such as
WireGuard or Tailscale, or put 8088 behind a reverse proxy with HTTPS. The
proxy must pass the `Host` header through unchanged.

If a port is taken, change its left-hand number in `compose.yaml`
(`"9088:8088"`).

## Upgrade

```bash
docker compose pull && docker compose up -d
```

Each release here names the node version it runs. Read that version's
[upgrade notes](https://lattice.build/docs/run/operations/#upgrades) first. When a version
changes how data is stored, the node does not start on the old data and its
log says `The node store is incompatible`. Delete the chain data and let it
sync again; the identity, settings and tokens stay:

```bash
docker compose down
docker compose run --rm lattice lattice wipe
docker compose up -d
```

## Data

Everything is in the `lattice` volume, laid out as in
[Storage](https://lattice.build/docs/run/storage/#layout). Back up `identity/Nexus.key` to keep the node's
identity; the chains can be synced again. To keep the data in a folder of
your own, replace the volume with a path that user 1000 can write:

```yaml
    volumes:
      - /srv/lattice:/home/lattice/.lattice
```

The image sets `state` to `recent`, so old states do not fill the disk. Block
history is kept. Both can be changed in **Settings**
([What a node keeps](https://lattice.build/docs/run/storage/#what-a-node-keeps)).

## Mine

A processor finds a Nexus block rarely, and more rarely as others join, but it
can mine a new child chain ([What a CPU can mine](https://lattice.build/docs/run/mining/#what-a-cpu-can-mine)). When the
volume holds a [`miner.json`](https://lattice.build/docs/run/mining/#minerjson), the container starts the
miner with the node:

```bash
docker exec lattice lattice key generate --out wallet.json   # prints the address
docker exec -i lattice sh -c 'cat > miner.json' <<'JSON'
{"worker": "cpu", "workers": 1,
 "recipients": {"Nexus": "<address>", "Nexus/<chain>": "<address>"}}
JSON
docker restart lattice
docker exec lattice lattice logs --miner
```

Give every chain a recipient: one without burns its rewards. Back up
`wallet.json`: it is the only key to what you mine.

## Develop

Where this is going, and why: [DESIGN.md](DESIGN.md).

The image is the released
[lattice-node](https://github.com/0xLattice/lattice-node) image, the
[lattice-dashboard](https://github.com/0xLattice/lattice-dashboard) page at a
pinned commit, and Caddy in front of both. [`entrypoint.sh`](entrypoint.sh)
sets the node up and supervises it.

```bash
docker build -t lattice-homelab:test .
./test.sh lattice-homelab:test
```

Dependabot proposes each node release as a pull request. Merge it once the
test passes, then push a version tag (`0.1.1`) to publish. A node release that
changes the consensus rules needs a release here before it takes effect.
