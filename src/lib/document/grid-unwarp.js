// Flattens a page by resampling the photo through a page grid: each output
// pixel's position on the page is looked up in the (bilinearly upsampled)
// grid, and the photo is sampled there (bilinear, or bicubic with `cubic`).
import { sampleCubic } from "./cubic-sample.js";
import { GRID_COLS, GRID_ROWS, gridPoint } from "./uvdoc-grid.js";

// Photo position of a point of the page (u and v from 0 to 1).
export function gridPosition(points, u, v) {
  const gu = Math.min(1, Math.max(0, u)) * (GRID_COLS - 1), gv = Math.min(1, Math.max(0, v)) * (GRID_ROWS - 1);
  const c = Math.min(GRID_COLS - 2, Math.floor(gu)), r = Math.min(GRID_ROWS - 2, Math.floor(gv));
  const fc = gu - c, fr = gv - r;
  const p00 = gridPoint(points, r, c), p01 = gridPoint(points, r, c + 1), p10 = gridPoint(points, r + 1, c), p11 = gridPoint(points, r + 1, c + 1);
  const mix = (axis) => (p00[axis] * (1 - fc) + p01[axis] * fc) * (1 - fr) + (p10[axis] * (1 - fc) + p11[axis] * fc) * fr;
  return { x: mix("x"), y: mix("y") };
}

export function unwarpWithGrid(data, width, height, points, outW, outH, { cubic = false } = {}) {
  const out = new Uint8ClampedArray(outW * outH * 4);
  const lineX = new Float64Array(GRID_COLS), lineY = new Float64Array(GRID_COLS);
  for (let oy = 0; oy < outH; oy++) {
    const gv = (oy / Math.max(1, outH - 1)) * (GRID_ROWS - 1);
    const r0 = Math.min(GRID_ROWS - 2, Math.floor(gv)), fr = gv - r0;
    // The grid's line through this row of the page.
    for (let c = 0; c < GRID_COLS; c++) {
      const above = gridPoint(points, r0, c), below = gridPoint(points, r0 + 1, c);
      lineX[c] = above.x * (1 - fr) + below.x * fr;
      lineY[c] = above.y * (1 - fr) + below.y * fr;
    }
    for (let ox = 0; ox < outW; ox++) {
      const gu = (ox / Math.max(1, outW - 1)) * (GRID_COLS - 1);
      const c0 = Math.min(GRID_COLS - 2, Math.floor(gu)), fc = gu - c0;
      const sx = lineX[c0] * (1 - fc) + lineX[c0 + 1] * fc, sy = lineY[c0] * (1 - fc) + lineY[c0 + 1] * fc;
      const o = (oy * outW + ox) * 4;
      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
        continue;
      }
      if (cubic) {
        sampleCubic(data, width, height, sx, sy, out, o);
        continue;
      }
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      for (let ch = 0; ch < 4; ch++)
        out[o + ch] = (data[a + ch] * (1 - fx) + data[b + ch] * fx) * (1 - fy) + (data[c + ch] * (1 - fx) + data[d + ch] * fx) * fy;
    }
  }
  return out;
}
