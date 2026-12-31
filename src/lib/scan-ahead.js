// Scans the page on the screen before Scan is pressed, so that its result is
// there at once, or at least sooner. Only one page is scanned at a time: what
// the user asks for comes first, and stops a scan of any other page.

const KEPT = 3; // results; each is a few megabytes

// run(page, onProgress, signal) resolves a page's scan.
export function createScanner(run) {
  const kept = []; // { src, result }, newest last
  let job = null; // the scan that is running
  let asked = 0; // scans that the user is waiting for
  let next = null;

  const resultOf = (page) => kept.find((k) => k.src === page.src)?.result;
  const isOn = (page) => job.src === page.src && !job.stopper.signal.aborted;

  function start(page) {
    const mine = { src: page.src, stopper: new AbortController(), progress: null, onProgress: null };
    const tell = (progress) => {
      mine.progress = progress;
      mine.onProgress?.(progress);
    };
    mine.done = run(page, tell, mine.stopper.signal)
      .then((result) => {
        if (result.info.restoreError || result.info.aiError) return result; // worth another try
        scanner.ready = true;
        kept.push({ src: page.src, result });
        if (kept.length > KEPT) kept.shift();
        return result;
      })
      .finally(() => (job = null));
    mine.done.catch(() => {}); // maybe nobody is waiting for it
    job = mine;
  }

  async function clear() {
    job.stopper.abort();
    await job.done.catch(() => {});
  }

  const scanner = {
    // Whether the networks are on this device: scanning ahead must not be what
    // downloads them.
    ready: false,

    async ahead(page) {
      next = page.src;
      if (!scanner.ready || asked || resultOf(page) || (job && isOn(page))) return;
      if (job) await clear();
      if (!job && !asked && next === page.src) start(page);
    },

    // Drops a scan that nobody asked for.
    stop() {
      next = null;
      if (job && !asked) job.stopper.abort();
    },

    async scan(page, onProgress) {
      asked++;
      try {
        if (resultOf(page)) return resultOf(page);
        while (job && !isOn(page)) await clear();
        if (!job) start(page);
        job.onProgress = onProgress;
        if (job.progress) onProgress?.(job.progress);
        return await job.done;
      } finally {
        asked--;
      }
    },
  };
  return scanner;
}
