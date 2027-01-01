// The network that tells which way up a page is.
import { fetchModel } from "./model-cache.js";
import { loadRuntime } from "./onnx-runtime.js";
import { turnInput, turnNeeded } from "./turn-upright.js";

let session = null;

export function loadTurner(modelUrl, onProgress) {
  session ??= Promise.all([loadRuntime(), fetchModel(modelUrl, onProgress)])
    .then(async ([ort, bytes]) => ({ ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) }))
    .catch((error) => {
      session = null; // allow a retry, e.g. once back online
      throw error;
    });
  return session;
}

// Returns findTurn(data, width, height) for oneClickFix.
export const pageTurner = ({ modelUrl, onProgress }) => async (data, width, height) => {
  const { ort, s } = await loadTurner(modelUrl, onProgress);
  const { grey, width: w, height: h } = turnInput(data, width, height);
  const { turn } = await s.run({ page: new ort.Tensor("float32", grey, [1, 1, h, w]) });
  return turnNeeded(turn.data);
};
