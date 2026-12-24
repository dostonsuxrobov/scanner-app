import test from "node:test";
import assert from "node:assert/strict";
import { closing, fastBlur, fastMax, fastMin } from "../src/lib/document/fast-filters.js";
import { magicPro } from "../src/lib/document/magic-pro.js";
import { clearBackground } from "../src/lib/document/clear-background.js";
import { pageMask } from "../src/lib/document/page-mask.js";
import { extendGrid } from "../src/lib/document/extend-grid.js";
import { GRID_COLS, GRID_ROWS, gridCorners } from "../src/lib/document/uvdoc-grid.js";
import { oneClickFix } from "../src/lib/document/one-click-fix.js";
import { restoreInkColor } from "../src/lib/document/ink-color.js";
import { TILE, restoreTiles } from "../src/lib/document/restore-tiles.js";
import { photo, projectPage, lumsIn, darkest, brightest } from "./document-fixture.mjs";

// RGBA image from paint(x, y) → [r, g, b], with a little sensor noise.
function image(w, h, paint, noise = 4) {
  let s = 7;
  const grain = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 2 * noise;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p += 4) {
      const n = grain(), c = paint(x, y);
      data.set([c[0] + n, c[1] + n, c[2] + n, 255], p);
    }
  return data;
}

const W = 900, H = 1200;
const within = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
const bars = (x, y) => y % 24 < 4 && x % 40 < 28; // lines of "text"

// A bluish, shadowed page with print, highlighter, a grey box, and red ink.
function page() {
  return image(W, H, (x, y) => {
    const light = 0.95 - 0.45 * (x / W) ** 2;
    let c = [205, 218, 235];
    if (within(x, y, 100, 300, 500, 360)) c = [200, 190, 60];
    if (within(x, y, 100, 500, 500, 560)) c = [168, 179, 193];
    if (within(x, y, 100, 100, 800, 250) && bars(x, y)) c = [60, 64, 72];
    if (within(x, y, 150, 310, 450, 350) && bars(x, y)) c = [50, 48, 35];
    if (within(x, y, 100, 700, 800, 850) && bars(x, y)) c = [150, 60, 66];
    if (within(x, y, 300, 1000, 310, 1003)) c = [70, 75, 84]; // a lone hyphen
    return c.map((v) => v * light);
  });
}

function mean(data, x0, y0, x1, y1, keep = () => true) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (!keep(x, y)) continue;
      const p = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[p + c];
      n++;
    }
  return sum.map((v) => v / n);
}

const core = (x, y) => y % 24 === 1 || y % 24 === 2 ? x % 40 > 3 && x % 40 < 24 : false;

test("fast filters agree with their definitions", () => {
  const w = 23, h = 17, r = 3;
  const src = Float32Array.from({ length: w * h }, (_, i) => (i * 7919) % 101);
  const window = (x, y) => {
    const out = [];
    for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) out.push(src[j * w + i]);
    return out;
  };
  const max = fastMax(src, w, h, r), min = fastMin(src, w, h, r), blur = fastBlur(src, w, h, r);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const values = window(x, y), i = y * w + x;
      assert.equal(max[i], Math.max(...values));
      assert.equal(min[i], Math.min(...values));
      assert.ok(Math.abs(blur[i] - values.reduce((a, b) => a + b, 0) / values.length) < 1e-3);
    }
  // A window larger than the image covers all of it.
  assert.ok(fastMax(src, w, h, 50).every((v) => v === Math.max(...src)));
});

test("closing removes thin strokes and keeps large areas in place", () => {
  const w = 60, h = 40;
  const src = Float32Array.from({ length: w * h }, (_, i) => (i % w === 10 ? 0 : i % w >= 30 ? 0.4 : 1));
  const out = closing(src, w, h, 4);
  assert.equal(out[20 * w + 10], 1);
  assert.equal(out[20 * w + 29], 1);
  assert.ok(Math.abs(out[20 * w + 30] - 0.4) < 1e-6);
});

test("Magic Pro: shadowed paper turns pure white and print solid black", () => {
  const data = magicPro(page(), W, H);
  for (const [x, y] of [[20, 900], [450, 930], [780, 960], [860, 40]]) assert.deepEqual(mean(data, x, y, x + 30, y + 30), [255, 255, 255]);
  // Equally dark on the bright left and the shadowed right.
  for (const x0 of [120, 640]) assert.ok(Math.max(...mean(data, x0, 100, x0 + 120, 250, core)) < 40, String(mean(data, x0, 100, x0 + 120, 250, core)));
});

test("Magic Pro: highlighter, grey boxes, and red ink keep their color", () => {
  const data = magicPro(page(), W, H);
  const [r, g, b] = mean(data, 104, 304, 140, 356);
  assert.ok(r > 235 && g > 215 && b < 90, `highlighter ${[r, g, b]}`);
  const text = mean(data, 160, 312, 440, 348, core);
  assert.ok(Math.max(...text) < 60, `print on highlighter ${text}`);
  const grey = mean(data, 110, 510, 490, 550);
  assert.ok(Math.max(...grey) < 235 && Math.min(...grey) > 160 && Math.max(...grey) - Math.min(...grey) < 15, `grey box ${grey}`);
  const red = mean(data, 120, 700, 780, 850, core);
  assert.ok(red[0] > 110 && red[0] - red[1] > 80 && red[0] - red[2] > 80, `red ink ${red}`);
});

test("Magic Pro: a lone hyphen is not mistaken for a speck", () => {
  const data = magicPro(page(), W, H);
  assert.ok(Math.min(...mean(data, 303, 1001, 308, 1002)) < 90);
});

test("Magic Pro: blank paper stays blank", () => {
  const data = magicPro(image(W, H, () => [190, 186, 170], 8), W, H);
  assert.deepEqual(mean(data, 0, 0, W, H), [255, 255, 255]);
});

// A photo that is one page (offset 100, 100) on a desk; the page's own
// coordinates map straight onto it.
const deskPhoto = (paint) => image(W, H, (x, y) => (within(x, y, 100, 100, 800, 1100) ? paint(x, y) ?? [225, 225, 225] : [70, 50, 40]), 2);
const toPhoto = (u, v) => ({ x: 100 + u * 700, y: 100 + v * 1000 });

test("a finger over the page's edge is cleared; the cell it touches is kept", () => {
  const skin = [190, 120, 95], yellow = [220, 205, 40];
  const shot = image(W, H, (x, y) => {
    if (within(x, y, 0, 500, 180, 600)) return skin;
    if (within(x, y, 180, 520, 400, 580)) return yellow;
    return within(x, y, 100, 100, 800, 1100) ? [225, 225, 225] : [70, 50, 40];
  }, 2);
  const out = new Uint8ClampedArray(700 * 1000 * 4).fill(9);
  clearBackground(out, 700, 1000, pageMask(shot, W, H), toPhoto);
  const at = (x, y) => out[(y * 700 + x) * 4];
  assert.equal(at(30, 450), 255, "finger");
  assert.equal(at(200, 450), 9, "highlighted cell");
  assert.equal(at(400, 800), 9, "paper");
});

test("paper in the shadow of a hand is kept", () => {
  // A sharp shadow over the page's lower left corner, darker than the desk is light.
  const shot = deskPhoto((x, y) => (x < 300 && y > 800 ? [125, 122, 120] : null));
  const out = new Uint8ClampedArray(700 * 1000 * 4).fill(9);
  clearBackground(out, 700, 1000, pageMask(shot, W, H), toPhoto);
  for (const [x, y] of [[5, 850], [60, 900], [150, 990]]) assert.equal(out[(y * 700 + x) * 4], 9, `${x}, ${y}`);
});

test("a shadow that runs into the desk without an edge is kept, the desk is not", () => {
  // Down the page's left side the paper darkens smoothly into the desk.
  const shot = image(W, H, (x, y) => {
    if (y < 100 || y >= 1100 || x >= 800) return [70, 50, 40];
    const t = Math.min(1, Math.max(0, (x - 120) / 230));
    return [40 + 185 * t, 40 + 185 * t, 42 + 183 * t];
  }, 2);
  const out = new Uint8ClampedArray(700 * 1000 * 4).fill(9);
  clearBackground(out, 700, 1000, pageMask(shot, W, H), toPhoto);
  assert.equal(out[(500 * 700 + 3) * 4], 255, "desk");
  assert.equal(out[(500 * 700 + 170) * 4], 9, "shaded paper");
});

test("a dark band printed up to the page's edge is kept", () => {
  const shot = deskPhoto((x, y) => (y < 200 ? [30, 60, 160] : null));
  const out = new Uint8ClampedArray(700 * 1000 * 4).fill(9);
  clearBackground(out, 700, 1000, pageMask(shot, W, H), toPhoto);
  assert.equal(out[(50 * 700 + 350) * 4], 9);
});

test("Magic Pro straightens a photographed page", async () => {
  const data = photo({ corners: projectPage({}) });
  const result = await oneClickFix(data, 800, 600, { style: "magic" });
  assert.equal(result.method, "perspective");
  assert.equal(result.paper, "A4");
  const lums = lumsIn(result.data, result.width, result.height, [0.15, 0.85, 0.15, 0.85]);
  assert.ok(brightest(lums, 0.4) > 250);
  assert.ok(darkest(lums, 0.1) < 50);
});

test("Magic Pro leaves the framing of a finished scan alone and only enlarges it", async () => {
  const result = await oneClickFix(page(), W, H, { style: "magic", predictGrid: () => assert.fail("not needed") });
  assert.equal(result.method, "whole");
  assert.deepEqual([result.width, result.height], [1650, 2200]);
});

// A flat page grid over the given rectangle.
const flatGrid = (x0, y0, x1, y1) =>
  Array.from({ length: GRID_ROWS * GRID_COLS }, (_, i) => ({
    x: x0 + ((x1 - x0) * (i % GRID_COLS)) / (GRID_COLS - 1),
    y: y0 + ((y1 - y0) * Math.floor(i / GRID_COLS)) / (GRID_ROWS - 1),
  }));

test("a grid that cuts off the page's margins is widened to the paper's edge, not past it", () => {
  // Beyond a dark gap above the page lies something else as bright as paper.
  const shot = image(W, H, (x, y) => (within(x, y, 100, 100, 800, 1100) || y < 70 ? [225, 225, 225] : [70, 50, 40]), 2);
  const [tl, tr, br] = gridCorners(extendGrid(flatGrid(130, 150, 800, 1100), pageMask(shot, W, H)));
  assert.ok(Math.abs(tl.x - 100) < 12 && Math.abs(tl.y - 100) < 12, JSON.stringify(tl));
  assert.ok(Math.abs(tr.x - 800) < 12 && Math.abs(br.y - 1100) < 12, JSON.stringify([tr, br]));
});

test("Magic Pro: paper in blue shade beside sunlit paper turns white too", () => {
  const data = magicPro(image(W, H, (x, y) => {
    const c = x < 540 ? [232, 226, 210] : [158, 172, 196];
    return within(x, y, 80, 200, 860, 500) && bars(x, y) ? c.map((v) => v * 0.3) : c;
  }), W, H);
  for (const x of [100, 700]) assert.ok(Math.min(...mean(data, x, 800, x + 100, 900)) > 250, String(mean(data, x, 800, x + 100, 900)));
});

test("restoring in tiles covers the whole page without seams", async () => {
  for (const [w, h] of [[900, 1200], [416, 417], [40, 30]]) {
    const data = image(w, h, (x, y) => [x % 251, y % 241, (x + y) % 239], 0), before = data.slice();
    const shares = [];
    await restoreTiles(data, w, h, async (tile) => {
      assert.equal(tile.length, 3 * TILE * TILE);
      return tile.map((v) => 1 - v);
    }, (share) => shares.push(share));
    for (let p = 0; p < data.length; p++) assert.equal(data[p], p % 4 === 3 ? before[p] : 255 - before[p]);
    assert.equal(shares.at(-1), 1);
  }
});

test("magic pro uses the network, and the rules when it fails", async () => {
  const scan = image(W, H, (x, y) => (within(x, y, 100, 100, 800, 250) && bars(x, y) ? [60, 64, 72] : [205, 218, 235]));
  const byNetwork = await oneClickFix(scan, W, H, { style: "magic", restore: async (data) => data.fill(200) });
  assert.equal(byNetwork.restoreError, null);
  assert.ok(byNetwork.data.every((v) => v === 200));
  const byRules = await oneClickFix(scan, W, H, { style: "magic" });
  const failed = await oneClickFix(scan, W, H, { style: "magic", restore: async (data) => { data.fill(0); throw new Error("no network"); } });
  assert.equal(failed.restoreError, "no network");
  assert.deepEqual(failed.data, byRules.data);
});

// The network's grid for a flat page with these edges.
const gridWithin = (x0, y0, x1, y1) =>
  Array.from({ length: GRID_ROWS * GRID_COLS }, (_, i) => ({
    x: x0 + ((x1 - x0) * (i % GRID_COLS)) / (GRID_COLS - 1),
    y: y0 + ((y1 - y0) * Math.floor(i / GRID_COLS)) / (GRID_ROWS - 1),
  }));

test("sunlight across part of a page doesn't crop the page to that part", async () => {
  const scan = image(W, H, (x, y) => {
    if (!within(x, y, 100, 100, 800, 1090)) return [40, 42, 45];
    const light = x > 560 ? 1 : 0.33;
    return (within(x, y, 160, 200, 740, 900) && bars(x, y) ? [60, 60, 60] : [240, 240, 240]).map((v) => v * light);
  });
  const out = await oneClickFix(scan, W, H, { style: "magic", predictGrid: async () => gridWithin(100, 100, 800, 1090) });
  assert.ok(Math.abs(out.width / out.height - 700 / 990) < 0.03, `${out.width} x ${out.height}`);
  const left = lumsIn(out.data, out.width, out.height, [0.1, 0.5, 0.12, 0.78]);
  assert.ok(darkest(left, 0.05) < 90, "the shaded half keeps its print");
});

test("red print that was drawn black gets its color back, black print doesn't", () => {
  const red = (x, y) => within(x, y, 100, 100, 800, 250) && bars(x, y);
  const black = (x, y) => within(x, y, 100, 500, 800, 900) && bars(x, y);
  const scan = image(W, H, (x, y) => (red(x, y) ? [150, 95, 120] : black(x, y) ? [80, 84, 96] : [185, 200, 225]));
  const drawn = image(W, H, (x, y) => (red(x, y) || black(x, y) ? [10, 10, 10] : [255, 255, 255]), 0);
  restoreInkColor(drawn, scan, W, H);
  const [r, g, b] = mean(drawn, 100, 100, 800, 250, (x, y) => bars(x, y));
  assert.ok(r > 120 && g < 60 && b < 90, `red print is ${[r, g, b].map(Math.round)}`);
  const plain = mean(drawn, 100, 500, 800, 900, (x, y) => bars(x, y));
  assert.ok(Math.max(...plain) < 20, `black print is ${plain.map(Math.round)}`);
});
