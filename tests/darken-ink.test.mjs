import test from "node:test";
import assert from "node:assert/strict";
import { darkenInk } from "../src/lib/document/darken-ink.js";

const W = 200, H = 120;
// White paper with boxes of ink: [x, y, side, color].
function page(...boxes) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (const [x, y, side, color] of boxes)
    for (let j = y; j < y + side; j++) for (let i = x; i < x + side; i++) data.set(color, (j * W + i) * 4);
  return data;
}
const at = (data, x, y) => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];

test("pale ink becomes dark, white paper stays white", () => {
  const data = page([90, 50, 12, [130, 130, 130]]);
  darkenInk(data, W, H);
  assert.ok(Math.max(...at(data, 95, 55)) < 20, `nearly black: ${at(data, 95, 55)}`);
  assert.deepEqual(at(data, 10, 10), [255, 255, 255]);
  assert.ok(data.every((v, i) => i % 4 !== 3 || v === 255), "nothing turns see-through");
});

test("colored ink keeps its color, and very faint ink stays fainter than print", () => {
  const data = page([20, 50, 12, [150, 160, 235]], [150, 50, 12, [200, 200, 200]]);
  darkenInk(data, W, H);
  const [r, g, b] = at(data, 25, 55), [pale] = at(data, 155, 55);
  assert.ok(b > r + 80 && b > g + 80, `blue stays blue: ${[r, g, b]}`);
  assert.ok(pale > 60 && pale < 200, `faint ink is darker, not black: ${pale}`);
});

test("traces fainter than ink are cleared", () => {
  const data = page([20, 50, 12, [250, 250, 250]]);
  darkenInk(data, W, H);
  assert.deepEqual(at(data, 25, 55), [255, 255, 255]);
});
