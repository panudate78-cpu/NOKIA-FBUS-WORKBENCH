/**
 * FBUS 2 protocol (Nokia 3210 / 5110 / 6110 / 7110 / 6210 era) over a DAU-9P
 * (or DLR-3P / CA-42-style) serial cable.
 *
 * Frame layout (gnokii Docs/protocol/nokia.txt):
 *   [0] 0x1E              frame id, 0x1E = cable (FBUS), 0x1F = IrDA, 0x1C = MBUS
 *   [1] dest              0x00 = phone, 0x0C = PC / terminal
 *   [2] src
 *   [3] msg type
 *   [4] length MSB
 *   [5] length LSB
 *   [6..] block           payload
 *   [..] FramesToGo       0x01 = last frame of this message
 *   [..] SeqNo            0x4X first block, 0x0X continuation (X = 0..7)
 *   [..] 0x00             padding, only when the data length is odd
 *   [..] chk odd          XOR of all even-indexed bytes
 *   [..] chk even         XOR of all odd-indexed bytes
 *
 * Block convention used by nearly every message type:
 *   00 01 <subcommand hi> <subcommand lo> <args...>
 * The 0x40 "security / service" family is the exception, it uses
 *   00 01 <single byte command> <args...>
 *
 * Echo handling: a cable that loops TX into RX returns our own frames, which
 * are addressed dest=0x00 / src=0x0C. Only dest=0x0C / src=0x00 is the phone.
 */

export const FBUS_FRAME_ID = 0x1e;
export const FBUS_IRDA_FRAME_ID = 0x1f;
export const MBUS_FRAME_ID = 0x1c;

export const DEV_PHONE = 0x00;
export const DEV_PC = 0x0c;

export const MSG_ACK = 0x7f;
export const WAKEUP_BYTE = 0x55;

/** Sequence byte base for the first block of a message (gnokii uses 0x40). */
export const SEQ_BASE = 0x40;
/** Max block bytes per FBUS frame before a message must be split. */
export const MAX_CONTENT_LENGTH = 0x78;

export type FrameClass = "phone" | "echo" | "foreign";

export interface FbusFrame {
  raw: Uint8Array;
  frameId: number;
  dest: number;
  src: number;
  msgType: number;
  length: number;
  /** block without the trailing FramesToGo + SeqNo pair */
  body: Uint8Array;
  /** full data field including FramesToGo + SeqNo */
  data: Uint8Array;
  /** 0x01 = last frame of the message */
  framesToGo: number;
  seq: number;
  checksumOk: boolean;
  isAck: boolean;
  classification: FrameClass;
  /** 16 bit subcommand from body[2..3] (0x0001 style messages) */
  sub: number;
  /** single byte command from body[2] (0x40 service family) */
  cmd: number;
}

export function toHex(bytes: Uint8Array | number[], sep = " "): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(sep);
}

export function fromHex(hex: string): Uint8Array {
  const cleaned = hex.replace(/0x/gi, "").replace(/[^0-9a-fA-F]/g, "");
  const out = new Uint8Array(Math.floor(cleaned.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.substr(i * 2, 2), 16);
  }
  return out;
}

/** XOR checksum pair: odd bytes / even bytes. */
export function checksum(bytes: Uint8Array): [number, number] {
  let odd = 0;
  let even = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i % 2 === 0) odd ^= bytes[i];
    else even ^= bytes[i];
  }
  return [odd, even];
}

/** `00 01 <sub hi> <sub lo> <args>` — the standard message block. */
export function block(sub: number, args: (number | Uint8Array | number[])[] = []): Uint8Array {
  const out: number[] = [0x00, 0x01, (sub >> 8) & 0xff, sub & 0xff];
  for (const a of args) {
    if (typeof a === "number") out.push(a & 0xff);
    else for (const b of a) out.push(b & 0xff);
  }
  return Uint8Array.from(out);
}

/** `00 01 <cmd> <args>` — the 0x40 security / service family block. */
export function serviceBlock(cmd: number, args: (number | Uint8Array | number[])[] = []): Uint8Array {
  const out: number[] = [0x00, 0x01, cmd & 0xff];
  for (const a of args) {
    if (typeof a === "number") out.push(a & 0xff);
    else for (const b of a) out.push(b & 0xff);
  }
  return Uint8Array.from(out);
}

export interface BuildFrameOptions {
  msgType: number;
  payload: Uint8Array | number[];
  seq?: number;
  dest?: number;
  src?: number;
  frameId?: number;
  /** ACK frames carry neither FramesToGo nor SeqNo */
  appendSeq?: boolean;
  seqBase?: number;
  /** 0x01 means "this is the last frame of the message" */
  framesToGo?: number;
}

export function buildFrame(opts: BuildFrameOptions): Uint8Array {
  const {
    msgType,
    payload,
    seq = 0,
    dest = DEV_PHONE,
    src = DEV_PC,
    frameId = FBUS_FRAME_ID,
    appendSeq = true,
    seqBase = SEQ_BASE,
    framesToGo = 1,
  } = opts;

  const body = Uint8Array.from(payload);
  const dataLen = body.length + (appendSeq ? 2 : 0);
  const pad = dataLen % 2 === 1 ? 1 : 0;
  const frame = new Uint8Array(6 + dataLen + pad + 2);

  frame[0] = frameId;
  frame[1] = dest;
  frame[2] = src;
  frame[3] = msgType;
  frame[4] = (dataLen >> 8) & 0xff;
  frame[5] = dataLen & 0xff;
  frame.set(body, 6);
  if (appendSeq) {
    frame[6 + body.length] = framesToGo & 0xff;
    frame[7 + body.length] = seqBase | (seq & 0x07);
  }
  if (pad) frame[6 + dataLen] = 0x00;

  const [odd, even] = checksum(frame.subarray(0, 6 + dataLen + pad));
  frame[frame.length - 2] = odd;
  frame[frame.length - 1] = even;
  return frame;
}

/** ACK every data frame the phone sends, otherwise it stops talking. */
export function buildAck(msgType: number, seq: number): Uint8Array {
  return buildFrame({
    msgType: MSG_ACK,
    payload: [msgType & 0xff, seq & 0x0f],
    appendSeq: false,
  });
}

/** 0x55 wake-up burst ("the daub") that pulls the phone's UART out of sleep. */
export function wakeupBurst(count = 128): Uint8Array {
  return new Uint8Array(count).fill(WAKEUP_BYTE);
}

export function classifyFrame(dest: number, src: number): FrameClass {
  if (dest === DEV_PC && src === DEV_PHONE) return "phone";
  if (dest === DEV_PHONE && src === DEV_PC) return "echo";
  return "foreign";
}

export interface ParseResult {
  frames: FbusFrame[];
  /** bytes dropped before a frame start was found (0x55 echo, line noise) */
  discarded: number[];
}

/**
 * Incremental parser. Feed it whatever bytes arrive from the serial port; it
 * keeps a buffer, resynchronises on 0x1E/0x1F/0x1C and hands back complete
 * frames plus any junk it had to skip (which is where cable echo of the
 * wake-up burst shows up).
 */
export class FbusParser {
  private buf: number[] = [];

  reset() {
    this.buf = [];
  }

  feed(chunk: Uint8Array): ParseResult {
    for (const b of chunk) this.buf.push(b);
    const frames: FbusFrame[] = [];
    const discarded: number[] = [];

    for (;;) {
      while (
        this.buf.length > 0 &&
        this.buf[0] !== FBUS_FRAME_ID &&
        this.buf[0] !== FBUS_IRDA_FRAME_ID &&
        this.buf[0] !== MBUS_FRAME_ID
      ) {
        discarded.push(this.buf.shift() as number);
      }
      if (this.buf.length < 8) break;

      const len = (this.buf[4] << 8) | this.buf[5];
      const pad = len % 2 === 1 ? 1 : 0;
      const total = 6 + len + pad + 2;
      if (len > 1500) {
        discarded.push(this.buf.shift() as number);
        continue;
      }
      if (this.buf.length < total) break;

      const raw = Uint8Array.from(this.buf.slice(0, total));
      this.buf = this.buf.slice(total);
      frames.push(decodeFrame(raw));
    }

    return { frames, discarded };
  }
}

export function decodeFrame(raw: Uint8Array): FbusFrame {
  const len = (raw[4] << 8) | raw[5];
  const pad = len % 2 === 1 ? 1 : 0;
  const data = raw.subarray(6, 6 + len);
  const [odd, even] = checksum(raw.subarray(0, 6 + len + pad));
  const checksumOk = odd === raw[raw.length - 2] && even === raw[raw.length - 1];
  const isAck = raw[3] === MSG_ACK;
  const body = isAck ? data : data.subarray(0, Math.max(0, len - 2));
  return {
    raw,
    frameId: raw[0],
    dest: raw[1],
    src: raw[2],
    msgType: raw[3],
    length: len,
    data,
    body,
    framesToGo: isAck ? 0 : len >= 2 ? data[len - 2] : 0,
    seq: len > 0 ? data[len - 1] : 0,
    checksumOk,
    isAck,
    classification: classifyFrame(raw[1], raw[2]),
    sub: body.length >= 4 ? (body[2] << 8) | body[3] : -1,
    cmd: body.length >= 3 ? body[2] : -1,
  };
}

export const MSG_NAMES: Record<number, string> = {
  0x01: "Call handling",
  0x02: "SMS handling",
  0x03: "Phonebook",
  0x06: "Call divert",
  0x0a: "Network status / operator logo",
  0x0c: "Keypress",
  0x13: "Calendar",
  0x14: "SMS folders / pictures",
  0x17: "Battery",
  0x19: "Date & time",
  0x1b: "Identity (IMEI / HW&SW)",
  0x1f: "Ringtone",
  0x39: "Profiles",
  0x3f: "WAP",
  0x40: "Security / service commands",
  0x7a: "Settings (startup logo)",
  0x7f: "ACK",
  0xd0: "Power-on message",
  0xd1: "Get HW & SW version (DCT3 bootstrap)",
  0xd2: "HW & SW version reply",
  0xf4: "Power-on message 2",
};

export function describeFrame(f: FbusFrame): string {
  const name = MSG_NAMES[f.msgType] ?? `Type 0x${f.msgType.toString(16)}`;
  if (f.isAck) {
    return `ACK for type 0x${(f.data[0] ?? 0).toString(16).padStart(2, "0")} seq ${f.data[1] ?? 0}`;
  }
  const sub =
    f.msgType === 0x40
      ? ` cmd 0x${f.cmd.toString(16).padStart(2, "0")}`
      : f.sub >= 0
        ? ` sub 0x${f.sub.toString(16).padStart(4, "0")}`
        : "";
  return `${name} (0x${f.msgType.toString(16).padStart(2, "0")})${sub} · ${f.length} B · ftg ${
    f.framesToGo
  } · seq 0x${f.seq.toString(16).padStart(2, "0")}`;
}

/** Pull printable ASCII runs out of a reply. */
export function asciiRuns(data: Uint8Array, min = 3): string[] {
  const runs: string[] = [];
  let cur = "";
  for (const b of data) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else {
      if (cur.length >= min) runs.push(cur.trim());
      cur = "";
    }
  }
  if (cur.length >= min) runs.push(cur.trim());
  return runs;
}

/** ASCII up to the first NUL / 0xFF filler. */
/**
 * Runs of ASCII digits anywhere in a buffer.
 *
 * Unlike asciiZ this never stops at a 0x00, which matters for replies such as
 * the security code where the digits can sit behind padding bytes.
 */
export function digitRuns(data: Uint8Array, min = 3): string[] {
  const runs: string[] = [];
  let cur = "";
  for (const b of data) {
    if (b >= 0x30 && b <= 0x39) {
      cur += String.fromCharCode(b);
    } else {
      if (cur.length >= min) runs.push(cur);
      cur = "";
    }
  }
  if (cur.length >= min) runs.push(cur);
  return runs;
}

export function asciiZ(data: Uint8Array): string {
  let s = "";
  for (const b of data) {
    if (b === 0x00 || b === 0xff) break;
    s += b >= 0x20 || b === 0x0a ? String.fromCharCode(b) : " ";
  }
  return s;
}

/** Nokia stores text as big-endian UCS-2. */
export function decodeUcs2(data: Uint8Array, maxBytes?: number): string {
  const end = Math.min(data.length, maxBytes ?? data.length);
  let s = "";
  for (let i = 0; i + 1 < end; i += 2) {
    const code = (data[i] << 8) | data[i + 1];
    if (code === 0) break;
    s += String.fromCharCode(code);
  }
  return s;
}

export interface VersionInfo {
  softwareVersion?: string;
  softwareDate?: string;
  model?: string;
  copyright?: string;
  raw: string[];
  source?: string;
}

/**
 * Decode the classic version payload:
 *   "V 05.36\n14-11-01\nNPE-3\n(c) NMP."
 */
export function parseVersionText(text: string, source?: string): VersionInfo {
  const raw = text
    .split(/[\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const softwareVersion = raw.find((r) => /^V\s?\d/i.test(r))?.replace(/^V\s*/i, "V ");
  const softwareDate = raw.find((r) => /^\d{2}-\d{2}-\d{2}$/.test(r));
  const model = raw.find((r) => /^[A-Z]{2,4}-?\d/i.test(r) && !/^V\s?\d/i.test(r));
  const copyright = raw.find((r) => /\(c\)/i.test(r));
  return { softwareVersion, softwareDate, model, copyright, raw, source };
}

/** Body of a version reply, skipping the 4 byte `00 01 <sub>` header. */
export function decodeVersionBody(body: Uint8Array, headerLen = 4, source?: string): VersionInfo {
  return parseVersionText(asciiZ(body.subarray(headerLen)), source);
}

export function decodeImeiBody(body: Uint8Array, headerLen = 4): string | undefined {
  const text = asciiZ(body.subarray(headerLen)).replace(/[^0-9]/g, "");
  if (text.length >= 14) return text.slice(0, 16);
  const runs = asciiRuns(body, 10).map((r) => r.replace(/\D/g, ""));
  return runs.find((r) => r.length >= 14);
}
