// Loads ONNX Runtime Web on demand, served from this site.
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import gpuWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";

let runtime = null, gpuRuntime = null;

function configure(ort, wasm) {
  ort.env.wasm.wasmPaths = { wasm };
  // Threads need cross-origin isolation: see public/isolate.js.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  return ort;
}

// The processor (WebAssembly) version.
export function loadRuntime() {
  runtime ??= import("onnxruntime-web/wasm").then((ort) => configure(ort, wasmUrl));
  return runtime;
}

// The graphics-card (WebGPU) version, a larger download, or null where the
// browser or the device has none.
export function loadGpuRuntime() {
  gpuRuntime ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    const real = adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter); // not one imitated by the processor
    return real ? configure(await import("onnxruntime-web/webgpu"), gpuWasmUrl) : null;
  })();
  return gpuRuntime;
}
