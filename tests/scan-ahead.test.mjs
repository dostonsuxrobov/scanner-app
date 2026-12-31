import test from 'node:test';
import assert from 'node:assert/strict';
import { createScanner } from '../src/lib/scan-ahead.js';

const page = (src) => ({ id: src, src });
const tick = () => new Promise((resolve) => setTimeout(resolve));

// Scans that end when told to; an aborted one fails, as the real one does.
function setUp({ ready = true } = {}) {
  const runs = [];
  const scanner = createScanner((p, onProgress, signal) => new Promise((resolve, reject) => {
    const run = { src: p.src, onProgress, signal, finish: (info = {}) => resolve({ src: 'scan of ' + p.src, info }), fail: () => reject(new Error('broken')) };
    signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
    runs.push(run);
  }));
  scanner.ready = ready;
  return { scanner, runs };
}

test('a page scanned ahead is there at once, also a second time', async () => {
  const { scanner, runs } = setUp();
  scanner.ahead(page('a'));
  runs[0].finish();
  await tick();
  assert.equal((await scanner.scan(page('a'))).src, 'scan of a');
  assert.equal((await scanner.scan(page('a'))).src, 'scan of a');
  assert.equal(runs.length, 1);
});

test('Scan joins a scan that is already running, and hears how far it is', async () => {
  const { scanner, runs } = setUp(), heard = [];
  scanner.ahead(page('a'));
  runs[0].onProgress({ fraction: 0.5 });
  const result = scanner.scan(page('a'), (p) => heard.push(p.fraction));
  runs[0].onProgress({ fraction: 1 });
  runs[0].finish();
  assert.equal((await result).src, 'scan of a');
  assert.deepEqual(heard, [0.5, 1]);
  assert.equal(runs.length, 1);
});

test('one scan at a time: another page stops the one ahead, but never one asked for', async () => {
  const { scanner, runs } = setUp();
  scanner.ahead(page('a'));
  const result = scanner.scan(page('b'));
  assert.ok(runs[0].signal.aborted);
  await tick();
  scanner.ahead(page('c'));
  scanner.stop();
  await tick();
  assert.deepEqual(runs.map((r) => r.src), ['a', 'b']);
  assert.equal(runs[1].signal.aborted, false);
  runs[1].finish();
  assert.equal((await result).src, 'scan of b');
});

test('when pages are flicked through, only the last one is scanned ahead', async () => {
  const { scanner, runs } = setUp();
  for (const src of ['a', 'b', 'c']) scanner.ahead(page(src));
  await tick();
  assert.deepEqual(runs.map((r) => r.src), ['a', 'c']);
});

test('a page whose scan was stopped can still be scanned', async () => {
  const { scanner, runs } = setUp();
  scanner.ahead(page('a'));
  scanner.stop();
  const result = scanner.scan(page('a'));
  await tick();
  runs[1].finish();
  assert.equal((await result).src, 'scan of a');
});

test('nothing is scanned ahead before the networks are there; a scan brings them', async () => {
  const { scanner, runs } = setUp({ ready: false });
  scanner.ahead(page('a'));
  assert.equal(runs.length, 0);
  const result = scanner.scan(page('a'));
  runs[0].finish();
  await result;
  scanner.ahead(page('b'));
  assert.equal(runs.length, 2);
});

test('failed scans, and ones without the networks, are not kept', async () => {
  const { scanner, runs } = setUp();
  scanner.ahead(page('a'));
  runs[0].fail();
  await tick();
  const second = scanner.scan(page('a'));
  runs[1].finish({ restoreError: 'offline' });
  await second;
  scanner.scan(page('a'));
  assert.equal(runs.length, 3);
});
