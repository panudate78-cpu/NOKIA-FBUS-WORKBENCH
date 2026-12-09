/**
 * Nokia logo file formats.
 *
 * Byte layouts transcribed from gnokii common/gsm-filetypes.c
 * (file_nol_load / file_ngg_load / file_nlm_load and the matching savers).
 *
 * NOL — operator logo
 *   0..2   "NOL"
 *   3..5   0x00 0x01 0x00
 *   6..7   MCC, little endian
 *   8..9   MNC, little endian
 *   10..11 width,  little endian (only [10] is used in practice)
 *   12..13 height, little endian
 *   14..19 0x01 0x00 0x01 0x00 0x00 0x00
 *   20..   one ASCII '0' / '1' per pixel, row major, MSB of each byte first
 *
 * NGG — caller group graphic: same idea, 16 byte header, width at [6],
 *   height at [8], pixels from offset 16.
 *
 * NLM — Nokia Logo Manager: 'NLM' 0x20 0x01, type at [5]
 *   (0 operator, 1 caller, 2 startup, 3 picture), width at [7], height at [8],
 *   then packed bits, each row padded to a whole byte.
 *
 * OTA / .otb — 4 byte header 0x01 width height 0x01 then packed rows.
 */

export type LogoFileKind = "operator" | "caller" | "startup" | "picture";

export interface ParsedLogoFile {
  format: "NOL" | "NGG" | "NLM" | "OTA" | "RAW";
  kind: LogoFileKind;
  width: number;
  height: number;
  /** row-major '0'/'1' string, length width*height */
  bits: string;
  /** "MCC MNC" when the file carries one (NOL only) */
  networkCode?: string;
}

const ascii = (b: Uint8Array, from: number, len: number) =>
  String.fromCharCode(...Array.from(b.subarray(from, from + len)));

/** Unpack MSB-first packed rows, each row starting on a byte boundary. */
function unpackPaddedRows(data: Uint8Array, width: number, height: number): string {
  const rowBytes = Math.ceil(width / 8);
  let bits = "";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = data[y * rowBytes + (x >> 3)] ?? 0;
      bits += (byte >> (7 - (x & 7))) & 1 ? "1" : "0";
    }
  }
  return bits;
}

/** Unpack a continuous MSB-first bit stream with no per-row padding. */
function unpackStream(data: Uint8Array, width: number, height: number): string {
  let bits = "";
  for (let i = 0; i < width * height; i++) {
    const byte = data[i >> 3] ?? 0;
    bits += (byte >> (7 - (i & 7))) & 1 ? "1" : "0";
  }
  return bits;
}

function readAsciiBits(data: Uint8Array, count: number): string {
  let bits = "";
  for (let i = 0; i < count; i++) {
    const c = data[i];
    if (c === undefined) break;
    bits += c === 0x31 ? "1" : "0";
  }
  return bits.padEnd(count, "0");
}

export function parseLogoFile(fileName: string, buf: Uint8Array): ParsedLogoFile {
  const tag = buf.length >= 3 ? ascii(buf, 0, 3) : "";

  if (tag === "NOL") {
    const mcc = buf[6] + 256 * buf[7];
    const mnc = buf[8] + 256 * buf[9];
    const width = buf[10] || 72;
    const height = buf[12] || 14;
    const bits = readAsciiBits(buf.subarray(20), width * height);
    return {
      format: "NOL",
      kind: "operator",
      width,
      height,
      bits,
      networkCode: `${mcc} ${String(mnc).padStart(2, "0")}`,
    };
  }

  if (tag === "NGG") {
    const width = buf[6] || 72;
    const height = buf[8] || 14;
    return {
      format: "NGG",
      kind: "caller",
      width,
      height,
      bits: readAsciiBits(buf.subarray(16), width * height),
    };
  }

  if (tag === "NLM") {
    const typeByte = buf[5];
    const kind: LogoFileKind =
      typeByte === 0x00
        ? "operator"
        : typeByte === 0x01
          ? "caller"
          : typeByte === 0x02
            ? "startup"
            : "picture";
    const width = buf[7];
    const height = buf[8];
    return {
      format: "NLM",
      kind,
      width,
      height,
      bits: unpackPaddedRows(buf.subarray(10), width, height),
    };
  }

  // OTA bitmap: 0x01 width height 0x01 (some writers use 0x00 as the info byte)
  if (buf.length > 4 && (buf[0] === 0x01 || buf[0] === 0x00) && buf[3] === 0x01) {
    const width = buf[1];
    const height = buf[2];
    if (width > 0 && height > 0 && width <= 256 && height <= 256) {
      return {
        format: "OTA",
        kind: width >= 90 ? "startup" : "operator",
        width,
        height,
        bits: unpackPaddedRows(buf.subarray(4), width, height),
      };
    }
  }

  // Unknown container: assume a raw 72×14 operator logo body.
  const guessW = 72;
  const guessH = Math.max(1, Math.min(48, Math.floor((buf.length * 8) / guessW)));
  return {
    format: "RAW",
    kind: "operator",
    width: guessW,
    height: guessH,
    bits: unpackStream(buf, guessW, guessH),
    networkCode: undefined,
  };
}

export function isLogoFileName(name: string): boolean {
  return /\.(nol|ngg|nlm|otb|ota|bmp|png|jpe?g|gif)$/i.test(name);
}

/** True for the Nokia container formats we parse ourselves (not images). */
export function isNokiaLogoContainer(name: string): boolean {
  return /\.(nol|ngg|nlm|otb|ota)$/i.test(name);
}

function bitsToAscii(bits: string, width: number, height: number): Uint8Array {
  const total = Math.ceil((width * height) / 8) * 8;
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) out[i] = bits[i] === "1" ? 0x31 : 0x30;
  return out;
}

export function buildNol(bits: string, width: number, height: number, netcode: string): Uint8Array {
  const digits = netcode.replace(/[^0-9]/g, "");
  const mcc = parseInt(digits.slice(0, 3) || "0", 10);
  const mnc = parseInt(digits.slice(3) || "0", 10);
  const header = new Uint8Array(20);
  header.set([0x4e, 0x4f, 0x4c, 0x00, 0x01, 0x00], 0);
  header[6] = mcc % 256;
  header[7] = Math.floor(mcc / 256);
  header[8] = mnc % 256;
  header[9] = Math.floor(mnc / 256);
  header[10] = width;
  header[12] = height;
  header.set([0x01, 0x00, 0x01, 0x00], 14);
  const body = bitsToAscii(bits, width, height);
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

export function buildNgg(bits: string, width: number, height: number): Uint8Array {
  const header = new Uint8Array(16);
  header.set([0x4e, 0x47, 0x47, 0x00, 0x01, 0x00], 0);
  header[6] = width;
  header[8] = height;
  header.set([0x01, 0x00, 0x01, 0x00], 10);
  const body = bitsToAscii(bits, width, height);
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

export function buildNlm(
  bits: string,
  width: number,
  height: number,
  kind: LogoFileKind,
): Uint8Array {
  const typeByte = kind === "operator" ? 0 : kind === "caller" ? 1 : kind === "startup" ? 2 : 3;
  const rowBytes = Math.ceil(width / 8);
  const header = new Uint8Array(10);
  header.set([0x4e, 0x4c, 0x4d, 0x20, 0x01], 0);
  header[5] = typeByte;
  header[7] = width;
  header[8] = height;
  const body = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x] === "1") body[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}
