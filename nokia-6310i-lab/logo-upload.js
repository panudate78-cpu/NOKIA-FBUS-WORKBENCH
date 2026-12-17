/* 6310i logo preparation. Experimental: the NPL-1 write layout is unverified. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NokiaLogoUpload = api;
})(globalThis, function () {
  'use strict';
  const WIDTH = 72, HEIGHT = 14, SIZE = 144;

  function networkCode(input) {
    const value = String(input || '').trim();
    if (!/^\d{3}[ -]?\d{2}$/.test(value)) throw new Error('Enter a three-digit MCC and two-digit MNC, for example 234 10.');
    const digits = value.replace(/[ -]/g, '');
    if (digits.startsWith('000')) throw new Error('MCC 000 is not permitted; a zero network can clear a logo.');
    return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  }

  function validateBits(bits) {
    if (typeof bits !== 'string' || bits.length !== WIDTH * HEIGHT || /[^01]/.test(bits)) throw new Error('The logo must contain exactly 72 × 14 monochrome pixels.');
    if (!bits.includes('1')) throw new Error('A blank logo is not permitted.');
    return bits;
  }

  function pack(bits) {
    validateBits(bits);
    const bitmap = new Uint8Array(SIZE);
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
      if (bits[y * WIDTH + x] === '1') bitmap[Math.floor(y / 8) * WIDTH + x] |= 1 << (y % 8);
    }
    return bitmap;
  }

  // Mirrors gnokii's NK6510 set layout; 72x14 writing on NPL-1 is NOT verified.
  function buildPayload(bits, network) {
    const code = networkCode(network), digits = code.replace(' ', '');
    const payload = new Uint8Array(174);
    payload.set([0, 1, 0, 0x25, 0, 0, 0, 0, 0, 2, 0x0c, 8, 0, 0, 0, 3, 0, 0, 0x1a, SIZE + 8, WIDTH, HEIGHT, 0, SIZE, 0, SIZE]);
    payload[12] = (Number(digits[1]) << 4) | Number(digits[0]);
    payload[13] = 0xf0 | Number(digits[2]);
    payload[14] = (Number(digits[4]) << 4) | Number(digits[3]);
    payload.set(pack(bits), 26);
    return { payload, network: code };
  }

  function parseContainer(data) {
    if (!(data instanceof Uint8Array)) throw new TypeError('Expected logo file bytes.');
    const tag = String.fromCharCode(...data.slice(0, 3));
    if (tag === 'NOL') {
      if (data.length < 20 + WIDTH * HEIGHT || data[3] !== 0 || data[4] !== 1 || data[5] !== 0 || data[10] !== WIDTH || data[11] !== 0 || data[12] !== HEIGHT || data[13] !== 0) throw new Error('NOL must be a complete 72 × 14 operator logo.');
      let bits = '';
      for (const b of data.slice(20, 20 + WIDTH * HEIGHT)) {
        if (b !== 48 && b !== 49) throw new Error('NOL contains invalid pixel data.');
        bits += String.fromCharCode(b);
      }
      return bits;
    }
    let start;
    if (tag === 'NLM') {
      if (data.length < 10 || data[3] !== 0x20 || data[4] !== 1 || data[5] !== 0 || data[7] !== WIDTH || data[8] !== HEIGHT) throw new Error('NLM must be a 72 × 14 operator logo.');
      start = 10;
    } else if (data.length >= 4 && (data[0] === 0 || data[0] === 1) && data[1] === WIDTH && data[2] === HEIGHT && data[3] === 1) {
      start = 4;
    } else throw new Error('Unsupported logo file. Use a 72 × 14 NOL, NLM or OTA file, or a PNG/JPEG/BMP image.');
    const rowBytes = Math.ceil(WIDTH / 8);
    if (data.length < start + rowBytes * HEIGHT) throw new Error('Logo file pixel data is truncated.');
    let bits = '';
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) bits += data[start + y * rowBytes + (x >> 3)] & (0x80 >> (x & 7)) ? '1' : '0';
    return bits;
  }

  return { WIDTH, HEIGHT, SIZE, networkCode, validateBits, pack, buildPayload, parseContainer };
});
