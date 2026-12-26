// Scans the pages that haven't been yet, one after another. The rest of the app
// stays usable meanwhile, so pages may be added, changed or deleted on the way.

const MANY = 4; // with fewer pages, Scan itself is quick enough

export const unscanned = (pages) => pages.filter((p) => !p.scanned);

export const offersScanAll = (pages) => pages.length >= MANY && unscanned(pages).length > 0;

// scan(page, onMessage, message) resolves the scanned page. Each page gets one
// try; one that fails stays as it was. Resolves { done, failed, reason, stopped }.
export async function scanAll({ getState, setState }, scan) {
  const tried = new Set();
  const outcome = { done: 0, failed: 0, reason: '', stopped: false };
  const tell = (changes) => setState((s) => ({ batch: { ...s.batch, ...changes } }));
  setState({ batch: { pageId: null, message: '', stopping: false } });
  try {
    for (;;) {
      const left = unscanned(getState().pages).filter((p) => !tried.has(p.id));
      if (left.length === 0) break;
      if (getState().batch.stopping) {
        outcome.stopped = true;
        break;
      }
      const [page] = left;
      const of = tried.size + left.length;
      tried.add(page.id);
      tell({ pageId: page.id });
      try {
        const result = await scan(page, (message) => tell({ message }), `Scanning page ${tried.size} of ${of}...`);
        if (result.info.restoreError) throw new Error(result.info.restoreError); // not with the simpler filter
        if (getState().finishScan(page, result)) outcome.done++;
      } catch (err) {
        outcome.failed++;
        outcome.reason = err.message;
      }
    }
  } finally {
    setState({ batch: null });
  }
  return outcome;
}
