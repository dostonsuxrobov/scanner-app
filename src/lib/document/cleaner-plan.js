// Where everything of a page lies in the memory of the cleaning engine
// (scripts/cleaner/engine.c), and what each of the network's layers does.
const FIELDS = ["kind", "h", "w", "ci", "co", "in", "out", "skip", "deep", "k", "b", "w1", "s1", "b1", "k2", "b2", "w2", "s2", "b3", "page", "width", "height", "result"];
const NUMBERS = ["deep", "k", "b", "w1", "s1", "b1", "k2", "b2", "w2", "s2", "b3"]; // places of a layer's numbers in the network's file
const KINDS = ["head", "block", "down", "up", "tail"];
export const LAYER_BYTES = FIELDS.length * 4;
const CELL = 4; // pixels; the network halves the cells twice more

const round64 = (n) => (n + 63) & ~63;

// A network's file: the length of its plan, the plan as JSON, its numbers.
export function readNetwork(bytes) {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  return { layers: JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))).layers, numbers: bytes.subarray(4 + length) };
}

// The layers' pictures take over each other's places once they aren't needed.
export function layOut({ layers, numbers }, width, height, start, threads) {
  let end = round64(start);
  const take = (n) => {
    const at = end;
    end = round64(end + n);
    return at;
  };
  const free = new Map();
  const get = (n) => free.get(n)?.pop() ?? take(n);
  const give = ({ at, size }) => free.set(size, [...(free.get(size) ?? []), at]);

  const weights = take(numbers.length), page = take(width * height * 4);
  const steps = [], saved = [];
  let h = Math.ceil(height / CELL / 4) * 4, w = Math.ceil(width / CELL / 4) * 4;
  let now = { at: 0, size: 0 }, kept = true, most = 0;
  for (const layer of layers) {
    if (layer.kind === "save") {
      saved.push(now);
      kept = true; // it is added again further up
      continue;
    }
    const { kind, ci, co } = layer, from = now;
    if (kind === "down") (h /= 2), (w /= 2);
    const step = { kind: KINDS.indexOf(kind), h, w, ci, co, page, width, height, result: page, in: from.at };
    for (const name of NUMBERS) if (layer[name] !== undefined) step[name] = layer[name] + weights;
    most = Math.max(most, w * Math.max(ci, co, 48) * 24 + 256);
    if (kind === "up") (h *= 2), (w *= 2);
    if (kind !== "tail") {
      const size = h * w * co * 4;
      now = { at: get(size), size };
      step.out = now.at;
    }
    if (kind === "up") {
      const skip = saved.pop();
      step.skip = skip.at;
      give(skip);
    }
    if (!kept) give(from);
    kept = false;
    steps.push(step);
  }
  const table = take(steps.length * LAYER_BYTES);
  const work = Array.from({ length: threads }, () => take(most));
  return { weights, page, table, work, end, rows: steps.map((s) => s.h), steps };
}

export function writeTable(buffer, { table, steps }) {
  const words = new Uint32Array(buffer, table, steps.length * FIELDS.length);
  steps.forEach((step, i) => FIELDS.forEach((name, k) => (words[i * FIELDS.length + k] = step[name] ?? 0)));
}
