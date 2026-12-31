// Separable single-channel filters on Float32 images whose cost doesn't grow
// with the radius, for full-resolution work. Edges use the pixels available.

import { withKernels } from "./kernels.js";

// Runs compiled filters on a Float32 image, which starts and ends in the first
// of two places; null if it can't.
const compiled = (src, workBytes, run) =>
  withKernels([src.length * 4, src.length * 4, workBytes], (kernels, [from, to, work], memory) => {
    new Float32Array(memory, from, src.length).set(src);
    run(kernels, from, to, work);
    return new Float32Array(memory, from, src.length).slice();
  });

// Both directions run row by row through memory, which the cache likes: along
// the columns, a whole row of windows moves down at once.

function meanAcross(src, width, height, radius) {
  const out = new Float32Array(src.length), r = Math.min(radius, width - 1);
  for (let y = 0, start = 0; y < height; y++, start += width) {
    let sum = 0;
    for (let i = 0; i < r; i++) sum += src[start + i];
    const end = start + width;
    for (let i = start, count = r; i < end; i++) {
      if (i + r < end) (sum += src[i + r]), count++;
      if (i - r > start) (sum -= src[i - r - 1]), count--;
      out[i] = sum / count;
    }
  }
  return out;
}

function meanDown(src, width, height, radius) {
  const out = new Float32Array(src.length), r = Math.min(radius, height - 1), sums = new Float64Array(width);
  const add = (y) => { for (let x = 0, i = y * width; x < width; x++, i++) sums[x] += src[i]; };
  for (let y = 0; y < r; y++) add(y);
  for (let y = 0, count = r; y < height; y++) {
    if (y + r < height) add(y + r), count++;
    if (y > r) {
      for (let x = 0, i = (y - r - 1) * width; x < width; x++, i++) sums[x] -= src[i];
      count--;
    }
    for (let x = 0, i = y * width; x < width; x++, i++) out[i] = sums[x] / count;
  }
  return out;
}

// Running maximum (sign 1) or minimum (sign -1) over 2r+1 pixels, by the van
// Herk method: the line is cut into window-sized blocks, and any window is the
// end of one block plus the start of the next.
function extremeAcross(src, width, height, radius, sign) {
  const size = radius * 2 + 1, used = Math.ceil((width + 2 * radius) / size) * size;
  const padded = new Float32Array(used).fill(-Infinity), ahead = new Float32Array(used), behind = new Float32Array(used);
  const out = new Float32Array(src.length);
  for (let start = 0; start < src.length; start += width) {
    for (let i = 0; i < width; i++) padded[radius + i] = sign * src[start + i];
    for (let block = 0; block < used; block += size) {
      let top = -Infinity;
      for (let i = block; i < block + size; i++) ahead[i] = top = Math.max(top, padded[i]);
      top = -Infinity;
      for (let i = block + size - 1; i >= block; i--) behind[i] = top = Math.max(top, padded[i]);
    }
    for (let i = 0; i < width; i++) out[start + i] = sign * Math.max(behind[i], ahead[i + size - 1]);
  }
  return out;
}

function extremeDown(src, width, height, radius, sign) {
  const size = radius * 2 + 1, out = new Float32Array(src.length);
  const behind = new Float32Array(size * width), ahead = new Float32Array(width);
  for (let block = 0; block < height; block += size) {
    // For each row of the block, the extreme from there to the block's end. The
    // block's row k is the picture's row block + k - radius.
    for (let k = size - 1; k >= 0; k--) {
      const y = block + k - radius, o = k * width, inside = y >= 0 && y < height, from = y * width;
      for (let x = 0; x < width; x++) {
        const v = inside ? sign * src[from + x] : -Infinity;
        behind[o + x] = k < size - 1 ? Math.max(v, behind[o + width + x]) : v;
      }
    }
    ahead.fill(-Infinity);
    for (let k = 0; k < size && block + k < height; k++) {
      const y = block + k + radius, o = k * width, to = (block + k) * width;
      if (k && y < height) for (let x = 0, from = y * width; x < width; x++) ahead[x] = Math.max(ahead[x], sign * src[from + x]);
      for (let x = 0; x < width; x++) out[to + x] = sign * Math.max(behind[o + x], ahead[x]);
    }
  }
  return out;
}

// Mean over a (2r+1)² window.
export function fastBlur(src, width, height, radius) {
  if (radius < 1) return Float32Array.from(src);
  const fast = compiled(src, width * 8, (k, from, to, work) => {
    k.meanAcross(from, to, width, height, radius);
    k.meanDown(to, from, width, height, radius, work);
  });
  return fast ?? meanDown(meanAcross(src, width, height, radius), width, height, radius);
}

// Stronger of the means along a (2r+1) px horizontal and vertical run: high on
// ruled lines, low on specks and grain.
export function lineSupport(src, width, height, radius) {
  const across = meanAcross(src, width, height, radius), down = meanDown(src, width, height, radius);
  for (let i = 0; i < across.length; i++) if (down[i] > across[i]) across[i] = down[i];
  return across;
}

// The windows' brightest (1) or darkest (-1) values, one after the other.
function extremes(src, width, height, radius, signs) {
  const size = radius * 2 + 1, work = Math.max(12 * (width + 2 * radius + size), (size + 1) * width) * 4;
  const fast = compiled(src, work, (k, from, to, room) => {
    for (const sign of signs) {
      k.extremeAcross(from, to, width, height, radius, sign, room);
      k.extremeDown(to, from, width, height, radius, sign, room);
    }
  });
  return fast ?? signs.reduce((image, sign) => extremeDown(extremeAcross(image, width, height, radius, sign), width, height, radius, sign), src);
}

// Brightest and darkest value in a (2r+1)² window.
export function fastMax(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : extremes(src, width, height, radius, [1]);
}

export function fastMin(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : extremes(src, width, height, radius, [-1]);
}

// Grey-level closing: dark strokes thinner than the window disappear, while
// the outlines of larger areas stay exactly where they are.
export function closing(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : extremes(src, width, height, radius, [1, -1]);
}

// Edge-preserving smoothing (self-guided filter): variation well below
// `edge` is averaged away, steps well above it are kept. The filter's
// coefficients vary slowly, so they are worked out at half size.
export function smoothKeepingEdges(src, width, height, radius, edge) {
  const w = (width + 1) >> 1, h = (height + 1) >> 1, r = Math.max(1, radius >> 1);
  const small = new Float32Array(w * h), square = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = Math.min(height - 1, y * 2) * width, b = Math.min(height - 1, y * 2 + 1) * width;
      const l = Math.min(width - 1, x * 2), m = Math.min(width - 1, x * 2 + 1);
      const v = (src[a + l] + src[a + m] + src[b + l] + src[b + m]) / 4;
      small[y * w + x] = v;
      square[y * w + x] = v * v;
    }
  const mean = fastBlur(small, w, h, r), meanSq = fastBlur(square, w, h, r);
  for (let i = 0; i < small.length; i++) {
    const variance = Math.max(0, meanSq[i] - mean[i] * mean[i]);
    small[i] = variance / (variance + edge * edge);
    square[i] = mean[i] * (1 - small[i]);
  }
  const gain = fastBlur(small, w, h, r), offset = fastBlur(square, w, h, r);
  const out = new Float32Array(src.length);
  for (let y = 0, i = 0; y < height; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y - 0.5) / 2)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), t = fy - y0;
    for (let x = 0; x < width; x++, i++) {
      const fx = Math.min(w - 1, Math.max(0, (x - 0.5) / 2)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), s = fx - x0;
      const a = y0 * w, b = y1 * w;
      const g = (gain[a + x0] * (1 - s) + gain[a + x1] * s) * (1 - t) + (gain[b + x0] * (1 - s) + gain[b + x1] * s) * t;
      const o = (offset[a + x0] * (1 - s) + offset[a + x1] * s) * (1 - t) + (offset[b + x0] * (1 - s) + offset[b + x1] * s) * t;
      out[i] = g * src[i] + o;
    }
  }
  return out;
}

// Steepens the edges of areas: where the window holds a clear step, each pixel
// moves to whichever side of it is nearer. `from`–`to` is the step height
// over which this sets in.
export function steepenEdges(src, width, height, radius, from, to) {
  const high = fastMax(src, width, height, radius), low = fastMin(src, width, height, radius);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const step = high[i] - low[i], v = src[i];
    const t = Math.min(1, Math.max(0, (step - from) / (to - from)));
    out[i] = v + ((high[i] - v < v - low[i] ? high[i] : low[i]) - v) * t;
  }
  return fastBlur(out, width, height, 1);
}
