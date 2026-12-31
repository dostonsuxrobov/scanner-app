// Sharing a layer's rows out between threads. `control` is memory they all see.
import { LAYER_BYTES } from "./cleaner-plan.js";

export const STEP = 0, BUSY = 1, NEXT = 2, FAILED = 3; // layers begun, threads at work, first row nobody has, whether one broke down
const ROWS = 4; // taken at a time: a slow core then holds nobody up for long

export function doRows(control, exports, lay, layer, thread) {
  const rows = lay.rows[layer];
  for (;;) {
    const y = Atomics.add(control, NEXT, ROWS);
    if (y >= rows) return;
    exports.rows(lay.table + layer * LAYER_BYTES, y, Math.min(rows, y + ROWS), lay.work[thread]);
  }
}
