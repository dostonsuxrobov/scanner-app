// Takes away the smudges the cleaning network leaves on creased or shaded
// paper: wide dark areas in its answer where the photo shows nothing but paper.
// Print is never that wide, and wide things that are printed (black bars,
// logos, highlights) differ from the paper around them in the photo too.
import { closing } from "./fast-filters.js";

const CELL = 4; // pixels; smudges are judged on a smaller picture
const STROKE = 3; // cells: dark lines up to twice this wide are print
const BAR = 20; // cells: up to twice this wide, bars are told from the paper around
const SMUDGE = 245; // paper darker than this in the answer needs a look
const PRINTED = 0.8, PLAIN = 0.92; // how bright the photo is there, next to its paper
const PUSH = 0.35, DEEP = 60; // extra brightness against the grain in smudges this much too dark
const COLORED = 0.35, GREY = 0.2; // saturation of what the network drew
const BLACK = 0.3, SHADED = 0.4; // paper this dark next to the page's may be a wide bar

const ramp = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));

// The three colors of an RGBA picture as planes of cell means.
function shrink(data, width, height, w, h) {
  const planes = [0, 1, 2].map(() => new Float32Array(w * h)), count = new Float32Array(w * h), [reds, greens, blues] = planes;
  for (let y = 0, p = 0; y < height; y++)
    for (let i = Math.floor(y / CELL) * w, x = 0; x < width; i++) {
      const end = Math.min(width, x + CELL);
      let red = 0, green = 0, blue = 0;
      count[i] += end - x;
      for (; x < end; x++, p += 4) (red += data[p]), (green += data[p + 1]), (blue += data[p + 2]);
      (reds[i] += red), (greens[i] += green), (blues[i] += blue);
    }
  for (const plane of planes) for (let i = 0; i < plane.length; i++) plane[i] /= count[i];
  return planes;
}

// Cleans the network's answer (RGBA, in place), given the photo it was made from.
export function clearSmudges(data, photo, width, height) {
  const w = Math.ceil(width / CELL), h = Math.ceil(height / CELL);
  const wide = shrink(data, width, height, w, h).map((plane) => closing(plane, w, h, STROKE));
  if (!wide.some((plane) => plane.some((v) => v < SMUDGE))) return data;
  const seen = shrink(photo, width, height, w, h).map((plane) => closing(plane, w, h, STROKE));
  const paper = seen.map((plane) => closing(plane, w, h, BAR));
  const light = (i) => Math.max(1, paper[0][i], paper[1][i], paper[2][i]);
  const usual = Float32Array.from(paper[0], (_, i) => light(i)).sort()[Math.floor(w * h * 0.5)];
  const gain = wide.map((plane) => new Float32Array(plane.length).fill(1));
  const touched = new Uint8Array(w * h), rows = new Uint8Array(h);
  for (let i = 0; i < w * h; i++) {
    const most = Math.max(1, wide[0][i], wide[1][i], wide[2][i]), least = Math.min(wide[0][i], wide[1][i], wide[2][i]);
    if (least >= SMUDGE) continue;
    const next = Math.min(...seen.map((plane, c) => plane[i] / Math.max(1, paper[c][i])));
    const clear = ramp(next, PRINTED, PLAIN) * (1 - ramp(1 - least / most, GREY, COLORED)) * ramp(light(i) / usual, BLACK, SHADED);
    const push = 1 + PUSH * ramp(SMUDGE - least, 0, DEEP);
    for (let c = 0; c < 3; c++) gain[c][i] = 1 + clear * ((255 * push) / Math.max(1, wide[c][i]) - 1);
    if (clear) touched[i] = rows[Math.floor(i / w)] = 1;
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / CELL - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), t = fy - y0;
    if (!rows[y0] && !rows[y1]) continue;
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / CELL - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), s = fx - x0;
      if (!touched[y0 * w + x0] && !touched[y0 * w + x1] && !touched[y1 * w + x0] && !touched[y1 * w + x1]) continue;
      for (let c = 0; c < 3; c++) {
        const g = gain[c];
        data[p + c] *= (g[y0 * w + x0] * (1 - s) + g[y0 * w + x1] * s) * (1 - t) + (g[y1 * w + x0] * (1 - s) + g[y1 * w + x1] * s) * t;
      }
    }
  }
  return data;
}
