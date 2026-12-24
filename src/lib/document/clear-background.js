// Whitens whatever of the photo's background a flattened page still includes:
// the desk past a curled corner, fingers holding the sheet, the page below.
//
// Such an area reaches the page's edge and carries on beyond it in the photo.
// A picture or colored band printed up to the edge ends there, so it is kept.
// Every even area is judged by itself: a finger goes, the highlighted cell it
// touches stays. An area that could be paper in a shadow stays too, except where
// it is far too dark: a shaded curl can run into the desk without an edge.
// When in doubt an area stays: a bit of finger does no harm, a lost number does.
import { fastBlur, fastMax, fastMin } from "./fast-filters.js";
import { maskIndex } from "./page-mask.js";
import { dilate, labelRegions } from "./regions.js";

const LONG_CELLS = 400; // resolution of the search
const BEYOND = 0.03; // how far past the edge to look (share of the page)
const SAME_COLOR = 45; // color difference that still counts as carrying on
const CARRIES_ON = 0.6; // share of the area's edge that must
const DARK = 0.38; // brightness, relative to the page's paper, too low for a shadow
const TINTED = 0.2; // color shift, relative to the paper, too strong for a shadow
const THIN = 2; // cells: strips narrower than twice this are outlines, not areas
const FRINGE = 3; // cells: how far a removed area takes its blurred rim along
const GROW = 1; // cells

function colorAt(page, point) {
  const i = maskIndex(page, point);
  return i < 0 ? null : page.colors.map((m) => m[i]);
}

// Mean color of the page's paper.
function paperColor(page) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < page.mask.length; i++) {
    if (!page.mask[i] || !page.areas[i]) continue;
    page.colors.forEach((m, c) => (sum[c] += m[i]));
    n++;
  }
  return sum.map((s) => Math.max(1, s / Math.max(1, n)));
}

// Whether a color can't be the paper in a shadow: far too dark, or tinted.
const brightness = (color, paper) => Math.max(...color.map((v, c) => v / paper[c]));
const tooDark = (color, paper) => brightness(color, paper) < DARK;
function unlikePaper(color, paper) {
  const high = brightness(color, paper);
  return high < DARK || (high - Math.min(...color.map((v, c) => v / paper[c]))) / high > TINTED;
}

// Labels the page's non-paper cells: one label per even area of the photo,
// and one per busy patch (gravel, fabric) between them.
function groups(page, w, h, at) {
  const labels = new Int32Array(w * h), busy = new Float32Array(w * h);
  let count = 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = maskIndex(page, at(x, y));
      if (i >= 0 && page.mask[i]) continue;
      if (i >= 0 && page.areas[i]) count = Math.max(count, (labels[y * w + x] = page.areas[i]) + 1);
      else busy[y * w + x] = 1;
    }
  const patch = fastMax(fastMin(busy, w, h, THIN), w, h, THIN);
  // Slivers along the page's edge count however thin they are.
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) if (busy[i] && Math.min(x, y, w - 1 - x, h - 1 - y) <= THIN) patch[i] = 1;
  const patches = labelRegions(patch, w, h);
  for (let i = 0; i < labels.length; i++) if (busy[i] && patches.labels[i]) labels[i] = count + patches.labels[i];
  return { labels, busy, count: count + patches.sizes.length + 1 };
}

// data: the finished page (RGBA, in place). toPhoto(u, v) gives the photo
// position of a point of the page, u and v from 0 to 1. page: from pageMask.
export function clearBackground(data, width, height, page, toPhoto) {
  const cell = Math.max(1, Math.max(width, height) / LONG_CELLS);
  const w = Math.max(2, Math.round(width / cell)), h = Math.max(2, Math.round(height / cell));
  const at = (x, y) => toPhoto((x + 0.5) / w, (y + 0.5) / h);
  const { labels, busy, count } = groups(page, w, h, at);
  const known = new Uint32Array(count), same = new Uint32Array(count);
  const look = (x, y, dx, dy) => {
    const label = labels[y * w + x];
    if (!label) return;
    const edge = at(x, y), inner = at(x - dx, y - dy);
    const inside = colorAt(page, edge), outside = colorAt(page, { x: 2 * edge.x - inner.x, y: 2 * edge.y - inner.y });
    if (!inside || !outside) return;
    known[label]++;
    if (Math.max(...inside.map((v, c) => Math.abs(v - outside[c]))) < SAME_COLOR) same[label]++;
  };
  const reachX = Math.max(1, Math.round(w * BEYOND)), reachY = Math.max(1, Math.round(h * BEYOND));
  for (let x = 0; x < w; x++) look(x, 0, 0, -reachY), look(x, h - 1, 0, reachY);
  for (let y = 0; y < h; y++) look(0, y, -reachX, 0), look(w - 1, y, reachX, 0);

  const paper = paperColor(page);
  const colors = Array.from(labels, (_, i) => colorAt(page, at(i % w, Math.floor(i / w))));
  const sums = Array.from({ length: count }, () => [0, 0, 0]), cells = new Uint32Array(count);
  colors.forEach((color, i) => {
    if (!color || !labels[i]) return;
    color.forEach((v, c) => (sums[labels[i]][c] += v));
    cells[labels[i]]++;
  });
  const foreign = sums.map((sum, a) => cells[a] > 0 && unlikePaper(sum.map((v) => v / cells[a]), paper));
  let remove = Uint8Array.from(labels, (a, i) => (a && (foreign[a] || (colors[i] && tooDark(colors[i], paper))) && known[a] && same[a] >= known[a] * CARRIES_ON ? 1 : 0));
  if (!remove.includes(1)) return data;
  // The rim between a removed area and the page goes too; kept areas don't.
  for (let step = 0; step < FRINGE; step++) {
    const grown = dilate(remove, w, h, 1);
    remove = grown.map((v, i) => (remove[i] || (v && busy[i]) ? 1 : 0));
  }
  const area = fastBlur(Float32Array.from(dilate(remove, w, h, GROW)), w, h, 1);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), t = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), s = fx - x0;
      const share = (area[y0 * w + x0] * (1 - s) + area[y0 * w + x1] * s) * (1 - t) + (area[y1 * w + x0] * (1 - s) + area[y1 * w + x1] * s) * t;
      if (share > 0.45) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
    }
  }
  return data;
}
