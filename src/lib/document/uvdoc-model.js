// The UVDoc page-unwarping network: loads once, then predicts a page grid
// for a region of a photo. Its numbers come from AADD (Wang et al., AAAI 2026),
// taught further on photos and machine scans of the same sheets.
import { fetchModel } from "./model-cache.js";
import { loadRuntime } from "./onnx-runtime.js";
import { uvdocInput, UVDOC_HEIGHT, UVDOC_WIDTH } from "./uvdoc-input.js";
import { gridToPixels } from "./uvdoc-grid.js";

let session = null;

export function loadUvdoc(modelUrl, onProgress) {
  session ??= Promise.all([loadRuntime(), fetchModel(modelUrl, onProgress)])
    .then(([ort, bytes]) => ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }).then((s) => ({ ort, s })))
    .catch((error) => {
      session = null; // allow a retry, e.g. once back online
      throw error;
    });
  return session;
}

// Returns predictGrid(region) for oneClickFix, bound to one image.
export function uvdocPredictor(data, width, height, { modelUrl, onProgress }) {
  return async (region) => {
    const { ort, s } = await loadUvdoc(modelUrl, onProgress);
    const input = new ort.Tensor("float32", uvdocInput(data, width, height, region), [1, 3, UVDOC_HEIGHT, UVDOC_WIDTH]);
    const { grid } = await s.run({ image: input });
    return gridToPixels(grid.data, region);
  };
}
