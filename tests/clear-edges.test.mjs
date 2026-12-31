import test from "node:test";
import assert from "node:assert/strict";
import { clearEdges } from "../src/lib/document/clear-edges.js";

const W = 600, H = 800;
// White paper with boxes: [x, y, width, height, color].
function draw(boxes) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (const [x, y, w, h, color] of boxes)
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set(color, (j * W + i) * 4);
  return data;
}
function page(...boxes) {
  const data = draw(boxes), photo = draw(boxes);
  return clearEdges(data, photo, W, H);
}
const at = (data, x, y) => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
const WHITE = [255, 255, 255], INK = [20, 20, 20];

test("a dark smear along the edge goes, the lines that end in it stay", () => {
  const data = page([0, 300, 48, 300, INK], [48, 400, 500, 4, INK]);
  assert.deepEqual(at(data, 10, 450), WHITE);
  assert.deepEqual(at(data, 300, 402), INK);
});

test("a black logo that reaches far into the page stays, even at the edge", () => {
  assert.deepEqual(at(page([150, 0, 300, 200, INK]), 300, 60), INK);
});

test("print near the edge, inner bars and colored paper stay", () => {
  const data = page([4, 100, 8, 60, INK], [100, 300, 400, 60, INK]);
  assert.deepEqual(at(data, 8, 130), INK);
  assert.deepEqual(at(data, 300, 330), INK);
  assert.deepEqual(at(page([0, 0, W, H, [250, 220, 60]]), 20, 20), [250, 220, 60]);
});

test("print in the shadow comes back from the photo", () => {
  const data = draw([[0, 300, 48, 300, INK]]), photo = draw([[0, 300, 48, 300, [80, 80, 80]], [20, 400, 6, 40, [25, 25, 25]]]);
  clearEdges(data, photo, W, H);
  assert.ok(at(data, 23, 420)[0] < 60, `ink ${at(data, 23, 420)}`);
  assert.deepEqual(at(data, 36, 500), WHITE);
});
