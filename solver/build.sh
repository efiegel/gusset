#!/bin/sh
# Builds solver.wasm (frames and plates) and solid.wasm (solid parts). With `mini`, it needs no wasm32 library: only rustc and wasm-ld.
cd "$(dirname "$0")"
flags="--edition 2021 --target wasm32-unknown-unknown --crate-type cdylib -C opt-level=3 -C target-feature=+simd128,+relaxed-simd -C panic=abort -C link-arg=--allow-undefined -C link-arg=-zstack-size=262144"
for name in solver solid; do
  if [ "$1" = mini ]; then RUSTC_BOOTSTRAP=1 rustc $flags --cfg mini -C linker=wasm-ld -C linker-flavor=wasm-ld $name.rs -o $name.wasm
  else rustc $flags $name.rs -o $name.wasm; fi
done
