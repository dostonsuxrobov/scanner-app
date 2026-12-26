import test from 'node:test';
import assert from 'node:assert/strict';
import { offersScanAll, scanAll } from '../src/lib/scan-all.js';

const pagesOf = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, src: 'photo' + (i + 1) }));

function fakeStore(pages) {
  let state = {
    pages,
    batch: null,
    finishScan(page, { src }) {
      if (state.pages.find((p) => p.id === page.id)?.src !== page.src) return false;
      state.pages = state.pages.map((p) => (p.id === page.id ? { ...p, src, scanned: true } : p));
      return true;
    },
  };
  return { getState: () => state, setState: (next) => (state = { ...state, ...(typeof next === 'function' ? next(state) : next) }) };
}
const scan = async (page) => ({ src: 'scan of ' + page.src, info: {} });

test('Scan All is offered only for many pages, while some are not scanned', () => {
  assert.equal(offersScanAll(pagesOf(2)), false);
  assert.equal(offersScanAll(pagesOf(3)), true);
  assert.equal(offersScanAll(pagesOf(3).map((p) => ({ ...p, scanned: true }))), false);
});

test('scans what is not scanned yet, including pages added on the way', async () => {
  const store = fakeStore(pagesOf(4)), messages = [];
  store.getState().pages[1].scanned = true;
  const outcome = await scanAll(store, async (page, onMessage, message) => {
    messages.push(message);
    if (page.id === 1) store.setState((s) => ({ pages: [...s.pages, { id: 5, src: 'photo5' }] }));
    return scan(page);
  });
  assert.deepEqual(outcome, { done: 4, failed: 0, reason: '', stopped: false });
  assert.deepEqual(store.getState().pages.map((p) => p.src), ['scan of photo1', 'photo2', 'scan of photo3', 'scan of photo4', 'scan of photo5']);
  assert.deepEqual(messages, ['Scanning page 1 of 3...', 'Scanning page 2 of 4...', 'Scanning page 3 of 4...', 'Scanning page 4 of 4...']);
  assert.equal(store.getState().batch, null);
});

test('a page that fails, or is changed meanwhile, stays as it is', async () => {
  const store = fakeStore(pagesOf(4));
  const outcome = await scanAll(store, async (page) => {
    if (page.id === 1) throw new Error('broken');
    if (page.id === 2) return { src: 'simpler', info: { restoreError: 'offline' } };
    if (page.id === 3) store.setState((s) => ({ pages: s.pages.map((p) => (p.id === 3 ? { ...p, src: 'turned' } : p)) }));
    return scan(page);
  });
  assert.deepEqual(outcome, { done: 1, failed: 2, reason: 'offline', stopped: false });
  assert.deepEqual(store.getState().pages.map((p) => p.src), ['photo1', 'photo2', 'turned', 'scan of photo4']);
});

test('stops after the page it is at', async () => {
  const store = fakeStore(pagesOf(5));
  const outcome = await scanAll(store, async (page) => {
    if (page.id === 2) store.setState((s) => ({ batch: { ...s.batch, stopping: true } }));
    return scan(page);
  });
  assert.deepEqual(outcome, { done: 2, failed: 0, reason: '', stopped: true });
});
