// Runs a restoration network over a page in overlapping tiles: a whole page at
// once would need too much memory. Only the middle of each tile is used,
// because near its rim the network can't see the surroundings.
export const TILE = 512; // a multiple of 16, as the network needs
const RIM = 48;

// Cleans RGBA data in place. run(tile) takes and returns RGB planes, 0 to 1,
// as a Float32Array of 3 × TILE × TILE. onProgress gets the share done.
export async function restoreTiles(data, width, height, run, onProgress) {
  const plane = TILE * TILE, step = TILE - 2 * RIM;
  const source = data.slice();
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const left = column * step - RIM, top = row * step - RIM;
      const input = new Float32Array(3 * plane);
      for (let y = 0, i = 0; y < TILE; y++) {
        const line = Math.min(height - 1, Math.max(0, top + y)) * width;
        for (let x = 0; x < TILE; x++, i++) {
          const p = (line + Math.min(width - 1, Math.max(0, left + x))) * 4;
          input[i] = source[p] / 255;
          input[plane + i] = source[p + 1] / 255;
          input[2 * plane + i] = source[p + 2] / 255;
        }
      }
      const output = await run(input);
      for (let y = RIM; y < TILE - RIM && top + y < height; y++)
        for (let x = RIM; x < TILE - RIM && left + x < width; x++) {
          const p = ((top + y) * width + left + x) * 4, i = y * TILE + x;
          for (let c = 0; c < 3; c++) data[p + c] = output[c * plane + i] * 255; // the array clamps and rounds
        }
      onProgress?.((row * columns + column + 1) / (rows * columns));
    }
  return data;
}
