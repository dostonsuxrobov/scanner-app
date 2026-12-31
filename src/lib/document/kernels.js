// The slowest image steps, compiled to WebAssembly (scripts/kernels/kernels.c).
// Every caller keeps its own JavaScript for browsers that can't run this.
import packed from "./kernels-wasm.js";

const PAGE = 65536;

function load() {
  try {
    const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
    const memory = new WebAssembly.Memory({ initial: 32 });
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory } });
    return { memory, exports, start: exports.heap() };
  } catch (error) {
    console.warn("The fast image steps can't be used:", error);
    return null;
  }
}

let loaded; // undefined until first needed

// Runs `work(exports, places)` with room for each of `sizes` (in bytes) in the
// compiled code's memory; `places` are their addresses. Returns null without
// calling it where the compiled code can't be used.
export function withKernels(sizes, work) {
  if (loaded === undefined) loaded = load();
  if (!loaded) return null;
  const { memory, exports, start } = loaded;
  const places = [];
  let end = start;
  for (const size of sizes) (places.push(end)), (end = (end + size + 31) & ~15); // a little spare: reads go by 16 bytes
  const missing = Math.ceil((end - memory.buffer.byteLength) / PAGE);
  if (missing > 0) {
    try {
      memory.grow(missing);
    } catch {
      return null; // no room on this device
    }
  }
  return work(exports, places, memory.buffer);
}

// Calls work(from, to) for a few rows at a time. Browsers first run compiled code
// in a quick, slow version, and change to the fast one only between calls.
export function inBands(rows, work) {
  for (let y = 0; y < rows; y += 16) work(y, Math.min(rows, y + 16));
}

// For tests: whether the compiled code is used.
export function useKernels(use) {
  loaded = use ? undefined : null;
}
