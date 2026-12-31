import WorkerScript from '../workers/image-processor.js?worker';

class WorkerManager {
  constructor() {
    this.worker = new WorkerScript();
    this.pending = new Map();
    this.jobId = 0;

    this.worker.onmessage = (e) => {
      const { id, success, result, error, width, height, info, progress } = e.data;
      const job = this.pending.get(id);
      if (!job) return;
      if (progress) return job.onProgress?.(progress);
      this.pending.delete(id);
      success ? job.resolve({ data: result, width, height, info }) : job.reject(new Error(error));
    };
  }

  // Aborting `signal` stops a scan at the next chance; its promise then rejects.
  process(type, data, onProgress, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'));
      const id = ++this.jobId;
      this.pending.set(id, { resolve, reject, onProgress });
      // The picture itself is handed over, not copied: the caller is done with it.
      const pixels = data.imageData ?? data.sourceData;
      this.worker.postMessage({ type, id, data }, pixels ? [pixels.buffer] : []);
      signal?.addEventListener('abort', () => this.pending.has(id) && this.worker.postMessage({ type: 'stop', id }), { once: true });
    });
  }

  terminate() {
    this.worker.terminate();
  }
}

// Singleton
let instance = null;

export function getWorker() {
  if (!instance) instance = new WorkerManager();
  return instance;
}

export function terminateWorker() {
  if (instance) {
    instance.terminate();
    instance = null;
  }
}