// The Magic Pro network: turns a photographed page into a clean scan. It runs
// on the graphics card where the browser allows it, and otherwise on the
// processor, which is slower.
import { fetchModel } from "./model-cache.js";
import { loadGpuRuntime, loadRuntime } from "./onnx-runtime.js";
import { TILE, restoreTiles } from "./restore-tiles.js";

let session = null;

async function createSession(bytes) {
  const blank = (ort) => new ort.Tensor("float32", new Float32Array(3 * TILE * TILE), [1, 3, TILE, TILE]);
  try {
    const ort = await loadGpuRuntime();
    if (ort) {
      const s = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"] });
      await s.run({ image: blank(ort) }); // some drivers only fail once used
      return { ort, s };
    }
  } catch (error) {
    console.warn("Magic Pro can't use the graphics card:", error);
  }
  const ort = await loadRuntime();
  return { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) };
}

function loadSession(modelUrl, onDownload) {
  session ??= fetchModel(modelUrl, onDownload)
    .then(createSession)
    .catch((error) => {
      session = null; // allow a retry, e.g. once back online
      throw error;
    });
  return session;
}

// Returns restore(data, width, height) for oneClickFix: cleans RGBA in place.
export function pageRestorer({ modelUrl, onDownload, onProgress }) {
  return async (data, width, height) => {
    const { ort, s } = await loadSession(modelUrl, onDownload);
    const run = async (input) => (await s.run({ image: new ort.Tensor("float32", input, [1, 3, TILE, TILE]) })).page.data;
    return restoreTiles(data, width, height, run, onProgress);
  };
}
