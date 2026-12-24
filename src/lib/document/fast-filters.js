// Separable single-channel filters on Float32 images whose cost doesn't grow
// with the radius, for full-resolution work. Edges use the pixels available.

const BLOCK = 32;

function transpose(src, width, height) {
  const out = new Float32Array(src.length);
  for (let y0 = 0; y0 < height; y0 += BLOCK)
    for (let x0 = 0; x0 < width; x0 += BLOCK) {
      const y1 = Math.min(height, y0 + BLOCK), x1 = Math.min(width, x0 + BLOCK);
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0, o = x0 * height + y; x < x1; x++, o += height) out[o] = src[row + x];
      }
    }
  return out;
}

function alongRows(src, width, height, line) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) line(src, out, y * width, width);
  return out;
}

// Runs `line(src, dst, start, length)` over every row, then every column
// (as rows of the transposed image, which is far kinder to the cache).
function separable(src, width, height, line) {
  const columns = transpose(alongRows(src, width, height, line), width, height);
  return transpose(alongRows(columns, height, width, line), height, width);
}

const meanLine = (radius) => (from, to, start, length) => {
  const r = Math.min(radius, length - 1);
  let sum = 0;
  for (let i = 0; i < r; i++) sum += from[start + i];
  const end = start + length;
  for (let i = start, count = r; i < end; i++) {
    if (i + r < end) (sum += from[i + r]), count++;
    if (i - r > start) (sum -= from[i - r - 1]), count--;
    to[i] = sum / count;
  }
};

// Running maximum (sign 1) or minimum (sign -1) over 2r+1 pixels, by the van
// Herk method: the line is cut into window-sized blocks, and any window is the
// end of one block plus the start of the next.
function extremeLine(radius, longest, sign) {
  const size = radius * 2 + 1;
  const room = Math.ceil((longest + 2 * radius) / size) * size;
  const padded = new Float32Array(room), ahead = new Float32Array(room), behind = new Float32Array(room);
  return (from, to, start, length) => {
    const used = Math.ceil((length + 2 * radius) / size) * size;
    padded.fill(-Infinity, 0, used);
    for (let i = 0; i < length; i++) padded[radius + i] = sign * from[start + i];
    for (let block = 0; block < used; block += size) {
      let top = -Infinity;
      for (let i = block; i < block + size; i++) {
        if (padded[i] > top) top = padded[i];
        ahead[i] = top;
      }
      top = -Infinity;
      for (let i = block + size - 1; i >= block; i--) {
        if (padded[i] > top) top = padded[i];
        behind[i] = top;
      }
    }
    for (let i = 0; i < length; i++) {
      const a = behind[i], b = ahead[i + size - 1];
      to[start + i] = sign * (a > b ? a : b);
    }
  };
}

// Mean over a (2r+1)² window.
export function fastBlur(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : separable(src, width, height, meanLine(radius));
}

// Stronger of the means along a (2r+1) px horizontal and vertical run: high on
// ruled lines, low on specks and grain.
export function lineSupport(src, width, height, radius) {
  const across = alongRows(src, width, height, meanLine(radius));
  const down = transpose(alongRows(transpose(src, width, height), height, width, meanLine(radius)), height, width);
  for (let i = 0; i < across.length; i++) if (down[i] > across[i]) across[i] = down[i];
  return across;
}

// Brightest and darkest value in a (2r+1)² window.
export function fastMax(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : separable(src, width, height, extremeLine(radius, Math.max(width, height), 1));
}

export function fastMin(src, width, height, radius) {
  return radius < 1 ? Float32Array.from(src) : separable(src, width, height, extremeLine(radius, Math.max(width, height), -1));
}

// Grey-level closing: dark strokes thinner than the window disappear, while
// the outlines of larger areas stay exactly where they are.
export function closing(src, width, height, radius) {
  return fastMin(fastMax(src, width, height, radius), width, height, radius);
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
