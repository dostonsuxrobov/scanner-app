// Flattens a page by resampling the photo through a page grid: each output
// pixel's position on the page is looked up in the (bilinearly upsampled)
// grid, and the photo is sampled there (bilinear, or bicubic with `cubic`).
import { inBands, withKernels } from "./kernels.js";
import { sampleCubicRow } from "./cubic-sample.js";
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
  const fast = withKernels([data.length, points.length * 8, outW * outH * 4], (kernels, [photo, grid, to], memory) => {
    new Uint8Array(memory, photo, data.length).set(data);
    new Float32Array(memory, grid, points.length * 2).set(points.flatMap((p) => [p.x, p.y]));
    inBands(outH, (y0, y1) => kernels.unwarp(photo, width, height, grid, GRID_COLS, GRID_ROWS, to, outW, outH, cubic ? 1 : 0, y0, y1));
    return new Uint8ClampedArray(memory, to, outW * outH * 4).slice();
  });
  if (fast) return fast;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const lineX = new Float64Array(GRID_COLS), lineY = new Float64Array(GRID_COLS);
  const xs = new Float64Array(cubic ? outW : 0), ys = new Float64Array(cubic ? outW : 0);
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
      const o = (oy * outW + ox) * 4, outside = sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1;
      if (cubic) {
        xs[ox] = outside ? NaN : sx;
        ys[ox] = sy;
        continue;
      }
      if (outside) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
        continue;
      }
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
      out[o] = data[a] * wa + data[b] * wb + data[c] * wc + data[d] * wd;
      out[o + 1] = data[a + 1] * wa + data[b + 1] * wb + data[c + 1] * wc + data[d + 1] * wd;
      out[o + 2] = data[a + 2] * wa + data[b + 2] * wb + data[c + 2] * wc + data[d + 2] * wd;
      out[o + 3] = data[a + 3] * wa + data[b + 3] * wb + data[c + 3] * wc + data[d + 3] * wd;
    }
    if (cubic) sampleCubicRow(data, width, height, xs, ys, out, oy * outW * 4);
  }
  return out;
}
