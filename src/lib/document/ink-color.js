// Gives colored print its color back where the cleaning network drew it black:
// it is unsure of thin, faded red. The photo decides, word by word, with its
// light and any haze over the page taken out. Bluish print is left as the
// network drew it, because black print in the shade looks just like it.
import { flattenLight, inkCast } from "./magic-pro.js";
import { withKernels } from "./kernels.js";
import { dilate, labelRegions } from "./regions.js";

const STROKE = 0.0052; // share of the page's long side
const JOIN = 0.0014; // half the gap that joins letters into a word, likewise
const DARK = 0.45; // how dark a drawn stroke is, at least, to be judged
const WARM_FROM = 0.055, WARM_FULL = 0.075; // how much redder than blue and green; black print stays below
const DRAWN = 0.12; // color difference that shows the network kept the color
const ON_FILL = 0.12; // print on a highlighter only looks colored
const LIGHTEST = 0.78;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Half-size copies of both pictures. Of every four pixels they keep the one
// drawn darkest, so that thin strokes keep their full color.
function halve(result, photo, width, height) {
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2), size = w * h * 4;
  const fast = withKernels([result.length, photo.length, size, size], (kernels, [after, before, drawn, seen], memory) => {
    new Uint8Array(memory, after, result.length).set(result);
    new Uint8Array(memory, before, photo.length).set(photo);
    kernels.halve(after, before, width, height, drawn, seen, w, h);
    const copy = (at) => new Uint8ClampedArray(memory, at, size).slice();
    return { drawn: copy(drawn), seen: copy(seen), w, h };
  });
  if (fast) return fast;
  const drawn = new Uint8ClampedArray(size), seen = new Uint8ClampedArray(size);
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 4) {
      const first = (2 * y * width + 2 * x) * 4, right = 2 * x + 1 < width ? 4 : 0, below = 2 * y + 1 < height ? width * 4 : 0;
      let best = first, least = Infinity;
      for (let k = 0; k < 4; k++) {
        const p = first + (k & 1 ? right : 0) + (k & 2 ? below : 0);
        const high = Math.max(result[p], result[p + 1], result[p + 2]);
        if (high < least) (least = high), (best = p);
      }
      for (let c = 0; c < 4; c++) (drawn[o + c] = result[best + c]), (seen[o + c] = photo[best + c]);
    }
  return { drawn, seen, w, h };
}

// photo: the flattened page before the network; result: after it, in place.
export function restoreInkColor(result, photo, width, height) {
  const { drawn, seen, w, h } = halve(result, photo, width, height);
  const n = w * h, long = Math.max(w, h);
  const { page, closed } = flattenLight(seen, w, h, Math.max(2, Math.round(long * STROKE)));
  const weight = new Float32Array(n);
  const tone = [0, 1, 2].map(() => new Float32Array(n));
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const dark = 1 - Math.max(drawn[p], drawn[p + 1], drawn[p + 2]) / 255;
    if (dark < DARK) continue;
    weight[i] = dark;
    for (let c = 0; c < 3; c++) tone[c][i] = dark * clamp01(page[c][i]);
  }
  const cast = inkCast(tone, weight);
  const join = Math.max(1, Math.round(long * JOIN));
  const { labels, sizes } = labelRegions(dilate(weight.map((v) => (v ? 1 : 0)), w, h, join), w, h);
  // Per word: its ink's color, and the color behind it.
  const total = new Float64Array(sizes.length);
  const [ink, back] = [tone, closed].map(() => [0, 1, 2].map(() => new Float64Array(sizes.length)));
  for (let i = 0; i < n; i++) {
    if (!weight[i]) continue;
    const a = labels[i];
    total[a] += weight[i];
    for (let c = 0; c < 3; c++) (ink[c][a] += tone[c][i]), (back[c][a] += weight[i] * closed[c][i]);
  }
  const colors = Array.from(sizes, (_, a) => {
    if (!a || !total[a]) return null;
    const behind = back.map((sum) => sum[a] / total[a]);
    if (Math.max(...behind) - Math.min(...behind) > ON_FILL) return null;
    const color = ink.map((sum, c) => sum[a] / total[a] - cast[c]);
    const [r, g, b] = color, floor = Math.min(g, b);
    const share = clamp01((r - Math.max(g, b) - WARM_FROM) / (WARM_FULL - WARM_FROM));
    return share ? color.map((v) => share * LIGHTEST * clamp01((v - floor) / (r - floor))) : null;
  });
  if (!colors.some(Boolean)) return result;
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0, row = (y >> 1) * w; x < width; x++, p += 4) {
      const a = labels[row + (x >> 1)], color = a ? colors[a] : null;
      if (!color) continue;
      if (result[p] - Math.max(result[p + 1], result[p + 2]) > DRAWN * 255) continue;
      const high = Math.max(result[p], result[p + 1], result[p + 2]);
      for (let c = 0; c < 3; c++) result[p + c] += (255 - high) * color[c];
    }
  return result;
}
