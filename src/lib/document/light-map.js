// Estimates the light falling on a page: what blank paper would look like at
// every point, per color channel.
//
// Light changes gradually across a page, printed areas (highlighter, colored
// boxes, grey table cells) start and end abruptly. So the page, with its text
// already removed, is split into areas along abrupt changes; the main area is
// paper, others count as paper only when they match the paper around them,
// and the light over everything else is filled in from the paper beside it.
// Shadows are therefore light (and get removed) while fills keep their color.
import { fastBlur, fastMin } from "./fast-filters.js";
import { fillGaps } from "./fill-gaps.js";
import { labelRegions } from "./regions.js";

const EDGE = 0.028; // relative change per map pixel that separates areas
const WALL = 1; // map pixels added to each side of an edge
const MIN_AREA = 0.0004; // smaller areas (share of the map) are left to fillGaps
const LARGE_AREA = 0.12; // a plain bright area this big is paper, whatever its tone
const MATCH = 0.06; // how closely another area must match the paper around it
const MAX_TINT = 0.16; // light can be warm or cool, but not colorful
const SHADE = 0.6, SKY = 0.84; // open shade beside sunlit paper dims red at most this far, blue less
const BLUE = 0.86; // red against blue there; grey boxes dim both alike
const ROUNDS = 3;

// Abrupt relative change in any channel.
function edges(maps, width, height) {
  const smooth = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = x ? i - 1 : i, r = x < width - 1 ? i + 1 : i, u = y ? i - width : i, d = y < height - 1 ? i + width : i;
      let change = 0;
      for (const m of maps) change = Math.max(change, Math.hypot(m[r] - m[l], m[d] - m[u]) / 2 / Math.max(24, m[i]));
      smooth[i] = change < EDGE ? 1 : 0;
    }
  // Thicker walls: an area must not leak out through a pinhole in its outline.
  return fastMin(smooth, width, height, WALL);
}

// Mean of each map over every labelled area.
function areaMeans(maps, labels, sizes) {
  return maps.map((m) => {
    const sums = new Float64Array(sizes.length);
    for (let i = 0; i < labels.length; i++) sums[labels[i]] += m[i];
    return sums.map((s, label) => s / (sizes[label] || 1));
  });
}

// maps: [r, g, b] Float32 (0–255) of the page without its text. Returns the
// light per channel, plus `paper` (1 where paper was seen) and `areas` (the
// label of the evenly lit area each pixel is in, 0 between areas).
export function lightMap(maps, width, height) {
  const smooth = edges(maps, width, height);
  const { labels, sizes } = labelRegions(smooth, width, height);
  const means = areaMeans(maps, labels, sizes);
  const total = width * height;
  const tone = sizes.map((_, a) => 0.299 * means[0][a] + 0.587 * means[1][a] + 0.114 * means[2][a]);
  const tint = sizes.map((_, a) => (Math.max(means[0][a], means[1][a], means[2][a]) - Math.min(means[0][a], means[1][a], means[2][a])) / Math.max(1, tone[a]));

  // The main paper area: large, bright, and not colorful.
  let main = 0, best = 0;
  for (let a = 1; a < sizes.length; a++) {
    const score = (sizes[a] / total) ** 0.5 * tone[a] ** 2 * (tint[a] > MAX_TINT * 2 ? 0.2 : 1);
    if (score > best) (best = score), (main = a);
  }
  const isPaper = new Uint8Array(sizes.length);
  isPaper[main] = 1;
  for (let a = 1; a < sizes.length; a++)
    if (sizes[a] > total * LARGE_AREA && tone[a] > tone[main] * 0.6 && Math.abs(tint[a] - tint[main]) < MAX_TINT / 2) isPaper[a] = 1;

  const radius = Math.max(2, Math.round(Math.max(width, height) * 0.02));
  const known = new Uint8Array(total);
  let light = maps;
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < total; i++) known[i] = isPaper[labels[i]] && labels[i] ? 1 : 0;
    light = maps.map((m) => fillGaps(m, known, width, height, radius, fastBlur));
    // Areas as bright as the light over them, and of its color, are paper too.
    const ratios = maps.map((m, c) => areaMeans([m.map((v, i) => v / Math.max(1, light[c][i]))], labels, sizes)[0]);
    let grew = false;
    for (let a = 1; a < sizes.length; a++) {
      if (isPaper[a] || sizes[a] < total * MIN_AREA) continue;
      const [r, g, b] = ratios.map((m) => m[a]);
      const matches = [r, g, b].every((v) => v > 1 - MATCH && v < 1 + MATCH * 3);
      // Beside sunlit paper, paper in the shade looks blue: the sky lights it.
      const shaded = sizes[a] > total * LARGE_AREA && b > SKY && b > g && g > r && r > SHADE && r < b * BLUE;
      if (matches || shaded) (isPaper[a] = 1), (grew = true);
    }
    if (!grew) break;
  }
  // The strips between areas (soft folds, faint lines) join in where they
  // look like paper, so the light follows creases closely.
  for (let i = 0; i < total; i++) {
    if (known[i] || labels[i]) continue;
    if (maps.every((m, c) => m[i] > light[c][i] * (1 - MATCH) && m[i] < light[c][i] * (1 + MATCH * 3))) known[i] = 1;
  }
  light = maps.map((m) => fastBlur(fillGaps(m, known, width, height, radius, fastBlur), width, height, 2));
  return { light, paper: known, areas: labels };
}
