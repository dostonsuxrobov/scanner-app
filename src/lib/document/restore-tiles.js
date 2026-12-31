// Runs a restoration network over a page in overlapping tiles: a whole page at
// once would need too much memory. Only the middle of each tile is used,
// because near its rim the network can't see the surroundings. All tiles of a
// page have the same size, chosen so that little of it is seen twice.
import { withKernels } from "./kernels.js";

const MULTIPLE = 16; // the network halves the picture four times
const LARGEST = 896;
export const RIM = 48;

// How to cover `length` pixels: tiles of `size`, starting at each of `starts`.
export function coverage(length, largest = LARGEST, rim = RIM) {
  const count = Math.max(1, Math.ceil((length - 2 * rim) / (largest - 2 * rim)));
  const size = Math.ceil((length + 2 * rim * (count - 1)) / count / MULTIPLE) * MULTIPLE;
  const starts = Array.from({ length: count }, (_, i) => (count > 1 ? Math.round((i * (Math.max(length, size) - size)) / (count - 1)) : 0));
  return { size, starts };
}

// Which pixels each tile fills in: neighbours meet halfway into their overlap.
const seams = ({ size, starts }, length) =>
  starts.map((start, i) => ({
    start,
    from: i ? Math.round((starts[i - 1] + size + start) / 2) : 0,
    to: i < starts.length - 1 ? Math.round((start + size + starts[i + 1]) / 2) : length,
  }));

// Part of an RGBA picture as RGB planes, 0 to 1, going on beyond its edges.
function planesOf(source, width, height, left, top, w, h) {
  const plane = w * h, rows = Math.min(height - top, h);
  const fast = withKernels([rows * width * 4, 12 * plane], (kernels, [from, to], memory) => {
    new Uint8Array(memory, from, rows * width * 4).set(source.subarray(top * width * 4, (top + rows) * width * 4));
    kernels.planes(from, width, rows, left, 0, to, w, h);
    return new Float32Array(memory, to, 3 * plane).slice();
  });
  if (fast) return fast;
  const out = new Float32Array(3 * plane);
  for (let y = 0, i = 0; y < h; y++) {
    const line = Math.min(height - 1, top + y) * width;
    for (let x = 0; x < w; x++, i++) {
      const p = (line + Math.min(width - 1, left + x)) * 4;
      out[i] = source[p] / 255;
      out[plane + i] = source[p + 1] / 255;
      out[2 * plane + i] = source[p + 2] / 255;
    }
  }
  return out;
}

// Puts the middle of a cleaned tile into the page.
function place(data, width, output, w, plane, row, column) {
  const rows = row.to - row.from, size = rows * width * 4, start = row.from * width * 4;
  const fast = withKernels([12 * plane, size], (kernels, [from, to], memory) => {
    const part = new Uint8Array(memory, to, size);
    new Float32Array(memory, from, 3 * plane).set(output);
    part.set(data.subarray(start, start + size));
    kernels.pixels(from + 4 * ((row.from - row.start) * w + column.from - column.start), plane, w, to + 4 * column.from, width, column.to - column.from, rows);
    data.set(part, start);
    return true;
  });
  if (fast) return;
  for (let y = row.from; y < row.to; y++)
    for (let x = column.from; x < column.to; x++) {
      const p = (y * width + x) * 4, i = (y - row.start) * w + x - column.start;
      data[p] = output[i] * 255; // the array clamps and rounds
      data[p + 1] = output[plane + i] * 255;
      data[p + 2] = output[2 * plane + i] * 255;
    }
}

// Cleans RGBA data in place. run(tile, tileWidth, tileHeight) takes and returns
// RGB planes, 0 to 1, as a Float32Array. onProgress gets the share done after
// each tile, and is waited for: it may stop the work by throwing.
export async function restoreTiles(data, width, height, run, onProgress) {
  const across = coverage(width), down = coverage(height);
  const w = across.size, h = down.size, plane = w * h;
  const columns = seams(across, width), rows = seams(down, height);
  const source = data.slice();
  let done = 0;
  for (const row of rows)
    for (const column of columns) {
      const output = await run(planesOf(source, width, height, column.start, row.start, w, h), w, h);
      place(data, width, output, w, plane, row, column);
      await onProgress?.(++done / (rows.length * columns.length));
    }
  return data;
}
