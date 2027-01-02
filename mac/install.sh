#!/bin/sh
# Acorndrop on a Mac with Apple silicon: one program that backs up your folders to the network and, if you let it, keeps and
# serves for others. It brings everything it runs, each part checked against the hash below, and starts when you log in.
#
#   sh install.sh            install, or update to this version
#   sh install.sh --remove   stop it and take the programs away; what it kept stays
set -eu

VERSION=0.3.0
HOME_DIR="$HOME/Library/Application Support/Acorndrop"
AGENT="$HOME/Library/LaunchAgents/io.github.acorndrop.plist"
LABEL=io.github.acorndrop
BIN="$HOME_DIR/bin" LIB="$HOME_DIR/lib" DATA="$HOME_DIR/data"

# Before it was called Acorndrop it was called Keepsies.
OLD_DIR="$HOME/Library/Application Support/Keepsies" OLD_LABEL=io.keepsies.box MOVED=
used() { [ -f "$1/data/box/settings.json" ]; }
stop() {
  for l in "$LABEL" "$OLD_LABEL"; do
    launchctl print "gui/$(id -u)/$l" >/dev/null 2>&1 || continue
    echo "Stopping it. It ends what it is writing first, which can take two minutes."
    launchctl bootout "gui/$(id -u)/$l" 2>/dev/null || true
    n=0; while launchctl print "gui/$(id -u)/$l" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 180 ] || { echo "It does not stop. Restart this Mac and run this again. Nothing was changed."; exit 1; }; sleep 1; done
  done
}
# All that was kept under the old name moves along. Where both are in use, the old one is left as it is.
move() {
  if used "$OLD_DIR" && used "$HOME_DIR"; then
    echo "There is a Keepsies and an Acorndrop on this Mac. Acorndrop is used. Keepsies no longer starts, and all it kept is still in:"; echo "  $OLD_DIR"
  elif [ -d "$OLD_DIR" ]; then
    if [ -e "$HOME_DIR" ]; then mv "$HOME_DIR" "$HOME_DIR before $(date +%Y%m%d%H%M%S)"; fi
    mv "$OLD_DIR" "$HOME_DIR"; MOVED=1
    rm -f "$HOME_DIR/keepsies" "$HOME_DIR/keepsies.log"; rm -rf "$HOME_DIR/lib/keepsies"
  fi
  # A disk of its own is named by its full path. Also after a move that was cut off here.
  if used "$HOME_DIR"; then sed -i '' 's#/Application Support/Keepsies/none/#/Application Support/Acorndrop/none/#g' "$HOME_DIR/data/box/settings.json"; fi
  rm -f "$HOME/Library/LaunchAgents/$OLD_LABEL.plist"
}
if [ "${1:-}" = "--remove" ]; then
  stop; move; rm -f "$AGENT"; rm -rf "$BIN" "$LIB" "$HOME_DIR/acorndrop"
  echo "Acorndrop is stopped and removed. Your settings, keys and what you keep for others are still in:"; echo "  $DATA"; exit 0
fi
[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || { echo "This installs on a Mac with Apple silicon. On Linux, use the Docker image."; exit 1; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# get <name> <address> <sha256>: a file that is not what the hash says is never used.
get() {
  echo "  $1"; curl -fsSL --retry 3 -o "$TMP/$1" "$2"
  [ "$(shasum -a 256 "$TMP/$1" | cut -d' ' -f1)" = "$3" ] || { echo "$1 is not the file this version was made with. Nothing was installed."; exit 1; }
}
echo "Getting Acorndrop $VERSION:"
get node.tar.gz      https://nodejs.org/dist/v22.16.0/node-v22.16.0-darwin-arm64.tar.gz 1d7f34ec4c03e12d8b33481e5c4560432d7dc31a0ef3ff5a4d9a8ada7cf6ecc9
get lattice.tar.gz   https://github.com/0xLattice/lattice-node/releases/download/7.2.1/lattice-node-7.2.1-macos-arm64.tar.gz 77c866355d8d282090a1993140836ad6b668017bcec31e0b8c9872e8eb306e5e
get restic.bz2       https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_darwin_arm64.bz2 0962c515acd9fb6937a658e9d8505200f72a6a0c6a2d334c0290b8002377dfb7
get rest-server.tgz  https://github.com/restic/rest-server/releases/download/v0.15.0/rest-server_0.15.0_darwin_arm64.tar.gz 044d862050281581b4fa73c2c5386cfaa084345e644d7091d7528653ce447152
get dumbpipe.tgz     https://github.com/n0-computer/dumbpipe/releases/download/v0.40.4/dumbpipe-v0.40.4-darwin-aarch64.tar.gz 5d445cc123d9d615ae12f0e2a8e98d256cbc0692ff43b44d7418df6abccb6a77
get cloudflared.tgz  https://github.com/cloudflare/cloudflared/releases/download/2026.10.7/cloudflared-darwin-arm64.tgz 3586ccf397e98e5f437e60e7c307ca6ac463e110580503af8bb8e6f9ebf831bd
# npm names its packages by SHA-512.
echo "  hearth.tgz"; curl -fsSL --retry 3 -o "$TMP/hearth.tgz" https://registry.npmjs.org/@hearthnet/hearth/-/hearth-4.0.2.tgz
[ "$(openssl dgst -sha512 -binary "$TMP/hearth.tgz" | base64 | tr -d '\n')" = "dkMKveyksjKO6lQtEoHGHx2DASAulVARqbpeZccQmLvLRwYPfEDejBCKIxSJF/2veQ0GEA6IhLZafcQKlTUbZQ==" ] || { echo "hearth.tgz is not the file this version was made with. Nothing was installed."; exit 1; }
# Its own two parts come from where this file came, by version and by commit.
echo "  dashboard.tgz"; curl -fsSL --retry 3 -o "$TMP/dashboard.tgz" https://github.com/acorndrop/acorndrop-dashboard/archive/4c633f4c942422b511875f8b69b8d314e2d39c4e.tar.gz
echo "  acorndrop"; curl -fsSL --retry 3 -o "$TMP/acorndrop.tgz" "${ACORNDROP_SOURCE:-https://github.com/acorndrop/acorndrop/archive/refs/tags/$VERSION.tar.gz}"

stop
trap 'e=$?; rm -rf "$TMP"; [ "$e" = 0 ] || echo "It is not finished, and nothing runs now. Your files and settings are safe. Run this again."' EXIT
move
rm -rf "$BIN" "$LIB"; mkdir -p "$BIN" "$LIB/node" "$LIB/hearth" "$LIB/dashboard" "$LIB/acorndrop" "$DATA" "$HOME_DIR/none" "$HOME/Library/LaunchAgents"
tar -xzf "$TMP/node.tar.gz" -C "$LIB/node" --strip-components 1
tar -xzf "$TMP/lattice.tar.gz" -C "$TMP"
cp "$TMP"/lattice-node-*/bin/* "$BIN/"
bunzip2 -c "$TMP/restic.bz2" > "$BIN/restic"
tar -xzf "$TMP/rest-server.tgz" -C "$TMP"
cp "$TMP"/rest-server_*/rest-server "$BIN/"
mkdir "$TMP/d" "$TMP/c"
tar -xzf "$TMP/dumbpipe.tgz" -C "$TMP/d"
cp "$(find "$TMP/d" -type f -name dumbpipe)" "$BIN/"
tar -xzf "$TMP/cloudflared.tgz" -C "$TMP/c"
cp "$TMP/c/cloudflared" "$BIN/"
tar -xzf "$TMP/hearth.tgz" -C "$LIB/hearth" --strip-components 1
tar -xzf "$TMP/dashboard.tgz" -C "$LIB/dashboard" --strip-components 1
mkdir "$TMP/own"
tar -xzf "$TMP/acorndrop.tgz" -C "$TMP/own" --strip-components 1
cp -R "$TMP/own/src/." "$LIB/acorndrop/"
ln -sf "$LIB/node/bin/node" "$BIN/node"; printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$LIB/node/bin/node" "$LIB/hearth/bin/hearth.mjs" > "$BIN/hearth"
chmod 755 "$BIN"/*; xattr -dr com.apple.quarantine "$BIN" "$LIB" 2>/dev/null || true

# Ports that nothing else on this Mac has: another Lattice node may already run here. Those chosen once are kept.
PORTS="$HOME_DIR/ports"
free() { p=$1; while nc -z 127.0.0.1 "$p" 2>/dev/null; do p=$((p + 1)); done; echo "$p"; }
if [ ! -f "$PORTS" ]; then
  { echo "PORT=$(free 8088)"; echo "KEEP_PORT=$(free 8189)"; echo "WEB_PORT=$(free 8187)"; echo "NODE_PORT=$(free 8190)"; echo "PUBLIC_READ=$(free 8182)"; echo "NODE_RPC=$(free 8180)"; echo "NODE_LISTEN=$(free 4101)"; } > "$PORTS"
fi
. "$PORTS"

# What it backs up to begin with; each can be left out on its page.
FOLDERS="$HOME/Documents:$HOME/Desktop:$HOME/Pictures"
cat > "$HOME_DIR/acorndrop" <<RUN
#!/bin/sh
# Starts Acorndrop. Written by its installer: changes are lost at the next update.
. "$PORTS"
export PORT KEEP_PORT WEB_PORT NODE_PORT PUBLIC_READ NODE_RPC NODE_LISTEN
export PATH="$BIN:/usr/bin:/bin:/usr/sbin:/sbin" PAGE_HOST=127.0.0.1
export DATA="$DATA" APPS="$HOME_DIR/none" VOLUMES="$HOME_DIR/none" DISK="$HOME_DIR/none/disk" FOLDERS="$FOLDERS" BROWSE="$HOME"
export HEARTH="$LIB/hearth" DASHBOARD="$LIB/dashboard"
exec "$BIN/node" --no-warnings "$LIB/acorndrop/main.mjs"
RUN
chmod 755 "$HOME_DIR/acorndrop"
cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$HOME_DIR/acorndrop</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>ExitTimeOut</key><integer>120</integer>
  <key>StandardOutPath</key><string>$HOME_DIR/acorndrop.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/acorndrop.log</string>
</dict></plist>
PLIST
: > "$HOME_DIR/acorndrop.log"
launchctl bootstrap "gui/$(id -u)" "$AGENT"

PAGE="http://127.0.0.1:$PORT"
i=0; until curl -fs -X POST -H 'content-type: application/json' -d '{}' "$PAGE/api/hello" >/dev/null 2>&1; do i=$((i + 1)); [ "$i" -lt 60 ] || { echo "Acorndrop did not start. Its log is $HOME_DIR/acorndrop.log"; exit 1; }; sleep 1; done
echo
echo "Acorndrop runs, and starts again whenever you log in."
echo "  Its page:   $PAGE"
if [ -n "$MOVED" ]; then echo "  It was called Keepsies. macOS may ask again whether it may read your folders: say yes, or they are not backed up."; fi
open "$PAGE" 2>/dev/null || true
