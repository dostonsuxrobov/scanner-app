// Finds the lines on a flattened page that should be straight: rows of print
// and ruled lines. Works on a small grey picture of the page.
import { closing } from "./fast-filters.js";
import { withKernels } from "./kernels.js";

const PAPER = 12; // px: strokes up to twice this wide are ink, not paper
const INK = 0.12; // share of the paper's light that ink takes away
const STEP = 12; // px along a line between its points
const RULE = { gap: 3, run: 34, length: 70, thick: 5.5 };
const PRINT = { gap: 13, run: 24, length: 50, thick: 24 };
const SLOPE = 0.35; // steeper lines are not rows of this page
const FAR = 0.2, NEAR = 3.5; // parts of one row: apart along it (share of the page), and off it (px)
const BEND = 0.08; // most that a row changes its slope from one part to the next
// Where paper curls, its rows still slope so much that they run into each other,
// and have to be looked for along their slope. Print is densest along its own
// rows: that tells the slope of each area of the page.
const AREA = { w: 150, h: 90 }; // px
const STEEPEST = 0.28, FINE = 0.04, COARSE = 0.12; // slopes
const CLEARLY = 1.15; // how much denser than level, to count as sloping
const AGREES = 0.07; // a line's slope and its area's

function transpose(mask, w, h) {
  const out = new Uint8Array(mask.length);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) out[x * h + y] = mask[i];
  return out;
}

// Moves the columns of a mask up or down, so that rows of slope `lean` become
// level. `drop(x)` is how far column x went.
function tilt(mask, w, h, lean) {
  if (!lean) return { mask, height: h, drop: () => 0 };
  const most = Math.ceil((Math.abs(lean) * w) / 2), height = h + 2 * most;
  const drop = (x) => most - Math.round(lean * (x - w / 2));
  const out = new Uint8Array(w * height);
  for (let x = 0; x < w; x++) for (let y = 0, i = x, o = drop(x) * w + x; y < h; y++, i += w, o += w) out[o] = mask[i];
  return { mask: out, height, drop };
}

// The ink of each row, with gaps of up to `gap` closed and what is then still
// shorter than `run` left out, as runs { y, from, to } joined into areas: each
// run's `area` is the index of its first one.
function inkRuns(mask, w, h, { gap, run }) {
  const ys = [], froms = [], tos = [], area = [];
  const first = (i) => { while (area[i] !== i) i = area[i] = area[area[i]]; return i; };
  let above = 0, here = 0; // where the runs of the row above and of this one begin
  for (let y = 0; y < h; y++) {
    above = here, here = ys.length;
    const end = (y + 1) * w;
    let next = above;
    for (let i = mask.indexOf(1, y * w); i >= 0 && i < end; ) {
      const from = i;
      let last = i;
      for (i++; i < end && i - last <= gap + 1; i++) if (mask[i]) last = i;
      if (last - from + 1 >= run) {
        const a = from - y * w, b = last - y * w, me = ys.length;
        ys.push(y), froms.push(a), tos.push(b), area.push(me);
        while (next < here && tos[next] < a) next++;
        for (let k = next; k < here && froms[k] <= b; k++) {
          const p = first(k), q = first(me);
          area[Math.max(p, q)] = Math.min(p, q);
        }
      }
      if (i < end) i = mask.indexOf(1, i);
    }
  }
  for (let i = 0; i < area.length; i++) area[i] = first(i);
  return { ys, froms, tos, area };
}

// Long, thin areas of ink as lines of points { along, at }. `keep` gets each
// line's runs.
function thinAreas(mask, w, h, kind, keep = null) {
  const { ys, froms, tos, area } = inkRuns(mask, w, h, kind);
  const areas = new Map();
  for (let i = 0; i < ys.length; i++) {
    let a = areas.get(area[i]);
    if (!a) areas.set(area[i], (a = { x0: w, x1: 0, y0: ys[i], y1: 0, size: 0, runs: [] }));
    a.x0 = Math.min(a.x0, froms[i]), a.x1 = Math.max(a.x1, tos[i]), a.y1 = ys[i];
    a.size += tos[i] - froms[i] + 1;
    a.runs.push(i);
  }
  const lines = [];
  for (const { x0, x1, y0, y1, size, runs } of areas.values()) {
    const wide = x1 - x0 + 1;
    if (wide < kind.length || y1 - y0 + 1 > kind.thick + wide * SLOPE || size > kind.thick * wide) continue;
    const parts = Math.ceil(wide / STEP), sum = new Float64Array(parts), count = new Float64Array(parts);
    for (const i of runs)
      for (let k = Math.floor((froms[i] - x0) / STEP); k * STEP + x0 <= tos[i]; k++) {
        const n = Math.min(tos[i], x0 + k * STEP + STEP - 1) - Math.max(froms[i], x0 + k * STEP) + 1;
        sum[k] += n * ys[i], count[k] += n;
      }
    const points = [];
    for (let k = 0; k < parts; k++) if (count[k] && x0 + k * STEP + STEP / 2 <= x1) points.push({ along: (x0 + k * STEP + Math.min(x1, x0 + k * STEP + STEP - 1)) / 2, at: sum[k] / count[k] });
    if (points.length < 3) continue;
    lines.push(points);
    if (keep) for (const i of runs) keep(ys[i], froms[i], tos[i]);
  }
  return lines;
}

// Straight-line fit of points: { slope, at(x) }.
function fit(points) {
  const n = points.length, mx = points.reduce((s, p) => s + p.along, 0) / n, my = points.reduce((s, p) => s + p.at, 0) / n;
  let up = 0, down = 0;
  for (const p of points) (up += (p.along - mx) * (p.at - my)), (down += (p.along - mx) ** 2);
  const slope = down ? up / down : 0;
  return { slope, at: (x) => my + slope * (x - mx) };
}

// Words and table cells of one row are joined into one long line: over the
// whole width, even a slight lean shows.
function joinRows(lines, size) {
  const LAST = 12; // points that tell where a line is heading
  const parts = lines.map((points) => ({ points, from: points[0].along, to: points[points.length - 1].along, head: fit(points.slice(0, LAST)), tail: fit(points.slice(-LAST)) }));
  parts.sort((a, b) => a.from - b.from);
  const joined = new Set(), after = new Map();
  for (const a of parts) {
    let best = null, nearest = Infinity;
    for (const b of parts) {
      const apart = b.from - a.to;
      if (apart <= 0 || apart > FAR * size || joined.has(b)) continue;
      const middle = (a.to + b.from) / 2, off = Math.abs(a.tail.at(middle) - b.head.at(middle));
      const cost = apart / size + off / 20;
      const bends = Math.max(Math.abs(a.tail.slope - b.head.slope), Math.abs((b.points[0].at - a.points[a.points.length - 1].at) / apart - (a.tail.slope + b.head.slope) / 2) * Math.min(1, apart / 40));
      if (off < NEAR && bends < BEND && cost < nearest) (nearest = cost), (best = b);
    }
    if (best) after.set(a, best), joined.add(best);
  }
  return parts.filter((p) => !joined.has(p)).map((p) => {
    const points = [];
    for (let part = p; part; part = after.get(part)) points.push(...part.points);
    return points;
  });
}

// How far apart ink may be along y in an area once its columns have moved, half.
const SPREAD = Math.ceil(AREA.h / 2 + (STEEPEST * AREA.w) / 2) + 1;

// How densely the ink at (xs, ys) lies along rows, each column moved by `drop`.
function densityOf(count, { xs, ys, drop, profile }) {
  profile.fill(0);
  for (let k = 0; k < count; k++) profile[ys[k] + drop[xs[k]]]++;
  let sum = 0;
  for (let k = 0; k < profile.length; k++) sum += profile[k] * profile[k];
  return sum;
}

// The slope of print around a point, as a function.
function slopes(ink, w, h) {
  const room = AREA.w * AREA.h, length = 2 * SPREAD + 1;
  const fast = withKernels([room, room, AREA.w * 4, length * 4], (kernels, [xs, ys, drop, profile], memory) =>
    findSlopes(ink, w, h, { xs: new Uint8Array(memory, xs, room), ys: new Uint8Array(memory, ys, room), drop: new Int32Array(memory, drop, AREA.w) }, (count) =>
      kernels.density(xs, ys, count, drop, profile, length)));
  if (fast) return fast;
  const places = { xs: new Uint8Array(room), ys: new Uint8Array(room), drop: new Int32Array(AREA.w), profile: new Int32Array(length) };
  return findSlopes(ink, w, h, places, (count) => densityOf(count, places));
}

function findSlopes(ink, w, h, { xs, ys, drop }, dense) {
  const across = Math.ceil((2 * w) / AREA.w), down = Math.ceil((2 * h) / AREA.h), found = new Float32Array(across * down);
  const half = AREA.w / 2;
  for (let j = 0, n = 0; j < down; j++)
    for (let i = 0; i < across; i++, n++) {
      const cx = Math.round(((i + 0.5) * w) / across), cy = Math.round(((j + 0.5) * h) / down);
      const x0 = Math.max(0, cx - half), x1 = Math.min(w, cx + half), y1 = Math.min(h, cy + AREA.h / 2);
      let count = 0;
      for (let y = Math.max(0, cy - AREA.h / 2); y < y1; y++)
        for (let x = x0, i = y * w + x0; x < x1; x++, i++) if (ink[i]) (xs[count] = x - cx + half), (ys[count++] = y - cy + SPREAD);
      if (count < 150) continue;
      const density = (slope) => {
        for (let x = 0; x < AREA.w; x++) drop[x] = Math.round(slope * (half - x));
        return dense(count);
      };
      let best = density(0) * CLEARLY;
      for (let slope = FINE; slope <= STEEPEST + 1e-9; slope += FINE)
        for (const s of [slope, -slope]) {
          const d = density(s);
          if (d > best) (best = d), (found[n] = s);
        }
    }
  return { found, at: (x, y) => found[Math.min(down - 1, Math.max(0, Math.floor((y * down) / h))) * across + Math.min(across - 1, Math.max(0, Math.floor((x * across) / w)))] };
}

// Lines that run the way the print around them does.
function linesAlong(slope, ink, w, h, kind, taken = null) {
  const leans = [...new Set(Array.from(slope.found, (s) => Math.round(s / COARSE) * COARSE)).add(0)];
  const lines = [];
  for (const lean of leans) {
    const { mask, height, drop } = tilt(ink, w, h, lean);
    for (const points of thinAreas(mask, w, height, kind)) {
      for (const p of points) p.at -= drop(p.along);
      const own = fit(points).slope, middle = points[points.length >> 1];
      if (leans.some((other) => Math.abs(own - other) < Math.abs(own - lean)) || Math.abs(own - slope.at(middle.along, middle.at)) > AGREES) continue;
      lines.push(points);
      if (taken)
        for (const p of points)
          for (let x = Math.max(0, Math.round(p.along - STEP / 2)); x < Math.min(w, p.along + STEP / 2); x++)
            for (let y = Math.max(0, Math.round(p.at) - 3); y <= Math.min(h - 1, p.at + 3); y++) taken[y * w + x] = 0;
    }
  }
  return lines;
}

// What is darker than the paper around it. The paper's own light is worked out
// at half size.
function findInk(gray, w, h) {
  const hw = (w + 1) >> 1, hh = (h + 1) >> 1, half = new Float32Array(hw * hh);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0, o = (y >> 1) * hw; x < w; x++, i++) {
      const at = o + (x >> 1);
      if (gray[i] > half[at]) half[at] = gray[i];
    }
  const paper = closing(half, hw, hh, PAPER >> 1), ink = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, o = (y >> 1) * hw; x < w; x++, i++) if (gray[i] < paper[o + (x >> 1)] * (1 - INK)) ink[i] = 1;
  return ink;
}

// Returns { rows, columns }: lists of { points: [{ x, y }], kind: "rule" or
// "print" }.
export function printLines(gray, w, h) {
  const ink = findInk(gray, w, h);
  const slope = slopes(ink, w, h);
  const print = ink.slice();
  const rules = linesAlong(slope, ink, w, h, RULE, print);
  const columns = thinAreas(transpose(ink, w, h), h, w, RULE, (x, from, to) => { for (let y = from; y <= to; y++) print[y * w + x] = 0; });
  const words = linesAlong(slope, print, w, h, PRINT);
  const row = (kind) => (points) => ({ kind, points: points.map((p) => ({ x: p.along, y: p.at })) });
  return {
    rows: [...joinRows(rules, w).map(row("rule")), ...joinRows(words, w).map(row("print"))],
    columns: joinRows(columns, h).map((points) => ({ kind: "rule", points: points.map((p) => ({ x: p.at, y: p.along })) })),
  };
}
