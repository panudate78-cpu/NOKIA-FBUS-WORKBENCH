'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runRecovery } = require('../idle-test.js');
const { NoMatchingReplyError } = require('../protocol.js');

function scenario(outcomes, extra = {}) {
  const calls = [], events = [];
  const signal = extra.signal || new AbortController().signal;
  let clock = 100;
  const options = {
    signal, isTimeout: (error) => error instanceof NoMatchingReplyError,
    now: () => clock,
    wait: async (ms) => { calls.push(`wait:${ms}`); clock += ms + 20; return true; },
    read: async () => {
      calls.push('read');
      const next = outcomes.shift();
      if (next instanceof Error) throw next;
      return { status: next || 'empty' };
    },
    wake: async () => calls.push('wake'),
    identify: async () => calls.push('identify'),
    onEvent: (event) => events.push(event),
    ...extra,
  };
  return { calls, events, run: () => runRecovery(options) };
}
const timeout = () => new NoMatchingReplyError('no matching reply');

test('a reply after idle ends test without wake or recovery', async () => {
  const s = scenario(['present', 'present']);
  assert.deepEqual(await s.run(), { status: 'replied_after_idle' });
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read']);
  assert.equal(s.events.find((e) => e.type === 'reply' && e.stage === 'idle').actualMs, 5020);
});

test('baseline timeout stops without recovery', async () => {
  const s = scenario([timeout()]);
  assert.deepEqual(await s.run(), { status: 'no_baseline' });
  assert.deepEqual(s.calls, ['read']);
});

test('wake-only is attempted once only after idle timeout', async () => {
  const s = scenario(['present', timeout(), 'present']);
  assert.deepEqual(await s.run(), { status: 'replied_after_wake' });
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read', 'wake', 'read']);
  assert.equal(s.events.find((e) => e.stage === 'idle' && e.type === 'timeout').actualMs, 5020);
});

test('wake timeout triggers one re-identification and one final read', async () => {
  const s = scenario(['present', timeout(), timeout(), 'unrecognised']);
  assert.deepEqual(await s.run(), { status: 'replied_after_reidentify' });
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read', 'wake', 'read', 'identify', 'read']);
  assert.equal(s.events.at(-1).logoStatus, 'unrecognised');
});

test('all reads time out: maximum four attempts, one wake, one re-identification', async () => {
  const s = scenario(['present', timeout(), timeout(), timeout()]);
  assert.deepEqual(await s.run(), { status: 'no_recovery_reply' });
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read', 'wake', 'read', 'identify', 'read']);
});

test('non-timeout errors, including a disconnected serial port, do not trigger recovery', async () => {
  const s = scenario(['present', new Error('serial port closed')]);
  await assert.rejects(s.run(), /serial port closed/);
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read']);
});

test('cancellation during quiet wait, in-flight read or preamble launches no subsequent request', async () => {
  const waitController = new AbortController();
  const a = scenario(['present'], { signal: waitController.signal, wait: async () => { waitController.abort(); return false; } });
  assert.deepEqual(await a.run(), { status: 'stopped' }); assert.deepEqual(a.calls, ['read']);
  const readController = new AbortController();
  let reads = 0, wakes = 0;
  const b = scenario([], { signal: readController.signal, read: async () => { reads++; readController.abort(); return { status: 'present' }; }, wake: async () => { wakes++; } });
  assert.deepEqual(await b.run(), { status: 'stopped' }); assert.equal(reads, 1); assert.equal(wakes, 0);
  const wakeController = new AbortController();
  const c = scenario(['present', timeout()], { signal: wakeController.signal, wake: async () => wakeController.abort() });
  assert.deepEqual(await c.run(), { status: 'stopped' }); assert.deepEqual(c.calls, ['read', 'wait:5000', 'read']);
});

test('cancellation during re-identification sends no final logo request', async () => {
  const controller = new AbortController();
  const s = scenario(['present', timeout(), timeout()], { signal: controller.signal, identify: async () => controller.abort() });
  assert.deepEqual(await s.run(), { status: 'stopped' });
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read', 'wake', 'read']);
});

test('re-identification failure stops without a final read', async () => {
  const s = scenario(['present', timeout(), timeout()], { identify: async () => { throw new Error('version failed'); } });
  await assert.rejects(s.run(), /version failed/);
  assert.deepEqual(s.calls, ['read', 'wait:5000', 'read', 'wake', 'read']);
});
