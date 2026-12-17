'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OfflineMultipart, MAX_CONTENT, MAX_PARTS } = require('../research/offline-multipart.cjs');
const { buildFrame, checksum } = require('../protocol.js');
const pkg = require('../package.json');

// Synthetic message type, content and ACKs only: no Nokia upload command.
const TYPE = 0x30;
const ack = (type, seq, opts = {}) => buildFrame(0x7f, [type, seq], 0, { dest: 12, src: 0, ack: true, ...opts });
const bytes = (length) => Uint8Array.from({ length }, (_, i) => (i * 17 + 3) & 255);

function inspect(frame) {
  assert.deepEqual([...frame.slice(0, 4)], [0x1e, 0, 12, TYPE]);
  const length = (frame[4] << 8) | frame[5];
  assert.equal(frame.length, 6 + length + length % 2 + 2);
  if (length % 2) assert.equal(frame[6 + length], 0);
  assert.deepEqual([...frame.slice(-2)], checksum(frame.slice(0, -2)));
  return { body: frame.slice(6, 6 + length - 2), remaining: frame[6 + length - 2], seq: frame[6 + length - 1] };
}

test('synthetic single frame matches a fixed independently calculated byte vector', () => {
  const planner = new OfflineMultipart(TYPE, Uint8Array.of(0, 1, 2, 3, 4), 3);
  assert.deepEqual([...planner.takeNext()], [0x1e, 0x00, 0x0c, 0x30, 0x00, 0x07,
    0x00, 0x01, 0x02, 0x03, 0x04, 0x01, 0x43, 0x00, 0x57, 0x34]);
});

test('offline model splits 120-byte boundaries, counts down and wraps sequence', () => {
  for (const [length, expected] of [[1, [1]], [119, [119]], [120, [120]], [121, [120, 1]], [174, [120, 54]], [240, [120, 120]], [241, [120, 120, 1]], [264, [120, 120, 24]], [360, [120, 120, 120]]]) {
    const source = bytes(length), planner = new OfflineMultipart(TYPE, source, 7), assembled = [];
    assert.equal(planner.state, 'ready');
    expected.forEach((chunkLength, index) => {
      const frame = planner.takeNext(), part = inspect(frame);
      assert.equal(part.body.length, chunkLength);
      assert.equal(part.remaining, expected.length - index);
      assert.equal(part.seq, ((7 + index) & 7) | (index === 0 ? 0x40 : 0));
      assembled.push(...part.body);
      assert.equal(planner.state, 'awaiting_ack');
      assert.equal(planner.feedIncoming(ack(TYPE, (7 + index) & 7)), true);
    });
    assert.deepEqual(assembled, [...source]);
    assert.equal(planner.state, 'frames_acknowledged');
    assert.throws(() => planner.takeNext(), /No frame/);
  }
  assert.equal(MAX_CONTENT, 120); assert.equal(MAX_PARTS, 3);
});

test('only a checksum- and address-validated matching ACK advances the current frame', () => {
  const planner = new OfflineMultipart(TYPE, bytes(174), 3);
  planner.takeNext();
  assert.throws(() => planner.takeNext(), /No frame/);
  const badChecksum = ack(TYPE, 3); badChecksum[6] ^= 1;
  assert.equal(planner.feedIncoming(badChecksum), false);
  assert.equal(planner.feedIncoming(ack(TYPE, 3, { dest: 0, src: 12 })), false);
  assert.equal(planner.feedIncoming(ack(TYPE + 1, 3)), false);
  assert.equal(planner.feedIncoming(ack(TYPE, 4)), false);
  const malformed = buildFrame(0x7f, [TYPE, 3, 99], 0, { dest: 12, src: 0, ack: true });
  assert.equal(planner.feedIncoming(malformed), false);
  assert.equal(planner.state, 'awaiting_ack');
  const matching = ack(TYPE, 3);
  assert.equal(planner.feedIncoming(matching.slice(0, 4)), false);
  assert.equal(planner.feedIncoming(matching.slice(4)), true);
  assert.equal(planner.feedIncoming(ack(TYPE, 3)), false); // no frame outstanding
  planner.takeNext();
  assert.equal(planner.feedIncoming(ack(TYPE, 3)), false); // duplicate for previous frame
  assert.equal(planner.feedIncoming(ack(TYPE, 4)), true);
  assert.equal(planner.state, 'frames_acknowledged'); // transport only, not write success
});

test('aborting a timed-out simulation prevents all subsequent frames and retries', () => {
  const planner = new OfflineMultipart(TYPE, bytes(174), 0);
  planner.takeNext();
  assert.equal(planner.abort(), true);
  assert.equal(planner.state, 'aborted');
  assert.equal(planner.feedIncoming(ack(TYPE, 0)), false);
  assert.throws(() => planner.takeNext(), /No frame/);
  assert.equal(planner.abort(), false);
});

test('input and returned frame mutation do not alter subsequent simulated frames', () => {
  const input = bytes(174), original = input.slice();
  const planner = new OfflineMultipart(TYPE, input, 0);
  input.fill(0);
  const first = planner.takeNext();
  assert.deepEqual(inspect(first).body, original.slice(0, 120));
  first.fill(0);
  planner.feedIncoming(ack(TYPE, 0));
  assert.deepEqual(inspect(planner.takeNext()).body, original.slice(120));
});

test('reject unbounded data, invalid types and invalid sequence values', () => {
  for (const size of [0, 361, 5000]) assert.throws(() => new OfflineMultipart(TYPE, bytes(size), 0), /Payload/);
  for (const type of [-1, 256, 0x7f, 1.5, NaN]) assert.throws(() => new OfflineMultipart(type, bytes(1), 0), /type/i);
  for (const seq of [-1, 8, 1.5, NaN]) assert.throws(() => new OfflineMultipart(TYPE, bytes(1), seq), /Sequence/);
  assert.throws(() => new OfflineMultipart(TYPE, [1, 2], 0), /Payload/);
});

test('research simulator is not included in the installed app or loaded by the page', () => {
  assert.ok(!pkg.build.files.some((name) => name.includes('research') || name.includes('offline-multipart')));
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
  for (const text of [html, renderer, main]) assert.doesNotMatch(text, /offline-multipart|research\//);
});
