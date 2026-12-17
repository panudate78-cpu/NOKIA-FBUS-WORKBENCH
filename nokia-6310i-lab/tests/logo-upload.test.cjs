'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const logo = require('../logo-upload.js');
const { Fbus6310i, FrameParser, buildFrame, parseLogo } = require('../protocol.js');
const bits = '1' + '0'.repeat(72 * 8 - 1) + '1' + '0'.repeat(72 * 6 - 1);

test('set payload matches pinned gnokii field layout and vertical packing', () => {
  const { payload, network } = logo.buildPayload(bits, '234 10');
  assert.equal(network, '234 10'); assert.equal(payload.length, 174);
  assert.deepEqual([...payload.slice(0, 26)], [0,1,0,0x25,0,0,0,0,0,2,12,8,0x32,0xf4,0x01,3,0,0,26,152,72,14,0,144,0,144]);
  assert.equal(payload[26], 1); assert.equal(payload[26+72], 1);
  assert.ok(payload.slice(170).every((v) => v === 0));
  const read = payload.slice(); read[3] = 0x24;
  assert.equal(parseLogo(read).bits, bits);
  assert.equal(parseLogo(read).network, network);
});

test('rejects clear, blank, wrong dimensions and unsupported network codes', () => {
  for (const code of ['000 00','000 01', '234 100', '234', 'a34 10', '']) assert.throws(() => logo.buildPayload(bits, code));
  assert.throws(() => logo.buildPayload('0'.repeat(1008), '234 10'), /blank/);
  assert.throws(() => logo.buildPayload('1', '234 10'));
});

test('container parsing requires valid dimensions, type and complete pixel data', () => {
  const nol = new Uint8Array(1028); nol.set([78,79,76,0,1,0]); nol[10]=72; nol[12]=14;
  for (let i=0;i<1008;i++) nol[20+i] = bits.charCodeAt(i);
  assert.equal(logo.parseContainer(nol), bits);
  assert.throws(() => logo.parseContainer(nol.slice(0,-1)));
  const nlm = new Uint8Array(136); nlm.set([78,76,77,0x20,1,0,0,72,14,0]); nlm[10]=0x80; nlm[10+8*9]=0x80;
  assert.equal(logo.parseContainer(nlm), bits);
  nlm[5]=1; assert.throws(() => logo.parseContainer(nlm));
});

function createLink(onWrite, timeoutMs=20) {
  const link = new Fbus6310i({}, { timeoutMs });
  link.isOpen = true; link.model = 'NPL-1';
  link.writer = { write: async (data) => onWrite(data, link) };
  return link;
}
function deliver(link, bytes) {
  for (const frame of new FrameParser().feed(bytes)) link._receive(frame);
}
function ack(link, seq, type=10) { deliver(link, buildFrame(0x7f, [type, seq], 0, {ack:true,dest:12,src:0})); }
function setReply(link) { deliver(link, buildFrame(10, [0,1,0,0x26], 4, {dest:12,src:0})); }

test('upload gates fragments on matching ACK, accepts set reply only as reply', async () => {
  const frames = [];
  const link = createLink((frame, l) => {
    if (frame[3] !== 10) return;
    frames.push(frame);
    const seq = frame[frame.length-3] & 7;
    ack(l, seq, 11); // wrong type must not advance
    if (frames.length === 1) setTimeout(() => ack(l, seq), 1);
    else { ack(l, seq); setReply(l); }
  }, 100);
  const result = await link.writeOperatorLogo(bits, '234 10');
  assert.equal(result.status, 'reply_received'); assert.equal(frames.length, 2);
  assert.equal(frames[0][4]*256+frames[0][5], 122);
  assert.equal(frames[0][126], 2); assert.equal(frames[0][127] & 0x40, 0x40);
  assert.equal(frames[1][6+54], 1); assert.equal(frames[1][6+55] & 0x40, 0);
  assert.deepEqual([...frames[0].slice(6,126), ...frames[1].slice(6,60)], [...logo.buildPayload(bits,'234 10').payload]);
});

test('missing ACK stops without retry; ACKs alone are not a set reply', async () => {
  let frames = 0;
  const noAck = createLink((frame) => { if (frame[3] === 10) frames++; });
  await assert.rejects(noAck.writeOperatorLogo(bits,'234 10'), /No matching ACK/); assert.equal(frames, 1);
  frames = 0;
  const ackOnly = createLink((frame,l) => { if (frame[3] === 10) { frames++; ack(l, frame[frame.length-3] & 7); } }, 10);
  await assert.rejects(ackOnly.writeOperatorLogo(bits,'234 10'), /No matching set reply/); assert.equal(frames, 2);
});

test('NPL-1 gate and validation prevent any writes', async () => {
  let writes = 0;
  const link = createLink(() => { writes++; }); link.model = null;
  await assert.rejects(link.writeOperatorLogo(bits,'234 10'));
  link.model = 'NPL-1'; await assert.rejects(link.writeOperatorLogo(bits,'000 00'));
  assert.equal(writes, 0);
});
