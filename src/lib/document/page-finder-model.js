// The page finder: a small network that looks at the whole photo and tells the
// page from what is around it: desk, cab, hands, other sheets.
import { fetchModel } from "./model-cache.js";
import { loadRuntime } from "./onnx-runtime.js";
import { FINDER_SIDE, finderInput, foundPage, wholePage } from "./page-finder.js";

let session = null;

export function loadFinder(modelUrl, onProgress) {
  session ??= Promise.all([loadRuntime(), fetchModel(modelUrl, onProgress)])
    .then(async ([ort, bytes]) => ({ ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) }))
    .catch((error) => {
      session = null; // allow a retry, e.g. once back online
      throw error;
    });
  return session;
}

// Returns findPage() for oneClickFix, bound to one image.
export function pageFinder(data, width, height, { modelUrl, onProgress }) {
  return async () => {
    const { ort, s } = await loadFinder(modelUrl, onProgress);
    const { page } = await s.run({ photo: new ort.Tensor("float32", finderInput(data, width, height), [1, 3, FINDER_SIDE, FINDER_SIDE]) });
    const found = foundPage(page.data, width, height);
    return found && wholePage(found, data, width, height);
  };
}
