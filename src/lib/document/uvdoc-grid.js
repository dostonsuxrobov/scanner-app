// UVDoc's output grid: for each of GRID_ROWS × GRID_COLS points of the
// flattened page, where it lies in the input region, as coordinates in
// [-1, 1] (align_corners). Channel 0 holds x, channel 1 holds y.
export const GRID_ROWS = 45;
export const GRID_COLS = 31;

// Converts the raw grid to photo pixels: [{ x, y }] row-major.
export function gridToPixels(grid, region) {
  const n = GRID_ROWS * GRID_COLS;
  const points = new Array(n);
  for (let i = 0; i < n; i++)
    points[i] = {
      x: region.x + ((grid[i] + 1) / 2) * (region.w - 1),
      y: region.y + ((grid[n + i] + 1) / 2) * (region.h - 1),
    };
  return points;
}

// A grid of points place(u, v), u and v from 0 to 1 across and down the page.
export const planeGrid = (place) =>
  Array.from({ length: GRID_ROWS * GRID_COLS }, (_, k) => place((k % GRID_COLS) / (GRID_COLS - 1), Math.floor(k / GRID_COLS) / (GRID_ROWS - 1)));

export const gridPoint = (points, row, col) => points[row * GRID_COLS + col];

export const gridCorners = (points) => [
  gridPoint(points, 0, 0),
  gridPoint(points, 0, GRID_COLS - 1),
  gridPoint(points, GRID_ROWS - 1, GRID_COLS - 1),
  gridPoint(points, GRID_ROWS - 1, 0),
];

// The grid's edge as a closed outline, clockwise from the top left.
export const gridOutline = (points) => [
  ...Array.from({ length: GRID_COLS }, (_, c) => gridPoint(points, 0, c)),
  ...Array.from({ length: GRID_ROWS - 1 }, (_, r) => gridPoint(points, r + 1, GRID_COLS - 1)),
  ...Array.from({ length: GRID_COLS - 1 }, (_, c) => gridPoint(points, GRID_ROWS - 1, GRID_COLS - 2 - c)),
  ...Array.from({ length: GRID_ROWS - 2 }, (_, r) => gridPoint(points, GRID_ROWS - 2 - r, 0)),
];
