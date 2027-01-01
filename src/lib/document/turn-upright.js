// Turns a finished page the right way up, as a scanner's pages are. A small
// network looks at the letters and tells how the page lies. Pages it isn't sure
// about, such as empty ones or a photo of a barcode, stay as they are.
import { averageDown } from "./shrink-photo.js";

export const LONG_SIDE = 1280; // px at which the network reads a page
export const SURE = 0.9; // least sureness at which a page is turned

// The page small and grey, as 1 × 1 × h × w floats from 0 to 1.
export function turnInput(data, width, height) {
  const scale = Math.min(1, LONG_SIDE / Math.max(width, height));
  const w = Math.max(16, Math.round(width * scale)), h = Math.max(16, Math.round(height * scale));
  const small = scale < 1 ? averageDown(data, width, height, w, h) : data;
  const grey = new Float32Array(w * h);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) grey[i] = (0.299 * small[p] + 0.587 * small[p + 1] + 0.114 * small[p + 2]) / 255;
  return { grey, width: w, height: h };
}

// votes: how strongly the page seems to lie 0, 1, 2 and 3 quarter turns to the
// left. Returns how many quarter turns to the right it needs.
export function turnNeeded(votes, sure = SURE) {
  const top = Math.max(...votes), odds = Array.from(votes, (v) => Math.exp(v - top));
  const best = odds.indexOf(1);
  return 1 / odds.reduce((a, b) => a + b) > sure ? best : 0;
}

// The page (data, width, height, and toPhoto if it has one) turned to the right.
export function turnRight(page, quarters) {
  if (!quarters) return page;
  const { width: w, height: h, toPhoto } = page;
  const from = new Uint32Array(page.data.buffer, page.data.byteOffset, w * h), to = new Uint32Array(w * h);
  const [W, H] = quarters === 2 ? [w, h] : [h, w];
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) to[quarters === 1 ? x * W + (h - 1 - y) : quarters === 2 ? w * h - 1 - i : (w - 1 - x) * W + y] = from[i];
  const back = { 1: (u, v) => [v, 1 - u], 2: (u, v) => [1 - u, 1 - v], 3: (u, v) => [1 - v, u] }[quarters];
  return { ...page, data: new Uint8ClampedArray(to.buffer), width: W, height: H, toPhoto: toPhoto && ((u, v) => toPhoto(...back(u, v))) };
}
