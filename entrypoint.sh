#!/bin/sh
# The homelab container: one node, the dashboard that controls it, and a miner
# when the root holds miner.json. With arguments it runs that program instead,
# as the node image does: docker compose run --rm lattice lattice wipe
set -eu
umask 077

root=${LATTICE_ROOT:-/home/lattice/.lattice}
cd "$root"
[ $# -eq 0 ] || exec lattice-entrypoint "$@"

[ -f lattice.json ] || lattice init

# This image's own configuration layer. The dashboard and `lattice config set`
# write the operator layer, which comes later and wins.
mkdir -p config.d
cat > config.d/00-homelab.json <<'JSON'
{
  "operatorListen": "127.0.0.1:8090",
  "operatorTokens": "operator-tokens.json",
  "state": "recent"
}
JSON

if [ ! -e operator-tokens.json ]; then
  token=$(head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n')
  hash=$(printf %s "$token" | sha256sum | cut -d ' ' -f 1)
  printf '[{"name": "dashboard", "sha256": "%s", "role": "admin"}]\n' "$hash" > operator-tokens.json
  echo "================================================================"
  echo "Dashboard: http://<this machine>:8088"
  echo "Token:     $token"
  echo "Shown this once. To make another, in this container:"
  echo "  lattice tokens create <name> --role admin"
  echo "================================================================"
fi

caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &

# Nothing of an earlier container still runs, but its pid may be reused here.
rm -f run/mine.pid run/mine-coordinator.pid
[ ! -f miner.json ] || lattice mine start || echo "Not mining: see the error above. The node runs without it."

node=
stopping=
trap 'stopping=1; [ -z "$node" ] || kill -TERM "$node" 2>/dev/null || :' TERM INT

while [ -z "$stopping" ]; do
  lattice up &
  node=$!
  # A signal ends `wait` early, so wait until the node is gone.
  while :; do
    status=0
    wait "$node" || status=$?
    kill -0 "$node" 2>/dev/null || break
  done
  [ -z "$stopping" ] || break
  case $status in
    75) ;; # asked to restart
    0)
      # Exiting here would have Docker start the node again.
      echo "The node was stopped from the dashboard or the CLI. Restart this container to start it."
      while [ -z "$stopping" ]; do sleep 5 & wait $! || :; done
      ;;
    *) exit "$status" ;;
  esac
done
