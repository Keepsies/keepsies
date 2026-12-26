#!/bin/bash
# Runs the homelab image as an operator would and checks what they rely on.
#   ./test.sh <image>
set -euo pipefail
image=$1
name=lattice-homelab-test-$$
trap 'code=$?; [ $code -eq 0 ] || docker logs --tail 60 $name | sed "s/^\(Token: *\).*/\1(hidden)/" || true; docker rm -fv $name >/dev/null 2>&1 || true; exit $code' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

docker run -d --name $name --restart unless-stopped -p 127.0.0.1::8088 "$image" >/dev/null
base() { echo "http://$(docker port $name 8088/tcp | head -1)"; }
# code <curl arguments>: the HTTP status, 000 when nothing answers
code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$@" || true; }
# until_code <status> <curl arguments>: waits up to a minute for it
until_code() {
  local want=$1 got=; shift
  for _ in $(seq 60); do got=$(code "$@"); [ "$got" != "$want" ] || return 0; sleep 1; done
  fail "wanted $want, last answer $got"
}
started() { curl -sf -m 5 "${auth[@]}" "$(base)/node/status" | jq -r .startedAt; }

for _ in $(seq 30); do
  token=$(docker logs $name 2>&1 | awk '/^Token:/ {print $2}')
  [ -z "$token" ] || break
  sleep 1
done
[ ${#token} -eq 64 ] || fail "no token in the log"
auth=(-H "Authorization: Bearer $token")

until_code 200 "${auth[@]}" "$(base)/node/status"
[ "$(code "$(base)/")" = 200 ] || fail "the dashboard is not served"
[ "$(code "$(base)/nodes.json")" = 200 ] || fail "nodes.json is not served"
[ "$(code "$(base)/node/status")" = 401 ] || fail "the node answered without a token"
echo "ok: the dashboard is served, and the node only to the token"

put=(-X PUT "${auth[@]}" -H 'Content-Type: application/json' -d '{"minRelayFee": 2}')
[ "$(code "${put[@]}" -H 'Origin: http://elsewhere.example' "$(base)/node/config/fragments/operator")" = 403 ] || fail "a page from elsewhere changed a setting"
[ "$(code "${put[@]}" -H "Origin: $(base)" "$(base)/node/config/fragments/operator")" = 200 ] || fail "the dashboard could not change a setting"
echo "ok: the dashboard can change settings, a page from elsewhere cannot"

before=$(started)
[ "$(code -X POST "${auth[@]}" "$(base)/node/restart")" = 202 ] || fail "restart refused"
for _ in $(seq 60); do after=$(started || true); [ -z "$after" ] || [ "$after" = "$before" ] || break; sleep 1; done
[ -n "$after" ] && [ "$after" != "$before" ] || fail "the node did not restart"
echo "ok: restart"

[ "$(code -X POST "${auth[@]}" "$(base)/node/stop")" = 202 ] || fail "stop refused"
until_code 502 "${auth[@]}" "$(base)/node/status"
sleep 8
[ "$(code "${auth[@]}" "$(base)/node/status")" = 502 ] || fail "a stopped node came back"
[ "$(code "$(base)/")" = 200 ] || fail "the dashboard went with the node"
echo "ok: a stopped node stays stopped"

docker restart -t 60 $name >/dev/null
until_code 200 "${auth[@]}" "$(base)/node/status"
[ "$(docker logs $name 2>&1 | grep -c '^Token:')" = 1 ] || fail "a second start made another token"
docker exec $name lattice status >/dev/null || fail "lattice status does not work in the container"
echo "ok: a container restart starts it again, with the same token"

docker stop -t 60 $name >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' $name)" = 0 ] || fail "docker stop did not end cleanly"
echo "ok: docker stop"
