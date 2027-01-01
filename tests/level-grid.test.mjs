import test from "node:test";
import assert from "node:assert/strict";
import { levelGrid } from "../src/lib/document/level-grid.js";
import { printLines } from "../src/lib/document/print-lines.js";
import { gridPosition } from "../src/lib/document/grid-unwarp.js";
import { planeGrid } from "../src/lib/document/uvdoc-grid.js";

const W = 850, H = 1100;
const flat = planeGrid((u, v) => ({ x: u * (W - 1), y: v * (H - 1) }));

// A page whose rows of words, and a ruled line, run along y = row + bend(x, row).
function sheet(bend) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let x = 60; x < W - 60; x++)
    for (let row = 80; row < H - 60; row += 30) {
      const rule = row === 560;
      if (!rule && x % 50 > 38) continue; // between words
      const top = Math.round(row + bend(x, row));
      for (let y = top; y < top + (rule ? 2 : 9); y++) {
        const dark = rule || (x + y) % 3 ? 60 : 200;
        if (y >= 0 && y < H) data.fill(dark, (y * W + x) * 4, (y * W + x) * 4 + 3);
      }
    }
  return data;
}

// How far a row of the page strays from level (px) in the levelled one.
function unevenness(points, bend, row) {
  const heights = [];
  for (let x = 80; x < W - 80; x += 20) {
    // Search down the levelled page for the place that shows this bit of print.
    let best = Infinity, at = 0;
    for (let y = row - 60; y <= row + 60; y += 0.5) {
      const p = gridPosition(points, x / (W - 1), y / (H - 1));
      const off = Math.abs(p.y - (row + bend(p.x, row)));
      if (off < best) (best = off), (at = y);
    }
    heights.push(at);
  }
  return Math.max(...heights) - Math.min(...heights);
}

test("rows of print are found from end to end", () => {
  const data = sheet(() => 0);
  const { rows } = printLines(Float32Array.from({ length: W * H }, (_, i) => data[i * 4]), W, H);
  const long = rows.filter((r) => r.points[r.points.length - 1].x - r.points[0].x > 600);
  assert.ok(long.length >= 30, `${long.length} rows`);
  assert.ok(rows.some((r) => r.kind === "rule") && rows.some((r) => r.kind === "print"));
});

test("a bent, leaning page is levelled", () => {
  const bend = (x) => 10 * Math.sin((x / W) * Math.PI) + 0.02 * x;
  const points = levelGrid(sheet(bend), W, H, flat);
  for (const row of [200, 560, 890]) {
    assert.ok(unevenness(flat, bend, row) > 12);
    const left = unevenness(points, bend, row);
    assert.ok(left < 2.5, `row ${row}: ${left} px`);
  }
});

test("a curled corner is levelled", () => {
  const bend = (x, y) => 45 * Math.max(0, 1 - x / 350) ** 2 * Math.max(0, 1 - y / 500);
  const points = levelGrid(sheet(bend), W, H, flat);
  for (const row of [110, 200]) {
    const left = unevenness(points, bend, row);
    assert.ok(unevenness(flat, bend, row) > 10);
    assert.ok(left < 5, `row ${row}: ${left} px`);
  }
});

test("a straight page, or one without print, is left alone", () => {
  assert.equal(levelGrid(sheet(() => 0), W, H, flat), flat);
  assert.equal(levelGrid(new Uint8ClampedArray(W * H * 4).fill(240), W, H, flat), flat);
});

test("gentle levelling straightens a slight bend, and doesn't follow curled paper", () => {
  const bend = (x) => 5 * Math.sin((x / W) * Math.PI), data = sheet(bend);
  // Paper whose top edge curls down by 30 px at the right; the print doesn't.
  const curled = { width: W, height: H, scale: 1, sure: Float32Array.from({ length: W * H }, (_, i) => (Math.floor(i / W) > 15 + 30 * ((i % W) / W) ** 2 ? 1 : 0)) };
  const before = levelGrid(data, W, H, flat, null, { gentle: true }), after = levelGrid(data, W, H, flat, curled, { gentle: true });
  for (const row of [200, 560, 890]) {
    const left = unevenness(before, bend, row);
    assert.ok(left < 0.6 * unevenness(flat, bend, row), `row ${row}: ${left} px`);
  }
  // Curled or not, all the paper does is to say where the page is cut.
  const from = (points) => (gridPosition(points, 0.9, 0.3).y - gridPosition(points, 0.1, 0.3).y);
  assert.ok(Math.abs(from(before) - from(after)) < 1);
});
