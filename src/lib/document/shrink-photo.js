// Makes a photo smaller by averaging. Picking single pixels out of a photo much
// finer than the result would drop thin strokes and add grain.
import { withKernels } from "./kernels.js";
const WORTH = 1.15; // times smaller, below which picking loses nothing

// Which source pixels each of `to` new ones covers, and how much of each.
function shares(from, to) {
  const size = from / to, taps = Math.ceil(size) + 1;
  const first = new Int32Array(to), weights = new Float32Array(to * taps);
  for (let i = 0; i < to; i++) {
    const start = i * size, end = Math.min(from, start + size);
    first[i] = Math.floor(start);
    for (let k = 0; k < taps; k++) weights[i * taps + k] = Math.max(0, Math.min(end, first[i] + k + 1) - Math.max(start, first[i] + k)) / size;
  }
  return { first, weights, taps };
}

// RGBA data averaged down to w × h; the result is opaque.
export function averageDown(data, width, height, w, h) {
  const across = shares(width, w), down = shares(height, h);
  const out = new Uint8ClampedArray(w * h * 4), row = new Float32Array(w * 3), sum = new Float32Array(w * 3);
  let ready = -1; // the source row that `row` holds, averaged across
  for (let y = 0, o = 0; y < h; y++) {
    sum.fill(0);
    for (let j = 0; j < down.taps; j++) {
      const from = down.first[y] + j, share = down.weights[y * down.taps + j];
      if (!share || from >= height) continue;
      if (from !== ready) {
        for (let x = 0, t = 0, r = 0; x < w; x++, r += 3) {
          let red = 0, green = 0, blue = 0, p = (from * width + across.first[x]) * 4;
          for (let k = 0; k < across.taps; k++, t++, p += 4) {
            const part = across.weights[t];
            if (part) (red += data[p] * part), (green += data[p + 1] * part), (blue += data[p + 2] * part);
          }
          (row[r] = red), (row[r + 1] = green), (row[r + 2] = blue);
        }
        ready = from;
      }
      for (let i = 0; i < sum.length; i++) sum[i] += row[i] * share;
    }
    for (let i = 0; i < sum.length; i += 3, o += 4) (out[o] = sum[i]), (out[o + 1] = sum[i + 1]), (out[o + 2] = sum[i + 2]), (out[o + 3] = 255);
  }
  return out;
}

// The photo about `times` smaller, and where its points are then. A point
// inside the photo stays inside.
export function shrinkPhoto(data, width, height, times) {
  if (times < WORTH) return { data, width, height, place: (p) => p };
  const w = Math.max(1, Math.round(width / times)), h = Math.max(1, Math.round(height / times));
  const move = (v, from, to) => {
    const moved = ((v + 0.5) * to) / from - 0.5;
    return v < 0 || v > from - 1 ? moved : Math.min(to - 1, Math.max(0, moved));
  };
  return { data: averageDown(data, width, height, w, h), width: w, height: h, place: (p) => ({ x: move(p.x, width, w), y: move(p.y, height, h) }) };
}

// The three colors of an RGBA picture as planes of the means of cells, `cell`
// pixels a side.
export function cellMeans(data, width, height, cell) {
  const w = Math.ceil(width / cell), h = Math.ceil(height / cell), n = w * h;
  const fast = withKernels([data.length, 12 * n], (kernels, [from, to], memory) => {
    new Uint8Array(memory, from, data.length).set(data);
    kernels.cells(from, width, height, cell, to, w, h);
    return [0, 1, 2].map((c) => new Float32Array(memory, to + 4 * c * n, n).slice());
  });
  if (fast) return fast;
  const planes = [0, 1, 2].map(() => new Float32Array(n)), count = new Float32Array(n), [reds, greens, blues] = planes;
  for (let y = 0, p = 0; y < height; y++)
    for (let i = Math.floor(y / cell) * w, x = 0; x < width; i++) {
      const end = Math.min(width, x + cell);
      let red = 0, green = 0, blue = 0;
      count[i] += end - x;
      for (; x < end; x++, p += 4) (red += data[p]), (green += data[p + 1]), (blue += data[p + 2]);
      (reds[i] += red), (greens[i] += green), (blues[i] += blue);
    }
  for (const plane of planes) for (let i = 0; i < plane.length; i++) plane[i] /= count[i];
  return planes;
}
