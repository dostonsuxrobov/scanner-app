// Bicubic (Catmull-Rom) lookup in RGBA data at a fractional position. Keeps
// letters crisp when a small page is enlarged, where bilinear smears them.
const wx = new Float32Array(4), wy = new Float32Array(4);

function weights(t, w) {
  w[0] = ((-0.5 * t + 1) * t - 0.5) * t;
  w[1] = (1.5 * t - 2.5) * t * t + 1;
  w[2] = ((-1.5 * t + 2) * t + 0.5) * t;
  w[3] = (0.5 * t - 0.5) * t * t;
}

// Writes the RGB at (x, y) to out[o…o+2] and makes the pixel opaque.
export function sampleCubic(data, width, height, x, y, out, o) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  weights(x - x0, wx);
  weights(y - y0, wy);
  let r = 0, g = 0, b = 0;
  for (let j = 0; j < 4; j++) {
    const row = Math.min(height - 1, Math.max(0, y0 - 1 + j)) * width;
    for (let i = 0; i < 4; i++) {
      const p = (row + Math.min(width - 1, Math.max(0, x0 - 1 + i))) * 4;
      const w = wx[i] * wy[j];
      r += data[p] * w;
      g += data[p + 1] * w;
      b += data[p + 2] * w;
    }
  }
  out[o] = r;
  out[o + 1] = g;
  out[o + 2] = b;
  out[o + 3] = 255;
}
