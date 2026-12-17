'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { run, waitFor, GAPS_MS } = require('../idle-test.js');

test('bounded test makes four sequential reads with the requested quiet gaps', async () => {
  const events = [], gaps = [];
  let clock = 0, active = 0, calls = 0;
  const result = await run({
    signal: new AbortController().signal,
    now: () => clock,
    wait: async (ms) => { gaps.push(ms); clock += ms + 25; return true; },
    onEvent: (event) => events.push(event),
    read: async () => {
      assert.equal(active++, 0); calls++; clock += 20; active--;
      return { status: 'empty' };
    },
  });
  assert.deepEqual(GAPS_MS, [0, 1000, 3000, 5000]);
  assert.deepEqual(gaps, [1000, 3000, 5000]);
  assert.deepEqual(result, { status: 'completed', passed: 4 });
  assert.equal(calls, 4);
  const reads = events.filter((e) => e.type === 'passed');
  assert.deepEqual(reads.map((e) => e.actualMs), [null, 1025, 3025, 5025]);
  assert.ok(reads.every((e) => e.logoStatus === 'empty'));
});

test('failure, malformed reply and missing matching response stop all further attempts', async () => {
  for (const read of [async () => { throw new Error('no matching reply'); }, async () => null]) {
    const events = []; let calls = 0, waits = 0;
    const result = await run({ signal: new AbortController().signal, onEvent: (event) => events.push(event),
      read: async () => { calls++; return read(); }, wait: async () => { waits++; return true; } });
    assert.deepEqual(result, { status: 'failed', passed: 0 });
    assert.equal(calls, 1); assert.equal(waits, 0);
    assert.equal(events.at(-1).type, 'failed');
  }
});

test('after one successful read a later failure stops without retrying', async () => {
  let calls = 0; const waits = [];
  const result = await run({ signal: new AbortController().signal,
    read: async () => { if (++calls === 2) throw new Error('no matching reply'); return { status: 'empty' }; },
    wait: async (ms) => { waits.push(ms); return true; } });
  assert.deepEqual(result, { status: 'failed', passed: 1 });
  assert.equal(calls, 2); assert.deepEqual(waits, [1000]);
});

test('stop during quiet gap cancels the timer and prevents further reads', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await run({ signal: controller.signal,
    read: async () => { calls++; return { status: 'empty' }; },
    onEvent: (event) => { if (event.type === 'waiting') queueMicrotask(() => controller.abort()); } });
  assert.deepEqual(result, { status: 'stopped', passed: 1 }); assert.equal(calls, 1);
  assert.equal(await waitFor(1, controller.signal), false);
});

test('stop during a read allows that read to finish and never sends the next', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await run({ signal: controller.signal, read: async () => {
    calls++; controller.abort(); return { status: 'empty' };
  } });
  assert.deepEqual(result, { status: 'stopped', passed: 1 }); assert.equal(calls, 1);
});

test('an already stopped test sends no reads', async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  const result = await run({ signal: controller.signal, read: async () => { calls++; } });
  assert.deepEqual(result, { status: 'stopped', passed: 0 }); assert.equal(calls, 0);
});

test('a matching but undecodable logo reply counts as a response, not a decoded logo', async () => {
  const events = []; let calls = 0;
  const outcome = await run({ signal: new AbortController().signal,
    read: async () => { calls++; return { status: 'unrecognised', diagnostic: 'width 72, height 14' }; },
    wait: async () => true,
    onEvent: (event) => events.push(event) });
  assert.equal(calls, 4); assert.deepEqual(outcome, { status: 'completed', passed: 4 });
  assert.equal(events.filter((event) => event.type === 'passed' && event.logoStatus === 'unrecognised').length, 4);
  assert.equal(events.find((event) => event.type === 'passed').diagnostic, 'width 72, height 14');
});
