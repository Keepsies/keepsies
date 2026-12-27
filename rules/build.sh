#!/bin/sh
# Builds the rule of the keepers' chain. A chain names its rule by what is in it,
# so a rebuild must give the same bytes anywhere: the toolchain is pinned, and
# this machine's paths are kept out.
set -eu
cd "$(dirname "$0")"
RUSTFLAGS="--remap-path-prefix=$PWD=/keepsies --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/keepsies_rules.wasm keepers.wasm
