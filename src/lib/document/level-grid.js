// Straightens what a page grid leaves crooked. The network flattens a page
// roughly; its rows of print still lean and bend a little, which a scanner's
// never do. So the page is flattened small, its lines are found
// (print-lines.js), and the grid is bent, as gently as will do, until they are
// straight and level.
import { luminance } from "./luminance.js";
import { printLines } from "./print-lines.js";
import { unwarpWithGrid } from "./grid-unwarp.js";
import { surfaceLengths } from "./grid-analysis.js";
import { extendPaper } from "./page-finder.js";
import { GRID_COLS, GRID_ROWS, gridPoint } from "./uvdoc-grid.js";

const LONG_SIDE = 1100; // px of the small flattened page
const NX = 13, NY = 17; // points that can move
// Bends the paper in passes, each made of rounds: `stiff` is how much it
// resists bending, `off` how far (px) a point may be off before it is thought
// not to belong to its line. The first pass must believe lines that are far
// off, or a curled corner would be left as it is; later ones look closer.
const PASSES = [
  [{ stiff: 90, off: 40 }, { stiff: 18, off: 25 }, { stiff: 3, off: 12 }, { stiff: 0.2, off: 8 }],
  [{ stiff: 30, off: 15 }, { stiff: 6, off: 8 }, { stiff: 1.2, off: 4 }, { stiff: 0.1, off: 3 }],
  [{ stiff: 18, off: 5 }, { stiff: 6, off: 3 }, { stiff: 1.2, off: 2 }, { stiff: 0.15, off: 1.2 }],
];
// For a page that the network flattened well already. Bending it more would
// follow every slip in finding its lines, and pages come out worse.
const GENTLE = [
  [{ stiff: 90, off: 20 }, { stiff: 30, off: 10 }],
  [{ stiff: 90, off: 8 }, { stiff: 30, off: 4 }],
];
const SLANT = 0.5; // print that leans turns the paper rather than slanting its letters
const STRETCH = 0.05;
const TRUST = { rule: 1, print: 0.35, edge: 0.3 }; // letters and torn edges make rougher lines than rules
const UPRIGHT = 3; // upright lines are few, but all rules or edges
const FARTHEST = 0.12; // share of the page's width a point may move
const STILL = 0.5; // px: a page this straight is left alone

// Photo position of a point of the page; beyond its edges, straight on.
function reach(points, u, v) {
  const gu = u * (GRID_COLS - 1), gv = v * (GRID_ROWS - 1);
  const c = Math.min(GRID_COLS - 2, Math.max(0, Math.floor(gu))), r = Math.min(GRID_ROWS - 2, Math.max(0, Math.floor(gv)));
  const s = gu - c, t = gv - r;
  const a = gridPoint(points, r, c), b = gridPoint(points, r, c + 1), d = gridPoint(points, r + 1, c), e = gridPoint(points, r + 1, c + 1);
  const mix = (k) => (a[k] * (1 - s) + b[k] * s) * (1 - t) + (d[k] * (1 - s) + e[k] * s) * t;
  return { x: mix("x"), y: mix("y") };
}

// Solves A x = b for a symmetric positive A (n × n, overwritten). What lies
// before a row's first value stays zero, and is skipped.
function solve(A, b, n) {
  const first = new Int32Array(n);
  const dot = (p, q, from, to) => {
    let k = from, s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (; k + 3 < to; k += 4) {
      s0 += A[p + k] * A[q + k], s1 += A[p + k + 1] * A[q + k + 1];
      s2 += A[p + k + 2] * A[q + k + 2], s3 += A[p + k + 3] * A[q + k + 3];
    }
    for (; k < to; k++) s0 += A[p + k] * A[q + k];
    return s0 + s1 + s2 + s3;
  };
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    const row = i * n;
    let start = 0;
    while (start < i && A[row + start] === 0) start++;
    first[i] = start;
    for (let j = start; j < i; j++) A[row + j] = (A[row + j] - dot(row, j * n, Math.max(start, first[j]), j)) / A[j * n + j];
    A[row + i] = Math.sqrt(Math.max(A[row + i] - dot(row, row, start, i), 1e-9));
    for (let k = start; k < i; k++) x[i] -= A[row + k] * x[k];
    x[i] /= A[row + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    x[i] /= A[i * n + i];
    for (let k = first[i]; k < i; k++) x[k] -= A[i * n + k] * x[i];
  }
  return x;
}

// The shift of each movable point: x at 2k, y at 2k + 1.
function shiftAt(shift, w, h, x, y, axis) {
  const gx = Math.min(NX - 1, Math.max(0, (x / w) * (NX - 1))), gy = Math.min(NY - 1, Math.max(0, (y / h) * (NY - 1)));
  const i = Math.min(NX - 2, Math.floor(gx)), j = Math.min(NY - 2, Math.floor(gy)), s = gx - i, t = gy - j;
  const at = (a, b) => shift[(b * NX + a) * 2 + axis];
  return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
}

// How much a shift bends the page: as matrices over all points' shifts, one
// for bending and one for slanting and stretching.
function resistance(hx, hy) {
  const n = NX * NY * 2, bend = new Float64Array(n * n), slant = new Float64Array(n * n);
  const add = (matrix, weight, terms) => { for (const [i, a] of terms) for (const [j, c] of terms) matrix[i * n + j] += weight * a * c; };
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++)
      for (const axis of [0, 1]) {
        const k = (a, b) => (b * NX + a) * 2 + axis, right = i < NX - 1, below = j < NY - 1;
        add(slant, 1e-3, [[k(i, j), 1]]);
        if (i > 0 && right) add(bend, 1, [[k(i - 1, j), 1], [k(i, j), -2], [k(i + 1, j), 1]]);
        if (j > 0 && below) add(bend, 1, [[k(i, j - 1), 1], [k(i, j), -2], [k(i, j + 1), 1]]);
        if (right && below) add(bend, 1, [[k(i, j), 1], [k(i + 1, j), -1], [k(i, j + 1), -1], [k(i + 1, j + 1), 1]]);
        if (axis === 0 && right) add(slant, STRETCH, [[k(i, j), 1], [k(i + 1, j), -1]]);
        if (axis === 1 && below) add(slant, STRETCH, [[k(i, j), 1], [k(i, j + 1), -1]]);
        if (axis === 0 && right && below) add(slant, SLANT, [[k(i, j + 1), 1], [k(i, j), -1], [k(i + 1, j) + 1, hy / hx], [k(i, j) + 1, -hy / hx]]);
      }
  return { bend, slant };
}

// Where the page has to move for its lines to become straight.
function levelling({ rows, columns }, w, h, rounds) {
  const n = NX * NY * 2, hx = w / (NX - 1), hy = h / (NY - 1);
  const lines = [...rows.map((l) => ({ ...l, axis: 1 })), ...columns.map((l) => ({ ...l, axis: 0 }))].map((line) => ({
    trust: TRUST[line.kind] * (line.axis ? 1 : UPRIGHT),
    points: line.points.map((p) => {
      const gx = Math.min(NX - 1, Math.max(0, p.x / hx)), gy = Math.min(NY - 1, Math.max(0, p.y / hy));
      const i = Math.min(NX - 2, Math.floor(gx)), j = Math.min(NY - 2, Math.floor(gy)), s = gx - i, t = gy - j;
      const node = (a, b) => (b * NX + a) * 2 + line.axis;
      return { at: line.axis ? p.y : p.x, weight: 1, nodes: [node(i, j), node(i + 1, j), node(i, j + 1), node(i + 1, j + 1)], shares: [(1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t] };
    }),
  }));
  const { bend, slant } = resistance(hx, hy);
  const A = new Float64Array(n * n), mean = new Float64Array(n);
  let shift = null;
  for (const { stiff, off } of rounds) {
    for (let i = 0; i < A.length; i++) A[i] = stiff * bend[i] + slant[i];
    const b = new Float64Array(n);
    for (const line of lines) {
      // Each point is to end up level with the line's mean, wherever that is.
      const touched = [];
      let total = 0, level = 0;
      for (const p of line.points) {
        const weight = p.weight * line.trust;
        total += weight, level += weight * p.at;
        for (let i = 0; i < 4; i++) {
          const a = p.nodes[i], share = weight * p.shares[i];
          if (!mean[a]) touched.push(a), mean[a] = 1e-12;
          mean[a] += share;
          b[a] -= share * p.at;
          for (let k = 0; k < 4; k++) A[a * n + p.nodes[k]] += share * p.shares[k];
        }
      }
      for (const a of touched) {
        if (total < 1e-6) break;
        b[a] += (mean[a] * level) / total;
        for (const c of touched) A[a * n + c] -= (mean[a] * mean[c]) / total;
      }
      for (const a of touched) mean[a] = 0;
    }
    shift = solve(A, b, n);
    for (const line of lines) {
      const now = line.points.map((p) => p.at + p.nodes.reduce((sum, a, i) => sum + p.shares[i] * shift[a], 0));
      const middle = [...now].sort((a, c) => a - c)[now.length >> 1];
      line.points.forEach((p, i) => (p.weight = 1 / (1 + ((now[i] - middle) / off) ** 2) ** 2));
    }
  }
  return shift;
}

// The page's own edges, where the photo shows them, as lines of the small page.
function paperEdges(points, page, photoWidth, photoHeight, w, h) {
  const REACH = 0.05, FINE = 0.0025; // shares of the page
  const sure = (u, v) => {
    const at = reach(points, u, v);
    if (at.x < 0.012 * photoWidth || at.y < 0.012 * photoHeight || at.x > 0.988 * photoWidth || at.y > 0.988 * photoHeight) return null;
    return page.sure[Math.min(page.height - 1, Math.round(at.y * page.scale)) * page.width + Math.min(page.width - 1, Math.round(at.x * page.scale))];
  };
  const edge = (count, place, point) => {
    const found = [];
    for (let i = 1; i < count; i++) {
      let outside = false;
      for (let d = -REACH; d <= REACH; d += FINE) {
        const s = sure(...place(i / count, d));
        if (s === null) { outside = false; continue; }
        if (s < 0.5) outside = true;
        else { if (outside) found.push(point(i / count, d)); break; }
      }
    }
    return found.length > count / 2 ? [{ points: found, kind: "edge" }] : [];
  };
  return {
    top: edge(36, (s, d) => [s, d], (s, d) => ({ x: s * w, y: d * h })),
    bottom: edge(36, (s, d) => [s, 1 - d], (s, d) => ({ x: s * w, y: (1 - d) * h })),
    left: edge(48, (s, d) => [d, s], (s, d) => ({ x: d * w, y: s * h })),
    right: edge(48, (s, d) => [1 - d, s], (s, d) => ({ x: (1 - d) * w, y: s * h })),
  };
}

// Cuts the page at its paper's edges, so that they lie along the scan's.
function trimToPaper(grid, page, width, height) {
  const { top, bottom, left, right } = paperEdges(grid, page, width, height, 1, 1);
  const at = (side, axis, otherwise) => (side.length ? side[0].points.map((p) => p[axis]).sort((a, b) => a - b)[side[0].points.length >> 1] : otherwise);
  const x0 = at(left, "x", 0), x1 = at(right, "x", 1), y0 = at(top, "y", 0), y1 = at(bottom, "y", 1);
  return grid.map((_, k) => reach(grid, x0 + ((k % GRID_COLS) / (GRID_COLS - 1)) * (x1 - x0), y0 + (Math.floor(k / GRID_COLS) / (GRID_ROWS - 1)) * (y1 - y0)));
}

// The photo at a whole fraction of its size, if it is much finer than needed.
function shrink(data, width, height, by) {
  if (by < 2) return { data, width, height, by: 1 };
  const w = Math.floor(width / by), h = Math.floor(height / by), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 4)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) sum += data[((y * by + j) * width + x * by + i) * 4 + c];
        out[o + c] = sum / (by * by);
      }
  return { data: out, width: w, height: h, by };
}

// Returns the page's grid (photo pixels) with its lines straightened. `page`
// (optional) is what the page finder found. `gentle`: the page is nearly flat,
// and only its print tells what is straight; its paper may be curled or torn.
export function levelGrid(data, width, height, points, page = null, { gentle = false } = {}) {
  const size = surfaceLengths(points), long = Math.max(size.width, size.height);
  const w = Math.round((size.width / long) * LONG_SIDE), h = Math.round((size.height / long) * LONG_SIDE);
  const small = shrink(data, width, height, Math.floor(long / LONG_SIDE));
  let grid = points;
  for (const rounds of gentle ? GENTLE : PASSES) {
    const flat = unwarpWithGrid(small.data, small.width, small.height, grid.map((p) => ({ x: p.x / small.by, y: p.y / small.by })), w, h);
    if (page?.sure) extendPaper(flat, w, h, page, (u, v) => reach(grid, u, v));
    const lines = printLines(luminance(flat, w, h), w, h);
    if (page?.sure && !gentle) {
      const edges = paperEdges(grid, page, width, height, w, h);
      lines.rows.push(...edges.top, ...edges.bottom), lines.columns.push(...edges.left, ...edges.right);
    }
    if (!lines.rows.length && !lines.columns.length) break;
    const shift = levelling(lines, w, h, rounds);
    const most = shift.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    if (most < STILL || most > FARTHEST * w) break; // straight already, or not to be believed
    grid = grid.map((_, k) => {
      const x = ((k % GRID_COLS) / (GRID_COLS - 1)) * w, y = (Math.floor(k / GRID_COLS) / (GRID_ROWS - 1)) * h;
      let fx = x, fy = y; // what is to land here is now a little way off
      for (let i = 0; i < 4; i++) [fx, fy] = [x - shiftAt(shift, w, h, fx, fy, 0), y - shiftAt(shift, w, h, fx, fy, 1)];
      return reach(grid, fx / w, fy / h);
    });
  }
  return page?.sure ? trimToPaper(grid, page, width, height) : grid;
}
