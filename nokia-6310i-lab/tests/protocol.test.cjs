'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildFrame, FrameParser, parseVersion, parseImei, parseLogo, LogoDecodeError, Fbus6310i, LOGO_REQUEST } = require('../protocol.js');
const phoneFrame = (type, body, seq = 0, options = {}) => buildFrame(type, body, seq, { dest: 12, src: 0, ...options });
const text = (s) => [...Buffer.from(s, 'ascii')];
const version = Uint8Array.from([1, 0x5c, 0, 4, ...text('V 5.10\n11-09-02\nNPL-1\n'), 0]);
function logoReply() {
  const body = new Uint8Array(260);
  body.set([1, 0x5c, 0, 0x24]);
  body.set([0x32, 0xf4, 0x01], 12);
  body[20] = 78; body[21] = 21; body[25] = 234;
  body[26] = 0x81; body[26 + 78 + 1] = 1;
  return body;
}

test('frame parser handles chunks, padding, checksums, wrong address and ACKs', () => {
  const parser = new FrameParser();
  const frame = phoneFrame(0xd2, version, 3);
  assert.deepEqual(parser.feed(frame.slice(0, 9)), []);
  const [result] = parser.feed(frame.slice(9));
  assert.deepEqual(result.body, version);
  assert.equal(result.seq, 0x43);
  const bad = phoneFrame(10, [1, 2, 3]); bad[6] ^= 1;
  assert.deepEqual(parser.feed(bad), []);
  assert.deepEqual(parser.feed(buildFrame(10, [1, 2], 0)), []); // PC-directed wrong way
  const [ack] = parser.feed(phoneFrame(0x7f, [10, 3], 0, { ack: true }));
  assert.equal(ack.ack, true); assert.deepEqual([...ack.data], [10, 3]);
});

test('only an NPL-1 version reply grants 6310i reads', async () => {
  assert.deepEqual(parseVersion(version), { model: 'NPL-1', version: 'V 5.10', date: '11-09-02' });
  assert.throws(() => parseVersion(Uint8Array.from([1, 0x5c, 0, 4, ...text('V 5.10\nNSE-5\n')])), /NPL-1/);
  const link = new Fbus6310i({}); link.isOpen = true;
  await assert.rejects(link.readImei(), /Identify/);
  await assert.rejects(link.readLogo(), /Identify/);
});

test('IMEI is bounded to declared field and rejects invalid/truncated replies', () => {
  const body = new Uint8Array(26); body.set([1, 0x5c, 0, 1]); body[9] = 16;
  body.set(text('123456789012345'), 10); // synthetic identifier, null-terminated
  assert.equal(parseImei(body), '123456789012345');
  assert.throws(() => parseImei(body.slice(0, 20)), /length/);
  const invalid = body.slice(); invalid[12] = 65;
  assert.throws(() => parseImei(invalid), /valid-length/);
  invalid[3] = 0xf0; assert.throws(() => parseImei(invalid), /Unexpected/);
});

test('decode synthetic vertical-band logo and reject malformed and error replies', () => {
  const logo = parseLogo(logoReply());
  assert.equal(logo.network, '234 10');
  assert.equal(logo.bits.length, 78 * 21);
  assert.equal(logo.bits[0], '1'); assert.equal(logo.bits[7 * 78], '1');
  assert.equal(logo.bits[8 * 78 + 1], '1'); assert.equal(logo.bits[78], '0');
  const empty = Uint8Array.from([1, 0x5c, 0, 0x24, 0, 0, 0, 0, 0, 1, 12, 8, 0x32, 0xf4, 1, 2, 0, 0]);
  assert.deepEqual(parseLogo(empty), { status: 'empty' });
  assert.throws(() => parseLogo(empty.slice(0, -1)), /short/);
  assert.throws(() => parseLogo(logoReply().slice(0, -1)), /truncated/);
  const wrong = logoReply(); wrong[25] = 204; assert.throws(() => parseLogo(wrong), /dimensions/);
  wrong[3] = 0xf0; assert.throws(() => parseLogo(wrong), /Unexpected/);
});

test('multiframe reply assembles only with valid countdown, ACK alone is not a reply', async () => {
  const writes = [];
  const link = new Fbus6310i({}, { timeoutMs: 100 });
  link.isOpen = true; link.model = 'NPL-1'; link.writer = { write: async (data) => writes.push(data) };
  const promise = link.readLogo();
  const empty = Uint8Array.from([1, 0x5c, 0, 0x24, ...new Array(14).fill(0)]);
  link._receive({ ack: true, data: Uint8Array.of(10, 0) });
  link._receive({ ack: false, type: 10, seq: 0x40, framesToGo: 2, body: empty.slice(0, 8) });
  link._receive({ ack: false, type: 10, seq: 3, framesToGo: 1, body: empty.slice(8) });
  assert.deepEqual(await promise, { status: 'empty' });
  await link.writeQueue;
  assert.equal(writes[0][3], 10);
  assert.deepEqual([...writes[0].slice(6, 15)], [...LOGO_REQUEST]);
  assert.equal(writes.filter((f) => f[3] === 0x7f).length, 2);
});

test('unrelated replies, missing frames and ACK do not produce a false logo result', async () => {
  const link = new Fbus6310i({}, { timeoutMs: 20 });
  link.isOpen = true; link.model = 'NPL-1'; link.writer = { write: async () => {} };
  const promise = link.readLogo();
  link._receive({ ack: true, data: Uint8Array.of(10, 0) });
  link._receive({ ack: false, type: 10, seq: 0x40, framesToGo: 1, body: Uint8Array.of(1, 0x5c, 0, 0x1e) });
  link._receive({ ack: false, type: 10, seq: 0x40, framesToGo: 3, body: Uint8Array.of(1, 0x5c, 0, 0x24) });
  link._receive({ ack: false, type: 10, seq: 2, framesToGo: 1, body: new Uint8Array(14) });
  await assert.rejects(promise, /no matching reply/);
});

test('identify writes a paced wake preamble and exactly the version query', async () => {
  const writes = [];
  const link = new Fbus6310i({}, { timeoutMs: 100, delay: async () => {} });
  link.isOpen = true;
  link.writer = { write: async (data) => {
    writes.push(data);
    if (data[0] === 0x1e && data[3] === 0xd1) {
      link._receive({ ack: false, type: 0xd2, seq: 0x40, framesToGo: 1, body: version });
    }
  } };
  assert.equal((await link.identify()).model, 'NPL-1');
  await link.writeQueue;
  assert.equal(writes.filter((data) => data.length === 16 && data.every((b) => b === 0x55)).length, 8);
  assert.equal(writes.filter((data) => data[0] === 0x1e && data[3] === 0xd1).length, 1);
  assert.equal(link.model, 'NPL-1');
});

test('unknown layout is reported as a matching but undecoded reply with limited metadata', async () => {
  const unknown = logoReply(); unknown[20] = 72; unknown[21] = 14; unknown[25] = 140;
  unknown.set(text('PRIVATE-LOGO'), 26);
  const link = new Fbus6310i({}); link.isOpen = true; link.model = 'NPL-1';
  let calls = 0;
  link._request = async (type, request, replyType, subtype) => {
    calls++;
    assert.equal(type, 0x0a); assert.deepEqual(request, LOGO_REQUEST);
    assert.equal(replyType, 0x0a); assert.equal(subtype, 0x0024);
    return unknown;
  };
  const result = await link.probeLogo();
  assert.equal(result.status, 'unrecognised');
  assert.match(result.diagnostic, /body 260 bytes; width 72, height 14, size field 140, available bitmap bytes 234/);
  assert.doesNotMatch(result.diagnostic, /PRIVATE|234 10/);
  assert.equal(calls, 1);
  await assert.rejects(link.readLogo(), (error) => error instanceof LogoDecodeError && /reply received/.test(error.message));
  assert.equal(calls, 2);
  link.model = null;
  await assert.rejects(link.probeLogo(), /Identify/);
  assert.equal(calls, 2);
});

test('probe does not turn a missing response into a successful reply', async () => {
  const link = new Fbus6310i({}, { timeoutMs: 15 });
  link.isOpen = true; link.model = 'NPL-1'; link.writer = { write: async () => {} };
  await assert.rejects(link.probeLogo(), /no matching reply/);
});

test('decode synthetic 72x14 logo matching reported lengths without using trailing bytes', () => {
  // Dimensions and lengths match the report, but the pixels and network are synthetic.
  const body = new Uint8Array(174);
  body.set([1, 0x5c, 0, 0x24]); body.set([0x32, 0xf4, 0x01], 12);
  body[20] = 72; body[21] = 14; body[25] = 144;
  body[26] = 0x81; // x=0, y=0 and y=7
  body[26 + 72 + 71] = 0x21; // x=71, y=8 and y=13
  body.fill(0xff, 170); // four unclassified trailing bytes, not bitmap data
  const logo = parseLogo(body);
  assert.equal(logo.status, 'present'); assert.equal(logo.width, 72); assert.equal(logo.height, 14);
  assert.equal(logo.network, '234 10'); assert.equal(logo.bits.length, 72 * 14);
  assert.equal(logo.bits[0], '1'); assert.equal(logo.bits[7 * 72], '1');
  assert.equal(logo.bits[8 * 72 + 71], '1'); assert.equal(logo.bits[13 * 72 + 71], '1');
  assert.equal(logo.bits[13 * 72 + 70], '0');
  assert.throws(() => parseLogo(body.slice(0, 26 + 143)), /truncated/);
  const badSize = body.slice(); badSize[25] = 143; assert.throws(() => parseLogo(badSize), /unrecognised/);
  const unknownDimensions = body.slice(); unknownDimensions[20] = 71;
  assert.throws(() => parseLogo(unknownDimensions), /unrecognised/);
});

test('wake-only requires an identified NPL-1 and sends just a paced preamble', async () => {
  const writes = [], delays = [];
  const link = new Fbus6310i({}, { delay: async (ms) => delays.push(ms) });
  link.isOpen = true; link.writer = { write: async (data) => writes.push(data) };
  await assert.rejects(link.wake6310i(), /Identify/);
  link.model = 'NPL-1';
  link.pending = {};
  await assert.rejects(link.wake6310i(), /request is still in progress/);
  link.pending = null;
  await link.wake6310i();
  assert.equal(writes.length, 8);
  assert.ok(writes.every((data) => data.length === 16 && data.every((b) => b === 0x55)));
  assert.deepEqual(delays, [4, 4, 4, 4, 4, 4, 4, 120]);
});

test('only an open-port reply timeout is classified as a no-matching-reply error', async () => {
  const { NoMatchingReplyError } = require('../protocol.js');
  const link = new Fbus6310i({}, { timeoutMs: 15 });
  link.isOpen = true; link.model = 'NPL-1'; link.writer = { write: async () => {} };
  await assert.rejects(link.probeLogo(), (err) => err instanceof NoMatchingReplyError);
  const pending = link.probeLogo();
  await new Promise((resolve) => setImmediate(resolve));
  link.isOpen = false;
  link._finishPending(null);
  await assert.rejects(pending, (err) => !(err instanceof NoMatchingReplyError) && /serial port closed/i.test(err.message));
});
