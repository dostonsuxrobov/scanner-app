#!/bin/sh
# Compiles kernels.c and packs it into a JavaScript file, so that it loads at once.
cd "$(dirname "$0")" || exit 1
clang --target=wasm32 -O3 -msimd128 -ffp-contract=off -fno-builtin -nostdlib -Wl,--no-entry -Wl,--strip-all -Wl,--import-memory -o kernels.wasm kernels.c || exit 1
{ echo "// Built from scripts/kernels/kernels.c by build.sh next to it. Don't edit."; printf 'export default "'; base64 kernels.wasm | tr -d '\n'; echo '";'; } > ../../src/lib/document/kernels-wasm.js
rm kernels.wasm
