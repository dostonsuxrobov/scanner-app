// What the cleaning network can't judge from close up. It reads fine print
// well, but it draws blue stamps nearly black and empties wide areas: black
// logos, marker strokes, colored paper. A second, small network looks at the
// photo at half size, so it sees twice as far. From its picture come the color
// of the ink and everything wide; what is thin stays as it was drawn.
import { fastBlur, fastMax, fastMin } from "./fast-filters.js";
import { inBands, withKernels } from "./kernels.js";
import { averageDown } from "./shrink-photo.js";

const WIDE = 5; // px of the small picture: marks more than twice this wide are filled in
const FAINT = 0.06, CLEAR = 0.14; // darkness from which a wide grey mark counts, such as a printed stripe
const PALE = 0.22, VIVID = 0.36; // likewise for one in color: on bare paper the network sees faint yellow clouds
const DEEPER = 1.15; // the small picture is a little pale
const TRACE = 0.03; // less ink than this says nothing about color
const GREY = 0.2, COLORED = 0.32; // how far from grey ink must be to count as colored: black pen often looks a little blue
const PAINTED = 0.12, BRIGHT = 0.25; // likewise for a highlighter or colored paper under print
const OVER = 0.06, PRINT = 0.16; // how much darker print is than what it stands on
const LIMITS = [TRACE, GREY, COLORED, PAINTED, BRIGHT, OVER, PRINT];

const ramp = (v, from, to) => (v <= from ? 0 : v >= to ? 1 : (v - from) / (to - from));

export function halfSize(data, width, height) {
  const w = Math.max(1, Math.round(width / 2)), h = Math.max(1, Math.round(height / 2));
  return { data: averageDown(data, width, height, w, h), width: w, height: h };
}

// Eight planes of the small picture: ink by channel, fill by channel, and how
// colored and how dark the wide mark there is.
function readSmall({ data, width, height }) {
  const n = width * height, ink = [0, 1, 2].map(() => new Float32Array(n));
  for (let i = 0, p = 0; i < n; i++, p += 4) for (let c = 0; c < 3; c++) ink[c][i] = 1 - data[p + c] / 255;
  const wide = ink.map((plane) => fastMax(fastMin(plane, width, height, WIDE), width, height, WIDE));
  // Blurred, or the square windows would show in the page.
  const around = wide.map((plane) => fastBlur(fastMax(plane, width, height, WIDE), width, height, WIDE));
  const fill = ink.map(() => new Float32Array(n)), hue = new Float32Array(n), depth = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = wide[0][i], g = wide[1][i], b = wide[2][i];
    hue[i] = Math.max(r, g, b) - Math.min(r, g, b);
    depth[i] = (r + g + b) / 3;
    const x = around[0][i], y = around[1][i], z = around[2][i];
    const counts = Math.max(ramp(Math.min(x, y, z), FAINT, CLEAR), ramp(Math.max(x, y, z), PALE, VIVID));
    if (counts) for (let c = 0; c < 3; c++) fill[c][i] = counts * Math.min(1, DEEPER * Math.min(ink[c][i], around[c][i]));
  }
  return [...ink, ...fill, hue, depth];
}

// data: the finished page (RGBA), changed in place; small: the second network's
// picture of the same page.
export function secondLook(data, width, height, small) {
  const planes = readSmall(small), { width: w, height: h } = small, count = planes.length;
  const fast = withKernels([data.length, 4 * count * w * h, 4 * count * w, 4 * LIMITS.length], (kernels, [page, all, row, limits], memory) => {
    const pixels = new Uint8Array(memory, page, data.length), mixed = new Float32Array(memory, all, count * w * h);
    pixels.set(data), new Float32Array(memory, limits, LIMITS.length).set(LIMITS);
    planes.forEach((plane, k) => { for (let i = 0, o = k; i < plane.length; i++, o += count) mixed[o] = plane[i]; });
    inBands(height, (from, to) => kernels.blend(page, width, height, all, w, h, row, limits, from, to));
    data.set(pixels);
    return true;
  });
  if (fast) return;
  const row = new Float32Array(count * w), here = new Float32Array(count);
  const left = new Int32Array(width), right = new Int32Array(width), across = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const at = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5)), first = Math.floor(at);
    (left[x] = count * first), (right[x] = count * Math.min(w - 1, first + 1)), (across[x] = at - first);
  }
  const filled = (o) => row[o + 3] || row[o + 4] || row[o + 5];
  for (let y = 0, p = 0; y < height; y++) {
    const at = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5)), first = Math.floor(at), down = at - first;
    const above = first * w, below = Math.min(h - 1, first + 1) * w;
    for (let k = 0; k < count; k++)
      for (let x = 0, o = k, plane = planes[k]; x < w; x++, o += count) row[o] = plane[above + x] * (1 - down) + plane[below + x] * down;
    for (let x = 0; x < width; x++, p += 4) {
      const a = left[x], b = right[x], t = across[x];
      // Bare paper, as most of a page is, stays as it is.
      if (data[p] === 255 && data[p + 1] === 255 && data[p + 2] === 255 && !filled(a) && !filled(b)) continue;
      for (let k = 0; k < count; k++) here[k] = row[a + k] + (row[b + k] - row[a + k]) * t;
      const dark = 1 - Math.min(data[p], data[p + 1], data[p + 2]) / 255;
      const most = Math.max(here[0], here[1], here[2]);
      let share = 0;
      if (dark && most > TRACE) {
        // Print on a highlighter only looks colored.
        const onColor = ramp(here[6], PAINTED, BRIGHT) * ramp((here[0] + here[1] + here[2]) / 3 - here[7], OVER, PRINT);
        share = (1 - onColor) * ramp(1 - Math.min(here[0], here[1], here[2]) / most, GREY, COLORED);
      }
      for (let c = 0; c < 3; c++) {
        const drawn = 1 - data[p + c] / 255, ink = share ? drawn + share * ((dark * here[c]) / most - drawn) : drawn;
        data[p + c] = Math.round(255 * (1 - Math.max(ink, here[3 + c])));
      }
    }
  }
}
