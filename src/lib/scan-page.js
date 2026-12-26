// The Scan button's work on one page: find its edges, straighten it, clean it up.
import { getWorker } from './image-worker-client';

const model = (name) => new URL(`models/${name}`, document.baseURI).href;
export const MODELS = {
  modelUrl: model('uvdoc-v1.onnx'),
  finderUrl: model('page-finder-v1.onnx'),
  restoreUrl: model('magic-pro-v3.onnx'),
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

// Resolves { src, width, height, info }; onMessage is told how far it is.
export async function scanPage(page, onMessage, message = 'Scanning the page...') {
  onMessage(message);
  const { data, width, height, info } = await getWorker().process(
    'oneClickFix',
    { imageData: await pixelsOf(page), width: page.width, height: page.height, style: 'magic', ...MODELS },
    ({ stage, fraction }) => {
      const percent = fraction == null ? '' : ` ${Math.round(fraction * 100)}%`;
      const downloading = fraction !== 1 && DOWNLOADS[stage];
      onMessage(downloading ? `Downloading the ${downloading} (first time only)...${percent}` : DOWNLOADS[stage] ? message : message + percent);
    },
  );
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const src = canvas.toDataURL('image/png');
  canvas.width = 0;
  return { src, width, height, info };
}
