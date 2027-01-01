// Input and output of the page finder (page-finder-model.js), and what its
// answer is used for.

import { fastBlur, fastMin } from "./fast-filters.js";
import { fillHoles } from "./regions.js";

export const FINDER_SIDE = 320; // it sees every photo squeezed to this square
const MASK_SIZE = 512; // long side of the mask made from its answer
const SMALLEST = 0.04; // share of the photo; less than this isn't a page
const CLEARLY_OUT = 0.25, CLEARLY_IN = 0.55; // how surely page
const COLORED_PAPER = 0.35; // how much less blue than its brightest color a sheet is
const STRONG = 0.5; // blue's share of the brightest color: only 3 of 1090 photos have less
const NOT_RED = 0.6; // green's share
const SAME_HUE = 0.12, SHADE = 0.45; // difference and darkness of a spot that still is the same paper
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

// Takes in what the network overlooked, given the photo (RGBA): spots that the
// page surrounds and, on colored paper, those that go on in the paper's color.
// Colored paper gets a `tint`: its red, green and blue, the brightest being 1.
export function wholePage(page, data, photoWidth, photoHeight) {
  const { mask, sure, width, height } = page, n = width * height, stack = [];
  const take = (i) => ((mask[i] = 1), (sure[i] = 1));
  fillHoles(mask, width, height).forEach((v, i) => v && !mask[i] && take(i));

  const color = new Uint8Array(3 * n), some = [[], [], []];
  for (let y = 0, i = 0; y < height; y++) {
    const line = Math.min(photoHeight - 1, Math.floor(((y + 0.5) * photoHeight) / height)) * photoWidth;
    for (let x = 0; x < width; x++, i++)
      for (let c = 0, p = (line + Math.min(photoWidth - 1, Math.floor(((x + 0.5) * photoWidth) / width))) * 4; c < 3; c++) {
        color[3 * i + c] = data[p + c];
        if (mask[i] && i % 31 === 0) some[c].push(data[p + c]);
      }
  }
  const paper = some.map((values) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0), most = Math.max(1, ...paper);
  // White paper in the shade is blue: that is no color of its own.
  if (paper[2] === most || 1 - paper[2] / most < COLORED_PAPER) return page;
  // Nobody prints on deep red paper: that is a white sheet in the light of a lamp.
  if (paper[2] / most < STRONG && paper[1] / most > NOT_RED) page.tint = paper.map((v) => Math.max(0.1, v / most));
  // The same color, whatever the light: the shares of red, green and blue.
  const alike = (i) => {
    const high = Math.max(color[3 * i], color[3 * i + 1], color[3 * i + 2], 1);
    return high > most * SHADE && [0, 1, 2].every((c) => Math.abs(color[3 * i + c] / high - paper[c] / most) < SAME_HUE);
  };
  for (let i = 0; i < n; i++) if (mask[i]) stack.push(i);
  while (stack.length) {
    const i = stack.pop(), x = i % width;
    for (const next of [x ? i - 1 : i, x < width - 1 ? i + 1 : i, i - width, i + width])
      if (next >= 0 && next < n && !mask[next] && alike(next)) take(next), stack.push(next);
  }
  return page;
}

// How much of each point of a flattened page to keep, on a grid of CELL pixels:
// 1 on the page, 0 beyond it. toPhoto(u, v) gives the photo position of a point
// of the flattened page, u and v from 0 to 1. With `goingOn`, what the photo's
// edge cuts off counts like the spot on that edge.
function keepMap(width, height, page, toPhoto, goingOn = false) {
  const w = Math.ceil(width / CELL) + 1, h = Math.ceil(height / CELL) + 1;
  const sure = fastMin(page.sure, page.width, page.height, TRIM), keep = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const at = toPhoto(Math.min(1, (x * CELL) / width), Math.min(1, (y * CELL) / height));
      let px = Math.round(at.x * page.scale), py = Math.round(at.y * page.scale);
      if (goingOn) (px = Math.min(page.width - 1, Math.max(0, px))), (py = Math.min(page.height - 1, Math.max(0, py)));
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

// Lets the paper go on beyond the page's edge, over the desk and hands: the cleaning network then has no edge to
// mistake for print. In place; whitenAround clears it afterwards.
export function extendPaper(data, width, height, page, toPhoto) {
  const map = keepMap(width, height, page, toPhoto, true);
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
