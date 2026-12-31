// Clears the edges of a finished page: the cleaning network draws a dark desk or
// a deep shadow there as a wide dark smear. A smear comes in from the edge and
// ends soon. What reaches further, such as a black logo printed to the edge,
// belongs to the page and stays; so do lines and print, which are never as wide.
// In place of the smear comes the photo, evened out by the brightness of its own
// paper, so print that lies in the shadow is kept.
import { closing } from "./fast-filters.js";
import { cellMeans } from "./shrink-photo.js";

const CELL = 4; // pixels; smears are judged on a smaller picture
const STROKE = 3; // cells: dark lines up to twice this wide are print
const DARK = 150; // brightness of a smear's heart; bright colors are paper or marker
const SOFT = 235; // brightness up to which its soft rim belongs to it
const RIM = 12; // cells that the rim is wide at the most
const BAND = 0.12; // share of the page's width or height that a smear may reach in
const SHADOW = 0.4; // brightness of paper in the deepest shadow, next to the page's
const INK = 0.55, PAPER = 0.85; // brightness next to the paper's that becomes black and white

// The brightest color of an RGBA picture, as cell means.
function brightness(data, width, height, w, h) {
  const sum = new Float32Array(w * h), count = new Float32Array(w * h);
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0, row = Math.floor(y / CELL) * w; x < width; x++, p += 4) {
      const i = row + Math.floor(x / CELL);
      (sum[i] += Math.max(data[p], data[p + 1], data[p + 2])), count[i]++;
    }
  for (let i = 0; i < sum.length; i++) sum[i] /= count[i];
  return sum;
}

// data: the finished page (RGBA), changed in place; photo: what it was made from.
export function clearEdges(data, photo, width, height) {
  const w = Math.ceil(width / CELL), h = Math.ceil(height / CELL), n = w * h;
  const wide = closing(brightness(data, width, height, w, h), w, h, STROKE);
  const bx = Math.round(w * BAND), by = Math.round(h * BAND);
  const seen = new Uint8Array(n), smear = new Uint8Array(n);
  // All cells from `region` on that are darker than `limit`, `steps` cells away at the most.
  const spread = (region, limit, steps) => {
    let end = region.length;
    for (let k = 0; k < region.length; k++) {
      if (k === end && ((end = region.length), --steps < 1)) break;
      const i = region[k], x = i % w, y = (i - x) / w;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const next = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[next] || wide[next] >= limit) continue;
        seen[next] = 1;
        region.push(next);
      }
    }
    return region;
  };
  const inside = (i) => i % w >= bx && i % w < w - bx && i >= by * w && i < (h - by) * w;
  let found = false;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x += y === 0 || y === h - 1 ? 1 : w - 1) {
      const i = y * w + x;
      if (seen[i] || wide[i] >= DARK) continue;
      seen[i] = 1;
      const heart = spread([i], DARK, n);
      if (heart.some(inside)) continue;
      for (const k of spread(heart, SOFT, RIM)) smear[k] = 1;
      found = true;
    }
  let pale = false; // at the edge, and not looked at yet
  for (let i = 0; i < n && !pale; i++) pale = !seen[i] && wide[i] < SOFT && (i < w || i >= n - w || i % w === 0 || i % w === w - 1);
  if (!found && !pale) return data;
  // A smear that is paler at the very edge: a shadow if the photo is still fairly
  // bright there, a printed label if it is black.
  const paper = cellMeans(photo, width, height, CELL).map((plane) => closing(plane, w, h, STROKE));
  const bright = paper[0].map((v, i) => Math.max(v, paper[1][i], paper[2][i])), usual = bright.slice().sort()[n >> 1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x += y === 0 || y === h - 1 ? 1 : w - 1) {
      const i = y * w + x;
      if (seen[i] || wide[i] >= SOFT) continue;
      seen[i] = 1;
      const region = spread([i], SOFT, n), heart = region.filter((k) => wide[k] < DARK);
      if (!heart.length || heart.some(inside) || heart.reduce((sum, k) => sum + bright[k], 0) < SHADOW * usual * heart.length) continue;
      for (const k of region) smear[k] = 1;
      found = true;
    }
  if (!found) return data;
  for (let y = 0, p = 0; y < height; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / CELL - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), t = fy - y0;
    for (let x = 0, row = Math.floor(y / CELL) * w; x < width; x++, p += 4) {
      if (!smear[row + Math.floor(x / CELL)]) continue;
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / CELL - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), s = fx - x0;
      for (let c = 0; c < 3; c++) {
        const g = paper[c], here = (g[y0 * w + x0] * (1 - s) + g[y0 * w + x1] * s) * (1 - t) + (g[y1 * w + x0] * (1 - s) + g[y1 * w + x1] * s) * t;
        data[p + c] = (255 * (photo[p + c] / Math.max(1, here) - INK)) / (PAPER - INK);
      }
    }
  }
  return data;
}
