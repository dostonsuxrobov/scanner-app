// The "magic" look, for when the cleaning network can't be used: rebuilds a photographed page as a clean, high-contrast scan.
//
// Instead of adjusting the photo's pixels, the page is taken apart into three
// layers, each is cleaned on its own, and the page is put back together:
//   light — shadows, uneven lighting, color casts        → removed
//   fill  — paper, highlighter, colored boxes, pictures  → paper pure white,
//           colors even and vivid
//   ink   — print, handwriting, stamps, table lines      → solid, crisp, and
//           equally strong whether the original is bold or faint
// Nothing is invented: a stroke is only drawn where the photo has one.
import { closing, fastBlur, fastMax, fastMin, lineSupport, smoothKeepingEdges, steepenEdges } from "./fast-filters.js";
import { lightMap } from "./light-map.js";
import { downscale } from "./luminance.js";
import { labelRegions } from "./regions.js";

const LIGHT_MAP_SIZE = 512;
// Sizes, as shares of the page's long side.
const STROKE = 0.0052; // half the thickest stroke that counts as ink
const REACH = 0.0045; // how far around a stroke its strength is judged
const DETAIL = 0.0013; // blur of the photo that sharpening undoes
const EDGE_WIDTH = 0.0016; // half the blurred edge of a colored area
const RUN = 0.012; // half the length over which a faint ruled line adds up
const GRAIN = 0.02; // neighbourhood in which grain is measured
const SPECK = 0.0042; // side of the largest mark that can be a speck
const BROAD = 0.0032; // half the width from which a stroke shows its true tone

// Fill: distance from blank paper (0–1) below which it is paper, and above
// which it is certainly printed.
const PAPER_NEAR = 0.07, PAPER_FAR = 0.11;
const BOX_EASE = 0.055; // how much sooner it counts as printed inside a printed box
const TINT_WEIGHT = 1.3; // color counts more than brightness: shadows are grey
const PIVOT = 0.84, VIVID = 1.7; // channels above/below the pivot are pushed apart

// Ink: contrast (0–1) with the fill behind it.
const INK = 0.12; // clearly a stroke rather than grain
const FAINT = 0.075, CLEAR = 0.16; // below: show-through; above: ink
const FAINT_GRAIN = 2.6, CLEAR_GRAIN = 5; // the same, in multiples of the grain
// Low light across crumpled paper covers it in marks as strong as faint print.
// Where this share of an area is marked, only marks stronger than that count.
const ROUGH_FROM = 0.55, ROUGH_FULL = 0.85;
const STRONG = 0.4; // contrast that only print has
const PRINT_FROM = 0.07, PRINT_FULL = 0.16; // with this share of it, it is fine print
const ROUGH_FAINT = 0.3, ROUGH_CLEAR = 0.46;
const ROUGH_LOW = 0.42, ROUGH_HIGH = 0.68; // the same for EDGE_LOW, EDGE_HIGH
const WEAKEST = 0.14; // strokes are judged against at least this strength
const SHARPEN = 0.9;
const NEAR = 0.0014, NEAR_SHARE = 0.35; // thin strokes are also judged by themselves
const EDGE_LOW = 0.2, EDGE_HIGH = 0.54; // where a stroke starts and is solid
const COLOR_FROM = 0.085, COLOR_FULL = 0.15; // ink color spread: black vs. colored
const COLOR_GAIN = 3.8;
const GREY_FROM = 0.14, GREY_FULL = 0.28; // broad strokes this much lighter than black are grey
const MAX_CAST = 0.1; // most that haze is assumed to tint black ink
const MAX_BLACK = 0.45; // most that haze is assumed to lift it
const SPECK_STRENGTH = 0.34; // small marks weaker than this are specks
// So are ones this much fainter than the print around them, but only when far
// smaller than a hyphen or a piece of a letter: losing those is worse.
const SPECK_SHARE = 0.38, TINY = 0.2;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (from, to, v) => {
  const t = clamp01((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

// Pushes a channel (relative to the color's brightest) away from the pivot.
const saturate = (v) => (v < PIVOT ? PIVOT * (v / PIVOT) ** VIVID : 1 - (1 - PIVOT) * ((1 - v) / (1 - PIVOT)) ** VIVID);

// Reads a small map at full-resolution positions along one row (bilinear).
function rowSampler(map, w, h, width, height) {
  const cols = new Int32Array(width), fracs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5));
    cols[x] = Math.min(Math.max(0, w - 2), Math.floor(fx));
    fracs[x] = fx - cols[x];
  }
  const right = w > 1 ? 1 : 0;
  return (y, out) => {
    const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5));
    const y0 = Math.floor(fy), a = y0 * w, b = Math.min(h - 1, y0 + 1) * w, t = fy - y0;
    for (let x = 0; x < width; x++) {
      const c = cols[x], f = fracs[x];
      out[x] = (map[a + c] * (1 - f) + map[a + c + right] * f) * (1 - t) + (map[b + c] * (1 - f) + map[b + c + right] * f) * t;
    }
  };
}

// Splits the photo into `page` (what is printed, blank paper = 1) and
// `closed` (the same with its strokes closed over), light divided out.
// `inBox` reads, row by row, how surely a pixel is inside a printed box.
export function flattenLight(data, width, height, radius) {
  const n = width * height;
  const page = [0, 1, 2].map((c) => {
    const plane = new Float32Array(n);
    for (let i = 0, p = c; i < n; i++, p += 4) plane[i] = data[p];
    return plane;
  });
  const closed = page.map((plane) => closing(fastBlur(plane, width, height, 1), width, height, radius));
  const small = closed.map((plane) => downscale(plane, width, height, LIGHT_MAP_SIZE));
  const { width: w, height: h } = small[0];
  const { light, paper, areas } = lightMap(small.map((s) => s.gray), w, h);
  const box = fastBlur(Float32Array.from(paper, (v, i) => (!v && areas[i] ? 1 : 0)), w, h, 1);
  const row = new Float32Array(width);
  for (let c = 0; c < 3; c++) {
    const read = rowSampler(light[c], w, h, width, height);
    for (let y = 0; y < height; y++) {
      read(y, row);
      for (let x = 0, i = y * width; x < width; x++, i++) {
        const scale = 1 / Math.max(20, row[x]);
        page[c][i] = Math.min(1.1, page[c][i] * scale);
        closed[c][i] = Math.min(1.1, closed[c][i] * scale);
      }
    }
  }
  return { page, closed, inBox: rowSampler(box, w, h, width, height) };
}

const brightness = ([r, g, b]) => r.map((v, i) => luma(v, g[i], b[i]));

// Root-mean-square contrast of the blank surroundings of every pixel.
function grainLevel(contrast, inked, width, height, radius) {
  const sum = new Float32Array(contrast.length), count = new Float32Array(contrast.length);
  for (let i = 0; i < contrast.length; i++) {
    if (inked[i]) continue;
    sum[i] = contrast[i] * contrast[i];
    count[i] = 1;
  }
  const s = fastBlur(sum, width, height, radius), k = fastBlur(count, width, height, radius);
  return s.map((v, i) => (k[i] > 0.02 ? Math.sqrt(Math.max(0, v / k[i])) : 0));
}

// Haze in front of a page tints all of its dark print alike. That shared
// tint: the median deviation from grey over the page's solid ink.
export function inkCast(tone, weight) {
  const hist = [0, 1, 2].map(() => new Float64Array(201));
  let total = 0;
  for (let i = 0; i < weight.length; i++) {
    if (weight[i] < 0.6) continue;
    const r = tone[0][i] / weight[i], g = tone[1][i] / weight[i], b = tone[2][i] / weight[i], mean = (r + g + b) / 3;
    [r, g, b].forEach((v, c) => hist[c][Math.round(100 + 100 * Math.max(-1, Math.min(1, v - mean)))]++);
    total++;
  }
  return hist.map((h) => {
    let seen = 0, k = 0;
    while (k < 200 && (seen += h[k]) < total / 2) k++;
    return total ? Math.max(-MAX_CAST, Math.min(MAX_CAST, (k - 100) / 100)) : 0;
  });
}

// How light the page's solid black comes out: haze and glare lift it.
function blackLevel(lum, solid) {
  const hist = new Uint32Array(101);
  let total = 0;
  for (let i = 0; i < lum.length; i++) if (solid[i] > 0.7) hist[Math.round(100 * clamp01(lum[i]))]++, total++;
  let seen = 0, k = 0;
  while (total && k < 100 && (seen += hist[k]) < total * 0.04) k++;
  return total ? Math.min(MAX_BLACK, k / 100) : 0;
}

// Removes small marks that are weak, or much fainter than the print around
// them: dust, grain, copier noise.
function removeSpecks(cover, contrast, strength, width, height, largest) {
  const { labels, sizes } = labelRegions(cover.map((v) => (v > 0.15 ? 1 : 0)), width, height);
  const around = new Float32Array(sizes.length), own = new Float32Array(sizes.length);
  for (let i = 0; i < labels.length; i++) {
    const a = labels[i];
    if (strength[i] > around[a]) around[a] = strength[i];
    if (contrast[i] > own[a]) own[a] = contrast[i];
  }
  for (let i = 0; i < cover.length; i++) {
    const a = labels[i];
    if (!a || (sizes[a] < largest && (around[a] < SPECK_STRENGTH || (sizes[a] < largest * TINY && own[a] < around[a] * SPECK_SHARE)))) cover[i] = 0;
  }
}

// Works in place on RGBA data.
export function magicPro(data, width, height) {
  const n = width * height, long = Math.max(width, height);
  const px = (share, least = 1) => Math.max(least, Math.round(long * share));
  const { page, closed, inBox } = flattenLight(data, width, height, px(STROKE, 2));

  // Fill: the page itself where it is blank, closed over where there is ink.
  const pageLum = brightness(page), closedLum = brightness(closed);
  const inked = fastMax(closedLum.map((v, i) => v - pageLum[i]), width, height, px(0.0008));
  for (let i = 0; i < n; i++) inked[i] = inked[i] > INK ? 1 : 0;
  const fill = closed.map((plane, c) => smoothKeepingEdges(plane.map((v, i) => (inked[i] ? v : page[c][i])), width, height, px(0.0025, 2), 0.05));
  const fillLum = brightness(fill);

  // Ink: how much darker than its fill each pixel is, sharpened.
  const contrast = fillLum.map((v, i) => (v - pageLum[i]) / Math.max(0.75, v));
  const grain = grainLevel(contrast, inked, width, height, px(GRAIN));
  const support = lineSupport(contrast, width, height, px(RUN));
  const soft = fastBlur(contrast, width, height, px(DETAIL));
  for (let i = 0; i < n; i++) contrast[i] += (contrast[i] - soft[i]) * SHARPEN;
  const reach = px(REACH, 2);
  const strength = fastBlur(fastMax(contrast, width, height, reach), width, height, reach);

  // Ink color, averaged along the stroke so that its edges don't fringe.
  const weight = new Float32Array(n);
  const tone = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const solid = clamp01(contrast[i] / Math.max(WEAKEST, strength[i]));
    if (solid < 0.4) continue;
    const w = (weight[i] = solid ** 3);
    for (let c = 0; c < 3; c++) tone[c][i] = w * clamp01(page[c][i]);
  }
  const cast = inkCast(tone, weight);
  const spread = px(0.002);
  const weightSum = fastBlur(weight, width, height, spread);
  const toneSum = tone.map((t) => fastBlur(t, width, height, spread));

  // A broad stroke shows its true tone (a grey stamp stays grey); a thin one
  // is always lightened by blur, so it is drawn as dark as ink gets.
  const broad = px(BROAD);
  const around = fastMax(soft, width, height, reach), solid = fastMin(soft, width, height, broad);
  for (let i = 0; i < n; i++) solid[i] = clamp01(solid[i] / Math.max(WEAKEST, around[i]));
  const black = blackLevel(pageLum, solid);
  const breadth = fastBlur(fastMax(solid, width, height, Math.round(broad * 1.6)), width, height, broad);

  const marked = fastBlur(inked, width, height, px(GRAIN));
  const strong = fastBlur(contrast.map((v) => (v > STRONG ? 1 : 0)), width, height, px(GRAIN));
  const near = fastMax(contrast, width, height, px(NEAR));
  const cover = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.max(WEAKEST, strength[i] ** (1 - NEAR_SHARE) * Math.max(0.3 * strength[i], near[i]) ** NEAR_SHARE);
    const rough = ramp(ROUGH_FROM, ROUGH_FULL, marked[i]) * ramp(PRINT_FULL, PRINT_FROM, strong[i]);
    const between = (a, b) => a + (b - a) * rough;
    const evidence = between(Math.max(strength[i], support[i] * 2.4), near[i]);
    const seen = ramp(Math.max(between(FAINT, ROUGH_FAINT), grain[i] * FAINT_GRAIN), Math.max(between(CLEAR, ROUGH_CLEAR), grain[i] * CLEAR_GRAIN), evidence);
    cover[i] = ramp(between(EDGE_LOW, ROUGH_LOW) * s, between(EDGE_HIGH, ROUGH_HIGH) * s, contrast[i]) * seen * (0.65 + 0.35 * ramp(0.1, 0.3, strength[i]));
  }
  removeSpecks(cover, contrast, strength, width, height, px(SPECK) ** 2);

  const area = fill.map((plane) => steepenEdges(plane, width, height, px(EDGE_WIDTH), 0.07, 0.14));
  const ink = [0, 0, 0], back = [0, 0, 0], boxed = new Float32Array(width);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (i % width === 0) inBox(i / width, boxed);
    for (let c = 0; c < 3; c++) back[c] = clamp01(area[c][i]);
    const top = Math.max(back[0], back[1], back[2]), low = Math.min(back[0], back[1], back[2]);
    const lum = luma(back[0], back[1], back[2]);
    const printed = ramp(PAPER_NEAR, PAPER_FAR, Math.max(1 - lum, (top - low) * TINT_WEIGHT) + BOX_EASE * boxed[i % width]);
    if (printed > 0) {
      const vivid = clamp01((top - low) * 4);
      const dark = black * ramp(0.75, 0.4, lum) * (1 - vivid); // black areas are as black as ink
      for (let c = 0; c < 3; c++) {
        const color = back[c] + (saturate(Math.min(1, back[c] / Math.max(0.5, top))) - back[c]) * vivid;
        back[c] = 1 - printed * (1 - clamp01((color - dark) / (1 - dark)));
      }
    } else back[0] = back[1] = back[2] = 1;

    if (cover[i] > 0 && weightSum[i] > 1e-4) {
      for (let c = 0; c < 3; c++) ink[c] = toneSum[c][i] / weightSum[i] - cast[c];
      const hi = Math.max(ink[0], ink[1], ink[2]), lo = Math.min(ink[0], ink[1], ink[2]);
      const tint = luma(ink[0], ink[1], ink[2]);
      const grey = clamp01((tint - black) / (1 - black)) * ramp(black + GREY_FROM, black + GREY_FULL, tint) * ramp(0.45, 0.7, breadth[i]);
      // Print on highlighter shows the highlighter through; it isn't colored.
      const tinted = ramp(COLOR_FROM, COLOR_FULL, hi - lo) * (1 - ramp(0.12, 0.25, top - low));
      for (let c = 0; c < 3; c++) {
        const plain = 0.05 + grey * 0.95;
        const colored = Math.min(0.85, 0.08 + (ink[c] - lo) * COLOR_GAIN);
        ink[c] = plain + (colored - plain) * tinted;
      }
    }
    for (let c = 0; c < 3; c++) data[p + c] = 255 * (back[c] + (ink[c] - back[c]) * cover[i]) + 0.5;
  }
  return data;
}
