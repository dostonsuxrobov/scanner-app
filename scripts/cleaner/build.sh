#!/bin/sh
# Compiles engine.c twice, for memory that is shared between threads and for
# memory that isn't, and packs both into a JavaScript file.
cd "$(dirname "$0")" || exit 1
build() { clang --target=wasm32 -O3 -msimd128 -mrelaxed-simd -ffp-contract=off -fno-builtin -nostdlib -Wl,--no-entry -Wl,--strip-all -Wl,--import-memory -Wl,-z,stack-size=65536 "$@" engine.c; }
build -o alone.wasm || exit 1
build -matomics -mbulk-memory -Wl,--shared-memory -Wl,--max-memory=1073741824 -o shared.wasm || exit 1
{ echo "// Built from scripts/cleaner/engine.c by build.sh next to it. Don't edit."; for n in alone shared; do printf 'export const %s = "' $n; base64 $n.wasm | tr -d '\n'; echo '";'; done; } > ../../src/lib/document/cleaner-wasm.js
rm alone.wasm shared.wasm
