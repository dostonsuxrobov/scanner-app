// What the Scan button does: finds the page, flattens it, and cleans it. The app
// uses the "magic" look (`style`); "clean" is a plainer one.
//
// `predictGrid(region)` (optional, async) runs a page-unwarping network
// (UVDoc) on a region of the photo and returns its page grid in photo pixels,
// or null. A flat page is straightened with an exact perspective warp from
// its corners; a curved, folded, or crumpled page is resampled through the
// network's grid. Without the network, flat-page straightening is used.
//
// `findPage()` (optional, async) tells the page from its surroundings (see
// page-finder.js). Without it, the page is found by its even light.
//
// `restore(data, width, height)` (optional, async) cleans the flattened page in
// place with the cleaning network. Without it, or if it fails, the page is
// cleaned by rules instead.
//
// `findTurn(data, width, height)` (optional, async) tells how many quarter turns
// to the right the finished page needs to be upright.
import { detectDocument } from "./detect-document.js";
import { FINE_DETAIL, STANDARD_DETAIL, pageSize, sizeFromAspect } from "./output-size.js";
import { applyPerspectiveTransform, computePerspectiveTransform } from "./perspective.js";
import { averageDown, shrinkPhoto } from "./shrink-photo.js";
import { cleanDocument } from "./clean-document.js";
import { magicPro } from "./magic-pro.js";
import { clearBackground } from "./clear-background.js";
import { extendPaper, whitenAround } from "./page-finder.js";
import { clearEdges } from "./clear-edges.js";
import { clearBorder } from "./clear-border.js";
import { turnRight } from "./turn-upright.js";
import { curvature, surfaceLengths } from "./grid-analysis.js";
import { gridPosition, unwarpWithGrid } from "./grid-unwarp.js";
import { maskBounds, maskIndex, outlineMatch, pageMask, pageShare } from "./page-mask.js";
import { coverPhoto, extendGrid } from "./extend-grid.js";
import { levelGrid } from "./level-grid.js";
import { fastMin } from "./fast-filters.js";
import { GRID_COLS, GRID_ROWS, gridCorners, gridOutline, planeGrid } from "./uvdoc-grid.js";
import { boundsShare, inset, regionAround, sameQuad } from "./page-quad.js";

// Corners are pulled in slightly so no sliver of the background survives.
const INSET = 0.006;
// A page covering less of the photo than this is looked at again, closer up.
const SMALL_PAGE = 0.5;
// UVDoc was trained on photos with some background around the page.
const REGION_MARGIN = 0.08;
// The closer look must find the same page (corner distance, share of the
// page's diagonal).
const SAME_PAGE = 0.1;
// Classic edge-based corners are sharper than the network's; they are used
// when both agree this closely.
const CORNERS_AGREE = 0.04;
// Grid deviation from a flat plane (share of the page's size) above which
// the page counts as curved. Hardly any sheet in a photo is flatter than this.
const CURVED = 0.0005;
// A picture that is this much page is a scan, a page that was cropped by hand,
// or a photo taken from very close.
const ALL_PAGE = 0.985;
// It is a scan already if this much of it is white: of 450 scans all but a few
// have 0.78 or more, of 1350 photos none has more than 0.1.
const SCANNED = 0.3, WHITE = 245;
// Without the network, it is a photo if half of its rows of print run at least this far up or down
// (share of the width). Among 400 pictures, the photos that lean had 0.0156 or
// more, 188 finished scans 0.0122 or less.
const LEANING = 0.014;

// The paper is found by its even light. Sunlight across a page can split it, and
// another sheet can outshine it, so that find only counts when it matches the
// network's this well. Best value on 200 photos: 2 wrong crops instead of 14.
const PAPER_AGREES = 0.55;
// So well that no other look at the photo is needed.
const ONE_LOOK = 0.8;

// Map pixels at the paper's edge that may be shadow or desk.
const RIM = 3;

// How each look finds the page (`useMask`: by its paper), resamples it, and
// cleans it.
const STYLES = {
  clean: { useMask: false, detail: STANDARD_DETAIL, sampling: { cubic: false }, apply: cleanDocument },
  magic: { useMask: true, detail: FINE_DETAIL, sampling: { cubic: true }, apply: magicPro },
};

function straighten(data, width, height, corners, page, { detail, sampling }) {
  const size = pageSize(corners, width, height, detail);
  const H = computePerspectiveTransform([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], corners);
  const toPhoto = (u, v) => {
    const d = H[6] * u + H[7] * v + 1;
    return { x: (H[0] * u + H[1] * v + H[2]) / d, y: (H[3] * u + H[4] * v + H[5]) / d };
  };
  const plane = H && planeGrid(toPhoto), points = H && levelGrid(data, width, height, plane, page);
  if (points !== plane) return { ...resample(data, width, height, points, size, sampling), method: "perspective" };
  const photo = shrinkPhoto(data, width, height, size.shrink);
  const warped = applyPerspectiveTransform(photo.data, photo.width, photo.height, corners.map(photo.place), size.width, size.height, sampling);
  return warped && { data: warped, width: size.width, height: size.height, paper: size.paper, method: "perspective", toPhoto };
}

function resample(data, width, height, points, size, sampling) {
  const photo = shrinkPhoto(data, width, height, size.shrink);
  return {
    data: unwarpWithGrid(photo.data, photo.width, photo.height, points.map(photo.place), size.width, size.height, sampling),
    width: size.width, height: size.height, paper: size.paper,
    toPhoto: (u, v) => gridPosition(points, u, v),
  };
}

function flatten(data, width, height, rough, page, { detail, sampling }) {
  const { width: w, height: h } = surfaceLengths(rough);
  const size = sizeFromAspect(w / h, Math.max(w, h), detail);
  const points = levelGrid(data, width, height, rough, page, { gentle: true });
  return { ...resample(data, width, height, points, size, sampling), method: "curved" };
}

// The whole picture is the page: only brought to size.
function resize(data, width, height, { detail, sampling }) {
  const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const long = Math.max(width, height);
  const scale = Math.min((detail.maxLong ?? long) / long, Math.max(1, Math.min(detail.minLong / long, detail.maxUpscale)));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const out = scale > 1 ? applyPerspectiveTransform(data, width, height, corners, w, h, sampling) : scale < 1 ? averageDown(data, width, height, w, h) : new Uint8ClampedArray(data);
  return { data: out, width: w, height: h, paper: null, method: "whole" };
}

function isScan(data) {
  let white = 0;
  for (let p = 0; p < data.length; p += 16) if (Math.min(data[p], data[p + 1], data[p + 2]) >= WHITE) white++;
  return white > SCANNED * (data.length / 16);
}

// The levelled grid of a picture that is all page, if its print is too crooked
// for a scan; null otherwise. For when the network isn't there.
function levelledPhoto(data, width, height) {
  const points = levelGrid(data, width, height, planeGrid((u, v) => ({ x: u * (width - 1), y: v * (height - 1) })));
  const falls = Array.from({ length: GRID_ROWS }, (_, r) => {
    const ys = points.slice(r * GRID_COLS + 2, (r + 1) * GRID_COLS - 2).map((p) => p.y); // near the sides it is a guess
    return Math.max(...ys) - Math.min(...ys);
  });
  return falls.sort((a, b) => a - b)[GRID_ROWS >> 1] / width > LEANING ? points : null;
}

// The network finds the page itself, so it sees the whole photo. A small page
// gets a second, closer look for a finer grid.
async function locatePage(predictGrid, width, height) {
  const whole = await predictGrid({ x: 0, y: 0, w: width, h: height });
  if (!whole || boundsShare(gridCorners(whole), width, height) >= SMALL_PAGE) return whole;
  const closer = await predictGrid(regionAround(gridCorners(whole), width, height, REGION_MARGIN));
  return closer && sameQuad(gridCorners(closer), gridCorners(whole), SAME_PAGE) ? closer : whole;
}

// Whitens the parts of a flattened page that lie outside the photo.
function blankOutside({ data, width, height, toPhoto }, photoWidth, photoHeight) {
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0; x < width; x++, p += 4) {
      const at = toPhoto((x + 0.5) / width, (y + 0.5) / height);
      if (at.x < -1 || at.y < -1 || at.x > photoWidth || at.y > photoHeight) data.fill(255, p, p + 4);
    }
}

// Where the page is cut off by the photo's edge, lets the outermost pixels go
// on: a smooth shade there would look like print to the cleaning network.
function goOnBeyond({ data, width, height, toPhoto }, photo, photoWidth, photoHeight) {
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0; x < width; x++, p += 4) {
      if (data[p] < 255 || data[p + 1] < 255 || data[p + 2] < 255) continue; // what lies outside came out white
      const at = toPhoto((x + 0.5) / width, (y + 0.5) / height);
      const px = Math.min(photoWidth - 1, Math.max(0, Math.round(at.x))), py = Math.min(photoHeight - 1, Math.max(0, Math.round(at.y)));
      const from = (py * photoWidth + px) * 4;
      for (let c = 0; c < 3; c++) data[p + c] = photo[from + c];
    }
}

// Looks at the whole photo and, closer up, at the page's paper and at the
// network's own first find; the outline that fits the paper best wins. Where
// paper and network disagree, the network is right: `paperFound` is false. A page
// from `findPage` is trusted more: it still counts as found if it is most of what
// the network outlined, such as a sheet held in the air with a corner folded over.
async function locateByMask(predictGrid, width, height, page) {
  if (page.sure) { // a page this well known needs a single look, close up
    const close = await predictGrid(regionAround(maskBounds(page), width, height, REGION_MARGIN));
    if (close && outlineMatch(page, gridOutline(close)) >= ONE_LOOK) return { points: extendGrid(close, page), paperFound: true };
  }
  const whole = await predictGrid({ x: 0, y: 0, w: width, h: height });
  const agrees = (points) => outlineMatch(page, gridOutline(points)) >= PAPER_AGREES;
  if (whole && !page.sure && !agrees(whole)) {
    const closer = await predictGrid(regionAround(gridCorners(whole), width, height, REGION_MARGIN));
    const same = closer && sameQuad(gridCorners(closer), gridCorners(whole), SAME_PAGE);
    return { points: same ? closer : whole, paperFound: false };
  }
  const found = [whole];
  for (const corners of [maskBounds(page), whole && gridCorners(whole)])
    if (corners && boundsShare(corners, width, height) < 0.8) found.push(await predictGrid(regionAround(corners, width, height, REGION_MARGIN)));
  const best = found
    .filter(Boolean)
    .map((points) => ({ points, match: outlineMatch(page, gridOutline(points)) }))
    .sort((a, b) => b.match - a.match)[0]?.points;
  if (whole && !agrees(best)) return { points: whole, paperFound: !!page.sure && pageShare(page, gridOutline(whole)) >= PAPER_AGREES };
  return { points: best && extendGrid(best, page), paperFound: true };
}

// Takes the color out of colored paper, so that it can be cleaned like white
// paper, and puts it back: times is 1 / tint, then tint.
function recolor(pixels, times) {
  for (let p = 0; p < pixels.length; p += 4) for (let c = 0; c < 3; c++) pixels[p + c] *= times[c];
}

export async function oneClickFix(data, width, height, options = {}) {
  const page = await straightAndClean(data, width, height, options);
  try {
    return turnRight(page, (await options.findTurn?.(page.data, page.width, page.height)) ?? 0);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    console.warn("Nothing tells which way up the page is:", error);
    return page;
  }
}

async function straightAndClean(data, width, height, { predictGrid = null, findPage = null, restore = null, style = "clean" }) {
  const look = STYLES[style];
  let restoreError = null;
  const clean = async (out) => {
    const tint = page?.tint;
    if (tint) recolor(out.data, tint.map((v) => 1 / v));
    await cleanWhite(out);
    if (tint) recolor(out.data, tint);
  };
  const cleanWhite = async (out) => {
    const { data: pixels, width: w, height: h } = out;
    const before = restore && pixels.slice();
    try {
      if (restore) {
        await restore(pixels, w, h);
        clearEdges(pixels, before, w, h);
        return;
      }
    } catch (error) {
      if (error.name === "AbortError") throw error; // not wanted any more
      restoreError = error.message || String(error);
      pixels.set(before);
    }
    look.apply(pixels, w, h);
  };
  let page = null;
  if (look.useMask) {
    try {
      page = await findPage?.();
    } catch (error) {
      if (error.name === "AbortError") throw error;
      console.warn("The page finder isn't available:", error);
    }
    page ??= pageMask(data, width, height);
  }
  const frame = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const allPage = page && outlineMatch(page, frame) >= ALL_PAGE;
  let close = null; // the grid of a photo taken from very close
  let aiError = null;
  if (allPage && !isScan(data)) {
    try {
      const points = await predictGrid?.({ x: 0, y: 0, w: width, h: height });
      if (points) close = coverPhoto(points, width, height);
    } catch (error) {
      if (error.name === "AbortError") throw error;
      aiError = error.message || String(error);
    }
    close ??= levelledPhoto(data, width, height);
  }
  if (allPage && !close) {
    const out = resize(data, width, height, look);
    await clean(out);
    return { ...out, aiError, restoreError };
  }
  const findCorners = () => {
    const detected = detectDocument(data, width, height);
    return detected.found ? inset(detected.corners, INSET) : null;
  };
  let points = null;
  if (predictGrid && !close) {
    try {
      if (page) {
        const found = await locateByMask(predictGrid, width, height, page);
        points = found.points;
        if (!found.paperFound) page = null; // nor can it tell what is background
      } else points = await locatePage(predictGrid, width, height);
    } catch (error) {
      if (error.name === "AbortError") throw error;
      aiError = error.message || String(error);
    }
  }
  let result = null;
  if (points) {
    const { width: w, height: h } = surfaceLengths(points);
    const bent = curvature(points) / Math.max(w, h) > CURVED;
    if (bent) result = flatten(data, width, height, points, page, look);
    else {
      const corners = findCorners(), networkCorners = gridCorners(points);
      const flatCorners = corners && sameQuad(corners, networkCorners, CORNERS_AGREE) ? corners : inset(networkCorners, INSET);
      result = straighten(data, width, height, flatCorners, page, look);
    }
  } else if (close) result = flatten(data, width, height, close, page, look);
  else {
    const corners = findCorners();
    if (corners) result = straighten(data, width, height, corners, page, look);
  }
  const out = result ?? { data: new Uint8ClampedArray(data), width, height, paper: null, method: "none" };
  if (result && page?.sure) {
    goOnBeyond(out, data, width, height);
    extendPaper(out.data, out.width, out.height, page, out.toPhoto);
  }
  await clean(out);
  if (result && page) {
    if (!page.sure) blankOutside(out, width, height);
    (page.sure ? whitenAround : clearBackground)(out.data, out.width, out.height, page, out.toPhoto);
    // The page's own rim is dark in photos; the photo's frame is no such rim.
    const inner = fastMin(page.mask, page.width, page.height, RIM);
    clearBorder(out.data, out.width, out.height, (x, y) => inner[maskIndex(page, out.toPhoto((x + 0.5) / out.width, (y + 0.5) / out.height))] === 1);
  } else if (result) clearBorder(out.data, out.width, out.height);
  return { data: out.data, width: out.width, height: out.height, paper: out.paper, method: out.method, toPhoto: out.toPhoto, aiError, restoreError };
}
