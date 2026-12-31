import test from "node:test";
import assert from "node:assert/strict";
import { clearSmudges } from "../src/lib/document/clear-smudges.js";
import { darkenInk } from "../src/lib/document/darken-ink.js";
import { closing, fastBlur, fastMax, fastMin } from "../src/lib/document/fast-filters.js";
import { unwarpWithGrid } from "../src/lib/document/grid-unwarp.js";
import { restoreInkColor } from "../src/lib/document/ink-color.js";
import { useKernels, withKernels } from "../src/lib/document/kernels.js";
import { applyPerspectiveTransform } from "../src/lib/document/perspective.js";
import { printLines } from "../src/lib/document/print-lines.js";
import { halfSize, secondLook } from "../src/lib/document/second-look.js";
import { restoreTiles } from "../src/lib/document/restore-tiles.js";
import { GRID_COLS, GRID_ROWS } from "../src/lib/document/uvdoc-grid.js";

let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

// What `work` returns with the compiled steps and without them.
async function both(work) {
  useKernels(true);
  assert.equal(withKernels([4], () => true), true, "the compiled steps load");
  const fast = await work();
  useKernels(false);
  const slow = await work();
  useKernels(true);
  return [fast, slow];
}

function near(fast, slow, most, what) {
  assert.equal(fast.length, slow.length);
  let worst = 0;
  for (let i = 0; i < fast.length; i++) worst = Math.max(worst, Math.abs(fast[i] - slow[i]));
  assert.ok(worst <= most, `${what}: off by ${worst}`);
}

test("the compiled filters give what the JavaScript ones do", async () => {
  for (const [w, h] of [[64, 48], [67, 45], [5, 9], [3, 2], [1, 1]]) {
    const image = Float32Array.from({ length: w * h }, () => random() * 255), before = image.slice();
    for (const radius of [1, 2, 5, 40]) {
      for (const filter of [fastMax, fastMin, closing]) near(...(await both(() => filter(image, w, h, radius))), 0, `${filter.name} ${w}x${h} r${radius}`);
      near(...(await both(() => fastBlur(image, w, h, radius))), 1e-3, `fastBlur ${w}x${h} r${radius}`);
    }
    assert.deepEqual(image, before);
  }
});

test("the compiled resampling gives what the JavaScript one does", async () => {
  const w = 90, h = 70, photo = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : random() * 256));
  // Bent, and in places outside the photo.
  const grid = Array.from({ length: GRID_ROWS * GRID_COLS }, (_, i) => {
    const u = (i % GRID_COLS) / (GRID_COLS - 1), v = Math.floor(i / GRID_COLS) / (GRID_ROWS - 1);
    return { x: -4 + u * (w + 6) + 3 * Math.sin(5 * v), y: -3 + v * (h + 5) + 2 * Math.sin(4 * u) };
  });
  for (const cubic of [false, true]) near(...(await both(() => unwarpWithGrid(photo, w, h, grid, 131, 113, { cubic }))), 1, `grid, cubic ${cubic}`);
  const corners = [{ x: 6, y: -2 }, { x: 84, y: 5 }, { x: 91, y: 66 }, { x: 1, y: 60 }];
  near(...(await both(() => applyPerspectiveTransform(photo, w, h, corners, 121, 103, { cubic: true }))), 1, "perspective");
});

test("the compiled steps cut tiles and find lines as the JavaScript ones do", async () => {
  const w = 1003, h = 910, page = new Uint8ClampedArray(w * h * 4).map(() => random() * 256);
  const tiles = async () => {
    const seen = [];
    // What comes back is partly out of range, as a network's answer can be.
    seen.push(await restoreTiles(page.slice(), w, h, async (tile) => (seen.push(tile.slice()), tile.map((v) => 1.3 * v - 0.2))));
    return seen;
  };
  const [fast, slow] = await both(tiles);
  fast.forEach((tile, i) => near(tile, slow[i], i < fast.length - 1 ? 1e-6 : 1, "tile"));
  const W = 850, H = 1100, gray = new Float32Array(W * H).fill(230);
  for (let y = 60; y < H - 60; y++) for (let x = 60; x < W - 60; x++) if ((y + Math.round(0.12 * x)) % 26 < 8 && x % 14 < 9) gray[y * W + x] = 40;
  assert.deepEqual(...(await both(() => printLines(gray, W, H))));
});

test("the compiled steps after the network do what the JavaScript ones do", async () => {
  const w = 401, h = 299, photo = new Uint8ClampedArray(w * h * 4).fill(255), drawn = photo.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4, word = y % 30 < 9 && x % 60 < 40 && (x >> 2) % 2, smudge = x > 250 && y > 150;
      photo.set(word ? [170, 60, 60] : [225 - (x >> 4), 222 - (x >> 4), 215 - (x >> 4)], p);
      drawn.set(word ? [30, 28, 28] : smudge ? [190, 190, 190] : [255, 255, 255], p);
    }
  const [fast, slow] = await both(() => restoreInkColor(clearSmudges(drawn.slice(), photo, w, h), photo, w, h));
  assert.ok(slow.some((v, i) => Math.abs(v - drawn[i]) > 20), "there is something to do");
  near(fast, slow, 1, "clean-up");
});

test("the compiled finishing steps give what the JavaScript ones do", async () => {
  for (const [w, h] of [[160, 120], [61, 41], [3, 2], [1, 1]]) {
    // Paper with print, colored ink and wide colored areas.
    const drawn = new Uint8ClampedArray(w * h * 4).fill(255), seen = drawn.slice();
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p += 4) {
        const wide = x > w * 0.6 && y > h * 0.4, print = (x >> 2) % 3 === 0 && y % 9 < 4;
        if (wide) seen.set([250 - random() * 20, 200, x % 255], p);
        if (print) for (let c = 0; c < 3; c++) (seen[p + c] = 40 + 70 * c + random() * 40), (drawn[p + c] = 60 + random() * 120);
      }
    const small = halfSize(seen, w, h);
    near(...(await both(() => { const out = drawn.slice(); return darkenInk(out, w, h), out; })), 1, `darkenInk ${w}x${h}`);
    near(...(await both(() => { const out = drawn.slice(); return secondLook(out, w, h, small), out; })), 1, `secondLook ${w}x${h}`);
  }
});
