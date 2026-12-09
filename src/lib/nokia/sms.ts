/**
 * GSM 03.40 SMS encoding for Nokia DCT3 FBUS frames.
 *
 * The phone carries the SMS as a raw TPDU preceded by a 12 byte SMSC field.
 * Field offsets inside that buffer are exactly gammu's layouts
 * (libgammu/phone/pfunc.c):
 *
 *   SMSC number   0
 *   first byte    12
 *   SMS-DELIVER:  TP-PID 13, TP-DCS 14, TP-UDL 15, sender 16,
 *                 timestamp 28 (7 bytes), text 35
 *   SMS-SUBMIT:   TP-MR 13, TP-PID 14, TP-DCS 15, TP-UDL 16, recipient 17,
 *                 TP-VP 29, text 36
 *
 * The send block is `00 01 00 01 02 00` + that buffer, which is what
 * DCT3_SendSMSMessage puts on the wire.
 */

export const SMS_SUBMIT_TEXT_OFFSET = 36;
export const SMS_DELIVER_TEXT_OFFSET = 35;

/* ------------------------------------------------------------------ */
/* GSM 7 bit default alphabet                                          */
/* ------------------------------------------------------------------ */

const GSM7 =
  "@£$¥èéùìòÇ\nØø\rÅå\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039eESC" +
  "ÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§" +
  "¿abcdefghijklmnopqrstuvwxyzäöñüà";

function gsmTable(): Map<string, number> {
  const m = new Map<string, number>();
  let idx = 0;
  for (let i = 0; i < GSM7.length; ) {
    if (GSM7.startsWith("ESC", i)) {
      i += 3;
      idx += 1;
      continue;
    }
    m.set(GSM7[i], idx);
    i += 1;
    idx += 1;
  }
  return m;
}

const TO_GSM = gsmTable();
const FROM_GSM: string[] = (() => {
  const out: string[] = [];
  for (const [ch, code] of TO_GSM) out[code] = ch;
  return out;
})();

export function toGsmSeptets(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const code = TO_GSM.get(ch);
    out.push(code === undefined ? 0x20 : code);
  }
  return out;
}

export function fromGsmSeptets(codes: number[]): string {
  return codes.map((c) => FROM_GSM[c] ?? " ").join("");
}

/** Pack septets into octets, GSM 03.38 style. */
export function packSeptets(septets: number[]): Uint8Array {
  const out: number[] = [];
  let carry = 0;
  let bits = 0;
  for (const s of septets) {
    carry |= (s & 0x7f) << bits;
    bits += 7;
    while (bits >= 8) {
      out.push(carry & 0xff);
      carry >>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) out.push(carry & 0xff);
  return Uint8Array.from(out);
}

export function unpackSeptets(data: Uint8Array, count: number): number[] {
  const out: number[] = [];
  let carry = 0;
  let bits = 0;
  let i = 0;
  while (out.length < count) {
    if (bits < 7) {
      if (i >= data.length) break;
      carry |= data[i++] << bits;
      bits += 8;
    }
    out.push(carry & 0x7f);
    carry >>= 7;
    bits -= 7;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Phone numbers                                                       */
/* ------------------------------------------------------------------ */

/**
 * 12 byte Nokia number field: [length][type][BCD swapped digits, F padded].
 * `lengthMode` differs between the SMSC field (counts octets incl. type) and
 * the recipient field (counts digits), exactly as in the GSM spec.
 */
export function encodeNumberField(
  raw: string,
  lengthMode: "octets" | "digits",
  size = 12,
): Uint8Array {
  const intl = raw.trim().startsWith("+");
  const digits = raw.replace(/[^0-9]/g, "");
  const type = intl ? 0x91 : 0x81;
  const bcdLen = Math.ceil(digits.length / 2);
  const out = new Uint8Array(size);
  out[0] = lengthMode === "octets" ? bcdLen + 1 : digits.length;
  out[1] = type;
  for (let i = 0; i < bcdLen; i++) {
    const lo = digits.charCodeAt(i * 2) - 48;
    const hiChar = digits[i * 2 + 1];
    const hi = hiChar === undefined ? 0x0f : hiChar.charCodeAt(0) - 48;
    out[2 + i] = (hi << 4) | (lo & 0x0f);
  }
  return out;
}

export function decodeNumberField(buf: Uint8Array, lengthMode: "octets" | "digits"): string {
  if (buf.length < 2) return "";
  const len = buf[0];
  const type = buf[1];
  const bcdBytes = lengthMode === "octets" ? Math.max(0, len - 1) : Math.ceil(len / 2);
  let digits = "";
  for (let i = 0; i < bcdBytes && 2 + i < buf.length; i++) {
    const b = buf[2 + i];
    digits += (b & 0x0f).toString(16);
    const hi = (b >> 4) & 0x0f;
    if (hi !== 0x0f) digits += hi.toString(16);
  }
  if (lengthMode === "digits") digits = digits.slice(0, len);
  return (type === 0x91 ? "+" : "") + digits.replace(/f/gi, "");
}

/* ------------------------------------------------------------------ */
/* Timestamps                                                          */
/* ------------------------------------------------------------------ */

const bcd = (b: number) => (b & 0x0f) * 10 + ((b >> 4) & 0x0f);

export function decodeTimestamp(buf: Uint8Array): string | undefined {
  if (buf.length < 7) return undefined;
  const yy = bcd(buf[0]);
  const mm = bcd(buf[1]);
  const dd = bcd(buf[2]);
  const hh = bcd(buf[3]);
  const mi = bcd(buf[4]);
  const ss = bcd(buf[5]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return undefined;
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${year}-${p(mm)}-${p(dd)} ${p(hh)}:${p(mi)}:${p(ss)}`;
}

/* ------------------------------------------------------------------ */
/* Build / parse                                                       */
/* ------------------------------------------------------------------ */

export interface SendSmsOptions {
  smsc: string;
  recipient: string;
  text: string;
  /** TP-VP relative. 0xA7 = 24 hours. */
  validity?: number;
  /** Concatenation header, when the text needs more than one message. */
  concat?: { ref: number; total: number; index: number };
  /** Ask the network for a delivery report (TP-SRR). */
  requestReport?: boolean;
}

/**
 * Split text into the parts a GSM network will carry.
 *
 * A single message holds 160 septets. Once a concatenation header is added
 * it occupies 7 septets of each part, leaving 153. The split is done on
 * septet counts, not characters, because characters such as `{` cost two.
 */
export function splitForConcat(text: string): string[] {
  const septets = toGsmSeptets(text);
  if (septets.length <= 160) return [text];

  const parts: string[] = [];
  const chars = Array.from(text);
  let current = "";
  let used = 0;

  for (const ch of chars) {
    const cost = toGsmSeptets(ch).length;
    if (used + cost > 153) {
      parts.push(current);
      current = ch;
      used = cost;
    } else {
      current += ch;
      used += cost;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Arguments for `block(0x0001, args)` — i.e. everything after `00 01 00 01`.
 * Produces 00 01 00 01 02 00 <12B SMSC> 15 .. <UDL> <12B recipient> A7 .. <text>
 */
export function buildSendSmsArgs(opts: SendSmsOptions): Uint8Array {
  // A concatenated part carries a 6 byte UDH (8 bit reference) in front of
  // the text. The UDH must start on a septet boundary, so one fill bit is
  // added: 6 octets = 48 bits, and 7*7 = 49, hence 7 septets consumed.
  const udh = opts.concat
    ? [0x05, 0x00, 0x03, opts.concat.ref & 0xff, opts.concat.total & 0xff, opts.concat.index & 0xff]
    : null;

  const septets = toGsmSeptets(opts.text);
  let body: Uint8Array;
  let udl: number;

  if (udh) {
    const udhSeptets = 7; // 6 octets + 1 fill bit
    const shifted = packSeptetsWithOffset(septets, 1);
    body = new Uint8Array(udh.length + shifted.length);
    body.set(udh, 0);
    body.set(shifted, udh.length);
    udl = udhSeptets + septets.length;
  } else {
    body = packSeptets(septets);
    udl = septets.length;
  }

  const buf = new Uint8Array(SMS_SUBMIT_TEXT_OFFSET + body.length);
  buf.set(encodeNumberField(opts.smsc, "octets"), 0);
  // first byte: SMS-SUBMIT + TP-VP relative (0x10) + reject duplicates (0x04)
  // + TP-UDHI (0x40) when a concatenation header is present
  // + TP-SRR (0x20) when a delivery report is wanted
  buf[12] = 0x15 | (udh ? 0x40 : 0x00) | (opts.requestReport ? 0x20 : 0x00);
  buf[13] = 0x00; // TP-MR
  buf[14] = 0x00; // TP-PID
  buf[15] = 0x00; // TP-DCS, GSM 7 bit
  buf[16] = Math.min(255, udl); // TP-UDL counts the UDH septets too
  buf.set(encodeNumberField(opts.recipient, "digits"), 17);
  buf[29] = opts.validity ?? 0xa7;
  buf.set(body, SMS_SUBMIT_TEXT_OFFSET);

  const args = new Uint8Array(2 + buf.length);
  args[0] = 0x02; // send request
  args[1] = 0x00;
  args.set(buf, 2);
  return args;
}

/**
 * Pack septets starting `offsetBits` into the first octet, so the text after
 * a user-data header still begins on a septet boundary.
 */
export function packSeptetsWithOffset(septets: number[], offsetBits: number): Uint8Array {
  const out: number[] = [];
  let carry = 0;
  let bits = offsetBits;
  for (const s of septets) {
    carry |= (s & 0x7f) << bits;
    bits += 7;
    while (bits >= 8) {
      out.push(carry & 0xff);
      carry >>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) out.push(carry & 0xff);
  return Uint8Array.from(out);
}

/**
 * Nokia "save to folder" block. Same TPDU as sending, with a status byte and
 * target folder in front, so a message can be parked in Outbox or Drafts and
 * sent from the handset later.
 */
export function buildSaveSmsArgs(opts: {
  smsc: string;
  recipient: string;
  text: string;
  /** 0x07 = stored/not sent (draft), 0x05 = stored/sent */
  status?: number;
  folder?: number;
  location?: number;
}): Uint8Array {
  const septets = toGsmSeptets(opts.text);
  const packed = packSeptets(septets);

  const buf = new Uint8Array(SMS_SUBMIT_TEXT_OFFSET + packed.length);
  buf.set(encodeNumberField(opts.smsc, "octets"), 0);
  buf[12] = 0x15;
  buf[15] = 0x00;
  buf[16] = Math.min(160, septets.length);
  buf.set(encodeNumberField(opts.recipient, "digits"), 17);
  buf[29] = 0xa7;
  buf.set(packed, SMS_SUBMIT_TEXT_OFFSET);

  const loc = opts.location ?? 0;
  const head = [
    opts.status ?? 0x07,
    opts.folder ?? 0x10,
    (loc >> 8) & 0xff,
    loc & 0xff,
    0x02,
    0x01,
  ];
  const args = new Uint8Array(head.length + buf.length);
  args.set(head, 0);
  args.set(buf, head.length);
  return args;
}

export interface DecodedSms {
  pdu: "deliver" | "submit" | "status-report" | "unknown";
  smsc?: string;
  address?: string;
  text: string;
  timestamp?: string;
  dcs: number;
  udl: number;
  /** true when TP-UDHI is set, so the body is binary (logo / ringtone) */
  hasUdh: boolean;
}

/** Decode a Nokia SMS buffer that starts with the 12 byte SMSC field. */
export function decodeSmsBuffer(buf: Uint8Array): DecodedSms {
  const first = buf[12] ?? 0;
  const kind = first & 0x03;
  const hasUdh = Boolean(first & 0x40);
  const smsc = decodeNumberField(buf.subarray(0, 12), "octets");

  if (kind === 0x00) {
    const dcs = buf[14] ?? 0;
    const udl = buf[15] ?? 0;
    const address = decodeNumberField(buf.subarray(16, 28), "digits");
    const timestamp = decodeTimestamp(buf.subarray(28, 35));
    const body = buf.subarray(SMS_DELIVER_TEXT_OFFSET);
    return {
      pdu: "deliver",
      smsc,
      address,
      timestamp,
      dcs,
      udl,
      hasUdh,
      text: decodeBody(body, dcs, udl, hasUdh),
    };
  }

  if (kind === 0x01) {
    const dcs = buf[15] ?? 0;
    const udl = buf[16] ?? 0;
    const address = decodeNumberField(buf.subarray(17, 29), "digits");
    const body = buf.subarray(SMS_SUBMIT_TEXT_OFFSET);
    return {
      pdu: "submit",
      smsc,
      address,
      dcs,
      udl,
      hasUdh,
      text: decodeBody(body, dcs, udl, hasUdh),
    };
  }

  if (kind === 0x02) {
    return {
      pdu: "status-report",
      smsc,
      address: decodeNumberField(buf.subarray(15, 27), "digits"),
      timestamp: decodeTimestamp(buf.subarray(27, 34)),
      dcs: 0,
      udl: 0,
      hasUdh,
      text: "(delivery report)",
    };
  }

  return { pdu: "unknown", smsc, dcs: 0, udl: 0, hasUdh, text: "" };
}

function decodeBody(body: Uint8Array, dcs: number, udl: number, hasUdh: boolean): string {
  if (hasUdh) {
    return `(binary / smart message, ${body.length} bytes)`;
  }
  const eightBit = (dcs & 0x0c) === 0x04;
  const ucs2 = (dcs & 0x0c) === 0x08;
  if (ucs2) {
    let s = "";
    for (let i = 0; i + 1 < body.length && i < udl; i += 2) {
      s += String.fromCharCode((body[i] << 8) | body[i + 1]);
    }
    return s.replace(/\0+$/, "");
  }
  if (eightBit) {
    return String.fromCharCode(...Array.from(body.subarray(0, udl || body.length)));
  }
  const count = udl || Math.floor((body.length * 8) / 7);
  return fromGsmSeptets(unpackSeptets(body, Math.min(count, 160)));
}

/** How many SMS parts the text needs, for the UI counter. */
export function smsLength(text: string): { septets: number; parts: number; limit: number } {
  const septets = toGsmSeptets(text).length;
  const parts = septets <= 160 ? 1 : splitForConcat(text).length;
  return { septets, parts, limit: septets <= 160 ? 160 : 153 };
}
