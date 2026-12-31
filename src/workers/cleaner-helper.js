// One more thread for the cleaning engine: waits for a layer to begin, does
// some of its rows, and waits again.
import { BUSY, doRows, FAILED, STEP } from '../lib/document/cleaner-crew.js';

let exports = null, control = null, thread = 0;

self.onmessage = ({ data }) => {
  if (data.module) {
    ({ exports } = new WebAssembly.Instance(data.module, { env: { memory: data.memory } }));
    ({ control, thread } = data);
    self.postMessage('ready');
    return;
  }
  const { lay, begun } = data; // a page
  for (let layer = 0; layer < lay.rows.length; layer++) {
    while (Atomics.load(control, STEP) - begun <= layer) Atomics.wait(control, STEP, begun + layer, 2000);
    if (Atomics.load(control, FAILED)) return;
    try {
      doRows(control, exports, lay, layer, thread);
    } catch {
      Atomics.store(control, FAILED, 1);
    }
    if (Atomics.sub(control, BUSY, 1) === 1) Atomics.notify(control, BUSY);
  }
};
