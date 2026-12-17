'use strict';

// OFFLINE RESEARCH ONLY. This module has no serial interface, is not included
// in the Electron package, and must not be connected to a physical phone.
// Splitting follows gnokii's 120-byte F-Bus content convention. The proposed
// one-frame-at-a-time ACK gate is a simulation, not a claim about gnokii or
// verified NPL-1 behaviour. Neither transport ACKs nor this model prove a write.
const { buildFrame, FrameParser } = require('../protocol.js');
const MAX_CONTENT = 120;
const MAX_PARTS = 3; // Deliberately bounded to avoid sequence reuse within a run.

class OfflineMultipart {
  constructor(type, payload, startSequence) {
    if (!Number.isInteger(type) || type < 0 || type > 255 || type === 0x7f) throw new TypeError('Invalid message type.');
    if (!(payload instanceof Uint8Array) || payload.length < 1 || payload.length > MAX_CONTENT * MAX_PARTS) {
      throw new RangeError('Payload must contain 1–360 bytes.');
    }
    if (!Number.isInteger(startSequence) || startSequence < 0 || startSequence > 7) throw new RangeError('Sequence must be 0–7.');
    this.type = type;
    this.parts = [];
    const count = Math.ceil(payload.length / MAX_CONTENT);
    for (let i = 0; i < count; i++) {
      const seq = (startSequence + i) & 7;
      const chunk = payload.slice(i * MAX_CONTENT, (i + 1) * MAX_CONTENT);
      // Models an already-initialised session: does not set the 0x20 init bit.
      const frame = buildFrame(type, chunk, seq, { framesToGo: count - i, continuation: i !== 0 });
      this.parts.push({ seq, frame });
    }
    this.index = 0;
    this.state = 'ready';
    this.parser = new FrameParser();
  }

  // Merely returns bytes for inspection. It performs no IO and is not a sender.
  takeNext() {
    if (this.state !== 'ready') throw new Error('No frame is ready.');
    this.state = 'awaiting_ack';
    return this.parts[this.index].frame.slice();
  }

  // Only ACKs parsed with the existing address and checksum checks are eligible.
  // Accepting a matching ACK doesn't exclude an old ACK from another request.
  feedIncoming(bytes) {
    if (this.state !== 'awaiting_ack') return false;
    if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected bytes.');
    for (const ack of this.parser.feed(bytes)) {
      if (!ack.ack || ack.type !== 0x7f || ack.data.length !== 2 ||
          ack.data[0] !== this.type || ack.data[1] !== this.parts[this.index].seq) continue;
      this.index++;
      this.state = this.index === this.parts.length ? 'frames_acknowledged' : 'ready';
      return true;
    }
    return false;
  }

  // There is no retry or timer: an external simulation may abort on a timeout.
  abort() {
    if (this.state === 'aborted' || this.state === 'frames_acknowledged') return false;
    this.state = 'aborted';
    return true;
  }
}

module.exports = { OfflineMultipart, MAX_CONTENT, MAX_PARTS };
