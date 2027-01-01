// Widens a page grid until it covers the page's paper. The network tends to
// cut off the margins of a page that fills the photo, title lines included;
// the paper around its grid shows how far the page really goes.
import { maskIndex } from "./page-mask.js";
import { GRID_COLS, GRID_ROWS, gridPoint } from "./uvdoc-grid.js";

const STEP = 0.005; // shares of the page's width or height
const FARTHEST = 0.12;
const STILL_PAPER = 0.6; // share of a line beside the grid that must be paper
const ALL_OUT = 0.9; // share of a line that must lie outside the photo
const LEAN = 6; // grid cells from the edge that set the direction to go on in

// A line of points `share` of the page beyond one side of the grid.
// at(i, k): the i-th point of the k-th line in from that side.
function lineBeyond(at, count, cells, share) {
  const reach = (share * cells) / LEAN;
  return Array.from({ length: count }, (_, i) => {
    const a = at(i, 0), b = at(i, LEAN);
    return { x: a.x + (a.x - b.x) * reach, y: a.y + (a.y - b.y) * reach };
  });
}

function sides(points) {
  const R = GRID_ROWS - 1, C = GRID_COLS - 1;
  return {
    top: [(i, k) => gridPoint(points, k, i), GRID_COLS, R],
    bottom: [(i, k) => gridPoint(points, R - k, i), GRID_COLS, R],
    left: [(i, k) => gridPoint(points, i, k), GRID_ROWS, C],
    right: [(i, k) => gridPoint(points, i, C - k), GRID_ROWS, C],
  };
}

// How far the paper goes on beyond a side. Where it has once ended, whatever
// follows is another sheet or something else as bright.
function marginBeyond(page, side) {
  let margin = 0;
  const onPaper = new Array(side[1]).fill(true);
  for (let share = STEP; share <= FARTHEST + 1e-9; share += STEP) {
    lineBeyond(...side, share).forEach((p, i) => (onPaper[i] &&= page.mask[maskIndex(page, p)] === 1));
    if (onPaper.filter(Boolean).length < onPaper.length * STILL_PAPER) break;
    margin = share;
  }
  return margin;
}

// Resamples `lines` (arrays of points) evenly from `before` ahead of the
// first to `after` past the last, going straight on beyond the ends.
function respace(lines, before, after) {
  const last = lines.length - 1;
  return lines.map((_, k) => {
    const v = (-before + (k / last) * (1 + before + after)) * last;
    return lines[0].map((_, i) => {
      if (v < 0 || v > last) {
        const [a, b, t] = v < 0 ? [lines[0][i], lines[LEAN][i], -v / LEAN] : [lines[last][i], lines[last - LEAN][i], (v - last) / LEAN];
        return { x: a.x + (a.x - b.x) * t, y: a.y + (a.y - b.y) * t };
      }
      const n = Math.min(last - 1, Math.floor(v)), t = v - n;
      const a = lines[n][i], b = lines[n + 1][i];
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    });
  });
}

const transpose = (lines) => lines[0].map((_, i) => lines.map((line) => line[i]));

export function extendGrid(points, page) {
  return widen(points, (side) => marginBeyond(page, side));
}

// Widens the grid of a photo that is all page until it holds the whole photo.
export function coverPhoto(points, width, height) {
  const outside = (p) => p.x <= 1 || p.y <= 1 || p.x >= width - 2 || p.y >= height - 2;
  return widen(points, (side) => {
    let share = 0;
    while (share < 0.2 && lineBeyond(...side, share).filter(outside).length < side[1] * ALL_OUT) share += STEP;
    return share;
  });
}

function widen(points, marginOf) {
  const { top, bottom, left, right } = sides(points);
  const margins = [top, bottom, left, right].map(marginOf);
  if (!margins.some(Boolean)) return points;
  const rows = Array.from({ length: GRID_ROWS }, (_, r) => points.slice(r * GRID_COLS, (r + 1) * GRID_COLS));
  return transpose(respace(transpose(respace(rows, margins[0], margins[1])), margins[2], margins[3])).flat();
}
