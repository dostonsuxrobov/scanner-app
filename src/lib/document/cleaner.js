// Runs the cleaning network on the processor with our own small engine
// (scripts/cleaner/engine.c): whole numbers of 8 bits, a few rows at a time.
// It gives the same picture as the network itself, several times sooner than a
// general-purpose runtime. Needs WebAssembly with relaxed SIMD.
import { alone, shared } from "./cleaner-wasm.js";
import { BUSY, doRows, FAILED, NEXT, STEP } from "./cleaner-crew.js";
import { layOut, readNetwork, writeTable } from "./cleaner-plan.js";

const PAGE = 65536, MOST = 16384; // WebAssembly's memory pages; a gigabyte of them
const THREADS = 8; // more gain little
const PATIENCE = 20000; // ms for a layer; after that a helper must have died
const START = 10000; // ms for the helpers to get ready; a busy browser may never start them

const unpack = (packed) => Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));

// Whether this browser knows the instructions that the engine is made of.
export function cleanerRuns() {
  try {
    return WebAssembly.validate(unpack(alone));
  } catch {
    return false;
  }
}

async function helpers(count, module, memory, control) {
  const crew = [];
  let timer = 0;
  try {
    for (let thread = 1; thread <= count; thread++) {
      const worker = new Worker(new URL("../../workers/cleaner-helper.js", import.meta.url), { type: "module" });
      crew.push(worker);
    }
    const ready = crew.map((worker, i) => new Promise((resolve, reject) => {
      worker.onmessage = resolve;
      worker.onerror = () => reject(new Error("a helper did not start"));
      worker.postMessage({ module, memory, control, thread: i + 1 });
    }));
    const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("the helpers take too long to start")), START)));
    await Promise.race([Promise.all(ready), late]);
    return crew;
  } catch (error) {
    crew.forEach((worker) => worker.terminate());
    console.warn("Cleaning goes on without helpers:", error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// Resolves clean(data, width, height, onProgress), which cleans RGBA in place.
// Throws where the engine can't run.
export async function createCleaner(file, threads = self.crossOriginIsolated ? Math.min(THREADS, navigator.hardwareConcurrency || 1) : 1) {
  const network = readNetwork(file), many = threads > 1, module = new WebAssembly.Module(unpack(many ? shared : alone));
  const memory = new WebAssembly.Memory({ initial: 16, ...(many ? { maximum: MOST, shared: true } : {}) });
  const { exports } = new WebAssembly.Instance(module, { env: { memory } });
  const control = new Int32Array(many ? new SharedArrayBuffer(16) : new ArrayBuffer(16));
  const crew = many ? await helpers(threads - 1, module, memory, control) : [];

  return async function clean(data, width, height, onProgress) {
    const lay = layOut(network, width, height, exports.heap(), crew.length + 1);
    const missing = Math.ceil((lay.end - memory.buffer.byteLength) / PAGE);
    if (missing > 0) memory.grow(missing);
    const bytes = new Uint8Array(memory.buffer);
    bytes.set(network.numbers, lay.weights);
    bytes.set(data, lay.page);
    writeTable(memory.buffer, lay);
    const begun = Atomics.load(control, STEP), places = { table: lay.table, work: lay.work, rows: lay.rows };
    crew.forEach((worker) => worker.postMessage({ lay: places, begun }));
    try {
      for (let layer = 0; layer < lay.rows.length; layer++) {
        Atomics.store(control, NEXT, 0);
        Atomics.store(control, BUSY, crew.length);
        Atomics.add(control, STEP, 1);
        if (crew.length) Atomics.notify(control, STEP);
        doRows(control, exports, places, layer, 0);
        const start = performance.now();
        for (let busy; crew.length && (busy = Atomics.load(control, BUSY)) > 0; ) {
          Atomics.wait(control, BUSY, busy, 50);
          if (performance.now() - start > PATIENCE) Atomics.store(control, FAILED, 1);
          if (Atomics.load(control, FAILED)) throw new Error("the cleaning engine broke down");
        }
        await onProgress?.((layer + 1) / lay.rows.length); // may stop the work by throwing
      }
      data.set(bytes.subarray(lay.page, lay.page + width * height * 4));
    } finally {
      // Helpers of a stopped page still wait for its other layers: run them out.
      while (Atomics.load(control, STEP) - begun < lay.rows.length) {
        Atomics.store(control, NEXT, 1 << 28);
        Atomics.store(control, BUSY, crew.length);
        Atomics.add(control, STEP, 1);
        Atomics.notify(control, STEP);
        for (let busy, tries = 0; (busy = Atomics.load(control, BUSY)) > 0 && tries < 40; tries++) Atomics.wait(control, BUSY, busy, 50);
      }
    }
    return data;
  };
}
