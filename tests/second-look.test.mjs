import test from "node:test";
import assert from "node:assert/strict";
import { halfSize, secondLook } from "../src/lib/document/second-look.js";

const W = 160, H = 120, WHITE = [255, 255, 255];
// A page with boxes of ink: [x, y, width, height, color].
function page(...boxes) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (const [x, y, w, h, color] of boxes)
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set(color, (j * W + i) * 4);
  return data;
}
const at = (data, x, y) => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
const near = (data, x, y, color, by = 4) => assert.ok(color.every((v, i) => Math.abs(v - at(data, x, y)[i]) <= by), `${at(data, x, y)} at ${x}, ${y}, not ${color}`);
const look = (drawn, seen) => (secondLook(drawn, W, H, halfSize(seen, W, H)), drawn);

test("thin ink drawn black gets its color and stays as dark as it was", () => {
  const out = look(page([20, 20, 60, 8, [40, 40, 40]], [20, 60, 60, 8, [0, 0, 0]]), page([20, 20, 60, 8, [100, 120, 220]], [20, 60, 60, 8, [60, 60, 60]]));
  near(out, 50, 24, [40, 67, 206, 255]);
  near(out, 50, 64, [0, 0, 0, 255]);
  near(out, 5, 5, [255, 255, 255, 255], 0);
});

test("wide areas that were left empty are filled in, thin ones are not", () => {
  const out = look(page(), page([20, 20, 60, 40, [40, 40, 40]], [100, 20, 6, 60, [40, 40, 40]]));
  near(out, 50, 40, [8, 8, 8, 255], 6);
  near(out, 102, 50, [...WHITE, 255], 0);
});

test("print on a highlighter stays black, the highlighter stays bright", () => {
  const bar = [10, 20, 130, 40, [255, 250, 60]];
  const out = look(page(bar, [40, 36, 60, 6, [20, 20, 20]]), page(bar, [40, 36, 60, 6, [90, 80, 20]]));
  const [r, g, b] = at(out, 70, 39);
  assert.ok(Math.max(r, g, b) < 40, `print: ${[r, g, b]}`);
  near(out, 20, 30, [255, 250, 31, 255], 8);
});

test("pale grey stripes are filled in evenly, a faint yellow cloud is not", () => {
  const out = look(page(), page([10, 10, 140, 40, [215, 215, 215]], [10, 70, 140, 40, [255, 255, 215]]));
  near(out, 40, 30, at(out, 110, 30), 1);
  assert.ok(at(out, 80, 30)[0] < 225 && at(out, 80, 30)[0] > 200, `${at(out, 80, 30)}`);
  near(out, 80, 90, [...WHITE, 255], 0);
});

test("a slight tint is not taken for color, and sizes need not be even", () => {
  near(look(page([20, 20, 60, 8, [20, 20, 20]]), page([20, 20, 60, 8, [50, 55, 62]])), 50, 24, [20, 20, 20, 255], 1);
  const w = 61, h = 41, data = new Uint8ClampedArray(w * h * 4).fill(255);
  secondLook(data, w, h, halfSize(data, w, h));
  assert.ok(data.every((v) => v === 255));
});
