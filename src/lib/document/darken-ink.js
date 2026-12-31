// The last step after the cleaning network, whose ink is right but pale: brings
// ink to one darkness all over the page, clears what is fainter than a shadow
// of ink. The network learned with such a step behind it (training: words8.py,
// dark), only harsher: that one cost words and numbers.
import { fastBlur, fastMax } from "./fast-filters.js";
import { inBands, withKernels } from "./kernels.js";

const REACH = 20; // px around a spot in which its darkest ink is looked for
const FULL = 0.95; // darkness that the darkest ink nearby is brought to
const MOST = 2.5; // times darker at the most: pale pencil stays paler than print
const LEAST = 0.12; // darkness that counts as ink at all
const LOW = 0.06; // darkness that becomes white
const WHITE = Math.ceil(255 * (1 - LOW / MOST)); // brightness that becomes white whatever is nearby

// Changes RGBA pixels in place.
export function darkenInk(data, width, height) {
  const ink = new Float32Array(width * height);
  for (let i = 0, p = 0; i < ink.length; i++, p += 4) ink[i] = 1 - (data[p] + data[p + 1] + data[p + 2]) / 765;
  const peak = fastBlur(fastMax(ink, width, height, REACH), width, height, REACH);
  const fast = withKernels([data.length, 4 * ink.length], (kernels, [page, around], memory) => {
    const pixels = new Uint8Array(memory, page, data.length);
    pixels.set(data), new Float32Array(memory, around, ink.length).set(peak);
    inBands(height, (from, to) => kernels.darken(page, around, from * width, to * width, FULL, MOST, LEAST, LOW, WHITE));
    data.set(pixels);
    return true;
  });
  if (fast) return;
  for (let i = 0, p = 0; i < ink.length; i++, p += 4) {
    if (data[p] >= WHITE && data[p + 1] >= WHITE && data[p + 2] >= WHITE) {
      data[p] = data[p + 1] = data[p + 2] = 255;
      continue;
    }
    const gain = Math.min(MOST, Math.max(1, FULL / Math.max(LEAST, peak[i])));
    for (let c = p; c < p + 3; c++) data[c] = Math.round(255 * (1 - Math.min(1, Math.max(0, ((1 - data[c] / 255) * gain - LOW) / (1 - LOW)))));
  }
}
