#!/bin/sh
# Builds the rules and says whether chain/storage.wasm is that build, to the
# byte: a chain names its policy by its bytes. Built from a copy, with its path
# mapped away, so the folder does not matter. `check.sh --write` writes it.
set -eu
cd "$(dirname "$0")"
build=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$build"' EXIT
cp -R Cargo.toml Cargo.lock rust-toolchain.toml src kit "$build/"
want=$(sed -n 's/^channel = "\(.*\)"/\1/p' rust-toolchain.toml)
(cd "$build" && rustc --version) | grep -q "^rustc $want " || { echo "this needs Rust $want" >&2; exit 1; }
(cd "$build" && RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$build=/rules" \
  cargo build --locked --release --target wasm32-unknown-unknown)
out="$build/target/wasm32-unknown-unknown/release/storage_rules.wasm"
if [ "${1:-}" = --write ]; then cp "$out" ../chain/storage.wasm; fi
cmp "$out" ../chain/storage.wasm
echo "chain/storage.wasm is this build of rules/"
