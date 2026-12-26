// Input and output of the page finder (page-finder-model.js), and what its
// answer is used for.

import { fastBlur, fastMin } from "./fast-filters.js";

export const FINDER_SIDE = 320; // it sees every photo squeezed to this square
const MASK_SIZE = 512; // long side of the mask made from its answer
const SMALLEST = 0.04; // share of the photo; less than this isn't a page
const CLEARLY_OUT = 0.25, CLEARLY_IN = 0.55; // how surely page
const TRIM = 2; // mask pixels: the page is cut this far inside its edge
const CELL = 6, PATCH = 24; // pixels of the flattened page

// The photo averaged down to the network's square: RGB planes, 0 to 1.
export function finderInput(data, width, height) {
  const S = FINDER_SIDE, plane = S * S;
  const out = new Float32Array(3 * plane), count = new Float32Array(plane);
  const tall = Math.max(height, S), wide = Math.max(width, S); // small photos: repeat pixels
  for (let y = 0; y < tall; y++) {
    const row = Math.floor((y * S) / tall) * S, line = Math.floor((y * height) / tall) * width;
    for (let x = 0; x < wide; x++) {
      const i = row + Math.floor((x * S) / wide), p = (line + Math.floor((x * width) / wide)) * 4;
      out[i] += data[p], out[plane + i] += data[p + 1], out[2 * plane + i] += data[p + 2];
      count[i]++;
    }
  }
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) out[c * plane + i] /= 255 * count[i];
  return out;
}

// The network's answer as a page: like pageMask's, with `sure` (0 to 1) in
// place of the areas. Null if there is hardly any page.
export function foundPage(answer, photoWidth, photoHeight) {
  const S = FINDER_SIDE, scale = Math.min(1, MASK_SIZE / Math.max(photoWidth, photoHeight));
  const width = Math.max(1, Math.round(photoWidth * scale)), height = Math.max(1, Math.round(photoHeight * scale));
  const sure = new Float32Array(width * height), mask = new Uint8Array(width * height);
  let area = 0;
  for (let y = 0, i = 0; y < height; y++) {
    const fy = Math.min(S - 1, Math.max(0, ((y + 0.5) * S) / height - 0.5)), y0 = Math.floor(fy), y1 = Math.min(S - 1, y0 + 1), t = fy - y0;
    for (let x = 0; x < width; x++, i++) {
      const fx = Math.min(S - 1, Math.max(0, ((x + 0.5) * S) / width - 0.5)), x0 = Math.floor(fx), x1 = Math.min(S - 1, x0 + 1), s = fx - x0;
      sure[i] = (answer[y0 * S + x0] * (1 - s) + answer[y0 * S + x1] * s) * (1 - t) + (answer[y1 * S + x0] * (1 - s) + answer[y1 * S + x1] * s) * t;
      if (sure[i] > 0.5) mask[i] = 1, area++;
    }
  }
  return area < SMALLEST * mask.length ? null : { mask, sure, width, height, scale };
}

// How much of each point of a flattened page to keep, on a grid of CELL pixels:
// 1 on the page, 0 beyond it. toPhoto(u, v) gives the photo position of a point
// of the flattened page, u and v from 0 to 1.
function keepMap(width, height, page, toPhoto) {
  const w = Math.ceil(width / CELL) + 1, h = Math.ceil(height / CELL) + 1;
  const sure = fastMin(page.sure, page.width, page.height, TRIM), keep = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const at = toPhoto(Math.min(1, (x * CELL) / width), Math.min(1, (y * CELL) / height));
      const px = Math.round(at.x * page.scale), py = Math.round(at.y * page.scale);
      const here = px >= 0 && py >= 0 && px < page.width && py < page.height ? sure[py * page.width + px] : 0;
      keep[i] = Math.min(1, Math.max(0, (here - CLEARLY_OUT) / (CLEARLY_IN - CLEARLY_OUT)));
    }
  return { keep, w };
}

// Blends whatever lies beyond the page into color(x, y, c).
function coverAround(data, width, height, { keep, w }, color) {
  for (let y = 0, p = 0; y < height; y++) {
    const cy = Math.floor(y / CELL), t = y / CELL - cy;
    for (let cx = 0, i = cy * w; cx * CELL < width; cx++, i++) {
      const end = Math.min(width, (cx + 1) * CELL);
      if (keep[i] === 1 && keep[i + 1] === 1 && keep[i + w] === 1 && keep[i + w + 1] === 1) { p += (end - cx * CELL) * 4; continue; }
      for (let x = cx * CELL; x < end; x++, p += 4) {
        const s = x / CELL - cx, k = (keep[i] * (1 - s) + keep[i + 1] * s) * (1 - t) + (keep[i + w] * (1 - s) + keep[i + w + 1] * s) * t;
        if (k < 1) for (let c = 0; c < 3; c++) data[p + c] = data[p + c] * k + color(x, y, c) * (1 - k);
      }
    }
  }
  return data;
}

// Whitens everything beyond the page on a flattened one (RGBA, in place).
export function whitenAround(data, width, height, page, toPhoto) {
  return coverAround(data, width, height, keepMap(width, height, page, toPhoto), () => 255);
}

// Lets the paper go on beyond the page's edge, over the desk, hands and
// whatever the photo cuts off: the cleaning network then has no edge to
// mistake for print. In place; whitenAround clears it afterwards.
export function extendPaper(data, width, height, page, toPhoto) {
  const map = keepMap(width, height, page, toPhoto);
  const w = Math.ceil(width / PATCH), h = Math.ceil(height / PATCH);
  const known = new Float32Array(w * h), colors = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 0; y < height; y += 3)
    for (let x = 0; x < width; x += 3) {
      if (map.keep[Math.round(y / CELL) * map.w + Math.round(x / CELL)] < 1) continue;
      const i = Math.floor(y / PATCH) * w + Math.floor(x / PATCH), p = (y * width + x) * 4;
      known[i]++;
      for (let c = 0; c < 3; c++) colors[c][i] += data[p + c];
    }
  for (let i = 0; i < known.length; i++) if (known[i]) for (const plane of colors) plane[i] /= known[i];
  for (let i = 0; i < known.length; i++) known[i] = known[i] ? 1 : 0;
  // Farther and farther out, each patch takes the mean of those known around it.
  for (let reach = 1; known.includes(0) && reach < 2 * Math.max(w, h); reach *= 2) {
    const near = fastBlur(known, w, h, reach);
    const means = colors.map((plane) => fastBlur(plane.map((v, i) => v * known[i]), w, h, reach));
    for (let i = 0; i < known.length; i++) {
      if (known[i] || near[i] < 1e-3) continue;
      colors.forEach((plane, c) => (plane[i] = means[c][i] / near[i]));
      known[i] = 1;
    }
  }
  return coverAround(data, width, height, map, (x, y, c) => {
    const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / PATCH - 0.5)), fy = Math.min(h - 1, Math.max(0, (y + 0.5) / PATCH - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), s = fx - x0, t = fy - y0;
    const plane = colors[c];
    return (plane[y0 * w + x0] * (1 - s) + plane[y0 * w + x1] * s) * (1 - t) + (plane[y1 * w + x0] * (1 - s) + plane[y1 * w + x1] * s) * t;
  });
}
