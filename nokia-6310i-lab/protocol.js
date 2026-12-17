/* Isolated 6310i F-Bus transport; experimental operator-logo write is opt-in. */
(function (root, factory) {
  const commonJS = typeof module === 'object' && module.exports;
  const api = factory(commonJS ? require('./logo-upload.js') : root.NokiaLogoUpload);
  if (commonJS) module.exports = api;
  else root.Nokia6310i = api;
})(globalThis, function (logoUpload) {
  'use strict';

  const sleep = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
  const VERSION_REQUEST = Object.freeze([0x00, 0x01, 0x00, 0x03, 0x00]);
  const IMEI_REQUEST = Object.freeze([0x00, 0x01, 0x00, 0x00, 0x41]);
  const LOGO_REQUEST = Object.freeze([0x00, 0x01, 0x00, 0x23, 0x00, 0x00, 0x55, 0x55, 0x55]);

  function checksum(bytes) {
    let a = 0, b = 0;
    for (let i = 0; i < bytes.length; i++) i % 2 ? b ^= bytes[i] : a ^= bytes[i];
    return [a, b];
  }

  function buildFrame(type, payload, seq, { dest = 0, src = 12, ack = false, framesToGo = 1, continuation = false } = {}) {
    const data = Array.from(payload);
    if (!ack) data.push(framesToGo, (continuation ? 0 : 0x40) | (seq & 7));
    const pad = data.length % 2;
    const frame = new Uint8Array(6 + data.length + pad + 2);
    frame.set([0x1e, dest, src, type, data.length >> 8, data.length & 255]);
    frame.set(data, 6);
    frame.set(checksum(frame.subarray(0, frame.length - 2)), frame.length - 2);
    return frame;
  }

  class FrameParser {
    constructor() { this.buffer = []; }
    feed(chunk) {
      this.buffer.push(...chunk);
      const frames = [];
      while (this.buffer.length) {
        if (this.buffer[0] !== 0x1e) { this.buffer.shift(); continue; }
        if (this.buffer.length < 8) break;
        const length = (this.buffer[4] << 8) | this.buffer[5];
        if (length > 1500) { this.buffer.shift(); continue; }
        const total = 6 + length + length % 2 + 2;
        if (this.buffer.length < total) break;
        const raw = Uint8Array.from(this.buffer.splice(0, total));
        const [a, b] = checksum(raw.subarray(0, total - 2));
        if (raw[1] !== 0x0c || raw[2] !== 0 || raw[total - 2] !== a || raw[total - 1] !== b) continue;
        const data = raw.slice(6, 6 + length);
        if (raw[3] === 0x7f) {
          if (data.length >= 2) frames.push({ type: 0x7f, ack: true, data });
        } else if (data.length >= 2) {
          frames.push({ type: raw[3], ack: false, body: data.slice(0, -2), framesToGo: data[data.length - 2], seq: data[data.length - 1] });
        }
      }
      return frames;
    }
  }

  function parseVersion(body) {
    if (body.length < 5) throw new Error('Version reply is too short.');
    let text = '';
    for (const b of body.slice(4)) {
      if (b === 0 || b === 0xff) break;
      text += b >= 32 || b === 10 || b === 13 ? String.fromCharCode(b) : ' ';
    }
    const lines = text.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
    const model = lines.find((s) => /^[A-Z]{2,4}-?\d/i.test(s) && !/^V\s?\d/i.test(s));
    const version = lines.find((s) => /^V\s?\d/i.test(s));
    const date = lines.find((s) => /^\d{2}-\d{2}-\d{2}$/.test(s));
    if (!model || model.toUpperCase() !== 'NPL-1') throw new Error('The reply did not identify an NPL-1. No 6310i-specific reads will be sent.');
    return { model: 'NPL-1', version: version || 'Unknown', date: date || 'Unknown' };
  }

  function parseImei(body) {
    if (body.length < 10 || body[2] !== 0 || body[3] !== 1) throw new Error('Unexpected or truncated IMEI reply.');
    const length = body[9];
    if (length < 14 || length > 16 || body.length < 10 + length - 1) throw new Error('Invalid IMEI reply length.');
    const field = body.slice(10, Math.min(body.length, 10 + length));
    let text = '';
    for (const b of field) { if (b === 0 || b === 0xff) break; text += String.fromCharCode(b); }
    if (!/^\d{14,15}$/.test(text)) throw new Error('The IMEI reply did not contain a valid-length number.');
    return text;
  }

  class LogoDecodeError extends Error {
    constructor(message) { super(message); this.name = 'LogoDecodeError'; }
  }

  class NoMatchingReplyError extends Error {
    constructor(message) { super(message); this.name = 'NoMatchingReplyError'; }
  }

  function parseLogo(body) {
    if (body.length < 4 || body[2] !== 0 || body[3] !== 0x24) throw new Error('Unexpected operator-logo reply.');
    // Only report field lengths and dimensions; never log network or bitmap bytes.
    if (body.length === 18) return { status: 'empty' };
    if (body.length < 26) throw new LogoDecodeError(`Logo reply received but too short to decode (body ${body.length} bytes; need at least 26).`);
    const width = body[20], height = body[21], size = body[25];
    const metadata = `body ${body.length} bytes; width ${width}, height ${height}, size field ${size}, available bitmap bytes ${body.length - 26}`;
    // 72×14/144 was reported by an NPL-1; 78×21/234 is the gnokii default.
    // Both use the same experimental vertical-band interpretation. Ignore
    // bytes beyond the declared bitmap; their purpose is not established.
    const supported = (width === 72 && height === 14) || (width === 78 && height === 21);
    if (!supported || size !== width * Math.ceil(height / 8)) throw new LogoDecodeError(`Logo reply received but dimensions or size are unrecognised (${metadata}).`);
    if (body.length < 26 + size) throw new LogoDecodeError(`Logo reply received but bitmap is truncated (${metadata}).`);
    const a = body[12], b = body[13], c = body[14];
    const digits = [a & 15, a >> 4, b & 15, c & 15, c >> 4];
    const third = b >> 4;
    if (digits.some((v) => v > 9) || (third > 9 && third !== 15)) throw new LogoDecodeError(`Logo reply received but its network code is invalid (${metadata}).`);
    const network = `${digits.slice(0, 3).join('')} ${digits.slice(3).join('')}${third === 15 ? '' : third}`;
    const bitmap = body.slice(26, 26 + size);
    let bits = '';
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
      bits += bitmap[Math.floor(y / 8) * width + x] & (1 << (y % 8)) ? '1' : '0';
    return { status: 'present', width, height, network, bits };
  }

  class Fbus6310i {
    constructor(port, { log = () => {}, onDisconnect = () => {}, delay = sleep, timeoutMs = 4000 } = {}) {
      this.port = port;
      this.log = log;
      this.onDisconnect = onDisconnect;
      this.delay = delay;
      this.timeoutMs = timeoutMs;
      this.parser = new FrameParser();
      this.assemblies = new Map();
      this.pending = null;
      this.ackPending = null;
      this.sequence = 0;
      this.lastSignature = '';
      this.isOpen = false;
      this.model = null;
      this.writer = null;
      this.reader = null;
      this.readDone = null;
      this.writeQueue = Promise.resolve();
    }

    async open() {
      await this.port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', bufferSize: 8192, flowControl: 'none' });
      try { await this.port.setSignals({ dataTerminalReady: true, requestToSend: false }); }
      catch { this.log('warning', 'Could not set DTR/RTS; the adapter driver retained its defaults.'); }
      try {
        if (!this.port.writable || !this.port.readable) throw new Error('The selected port has no readable/writable stream.');
        this.writer = this.port.writable.getWriter();
        this.reader = this.port.readable.getReader();
        this.isOpen = true;
        this.readDone = this._readLoop();
      } catch (error) {
        try { this.writer?.releaseLock(); } catch {}
        try { this.reader?.releaseLock(); } catch {}
        try { await this.port.close(); } catch {}
        throw error;
      }
      this.log('info', 'Port open at 115200 8N1. Experimental logo upload requires explicit confirmation.');
    }

    async _readLoop() {
      try {
        while (this.isOpen) {
          const { value, done } = await this.reader.read();
          if (done) throw new Error('Serial input ended.');
          if (value) for (const frame of this.parser.feed(value)) this._receive(frame);
        }
      } catch (error) {
        if (this.isOpen) {
          this.isOpen = false;
          this.model = null;
          this._finishPending(null);
          this._finishAck(false);
          this.log('warning', `Serial input stopped: ${error.message || 'unknown error'}`);
          this.onDisconnect();
        }
      }
    }

    _write(bytes) {
      const operation = this.writeQueue.catch(() => {}).then(() => {
        if (!this.isOpen || !this.writer) throw new Error('The serial port is closed.');
        return this.writer.write(bytes);
      });
      this.writeQueue = operation;
      return operation;
    }

    _receive(frame) {
      if (frame.ack) {
        this.log('ack', `Phone ACK for type 0x${frame.data[0].toString(16).padStart(2, '0')}.`);
        if (frame.data.length === 2 && this.ackPending && frame.data[0] === this.ackPending.type && frame.data[1] === this.ackPending.seq) this._finishAck(true);
        return;
      }
      void this._write(buildFrame(0x7f, [frame.type, frame.seq & 0x0f], 0, { ack: true }))
        .catch(() => this.log('warning', 'Could not acknowledge a phone frame.'));
      if (!frame.framesToGo) return;
      let body;
      const isFirst = Boolean(frame.seq & 0x40);
      if (isFirst && frame.framesToGo === 1) {
        this.assemblies.delete(frame.type);
        body = frame.body;
      } else if (isFirst) {
        this.assemblies.set(frame.type, { chunks: Array.from(frame.body), next: frame.framesToGo - 1 });
        return;
      } else {
        // Validate the frame countdown; phone sequence progression is not yet verified.
        const acc = this.assemblies.get(frame.type);
        if (!acc || acc.next !== frame.framesToGo) {
          this.assemblies.delete(frame.type);
          return;
        }
        acc.chunks.push(...frame.body);
        if (acc.chunks.length > 1500) { this.assemblies.delete(frame.type); return; }
        acc.next--;
        if (frame.framesToGo !== 1) return;
        this.assemblies.delete(frame.type);
        body = Uint8Array.from(acc.chunks);
      }
      const sub = body.length >= 4 ? (body[2] << 8) | body[3] : -1;
      this.log('rx', `Phone reply: type 0x${frame.type.toString(16).padStart(2, '0')}, subtype ${sub < 0 ? 'unknown' : `0x${sub.toString(16).padStart(4, '0')}`}.`);
      if (this.pending && this.pending.type === frame.type) {
        if (this.pending.rejectError && (sub & 0xff) === 0xf0) this._finishPending({ rejected: true });
        else if (this.pending.sub === null || this.pending.sub === sub) this._finishPending(body);
      }
    }

    _finishAck(ok) {
      if (!this.ackPending) return;
      const pending = this.ackPending;
      this.ackPending = null;
      globalThis.clearTimeout(pending.timer);
      pending.resolve(ok);
    }

    _finishPending(body) {
      if (!this.pending) return;
      const pending = this.pending;
      this.pending = null;
      globalThis.clearTimeout(pending.timer);
      pending.resolve(body);
    }

    async _request(type, payload, expectedType, expectedSub, label) {
      if (!this.isOpen) throw new Error('The serial port is not open.');
      if (this.pending) throw new Error('Another request is still in progress.');
      this.assemblies.clear();
      const signature = `${type}:${payload.join(',')}`;
      if (signature === this.lastSignature) this.sequence = (this.sequence + 1) & 7;
      this.lastSignature = signature;
      const seq = this.sequence;
      this.sequence = (this.sequence + 1) & 7;
      const reply = new Promise((resolve) => {
        const timer = globalThis.setTimeout(() => this._finishPending(null), this.timeoutMs);
        this.pending = { type: expectedType, sub: expectedSub, resolve, timer };
      });
      try {
        this.log('tx', label);
        await this._write(buildFrame(type, payload, seq));
        const body = await reply;
        if (!body) {
          if (!this.isOpen) throw new Error(`${label}: serial port closed before a reply.`);
          throw new NoMatchingReplyError(`${label}: no matching reply; phone state is unknown.`);
        }
        return body;
      } finally {
        this._finishPending(null);
      }
    }

    async _sendWakePreamble() {
      if (!this.isOpen) throw new Error('The serial port is not open.');
      if (this.pending) throw new Error('Another request is still in progress.');
      for (let i = 0; i < 8; i++) { await this._write(new Uint8Array(16).fill(0x55)); if (i < 7) await this.delay(4); }
      await this.delay(120);
    }

    // Used only by opt-in recovery or wake-before-read; no version request is sent.
    async wake6310i() {
      this._require6310i();
      this.log('info', 'Sending paced F-Bus wake preamble only.');
      await this._sendWakePreamble();
    }

    async identify() {
      if (!this.isOpen) throw new Error('The serial port is not open.');
      if (this.pending) throw new Error('Another request is still in progress.');
      this.model = null;
      this.log('info', 'Sending the paced F-Bus wake preamble, then the version request.');
      await this._sendWakePreamble();
      const info = parseVersion(await this._request(0xd1, VERSION_REQUEST, 0xd2, null, 'Read version'));
      this.model = info.model;
      return info;
    }

    _require6310i() {
      if (!this.isOpen || this.model !== 'NPL-1') throw new Error('Identify an NPL-1 before using a 6310i-specific read.');
    }

    async readImei() {
      this._require6310i();
      return parseImei(await this._request(0x1b, IMEI_REQUEST, 0x1b, 0x0001, 'Read IMEI'));
    }

    // Experimental and explicit: no retry, no automatic delete or fallback.
    // ACKs are transport evidence only, never proof of a successful write.
    async writeOperatorLogo(bits, network) {
      this._require6310i();
      if (this.pending || this.ackPending) throw new Error('Another request is still in progress.');
      if (!logoUpload) throw new Error('Logo preparation is unavailable.');
      const { payload, network: code } = logoUpload.buildPayload(bits, network);
      const type = 0x0a, partCount = Math.ceil(payload.length / 120);
      if (partCount !== 2) throw new Error('Unexpected logo frame count.');
      this.assemblies.clear();
      const signature = `${type}:${Array.from(payload).join(',')}`;
      if (signature === this.lastSignature) this.sequence = (this.sequence + 1) & 7;
      this.lastSignature = signature;
      const reply = new Promise((resolve) => {
        const timer = globalThis.setTimeout(() => this._finishPending(null), this.timeoutMs * (partCount + 1));
        this.pending = { type, sub: 0x0026, rejectError: true, resolve, timer };
      });
      try {
        for (let i = 0; i < partCount; i++) {
          if (!this.isOpen || !this.pending) throw new Error('Port closed or a reply arrived before all parts were sent.');
          const seq = this.sequence;
          this.sequence = (this.sequence + 1) & 7;
          const chunk = payload.slice(i * 120, (i + 1) * 120);
          const ack = new Promise((resolve) => {
            const timer = globalThis.setTimeout(() => this._finishAck(false), this.timeoutMs);
            this.ackPending = { type, seq, resolve, timer };
          });
          this.log('tx', `Experimental operator-logo upload: part ${i + 1} of ${partCount}.`);
          await this._write(buildFrame(type, chunk, seq, { framesToGo: partCount - i, continuation: i !== 0 }));
          if (!await ack) throw new Error(`No matching ACK for part ${i + 1}.`);
        }
        const result = await reply;
        if (!result || result.rejected) throw new Error(result?.rejected ? 'Phone returned an error response.' : 'No matching set reply.');
        this.log('info', 'Phone returned a set reply; stored logo and display are not yet verified.');
        return { network: code, status: 'reply_received' };
      } catch (error) {
        throw new Error(`Upload not confirmed: ${error.message || 'communication error'} Phone state is unknown. Do not retry before reading the logo.`);
      } finally {
        this._finishAck(false);
        this._finishPending(null);
      }
    }

    async _requestLogo() {
      this._require6310i();
      return this._request(0x0a, LOGO_REQUEST, 0x0a, 0x0024, 'Read operator logo');
    }

    async readLogo() {
      return parseLogo(await this._requestLogo());
    }

    // A matched, checksum-checked reply proves only that a response arrived;
    // it may still be malformed or undecodable. Never guess bitmap content.
    async probeLogo() {
      const body = await this._requestLogo();
      try { return parseLogo(body); }
      catch (error) {
        if (!(error instanceof LogoDecodeError)) throw error;
        return { status: 'unrecognised', diagnostic: error.message };
      }
    }

    async close() {
      this.isOpen = false;
      this.model = null;
      this._finishPending(null);
      this._finishAck(false);
      try { await this.reader?.cancel(); } catch {}
      try { await this.readDone; } catch {}
      try { await this.writeQueue; } catch {}
      try { this.reader?.releaseLock(); } catch {}
      try { this.writer?.releaseLock(); } catch {}
      this.reader = null;
      this.writer = null;
      try { await this.port.close(); } catch {}
      this.log('info', 'Port closed.');
    }
  }

  return { checksum, buildFrame, FrameParser, parseVersion, parseImei, parseLogo, LogoDecodeError, NoMatchingReplyError, Fbus6310i, VERSION_REQUEST, IMEI_REQUEST, LOGO_REQUEST };
});
