import test from "node:test";
import assert from "node:assert/strict";
import { rasterizeDraft } from "../src/editor/engine/transform/rasterize-draft.js";

// Just enough of a 2D context to observe the state a draw is made in and the
// state the context is left in.
function fakeCanvas() {
  const identity = [1, 0, 0, 1, 0, 0];
  let state = { matrix: identity, imageSmoothingEnabled: true };
  const saved = [];
  const draws = [];
  const ctx = {
    set imageSmoothingEnabled(value) {
      state.imageSmoothingEnabled = value;
    },
    get imageSmoothingEnabled() {
      return state.imageSmoothingEnabled;
    },
    setTransform: (...matrix) => (state.matrix = matrix),
    getTransform: () => state.matrix,
    save: () => saved.push({ ...state }),
    restore: () => saved.length && (state = saved.pop()),
    drawImage: () => draws.push({ ...state }),
  };
  return { width: 0, height: 0, draws, getContext: () => ctx };
}

function withFakeDocument(run) {
  const previous = globalThis.document;
  globalThis.document = { createElement: fakeCanvas };
  try {
    return run();
  } finally {
    globalThis.document = previous;
  }
}

// A 100 × 50 source scaled to 60% and moved, as when a pasted signature is fitted.
const draft = { source: {}, sourceW: 100, sourceH: 50, cx: 230, cy: 115, w: 60, h: 30, angle: 0, flipX: false, flipY: false };

test("a transformed layer's canvas is left ready for ordinary drawing", () => {
  const { canvas } = withFakeDocument(() => rasterizeDraft(draft, { smoothing: false }));
  const ctx = canvas.getContext("2d");
  assert.deepEqual(ctx.getTransform(), [1, 0, 0, 1, 0, 0]);
  assert.equal(ctx.imageSmoothingEnabled, true);
});

test("the source is drawn through the draft's matrix, relative to the result", () => {
  const { canvas, x, y } = withFakeDocument(() => rasterizeDraft(draft, { smoothing: false }));
  assert.deepEqual([x, y, canvas.width, canvas.height], [200, 100, 60, 30]);
  assert.equal(canvas.draws.length, 1);
  assert.deepEqual(canvas.draws[0].matrix, [0.6, 0, -0, 0.6, 0, 0]);
  assert.equal(canvas.draws[0].imageSmoothingEnabled, false);
});
