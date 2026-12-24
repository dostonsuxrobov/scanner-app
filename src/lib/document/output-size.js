// Size of the straightened page. Near-standard paper (A4, US Letter) snaps
// to the exact ratio, and the result is brought to scanner-like resolution.
import { rectangleAspect } from "./aspect-ratio.js";

const PAPER_RATIOS = [
  [Math.SQRT2, "A4"],
  [11 / 8.5, "Letter"],
];
const SNAP_TOLERANCE = 0.05;
const MAX_LONG_SIDE = 3508; // A4 at 300 ppi
// Small pages are enlarged towards `minLong`, by at most `maxUpscale`.
export const STANDARD_DETAIL = { minLong: 1600, maxUpscale: 2 }; // ~150 ppi for a letter page
export const FINE_DETAIL = { minLong: 2200, maxUpscale: 2.5 }; // 200 ppi, for redrawn text

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// aspect: width / height of the page; measuredLong: its long side in the
// photo (px), which bounds how much detail there is to keep.
export function sizeFromAspect(aspect, measuredLong, { minLong, maxUpscale } = STANDARD_DETAIL) {
  const portrait = aspect <= 1;
  let ratio = portrait ? 1 / aspect : aspect; // long / short
  const paper = PAPER_RATIOS.find(([r]) => Math.abs(ratio - r) / r <= SNAP_TOLERANCE);
  if (paper) ratio = paper[0];
  const longSide = Math.round(Math.min(MAX_LONG_SIDE, Math.max(measuredLong, Math.min(minLong, measuredLong * maxUpscale))));
  const shortSide = Math.round(longSide / ratio);
  return { width: portrait ? shortSide : longSide, height: portrait ? longSide : shortSide, paper: paper ? paper[1] : null };
}

// For a flat page seen in perspective: the true proportions are recovered
// from the four corners (TL, TR, BR, BL) in a photo of imageWidth × imageHeight.
export function pageSize(corners, imageWidth, imageHeight, detail) {
  const [tl, tr, br, bl] = corners;
  const measured = Math.max(dist(tl, tr), dist(bl, br)) / Math.max(dist(tl, bl), dist(tr, br));
  const aspect = rectangleAspect(corners, imageWidth, imageHeight) ?? measured;
  const long = Math.max(dist(tl, tr), dist(bl, br), dist(tl, bl), dist(tr, br));
  return sizeFromAspect(aspect, long, detail);
}
