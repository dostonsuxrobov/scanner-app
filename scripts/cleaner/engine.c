// The cleaning network of the scanner, in 8-bit whole numbers. Every layer works on rows of cells (a cell is 4 x 4 pixels), numbers of one cell side by side,
// so that a few rows at a time stay in the processor's nearest memory, and so that rows can be shared out between threads.
#include <stdint.h>
#include <wasm_simd128.h>
#define EXPORT(name) __attribute__((export_name(#name)))
typedef v128_t V;
#define L(p) wasm_v128_load(p)
#define S(p, v) wasm_v128_store(p, v)
#define ADD wasm_f32x4_add
#define MUL wasm_f32x4_mul
#define MADD(a, b, c) wasm_f32x4_relaxed_madd(a, b, c)
#define DOT(w, x, a) wasm_i32x4_relaxed_dot_i8x16_i7x16_add(w, x, a)
#define SP32(p) wasm_v128_load32_splat(p)
extern uint8_t __heap_base;
EXPORT(heap) uint32_t heap(void) { return ((uint32_t)&__heap_base + 63) & ~63u; }

// out[n][co] = whole-number products of x[n][ci] (0..127) with panels of eight outputs, [co/8][ci/4][8][4]; then made real: out * scale + base
static void whole(const uint8_t *x, int n, int ci, const int8_t *w, const float *scale, const float *base, float *out, int co) {
  const V z = wasm_i32x4_splat(0);
  for (int at = 0; at < n; at += 32) {
    int m = n - at < 32 ? n - at : 32;
    for (int j = 0; j < co; j += 8) {
      const int8_t *panel = w + j * ci; const V s0 = L(scale + j), s1 = L(scale + j + 4), b0 = L(base + j), b1 = L(base + j + 4); int p = 0;
      for (; p + 4 <= m; p += 4) {
        const uint8_t *x0 = x + (at + p) * ci, *x1 = x0 + ci, *x2 = x1 + ci, *x3 = x2 + ci; const int8_t *q = panel; V a0 = z, a1 = z, c0 = z, c1 = z, d0 = z, d1 = z, e0 = z, e1 = z;
        for (int i = 0; i < ci; i += 4, q += 32) {
          V u = L(q), v = L(q + 16), t;
          t = SP32(x0 + i); a0 = DOT(u, t, a0); a1 = DOT(v, t, a1); t = SP32(x1 + i); c0 = DOT(u, t, c0); c1 = DOT(v, t, c1);
          t = SP32(x2 + i); d0 = DOT(u, t, d0); d1 = DOT(v, t, d1); t = SP32(x3 + i); e0 = DOT(u, t, e0); e1 = DOT(v, t, e1);
        }
        float *o = out + (at + p) * co + j;
#define PUT(a, b) S(o, MADD(wasm_f32x4_convert_i32x4(a), s0, b0)); S(o + 4, MADD(wasm_f32x4_convert_i32x4(b), s1, b1)); o += co;
        PUT(a0, a1) PUT(c0, c1) PUT(d0, d1) PUT(e0, e1)
      }
      for (; p < m; p++) {
        const uint8_t *x0 = x + (at + p) * ci; const int8_t *q = panel; V a0 = z, a1 = z; float *o = out + (at + p) * co + j;
        for (int i = 0; i < ci; i += 4, q += 32) { V t = SP32(x0 + i); a0 = DOT(L(q), t, a0); a1 = DOT(L(q + 16), t, a1); }
        PUT(a0, a1)
      }
    }
  }
}

static inline V near7(V a, V b, V c, V d) {  // sixteen reals to whole numbers 0..127
  V t = wasm_u8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(wasm_i32x4_relaxed_trunc_f32x4(a), wasm_i32x4_relaxed_trunc_f32x4(b)), wasm_i16x8_narrow_i32x4(wasm_i32x4_relaxed_trunc_f32x4(c), wasm_i32x4_relaxed_trunc_f32x4(d)));
  return wasm_u8x16_min(t, wasm_i8x16_splat(127));
}

// x * k + b for every channel, rounded (b has the half already); c a multiple of 8
static void round7(const float *x, int n, int c, const float *k, const float *b, uint8_t *out) {
  const V z = wasm_f32x4_splat(0);
#define R(i) wasm_f32x4_max(z, MADD(L(x + i), L(k + i), L(b + i)))
  for (int p = 0; p < n; p++, x += c, out += c)
    for (int i = 0; i < c; i += 8) { V t = near7(R(i), R(i + 4), z, z); wasm_v128_store64_lane(out + i, t, 0); }
}

typedef struct { int kind, h, w, ci, co; const float *in; float *out; const float *skip; const float *deep, *k, *b; const int8_t *w1; const float *s1, *b1, *k2, *b2; const int8_t *w2; const float *s2, *b3; const uint8_t *page; int width, height; uint8_t *result; } Layer;
enum { HEAD, BLOCK, DOWN, UP, TAIL };

// one row of the depthwise 3 x 3, already scaled for rounding
static void deep(const float *up, const float *mid, const float *low, int w, int c, const float *d, const float *b, uint8_t *out) {
  const V z = wasm_f32x4_splat(0);
  for (int p = 0; p < w; p++, out += c)
    for (int i = 0; i < c; i += 8) {
      V r[2];
      for (int half = 0; half < 2; half++) {
        int j = i + 4 * half; V a = L(b + j); const float *rows[3] = {up, mid, low};
        for (int y = 0; y < 3; y++) { const float *q = rows[y]; if (!q) continue; q += p * c + j; const float *g = d + 3 * y * c + j;
          if (p) a = MADD(L(q - c), L(g), a);
          a = MADD(L(q), L(g + c), a);
          if (p + 1 < w) a = MADD(L(q + c), L(g + 2 * c), a); }
        r[half] = wasm_f32x4_max(z, a);
      }
      wasm_v128_store64_lane(out + i, near7(r[0], r[1], z, z), 0);
    }
}

// Rows from..to of a layer; work: scratch of this thread, at least 40 * w * (the larger of ci, co) bytes
EXPORT(rows) void rows(const Layer *l, int from, int to, uint8_t *work) {
  const int w = l->w, ci = l->ci, co = l->co;
  if (l->kind == HEAD) {  // 4 x 4 pixels, three colors, to one cell
    const float unit = 1 / 255.f; float *cell = (float *)work;
    for (int y = from; y < to; y++) {
      float *o = l->out + y * w * co;
      for (int x = 0; x < w; x++, o += co) {
        for (int j = 0, i = 0; j < 4; j++) { int py = 4 * y + j < l->height ? 4 * y + j : l->height - 1;
          for (int k = 0; k < 4; k++, i++) { int px = 4 * x + k < l->width ? 4 * x + k : l->width - 1; const uint8_t *q = l->page + 4 * (py * l->width + px); cell[i] = q[0] * unit; cell[16 + i] = q[1] * unit; cell[32 + i] = q[2] * unit; } }
        for (int j = 0; j < co; j += 8) { V a = L(l->b + j), b = L(l->b + j + 4); const float *g = l->k + j * 48; for (int i = 0; i < 48; i++, g += 8) { V t = SP32(cell + i); a = MADD(t, L(g), a); b = MADD(t, L(g + 4), b); } S(o + j, a); S(o + j + 4, b); }
      }
    }
  } else if (l->kind == BLOCK) {
    uint8_t *a = work; float *b = (float *)(work + ((w * ci * 2 + 63) & ~63)), *c = b + 2 * w * ci;
    for (int y = from; y < to; y++) {
      const float *mid = l->in + y * w * ci; float *o = l->out + y * w * ci;
      deep(y ? mid - w * ci : 0, mid, y + 1 < l->h ? mid + w * ci : 0, w, ci, l->deep, l->b, a);
      whole(a, w, ci, l->w1, l->s1, l->b1, b, 2 * ci);
      const V z = wasm_f32x4_splat(0);
      for (int p = 0; p < w; p++) { const float *g = b + 2 * p * ci;
        for (int i = 0; i < ci; i += 8) { V u = MADD(MUL(L(g + i), L(g + ci + i)), L(l->k2 + i), L(l->b2 + i)), v = MADD(MUL(L(g + i + 4), L(g + ci + i + 4)), L(l->k2 + i + 4), L(l->b2 + i + 4)); wasm_v128_store64_lane(a + p * ci + i, near7(wasm_f32x4_max(z, u), wasm_f32x4_max(z, v), z, z), 0); } }
      whole(a, w, ci, l->w2, l->s2, l->b3, c, ci);
      for (int i = 0; i < w * ci; i += 4) S(o + i, ADD(L(mid + i), L(c + i)));
    }
  } else if (l->kind == DOWN) {  // h, w: of the smaller side; four cells to one
    uint8_t *a = work, *b = a + 2 * w * ci * 2;
    for (int y = from; y < to; y++) {
      for (int j = 0; j < 2; j++) round7(l->in + (2 * y + j) * 2 * w * ci, 2 * w, ci, l->k, l->b, a + j * 2 * w * ci);
      for (int x = 0; x < w; x++) for (int j = 0; j < 4; j++) for (int i = 0; i < ci; i += 8) *(uint64_t *)(b + (4 * x + j) * ci + i) = *(uint64_t *)(a + ((j >> 1) * 2 * w + 2 * x + (j & 1)) * ci + i);
      whole(b, w, 4 * ci, l->w1, l->s1, l->b1, l->out + y * w * co, co);
    }
  } else if (l->kind == UP) {  // h, w: of the smaller side; one cell to four, and the skip added. Outputs are laid out corner by corner.
    uint8_t *a = work; float *b = (float *)(work + ((w * ci + 63) & ~63));
    for (int y = from; y < to; y++) {
      round7(l->in + y * w * ci, w, ci, l->k, l->b, a); whole(a, w, ci, l->w1, l->s1, l->b1, b, 4 * co);
      for (int j = 0; j < 2; j++) { const float *s = l->skip + (2 * y + j) * 2 * w * co; float *o = l->out + (2 * y + j) * 2 * w * co;
        for (int x = 0; x < w; x++) for (int k = 0; k < 2; k++) { const float *g = b + (4 * x + 2 * j + k) * co; for (int i = 0; i < co; i += 4, s += 4, o += 4) S(o, ADD(L(g + i), L(s))); } }
    }
  } else {  // TAIL: what to add to every pixel, times 255
    uint8_t *a = work; float *b = (float *)(work + ((w * ci + 63) & ~63));
    for (int y = from; y < to; y++) {
      round7(l->in + y * w * ci, w, ci, l->k, l->b, a); whole(a, w, ci, l->w1, l->s1, l->b1, b, 48);
      for (int x = 0; x < w; x++) for (int j = 0; j < 4; j++) for (int k = 0; k < 4; k++) { int py = 4 * y + j, px = 4 * x + k; if (py >= l->height || px >= l->width) continue; const uint8_t *q = l->page + 4 * (py * l->width + px); uint8_t *r = l->result + 4 * (py * l->width + px); const float *g = b + 48 * x + 4 * j + k;
        for (int c = 0; c < 3; c++) { float v = q[c] + g[16 * c] + 0.5f; r[c] = v < 0 ? 0 : v > 255 ? 255 : (uint8_t)v; } r[3] = 255; }
    }
  }
}
