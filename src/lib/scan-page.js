// The Scan button's work on one page: find its edges, straighten it, clean it up.
import { getWorker } from './image-worker-client';
import { createScanner } from './scan-ahead';

const model = (name) => new URL(`models/${name}`, document.baseURI).href;
export const MODELS = {
  modelUrl: model('flattener-v1.onnx'),
  finderUrl: model('page-finder-v1.onnx'),
  turnerUrl: model('page-turner-v1.onnx'),
  restorer: {
    page: { cleanerUrl: model('cleaner-v1.bin'), modelUrl: model('cleaner-v1.onnx') },
    look: { cleanerUrl: model('second-look-v1.bin'), modelUrl: model('second-look-v1.onnx') },
  },
};

const DOWNLOADS = { download: 'page-flattening AI', 'restore-download': 'page-cleaning AI' };

// Read from the page itself, not from the screen: it may not be the one shown.
async function pixelsOf({ src, width, height }) {
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('the picture could not be read'));
    image.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);
  canvas.width = 0; // phones allow little room for canvases
  return data;
}

// Written in the background: the screen must not freeze, least of all when the
// page is scanned ahead.
async function pngOf(canvas) {
  const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the scan could not be saved'))), 'image/png'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function run(page, onProgress, signal) {
  const { data, width, height, info } = await getWorker().process(
    'oneClickFix',
    { imageData: await pixelsOf(page), width: page.width, height: page.height, style: 'magic', ...MODELS },
    onProgress,
    signal,
  );
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const src = await pngOf(canvas);
  canvas.width = 0;
  return { src, width, height, info };
}

export const scanner = createScanner(run);

// Resolves { src, width, height, info }; onMessage is told how far it is.
export function scanPage(page, onMessage, message = 'Scanning the page...') {
  onMessage(message);
  return scanner.scan(page, ({ stage, fraction }) => {
    const percent = fraction == null ? '' : ` ${Math.round(fraction * 100)}%`;
    const downloading = fraction !== 1 && DOWNLOADS[stage];
    onMessage(downloading ? `Downloading the ${downloading} (first time only)...${percent}` : DOWNLOADS[stage] ? message : message + percent);
  });
}
