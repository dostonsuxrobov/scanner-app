import test from "node:test";
import assert from "node:assert/strict";
import { Worker as NodeWorker } from "node:worker_threads";
import { cleanerRuns, createCleaner } from "../src/lib/document/cleaner.js";
import { layOut, readNetwork } from "../src/lib/document/cleaner-plan.js";

const skip = cleanerRuns() ? false : "this Node lacks relaxed SIMD";
let seed = 11;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const real = (n, least, most) => Float32Array.from({ length: n }, () => least + random() * (most - least));
const small = (n) => Int8Array.from({ length: n }, () => Math.round(random() * 254 - 127));

// Web workers, as the engine starts them, on Node's threads.
globalThis.Worker = class {
  constructor(url) {
    const code = `const { parentPort } = require("node:worker_threads");
      globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
      const ready = import(${JSON.stringify(url.href)});
      parentPort.on("message", async (data) => { await ready; self.onmessage({ data }); });`;
    this.thread = new NodeWorker(code, { eval: true });
    this.thread.on("message", (data) => {
      this.thread.unref(); // once it is up, it must not keep the tests from ending
      this.onmessage?.({ data });
    });
    this.thread.on("error", (error) => this.onerror?.(error));
  }
  postMessage(message) { this.thread.postMessage(message); }
  terminate() { this.thread.terminate(); }
};

// A made-up network with one layer of every kind and two sizes: its file, and
// its layers with their numbers.
function madeUp() {
  const parts = [], layers = [];
  let at = 0;
  const add = (kind, ci, co, numbers) => {
    const plan = { kind, ci, co };
    for (const [name, values] of Object.entries(numbers)) {
      plan[name] = at;
      const bytes = new Uint8Array(values.buffer), room = Math.ceil(bytes.length / 64) * 64;
      parts.push(bytes, new Uint8Array(room - bytes.length));
      at += room;
    }
    layers.push({ plan, numbers });
  };
  const rounded = (kind, ci, co, inputs, times = 1) =>
    add(kind, ci, co, { k: real(ci, 20, 60), b: real(ci, 40, 80), w1: small(co * inputs), s1: real(co, 0, (2e-4 * times) / 8), b1: real(co, -0.2 * times, 0.2 * times) });
  const block = (c) =>
    add("block", c, c, { deep: real(9 * c, -15, 15), b: real(c, 40, 80), w1: small(2 * c * c), s1: real(2 * c, 0, 1e-4), b1: real(2 * c, -0.5, 0.5), k2: real(c, 30, 90), b2: real(c, 40, 80), w2: small(c * c), s2: real(c, 0, 3e-5), b3: real(c, -0.1, 0.1) });
  add("head", 3, 8, { k: real(8 * 48, -0.05, 0.05), b: real(8, -0.3, 0.3) });
  block(8);
  layers.push({ plan: { kind: "save" } });
  rounded("down", 8, 16, 32);
  block(16);
  // One cell becomes four, each with 8 numbers: four times the outputs.
  add("up", 16, 8, { k: real(16, 20, 60), b: real(16, 40, 80), w1: small(32 * 16), s1: real(32, 0, 2e-5), b1: real(32, -0.2, 0.2) });
  block(8);
  rounded("tail", 8, 48, 8, 255);

  let plan = JSON.stringify({ layers: layers.map((l) => l.plan) });
  plan += " ".repeat(64 - ((plan.length + 4) % 64));
  const file = new Uint8Array(4 + plan.length + at);
  new DataView(file.buffer).setUint32(0, plan.length, true);
  file.set(new TextEncoder().encode(plan), 4);
  let to = 4 + plan.length;
  for (const p of parts) file.set(p, to), (to += p.length);
  return { file, layers };
}

const seven = (x) => Math.min(127, Math.max(0, Math.trunc(x)));

// Weights lie in panels of eight outputs, four inputs at a time.
function times(x, ci, w, scale, base, co) {
  return Array.from({ length: co }, (_, o) => {
    let sum = 0;
    for (let i = 0; i < ci; i++) sum += x[i] * w[(o >> 3) * 8 * ci + (i >> 2) * 32 + (o & 7) * 4 + (i & 3)];
    return sum * scale[o] + base[o];
  });
}

// The same network, written for reading: every cell is a list of numbers.
function plainly(layers, page, width, height) {
  let h = Math.ceil(height / 16) * 4, w = Math.ceil(width / 16) * 4, now = null;
  const saved = [], result = new Uint8ClampedArray(page.length);
  const grid = (rows, cols, cell) => Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => cell(y, x)));
  const pixel = (y, x, c) => page[4 * (Math.min(y, height - 1) * width + Math.min(x, width - 1)) + c];
  for (const { plan: { kind, ci, co }, numbers: n } of layers) {
    const from = now, round = (cell) => cell.map((v, i) => seven(v * n.k[i] + n.b[i]));
    if (kind === "save") saved.push(now);
    if (kind === "head")
      now = grid(h, w, (y, x) => Array.from({ length: co }, (_, o) => {
        let sum = n.b[o];
        for (let i = 0; i < 48; i++) sum += (pixel(4 * y + ((i % 16) >> 2), 4 * x + (i % 4), i >> 4) / 255) * n.k[(o >> 3) * 384 + i * 8 + (o & 7)];
        return sum;
      }));
    if (kind === "block")
      now = grid(h, w, (y, x) => {
        const deep = from[y][x].map((_, c) => {
          let sum = n.b[c];
          for (let j = 0; j < 9; j++) sum += (from[y + Math.floor(j / 3) - 1]?.[x + (j % 3) - 1]?.[c] ?? 0) * n.deep[j * ci + c];
          return seven(sum);
        });
        const pair = times(deep, ci, n.w1, n.s1, n.b1, 2 * ci);
        const gated = deep.map((_, c) => seven(pair[c] * pair[ci + c] * n.k2[c] + n.b2[c]));
        return times(gated, ci, n.w2, n.s2, n.b3, ci).map((v, c) => v + from[y][x][c]);
      });
    if (kind === "down") {
      (h /= 2), (w /= 2);
      now = grid(h, w, (y, x) => times([0, 1, 2, 3].flatMap((j) => round(from[2 * y + (j >> 1)][2 * x + (j & 1)])), 4 * ci, n.w1, n.s1, n.b1, co));
    }
    if (kind === "up") {
      const wide = from.map((row) => row.map((cell) => times(round(cell), ci, n.w1, n.s1, n.b1, 4 * co))), skipped = saved.pop();
      (h *= 2), (w *= 2);
      now = grid(h, w, (y, x) => skipped[y][x].map((v, c) => v + wide[y >> 1][x >> 1][(2 * (y & 1) + (x & 1)) * co + c]));
    }
    if (kind === "tail")
      from.forEach((row, y) => row.forEach((cell, x) => {
        const add = times(round(cell), ci, n.w1, n.s1, n.b1, 48);
        for (let j = 0; j < 16; j++) {
          const py = 4 * y + (j >> 2), px = 4 * x + (j & 3), at = 4 * (py * width + px);
          if (py >= height || px >= width) continue;
          for (let c = 0; c < 3; c++) result[at + c] = Math.floor(page[at + c] + add[16 * c + j] + 0.5);
          result[at + 3] = 255;
        }
      }));
  }
  return result;
}

const photo = (w, h) => Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : 60 + random() * 150));

function alike(a, b, what) {
  let worst = 0, off = 0;
  a.forEach((v, i) => ((worst = Math.max(worst, Math.abs(v - b[i]))), (off += v !== b[i])));
  // Reals of 32 bits round a number right on the edge the other way now and then.
  assert.ok(worst <= 2 && off <= a.length * 0.02, `${what}: off by up to ${worst} in ${off} of ${a.length} places`);
}

test("the engine gives what the network says, for pages of any size", { skip }, async () => {
  const { file, layers } = madeUp(), clean = await createCleaner(file, 1);
  for (const [w, h] of [[64, 48], [61, 35], [16, 80], [5, 3], [130, 97]]) {
    const page = photo(w, h), want = plainly(layers, page, w, h), got = page.slice();
    assert.equal(await clean(got, w, h), got, "it cleans in place");
    assert.ok(page.some((v, i) => Math.abs(v - want[i]) > 8), "the made-up network changes the page");
    alike(got, want, `${w}x${h}`);
  }
});

test("helpers change nothing about the result", { skip }, async () => {
  const { file } = madeUp(), alone = await createCleaner(file, 1), together = await createCleaner(file, 3);
  for (const [w, h] of [[200, 140], [61, 35], [240, 300]]) {
    const page = photo(w, h), a = page.slice(), b = page.slice();
    await alone(a, w, h);
    await together(b, w, h);
    assert.deepEqual(b, a, `${w}x${h}`);
  }
});

test("a stopped page stays as it was, and the next one is cleaned", { skip }, async () => {
  const { file } = madeUp();
  for (const threads of [1, 3]) {
    const clean = await createCleaner(file, threads), page = photo(120, 90), want = page.slice(), got = page.slice(), seen = [];
    await clean(want, 120, 90, (part) => { seen.push(part); });
    assert.equal(seen.at(-1), 1);
    assert.ok(seen.every((part, i) => !i || part > seen[i - 1]), "progress only grows");
    await assert.rejects(clean(got, 120, 90, (part) => { if (part > 0.4) throw new DOMException("stop", "AbortError"); }), { name: "AbortError" });
    assert.deepEqual(got, page);
    await clean(got, 120, 90);
    assert.deepEqual(got, want);
  }
});

test("pictures that are still needed never share a place", () => {
  const { file } = madeUp(), lay = layOut(readNetwork(file), 333, 517, 1000, 2);
  const size = (s) => (s.kind === 3 ? 4 : 1) * s.h * s.w * s.co * 4;
  const made = new Map(); // place -> the end of the picture that lies there
  for (const s of lay.steps) {
    if (!s.out) continue;
    for (const other of [s.in, s.skip].filter(Boolean)) assert.ok(s.out >= made.get(other) || s.out + size(s) <= other, "a layer writes over what it reads");
    made.set(s.out, s.out + size(s));
  }
  const skip = lay.steps.find((s) => s.skip).skip, first = lay.steps.findIndex((s) => s.out === skip), last = lay.steps.findIndex((s) => s.skip);
  for (const s of lay.steps.slice(first + 1, last)) assert.notEqual(s.out, skip, "the saved picture is overwritten");
  assert.ok(lay.end > lay.work.at(-1));
});

test("helpers that never answer are not waited for", { skip }, async (t) => {
  const { file } = madeUp(), alone = await createCleaner(file, 1), RealWorker = globalThis.Worker;
  const stopped = [];
  globalThis.Worker = class { postMessage() {} terminate() { stopped.push(this); } };
  t.after(() => (globalThis.Worker = RealWorker));
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const coming = createCleaner(file, 3);
  t.mock.timers.tick(10000);
  const clean = await coming, page = photo(61, 35), a = page.slice(), b = page.slice();
  assert.equal(stopped.length, 2);
  await alone(a, 61, 35);
  await clean(b, 61, 35);
  assert.deepEqual(b, a);
});
