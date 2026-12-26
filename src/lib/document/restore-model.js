// The cleaning network: turns a photographed page into a clean scan. It runs
// on the graphics card or on the processor, whichever is faster here.
import { fetchModel } from "./model-cache.js";
import { loadGpuRuntime, loadRuntime } from "./onnx-runtime.js";
import { restoreTiles } from "./restore-tiles.js";

const PROBE = 256; // side of the blank tile that speed is measured on
const FAST = 250; // ms for it; a graphics card this quick needs no comparison

let session = null;

const run = async ({ ort, s }, input, width, height) => (await s.run({ image: new ort.Tensor("float32", input, [1, 3, height, width]) })).page.data;

// Milliseconds for a tile, once warmed up: the first run also prepares things.
async function speed(engine) {
  const blank = new Float32Array(3 * PROBE * PROBE).fill(1);
  await run(engine, blank, PROBE, PROBE);
  const start = performance.now();
  await run(engine, blank, PROBE, PROBE);
  return performance.now() - start;
}

async function graphicsCard(bytes) {
  try {
    const ort = await loadGpuRuntime();
    if (!ort) return null;
    const engine = { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"] }) };
    return { ...engine, ms: await speed(engine) }; // some drivers only fail once used
  } catch (error) {
    console.warn("The cleaning network can't use the graphics card:", error);
    return null;
  }
}

async function processor(bytes) {
  const ort = await loadRuntime();
  return { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) };
}

async function createEngine(bytes) {
  const card = await graphicsCard(bytes);
  if (card && card.ms < FAST) return card;
  const cores = await processor(bytes);
  if (!card) return cores;
  const [fast, slow] = (await speed(cores)) < card.ms ? [cores, card] : [card, cores];
  slow.s.release().catch(() => {});
  return fast;
}

export function loadRestorer(modelUrl, onDownload) {
  session ??= fetchModel(modelUrl, onDownload)
    .then(createEngine)
    .catch((error) => {
      session = null; // allow a retry, e.g. once back online
      throw error;
    });
  return session;
}

// Returns restore(data, width, height) for oneClickFix: cleans RGBA in place.
export function pageRestorer({ modelUrl, onDownload, onProgress }) {
  return async (data, width, height) => {
    const engine = await loadRestorer(modelUrl, onDownload);
    return restoreTiles(data, width, height, (tile, w, h) => run(engine, tile, w, h), onProgress);
  };
}
