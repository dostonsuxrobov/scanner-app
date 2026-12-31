// Turns a photographed page into a clean scan with two networks: one draws the
// page, a small one tells the color of the ink and what is wide. They run in
// our own small engine (cleaner.js). Browsers that can't run that get the same
// networks in ONNX Runtime, on the graphics card or on the processor,
// whichever is faster here.
import { cleanerRuns, createCleaner } from "./cleaner.js";
import { darkenInk } from "./darken-ink.js";
import { fetchModel } from "./model-cache.js";
import { loadGpuRuntime, loadRuntime } from "./onnx-runtime.js";
import { restoreTiles } from "./restore-tiles.js";
import { halfSize, secondLook } from "./second-look.js";

const PROBE = 256; // side of the blank tile that speed is measured on
const FAST = 250; // ms for it; a graphics card this quick needs no comparison

const LOOK = 0.08; // share of the time that the second network takes

const sessions = new Map(); // by file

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

// Which file of a network this browser needs: { cleanerUrl, modelUrl } names both.
const fileOf = ({ cleanerUrl, modelUrl }) => (cleanerUrl && cleanerRuns() ? cleanerUrl : modelUrl);
export const restorerFiles = ({ page, look }) => [page, look].map(fileOf);

// Resolves clean(data, width, height, onProgress), which cleans RGBA in place.
async function create(urls, onDownload) {
  const general = async () => {
    const engine = await createEngine(await fetchModel(urls.modelUrl, onDownload));
    return (data, width, height, onProgress) => restoreTiles(data, width, height, (tile, w, h) => run(engine, tile, w, h), onProgress);
  };
  if (fileOf(urls) !== urls.cleanerUrl) return general();
  const file = await fetchModel(urls.cleanerUrl, onDownload);
  let clean = null;
  try {
    clean = await createCleaner(file);
  } catch (error) {
    console.warn("The cleaning engine does not start:", error);
    return general();
  }
  let instead = null;
  return async (data, width, height, onProgress) => {
    if (!instead) {
      try {
        return await clean(data, width, height, onProgress);
      } catch (error) {
        if (error.name === "AbortError") throw error;
        console.warn("The cleaning engine failed:", error); // such as too little memory for a large page
        instead = general();
        instead.catch(() => (instead = null)); // allow a retry, e.g. once back online
      }
    }
    return (await instead)(data, width, height, onProgress);
  };
}

function load(urls, onDownload) {
  const key = fileOf(urls);
  if (!sessions.has(key))
    sessions.set(key, create(urls, onDownload).catch((error) => {
      sessions.delete(key); // allow a retry, e.g. once back online
      throw error;
    }));
  return sessions.get(key);
}

export const loadRestorer = async ({ page, look }, onDownload) => [await load(page, onDownload), await load(look)];

// Returns restore(data, width, height) for oneClickFix: cleans RGBA in place.
export function pageRestorer({ networks, onDownload, onProgress }) {
  return async (data, width, height) => {
    const [draw, look] = await loadRestorer(networks, onDownload), small = halfSize(data, width, height);
    await look(small.data, small.width, small.height, (part) => onProgress?.(part * LOOK));
    await draw(data, width, height, (part) => onProgress?.(LOOK + part * (1 - LOOK)));
    darkenInk(data, width, height);
    secondLook(data, width, height, small);
  };
}
