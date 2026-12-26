// Bicubic (Catmull-Rom) lookup in RGBA data at fractional positions. Keeps
// letters crisp when a small page is enlarged, where bilinear smears them.

// Writes a row of opaque pixels to out, from index o on: the RGB at each
// (xs[k], ys[k]), or white where xs[k] is NaN. It takes a whole row because a
// call for every pixel would cost more than the arithmetic. Positions may lie up
// to a pixel outside the picture, whose edge is then repeated.
export function sampleCubicRow(data, width, height, xs, ys, out, o) {
  const line = width * 4;
  for (let k = 0; k < xs.length; k++, o += 4) {
    const x = xs[k], y = ys[k];
    if (Number.isNaN(x)) {
      out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
      continue;
    }
    const x0 = Math.floor(x), y0 = Math.floor(y), s = x - x0, t = y - y0;
    // The four columns and the four rows around the position, and their weights.
    const c0 = Math.max(0, x0 - 1) * 4, c1 = Math.max(0, x0) * 4, c2 = Math.min(width - 1, x0 + 1) * 4, c3 = Math.min(width - 1, x0 + 2) * 4;
    const r0 = Math.max(0, y0 - 1) * line, r1 = Math.max(0, y0) * line, r2 = Math.min(height - 1, y0 + 1) * line, r3 = Math.min(height - 1, y0 + 2) * line;
    const a = ((-0.5 * s + 1) * s - 0.5) * s, b = (1.5 * s - 2.5) * s * s + 1, c = ((-1.5 * s + 2) * s + 0.5) * s, d = (0.5 * s - 0.5) * s * s;
    const e = ((-0.5 * t + 1) * t - 0.5) * t, f = (1.5 * t - 2.5) * t * t + 1, g = ((-1.5 * t + 2) * t + 0.5) * t, h = (0.5 * t - 0.5) * t * t;
    for (let i = 0; i < 3; i++) {
      out[o + i] =
        (data[r0 + c0 + i] * a + data[r0 + c1 + i] * b + data[r0 + c2 + i] * c + data[r0 + c3 + i] * d) * e +
        (data[r1 + c0 + i] * a + data[r1 + c1 + i] * b + data[r1 + c2 + i] * c + data[r1 + c3 + i] * d) * f +
        (data[r2 + c0 + i] * a + data[r2 + c1 + i] * b + data[r2 + c2 + i] * c + data[r2 + c3 + i] * d) * g +
        (data[r3 + c0 + i] * a + data[r3 + c1 + i] * b + data[r3 + c2 + i] * c + data[r3 + c3 + i] * d) * h;
    }
    out[o + 3] = 255;
  }
}
