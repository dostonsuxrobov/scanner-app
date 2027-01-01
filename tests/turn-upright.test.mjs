import test from "node:test";
import assert from "node:assert/strict";
import { turnInput, turnNeeded, turnRight } from "../src/lib/document/turn-upright.js";

// 3 × 2 page: a b c / d e f, one letter a pixel.
const page = { data: new Uint8ClampedArray(new Uint32Array([1, 2, 3, 4, 5, 6]).buffer), width: 3, height: 2, toPhoto: (u, v) => ({ x: u * 3, y: v * 2 }), paper: "A4" };
const letters = ({ data }) => [...new Uint32Array(data.buffer)];

test("a page is turned to the right by quarters", () => {
  const one = turnRight(page, 1);
  assert.deepEqual([one.width, one.height, letters(one)], [2, 3, [4, 1, 5, 2, 6, 3]]);
  assert.deepEqual(letters(turnRight(page, 2)), [6, 5, 4, 3, 2, 1]);
  const three = turnRight(page, 3);
  assert.deepEqual([three.width, three.height, letters(three)], [2, 3, [3, 6, 2, 5, 1, 4]]);
  assert.equal(turnRight(page, 0), page);
  assert.equal(one.paper, "A4");
});

test("a turned page still knows where its points lie in the photo", () => {
  for (const quarters of [1, 2, 3]) {
    const out = turnRight(page, quarters), seen = letters(out);
    for (let y = 0; y < out.height; y++)
      for (let x = 0; x < out.width; x++) {
        const at = out.toPhoto((x + 0.5) / out.width, (y + 0.5) / out.height);
        assert.equal(seen[y * out.width + x], letters(page)[Math.floor(at.y) * 3 + Math.floor(at.x)]);
      }
  }
});

test("only a sure vote turns the page", () => {
  assert.equal(turnNeeded([0, 8, 0, 0]), 1);
  assert.equal(turnNeeded([0, 0, 1, 0]), 0);
  assert.equal(turnNeeded([9, 0, 0, 0]), 0);
});

test("the network sees the page small and grey", () => {
  const w = 1700, h = 2200, { grey, width, height } = turnInput(new Uint8ClampedArray(w * h * 4).fill(255), w, h);
  assert.deepEqual([width, height, grey.length], [989, 1280, 989 * 1280]);
  assert.ok(Math.abs(grey[5000] - 1) < 1e-6);
});
