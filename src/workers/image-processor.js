// ============================================================
// image-processor.js — Web Worker
// ============================================================
import { applyPerspectiveTransform } from '../lib/document/perspective.js';
import { oneClickFix } from '../lib/document/one-click-fix.js';
import { haveModels } from '../lib/document/model-cache.js';
import { loadUvdoc, uvdocPredictor } from '../lib/document/uvdoc-model.js';
import { loadFinder, pageFinder } from '../lib/document/page-finder-model.js';
import { loadTurner, pageTurner } from '../lib/document/turn-model.js';
import { loadRestorer, pageRestorer, restorerFiles } from '../lib/document/restore-model.js';

// ---- B&W STEP ----
// One incremental pass: desaturate to grayscale, then stretch
// the [black, white] range to [0, 255]. Repeated application
// pushes light pixels toward white and dark pixels toward black.

function scanStep(data, w, h) {
  const out = new Uint8ClampedArray(data.length);
  const black = 40;
  const white = 215;
  const range = white - black;
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    const gray = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
    let v = ((gray - black) / range) * 255;
    if (v < 0) v = 0;
    else if (v > 255) v = 255;
    out[j] = out[j + 1] = out[j + 2] = v;
    out[j + 3] = data[j + 3];
  }
  return out;
}

// ============================================================
// MESSAGE HANDLER
// ============================================================

const stopped = new Set(); // scans that are no longer wanted

// Lets waiting messages in, such as the one that stops this scan.
async function breathe(id) {
  await new Promise((resolve) => setTimeout(resolve));
  if (stopped.has(id)) throw new DOMException('Stopped', 'AbortError');
}

self.onmessage = async function (e) {
  const { type, id, data } = e.data;
  try {
    if (type === 'stop') {
      stopped.add(id);
    } else if (type === 'scan') {
      const result = scanStep(data.imageData, data.width, data.height);
      self.postMessage({ id, success: true, result, width: data.width, height: data.height }, [result.buffer]);
    } else if (type === 'transform') {
      const result = applyPerspectiveTransform(
        data.sourceData, data.sourceWidth, data.sourceHeight,
        data.srcPoints, data.outputWidth, data.outputHeight,
      );
      if (result) {
        self.postMessage({ id, success: true, result, width: data.outputWidth, height: data.outputHeight }, [result.buffer]);
      } else {
        self.postMessage({ id, success: false, error: 'Transform failed — invalid polygon' });
      }
    } else if (type === 'oneClickFix') {
      const { imageData, width, height, modelUrl, finderUrl, turnerUrl, restorer, style } = data;
      const report = (stage) => (fraction) => self.postMessage({ id, progress: { stage, fraction } });
      const onProgress = report('download');
      const stoppable = (step) => async (...args) => (await breathe(id), step(...args));
      const predictGrid = modelUrl ? stoppable(uvdocPredictor(imageData, width, height, { modelUrl, onProgress })) : null;
      const findPage = finderUrl ? stoppable(pageFinder(imageData, width, height, { modelUrl: finderUrl, onProgress })) : null;
      const restore = restorer ? pageRestorer({ networks: restorer, onDownload: report('restore-download'), onProgress: (fraction) => (report('restore')(fraction), breathe(id)) }) : null;
      const findTurn = turnerUrl ? stoppable(pageTurner({ modelUrl: turnerUrl, onProgress })) : null;
      const fixed = await oneClickFix(imageData, width, height, { predictGrid, findPage, restore, findTurn, style });
      self.postMessage({
        id, success: true, result: fixed.data, width: fixed.width, height: fixed.height,
        info: { method: fixed.method, paper: fixed.paper, aiError: fixed.aiError, restoreError: fixed.restoreError },
      }, [fixed.data.buffer]);
    } else if (type === 'warmUp') {
      // Gets the networks ready before they are asked for, but doesn't download
      // them: that waits until the user wants them.
      const { modelUrl, finderUrl, turnerUrl, restorer } = data;
      const ready = await haveModels([modelUrl, finderUrl, turnerUrl, ...restorerFiles(restorer)]);
      if (ready) await Promise.all([loadUvdoc(modelUrl), loadFinder(finderUrl), loadTurner(turnerUrl), loadRestorer(restorer)]);
      self.postMessage({ id, success: true, info: { ready } });
    }
  } catch (err) {
    self.postMessage({ id, success: false, error: err.message });
  } finally {
    if (type === 'oneClickFix') stopped.delete(id);
  }
};
