// Fills the cells of a map that carry no measurement from the measured cells
// around them (normalized convolution): each gap takes the local mean of its
// known neighbours, looking further out until one is found. Known cells keep
// their value.
import { boxBlur } from "./filters.js";

export function fillGaps(values, known, width, height, radius, blur = boxBlur) {
  return fillAllGaps([values], known, width, height, radius, blur)[0];
}

// The same for several maps with the same gaps.
export function fillAllGaps(maps, known, width, height, radius, blur = boxBlur) {
  const outs = maps.map((values) => Float32Array.from(values)), n = width * height;
  const have = new Float32Array(n), weighted = new Float32Array(n);
  let missing = n;
  for (let i = 0; i < n; i++) if (known[i]) (have[i] = 1), missing--;
  if (missing === n) return outs;
  for (let r = Math.max(1, radius); missing; r *= 2) {
    const weight = blur(have, width, height, r);
    const sums = outs.map((out) => {
      for (let i = 0; i < n; i++) weighted[i] = have[i] ? out[i] : 0;
      return blur(weighted, width, height, r);
    });
    for (let i = 0; i < n; i++) {
      if (have[i] || weight[i] < 1e-4) continue;
      for (let c = 0; c < outs.length; c++) outs[c][i] = sums[c][i] / weight[i];
      have[i] = 1;
      missing--;
    }
  }
  return outs;
}
