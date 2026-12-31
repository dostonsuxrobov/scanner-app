// The slowest image steps of a scan, for WebAssembly with SIMD. Each does the
// same as the JavaScript named beside it, four pixels at a time.
// Build: sh build.sh (needs clang and lld); writes src/lib/document/kernels-wasm.js
#include <stdint.h>
#include <wasm_simd128.h>
#define EXPORT(name) __attribute__((export_name(#name)))
#define INF __builtin_inff()
typedef v128_t v4;

extern uint8_t __heap_base;
EXPORT(heap) uint32_t heap(void) { return ((uint32_t)&__heap_base + 15) & ~15u; }

static inline float maxf(float a, float b) { return a > b ? a : b; }

// extremeAcross in fast-filters.js: running maximum along rows; `sign` -1 makes
// it the minimum. Four rows at a time, side by side. work: 3 * 4 * used floats.
EXPORT(extremeAcross) void extremeAcross(const float *src, float *out, int width, int height, int radius, float sign, v4 *work) {
  const int size = radius * 2 + 1, used = (width + 2 * radius + size - 1) / size * size;
  v4 *pad = work, *ahead = work + used, *behind = work + 2 * used;
  const v4 none = wasm_f32x4_splat(-INF), s = wasm_f32x4_splat(sign);
  for (int i = 0; i < used; i++) pad[i] = none;
  for (int y = 0; y < height; y += 4) {
    const float *r[4]; float *o[4];
    for (int k = 0; k < 4; k++) { int row = y + k < height ? y + k : height - 1; r[k] = src + row * width; o[k] = out + row * width; }
    int x = 0;
    for (; x + 3 < width; x += 4) {
      v4 a = wasm_v128_load(r[0] + x), b = wasm_v128_load(r[1] + x), c = wasm_v128_load(r[2] + x), d = wasm_v128_load(r[3] + x);
      v4 ab0 = wasm_i32x4_shuffle(a, b, 0, 4, 1, 5), ab1 = wasm_i32x4_shuffle(a, b, 2, 6, 3, 7), cd0 = wasm_i32x4_shuffle(c, d, 0, 4, 1, 5), cd1 = wasm_i32x4_shuffle(c, d, 2, 6, 3, 7);
      v4 *p = pad + radius + x;
      p[0] = wasm_f32x4_mul(s, wasm_i64x2_shuffle(ab0, cd0, 0, 2)); p[1] = wasm_f32x4_mul(s, wasm_i64x2_shuffle(ab0, cd0, 1, 3));
      p[2] = wasm_f32x4_mul(s, wasm_i64x2_shuffle(ab1, cd1, 0, 2)); p[3] = wasm_f32x4_mul(s, wasm_i64x2_shuffle(ab1, cd1, 1, 3));
    }
    for (; x < width; x++) pad[radius + x] = wasm_f32x4_mul(s, wasm_f32x4_make(r[0][x], r[1][x], r[2][x], r[3][x]));
    for (int block = 0; block < used; block += size) {
      v4 top = none;
      for (int i = block; i < block + size; i++) ahead[i] = top = wasm_f32x4_pmax(top, pad[i]);
      top = none;
      for (int i = block + size - 1; i >= block; i--) behind[i] = top = wasm_f32x4_pmax(top, pad[i]);
    }
    #define AT(i) wasm_f32x4_mul(s, wasm_f32x4_pmax(behind[i], ahead[(i) + size - 1]))
    for (x = 0; x + 3 < width; x += 4) {
      v4 a = AT(x), b = AT(x + 1), c = AT(x + 2), d = AT(x + 3);
      v4 ab0 = wasm_i32x4_shuffle(a, b, 0, 4, 1, 5), ab1 = wasm_i32x4_shuffle(a, b, 2, 6, 3, 7), cd0 = wasm_i32x4_shuffle(c, d, 0, 4, 1, 5), cd1 = wasm_i32x4_shuffle(c, d, 2, 6, 3, 7);
      wasm_v128_store(o[0] + x, wasm_i64x2_shuffle(ab0, cd0, 0, 2)); wasm_v128_store(o[1] + x, wasm_i64x2_shuffle(ab0, cd0, 1, 3));
      wasm_v128_store(o[2] + x, wasm_i64x2_shuffle(ab1, cd1, 0, 2)); wasm_v128_store(o[3] + x, wasm_i64x2_shuffle(ab1, cd1, 1, 3));
    }
    for (; x < width; x++) {
      v4 a = AT(x);
      o[0][x] = wasm_f32x4_extract_lane(a, 0); o[1][x] = wasm_f32x4_extract_lane(a, 1); o[2][x] = wasm_f32x4_extract_lane(a, 2); o[3][x] = wasm_f32x4_extract_lane(a, 3);
    }
  }
}

// extremeDown in fast-filters.js. work: (size + 1) * width floats.
EXPORT(extremeDown) void extremeDown(const float *src, float *out, int width, int height, int radius, float sign, float *work) {
  const int size = radius * 2 + 1;
  float *behind = work, *ahead = work + size * width;
  const v4 none = wasm_f32x4_splat(-INF), s = wasm_f32x4_splat(sign);
  for (int block = 0; block < height; block += size) {
    for (int k = size - 1; k >= 0; k--) {
      const int y = block + k - radius, last = k == size - 1; int x = 0;
      const float *from = y >= 0 && y < height ? src + y * width : 0; float *to = behind + k * width, *below = to + width;
      for (; x + 3 < width; x += 4) {
        v4 v = from ? wasm_f32x4_mul(s, wasm_v128_load(from + x)) : none;
        wasm_v128_store(to + x, last ? v : wasm_f32x4_pmax(v, wasm_v128_load(below + x)));
      }
      for (; x < width; x++) { float v = from ? sign * from[x] : -INF; to[x] = last ? v : maxf(v, below[x]); }
    }
    for (int x = 0; x < width; x++) ahead[x] = -INF;
    for (int k = 0; k < size && block + k < height; k++) {
      const int y = block + k + radius; int x = 0;
      const float *from = k && y < height ? src + y * width : 0, *b = behind + k * width; float *to = out + (block + k) * width;
      for (; x + 3 < width; x += 4) {
        v4 a = wasm_v128_load(ahead + x);
        if (from) { a = wasm_f32x4_pmax(a, wasm_f32x4_mul(s, wasm_v128_load(from + x))); wasm_v128_store(ahead + x, a); }
        wasm_v128_store(to + x, wasm_f32x4_mul(s, wasm_f32x4_pmax(wasm_v128_load(b + x), a)));
      }
      for (; x < width; x++) { if (from) ahead[x] = maxf(ahead[x], sign * from[x]); to[x] = sign * maxf(b[x], ahead[x]); }
    }
  }
}

// meanAcross in fast-filters.js. Sums in double: they run along a whole line.
EXPORT(meanAcross) void meanAcross(const float *src, float *out, int width, int height, int radius) {
  const int r = radius < width - 1 ? radius : width - 1;
  for (int y = 0; y < height; y++, src += width, out += width) {
    double sum = 0; int count = r;
    for (int i = 0; i < r; i++) sum += src[i];
    for (int i = 0; i < width; i++) {
      if (i + r < width) sum += src[i + r], count++;
      if (i - r > 0) sum -= src[i - r - 1], count--;
      out[i] = (float)(sum / count);
    }
  }
}

// meanDown in fast-filters.js. work: width doubles.
static void addRow(double *sums, const float *row, int width, double sign) {
  const v4 s = wasm_f64x2_splat(sign); int x = 0;
  for (; x + 3 < width; x += 4) {
    v4 v = wasm_v128_load(row + x);
    wasm_v128_store(sums + x, wasm_f64x2_add(wasm_v128_load(sums + x), wasm_f64x2_mul(s, wasm_f64x2_promote_low_f32x4(v))));
    wasm_v128_store(sums + x + 2, wasm_f64x2_add(wasm_v128_load(sums + x + 2), wasm_f64x2_mul(s, wasm_f64x2_promote_low_f32x4(wasm_i64x2_shuffle(v, v, 1, 1)))));
  }
  for (; x < width; x++) sums[x] += sign * row[x];
}
EXPORT(meanDown) void meanDown(const float *src, float *out, int width, int height, int radius, double *sums) {
  const int r = radius < height - 1 ? radius : height - 1; int count = r;
  for (int x = 0; x < width; x++) sums[x] = 0;
  for (int y = 0; y < r; y++) addRow(sums, src + y * width, width, 1);
  for (int y = 0; y < height; y++) {
    if (y + r < height) addRow(sums, src + (y + r) * width, width, 1), count++;
    if (y > r) addRow(sums, src + (y - r - 1) * width, width, -1), count--;
    const double part = 1.0 / count; const v4 p = wasm_f64x2_splat(part); float *to = out + y * width; int x = 0;
    for (; x + 3 < width; x += 4) {
      v4 a = wasm_f32x4_demote_f64x2_zero(wasm_f64x2_mul(p, wasm_v128_load(sums + x))), b = wasm_f32x4_demote_f64x2_zero(wasm_f64x2_mul(p, wasm_v128_load(sums + x + 2)));
      wasm_v128_store(to + x, wasm_i64x2_shuffle(a, b, 0, 2));
    }
    for (; x < width; x++) to[x] = (float)(sums[x] * part);
  }
}

static inline v4 pixel(const uint8_t *p) { return wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)))); }
static inline uint32_t bytes(v4 v) { // rounded and clamped, as storing into a Uint8ClampedArray does; opaque
  v4 i = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(v)); i = wasm_i16x8_narrow_i32x4(i, i);
  return (uint32_t)wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(i, i), 0) | 0xff000000u;
}
static inline int clampi(int v, int hi) { return v < 0 ? 0 : v > hi ? hi : v; }

// sampleCubicRow in cubic-sample.js, for one position.
static inline uint32_t cubic(const uint8_t *data, int width, int height, float x, float y) {
  const float fx = __builtin_floorf(x), fy = __builtin_floorf(y), s = x - fx, t = y - fy; const int x0 = (int)fx, y0 = (int)fy;
  const v4 a = wasm_f32x4_splat(((-0.5f * s + 1) * s - 0.5f) * s), b = wasm_f32x4_splat((1.5f * s - 2.5f) * s * s + 1), c = wasm_f32x4_splat(((-1.5f * s + 2) * s + 0.5f) * s), d = wasm_f32x4_splat((0.5f * s - 0.5f) * s * s);
  const float e[4] = {((-0.5f * t + 1) * t - 0.5f) * t, (1.5f * t - 2.5f) * t * t + 1, ((-1.5f * t + 2) * t + 0.5f) * t, (0.5f * t - 0.5f) * t * t};
  const int inside = x0 > 0 && x0 + 2 < width; const int c0 = clampi(x0 - 1, width - 1), c1 = clampi(x0, width - 1), c2 = clampi(x0 + 1, width - 1), c3 = clampi(x0 + 2, width - 1);
  v4 sum = wasm_f32x4_splat(0);
  for (int k = 0; k < 4; k++) {
    const uint8_t *row = data + clampi(y0 - 1 + k, height - 1) * width * 4; v4 p0, p1, p2, p3;
    if (inside) {
      const v4 v = wasm_v128_load(row + (x0 - 1) * 4), lo = wasm_u16x8_extend_low_u8x16(v), hi = wasm_u16x8_extend_high_u8x16(v);
      p0 = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(lo)); p1 = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(lo));
      p2 = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(hi)); p3 = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(hi));
    } else p0 = pixel(row + c0 * 4), p1 = pixel(row + c1 * 4), p2 = pixel(row + c2 * 4), p3 = pixel(row + c3 * 4);
    const v4 line = wasm_f32x4_add(wasm_f32x4_add(wasm_f32x4_mul(p0, a), wasm_f32x4_mul(p1, b)), wasm_f32x4_add(wasm_f32x4_mul(p2, c), wasm_f32x4_mul(p3, d)));
    sum = wasm_f32x4_add(sum, wasm_f32x4_mul(line, wasm_f32x4_splat(e[k])));
  }
  return bytes(sum);
}

static inline uint32_t linear(const uint8_t *data, int width, int height, float x, float y) {
  const int x0 = (int)x, y0 = (int)y, x1 = x0 + 1 < width ? x0 + 1 : width - 1, y1 = y0 + 1 < height ? y0 + 1 : height - 1;
  const v4 s = wasm_f32x4_splat(x - x0), t = wasm_f32x4_splat(y - y0); const uint8_t *r0 = data + y0 * width * 4, *r1 = data + y1 * width * 4;
  const v4 a = pixel(r0 + x0 * 4), b = pixel(r0 + x1 * 4), c = pixel(r1 + x0 * 4), d = pixel(r1 + x1 * 4);
  const v4 up = wasm_f32x4_add(a, wasm_f32x4_mul(s, wasm_f32x4_sub(b, a))), low = wasm_f32x4_add(c, wasm_f32x4_mul(s, wasm_f32x4_sub(d, c)));
  return bytes(wasm_f32x4_add(up, wasm_f32x4_mul(t, wasm_f32x4_sub(low, up))));
}

// unwarpWithGrid in grid-unwarp.js, rows from..to of h. grid: cols * rows points
// as x, y; out: the whole page.
EXPORT(unwarp) void unwarp(const uint8_t *data, int width, int height, const float *grid, int cols, int rows, uint32_t *out, int w, int h, int smooth, int from, int to) {
  const double across = (cols - 1) / (double)(w > 1 ? w - 1 : 1), down = (rows - 1) / (double)(h > 1 ? h - 1 : 1);
  out += from * w;
  for (int oy = from; oy < to; oy++) {
    const double gv = oy * down; int r = (int)gv; if (r > rows - 2) r = rows - 2;
    const double fr = gv - r; const float *up = grid + r * cols * 2, *low = up + cols * 2;
    double ax = 0, ay = 0, bx = 0, by = 0; int at = -1; // where the row crosses the sides of the cell it is in
    for (int ox = 0; ox < w; ox++) {
      const double gu = ox * across; int c = (int)gu; if (c > cols - 2) c = cols - 2;
      if (c != at) {
        const float *a = up + c * 2, *b = low + c * 2; at = c;
        ax = a[0] * (1 - fr) + b[0] * fr; ay = a[1] * (1 - fr) + b[1] * fr; bx = a[2] * (1 - fr) + b[2] * fr; by = a[3] * (1 - fr) + b[3] * fr;
      }
      const double fc = gu - c; const float x = (float)(ax + (bx - ax) * fc), y = (float)(ay + (by - ay) * fc);
      *out++ = !(x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1) ? 0xffffffffu : smooth ? cubic(data, width, height, x, y) : linear(data, width, height, x, y);
    }
  }
}

// applyPerspectiveTransform in perspective.js, with `cubic`, rows from..to. H: 8
// doubles.
EXPORT(perspective) void perspective(const uint8_t *data, int width, int height, const double *H, uint32_t *out, int w, int from, int to) {
  out += from * w;
  for (int oy = from; oy < to; oy++)
    for (int ox = 0; ox < w; ox++) {
      const double px = ox + 0.5, py = oy + 0.5, d = 1 / (H[6] * px + H[7] * py + 1);
      const float x = (float)((H[0] * px + H[1] * py + H[2]) * d - 0.5), y = (float)((H[3] * px + H[4] * py + H[5]) * d - 0.5);
      *out++ = !(x >= -1 && y >= -1 && x < width && y < height) ? 0xffffffffu : cubic(data, width, height, x, y);
    }
}

// The search in `slopes` of print-lines.js: how dense the ink is along lines of
// each slope. xs, ys: where the ink is; drop: how far each column moves.
EXPORT(density) double density(const uint8_t *xs, const uint8_t *ys, int count, const int32_t *drop, int32_t *profile, int length) {
  for (int k = 0; k < length; k++) profile[k] = 0;
  for (int k = 0; k < count; k++) profile[ys[k] + drop[xs[k]]]++;
  double sum = 0;
  for (int k = 0; k < length; k++) sum += (double)profile[k] * profile[k];
  return sum;
}

// restore-tiles.js: part of a page as planes from 0 to 1, and back.
EXPORT(planes) void planes(const uint32_t *data, int width, int height, int left, int top, float *out, int w, int h) {
  const v4 part = wasm_f32x4_splat(1 / 255.0f), low = wasm_i32x4_splat(255); const int plane = w * h;
  for (int y = 0; y < h; y++) {
    const uint32_t *row = data + (top + y < height ? top + y : height - 1) * width; int x = 0;
    for (; x + 3 < w && left + x + 3 < width; x += 4, out += 4) {
      const v4 v = wasm_v128_load(row + left + x);
      wasm_v128_store(out, wasm_f32x4_mul(part, wasm_f32x4_convert_i32x4(wasm_v128_and(v, low))));
      wasm_v128_store(out + plane, wasm_f32x4_mul(part, wasm_f32x4_convert_i32x4(wasm_v128_and(wasm_u32x4_shr(v, 8), low))));
      wasm_v128_store(out + 2 * plane, wasm_f32x4_mul(part, wasm_f32x4_convert_i32x4(wasm_v128_and(wasm_u32x4_shr(v, 16), low))));
    }
    for (; x < w; x++, out++) {
      const uint32_t v = row[left + x < width ? left + x : width - 1];
      out[0] = (v & 255) / 255.0f; out[plane] = (v >> 8 & 255) / 255.0f; out[2 * plane] = (v >> 16 & 255) / 255.0f;
    }
  }
}

// Rows from..to of a tile's middle, from planes into the page. out: the page's
// pixel for (from, 0); in: the tile's value for it. Transparency stays.
EXPORT(pixels) void pixels(const float *in, int plane, int w, uint32_t *out, int width, int count, int rows) {
  const v4 full = wasm_f32x4_splat(255);
  for (int y = 0; y < rows; y++, in += w, out += width) {
    int x = 0;
    #define ROUND(at) wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(full, wasm_v128_load(at))))
    for (; x + 3 < count; x += 4) {
      const v4 rg = wasm_i16x8_narrow_i32x4(ROUND(in + x), ROUND(in + plane + x)), ba = wasm_i16x8_narrow_i32x4(ROUND(in + 2 * plane + x), wasm_i32x4_splat(255));
      const v4 v = wasm_u8x16_narrow_i16x8(rg, ba); // rrrr gggg bbbb aaaa
      const v4 rgba = wasm_i8x16_shuffle(v, v, 0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15);
      wasm_v128_store(out + x, wasm_v128_bitselect(rgba, wasm_v128_load(out + x), wasm_i32x4_splat(0xffffff)));
    }
    for (; x < count; x++) out[x] = (bytes(wasm_f32x4_mul(full, wasm_f32x4_make(in[x], in[plane + x], in[2 * plane + x], 1))) & 0xffffff) | (out[x] & 0xff000000);
  }
}

// `cellMeans` in shrink-photo.js: the means of cells of `cell` pixels a side.
EXPORT(cells) void cells(const uint8_t *data, int width, int height, int cell, float *out, int w, int h) {
  const int n = w * h;
  for (int j = 0; j < h; j++)
    for (int i = 0; i < w; i++, out++) {
      const int x0 = i * cell, y0 = j * cell, x1 = x0 + cell < width ? x0 + cell : width, y1 = y0 + cell < height ? y0 + cell : height;
      int red = 0, green = 0, blue = 0;
      for (int y = y0; y < y1; y++) {
        const uint8_t *p = data + (y * width + x0) * 4;
        for (int x = x0; x < x1; x++, p += 4) red += p[0], green += p[1], blue += p[2];
      }
      const float count = (x1 - x0) * (y1 - y0);
      out[0] = red / count; out[n] = green / count; out[2 * n] = blue / count;
    }
}

// `halve` in ink-color.js.
static inline int highest(uint32_t v) { const int r = v & 255, g = v >> 8 & 255, b = v >> 16 & 255, m = r > g ? r : g; return m > b ? m : b; }
EXPORT(halve) void halve(const uint32_t *result, const uint32_t *photo, int width, int height, uint32_t *drawn, uint32_t *seen, int w, int h) {
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      const int first = 2 * y * width + 2 * x, right = 2 * x + 1 < width, below = 2 * y + 1 < height ? width : 0;
      const int at[4] = {first, first + right, first + below, first + right + below}; int best = first, least = 256;
      for (int k = 0; k < 4; k++) { const int high = highest(result[at[k]]); if (high < least) least = high, best = at[k]; }
      *drawn++ = result[best]; *seen++ = photo[best];
    }
}

static inline float within(float v, float low, float high) { return v < low ? low : v > high ? high : v; }
static inline float ramp(float v, float from, float to) { return within((v - from) / (to - from), 0, 1); }
static inline uint8_t level(float ink) { return (uint8_t)(255 * (1 - within(ink, 0, 1)) + 0.5f); }

// `darkenInk` in darken-ink.js, once `peak` (the darkest ink around) is known.
EXPORT(darken) void darken(uint8_t *data, const float *peak, int from, int to, float full, float most, float least, float low, int white) {
  data += 4 * from;
  for (int i = from; i < to; i++, data += 4) {
    if (data[0] >= white && data[1] >= white && data[2] >= white) { data[0] = data[1] = data[2] = 255; continue; }
    const float gain = within(full / (peak[i] > least ? peak[i] : least), 1, most);
    for (int c = 0; c < 3; c++) data[c] = level(((1 - data[c] / 255.0f) * gain - low) / (1 - low));
  }
}

// `secondLook` in second-look.js for the rows `from` to `to`. small: eight
// values for each pixel of the small picture; row: room for one of its rows.
EXPORT(blend) void blend(uint8_t *data, int width, int height, const float *small, int w, int h, float *row, const float *limits, int from, int to) {
  const float trace = limits[0], grey = limits[1], colored = limits[2], painted = limits[3], bright = limits[4], over = limits[5], print = limits[6];
  data += 4 * from * width;
  for (int y = from; y < to; y++) {
    const float at = within((y + 0.5f) * h / height - 0.5f, 0, h - 1); const int first = at, next = first + 1 < h ? first + 1 : first; const v4 down = wasm_f32x4_splat(at - first);
    const float *above = small + 8 * w * first, *below = small + 8 * w * next;
    for (int i = 0; i < 8 * w; i += 4) { const v4 a = wasm_v128_load(above + i); wasm_v128_store(row + i, wasm_f32x4_add(a, wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(below + i), a), down))); }
    for (int x = 0; x < width; x++, data += 4) {
      const float across = within((x + 0.5f) * w / width - 0.5f, 0, w - 1); const int left = across, right = left + 1 < w ? left + 1 : left;
      const float *a = row + 8 * left, *b = row + 8 * right;
      if (data[0] == 255 && data[1] == 255 && data[2] == 255 && a[3] + a[4] + a[5] + b[3] + b[4] + b[5] == 0) continue; // bare paper
      const v4 t = wasm_f32x4_splat(across - left), a0 = wasm_v128_load(a), a1 = wasm_v128_load(a + 4); float here[8];
      wasm_v128_store(here, wasm_f32x4_add(a0, wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(b), a0), t))); wasm_v128_store(here + 4, wasm_f32x4_add(a1, wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(b + 4), a1), t)));
      const int least = data[0] < data[1] ? data[0] : data[1]; const float dark = 1 - (least < data[2] ? least : data[2]) / 255.0f;
      float most = here[0] > here[1] ? here[0] : here[1], low = here[0] < here[1] ? here[0] : here[1], share = 0;
      if (here[2] > most) most = here[2]; if (here[2] < low) low = here[2];
      if (dark > 0 && most > trace) share = (1 - ramp(here[6], painted, bright) * ramp((here[0] + here[1] + here[2]) / 3 - here[7], over, print)) * ramp(1 - low / most, grey, colored);
      for (int c = 0; c < 3; c++) {
        float ink = 1 - data[c] / 255.0f;
        if (share > 0) ink += share * (dark * here[c] / most - ink);
        data[c] = level(ink > here[3 + c] ? ink : here[3 + c]);
      }
    }
  }
}
