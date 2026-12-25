// Which pixels of a photo belong to the page (rather than the desk, a hand, or
// another sheet), at low resolution, and what can be told from it.
import { closing } from "./fast-filters.js";
import { lightMap } from "./light-map.js";
import { downscale } from "./luminance.js";
import { dilate, fillHoles, labelRegions, regionMask } from "./regions.js";

const MASK_SIZE = 512;
const TEXT = 3; // px: strokes this thin are closed over

// Returns { mask, areas, colors: [r, g, b], width, height, scale }; mask is 1
// on the page, everything printed inside it included, and areas labels the
// separate even areas of the photo (0 between them).
export function pageMask(data, width, height) {
  const colors = [0, 1, 2].map((c) => {
    const plane = new Float32Array(width * height);
    for (let i = 0, p = c; i < plane.length; i++, p += 4) plane[i] = data[p];
    return downscale(plane, width, height, MASK_SIZE);
  });
  const { width: w, height: h, scale } = colors[0];
  const planes = colors.map((m) => closing(m.gray, w, h, TEXT));
  // Paper areas split by printed lines belong together; the largest group is
  // the page, with everything it surrounds.
  const { paper, areas } = lightMap(planes, w, h);
  const { labels, sizes } = labelRegions(dilate(paper, w, h, 1), w, h);
  let page = 0;
  for (let a = 1; a < sizes.length; a++) if (!page || sizes[a] > sizes[page]) page = a;
  const mask = fillHoles(regionMask(labels, page || -1), w, h);
  return { mask, areas, colors: planes, width: w, height: h, scale };
}

// Index of a photo position in the mask, or -1 outside the photo.
export function maskIndex(page, point) {
  const x = Math.round(point.x * page.scale), y = Math.round(point.y * page.scale);
  return x >= 0 && y >= 0 && x < page.width && y < page.height ? y * page.width + x : -1;
}

export function maskBounds({ mask, width, height, scale }) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = (i - x) / width;
    x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const at = (x, y) => ({ x: x / scale, y: y / scale });
  return [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
}

function insidePolygon(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// The areas an outline (photo pixels) and the page share, cover together, and
// the outline's own, sampled on a coarse lattice.
function overlap(page, outline) {
  const polygon = outline.map((p) => ({ x: p.x * page.scale, y: p.y * page.scale }));
  let both = 0, either = 0, own = 0;
  for (let y = 2; y < page.height; y += 5)
    for (let x = 2; x < page.width; x += 5) {
      const a = page.mask[y * page.width + x] === 1, b = insidePolygon(polygon, x, y);
      if (a && b) both++;
      if (a || b) either++;
      if (b) own++;
    }
  return { both, either, own };
}

// How well an outline matches the page: shared area over combined area.
export function outlineMatch(page, outline) {
  const { both, either } = overlap(page, outline);
  return either ? both / either : 0;
}

// How much of what an outline surrounds is page.
export function pageShare(page, outline) {
  const { both, own } = overlap(page, outline);
  return own ? both / own : 0;
}
