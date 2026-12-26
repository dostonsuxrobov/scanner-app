// Runs a restoration network over a page in overlapping tiles: a whole page at
// once would need too much memory. Only the middle of each tile is used,
// because near its rim the network can't see the surroundings. All tiles of a
// page have the same size, chosen so that little of it is seen twice.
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

// Cleans RGBA data in place. run(tile, tileWidth, tileHeight) takes and returns
// RGB planes, 0 to 1, as a Float32Array. onProgress gets the share done.
export async function restoreTiles(data, width, height, run, onProgress) {
  const across = coverage(width), down = coverage(height);
  const w = across.size, h = down.size, plane = w * h;
  const columns = seams(across, width), rows = seams(down, height);
  const source = data.slice();
  let done = 0;
  for (const row of rows)
    for (const column of columns) {
      const input = new Float32Array(3 * plane);
      for (let y = 0, i = 0; y < h; y++) {
        const line = Math.min(height - 1, row.start + y) * width;
        for (let x = 0; x < w; x++, i++) {
          const p = (line + Math.min(width - 1, column.start + x)) * 4;
          input[i] = source[p] / 255;
          input[plane + i] = source[p + 1] / 255;
          input[2 * plane + i] = source[p + 2] / 255;
        }
      }
      const output = await run(input, w, h);
      for (let y = row.from; y < row.to; y++)
        for (let x = column.from; x < column.to; x++) {
          const p = (y * width + x) * 4, i = (y - row.start) * w + x - column.start;
          data[p] = output[i] * 255; // the array clamps and rounds
          data[p + 1] = output[plane + i] * 255;
          data[p + 2] = output[2 * plane + i] * 255;
        }
      onProgress?.(++done / (rows.length * columns.length));
    }
  return data;
}
