/** Monochrome logo helpers: OTA bitmap encoding, presets, image thresholding. */

export type LogoKind = "startup" | "operator" | "caller";

export interface LogoPreset {
  key: string;
  label: string;
  kind: LogoKind;
  width: number;
  height: number;
  note: string;
}

export const LOGO_PRESETS: LogoPreset[] = [
  {
    key: "startup-7110",
    label: "Startup logo · 7110 / 6210 (96 × 65)",
    kind: "startup",
    width: 96,
    height: 65,
    note: "864 byte bitmap used by 7110, 6510 and 6210 firmware.",
  },
  {
    key: "startup-6110",
    label: "Startup logo · 6110 / 3310 (84 × 48)",
    kind: "startup",
    width: 84,
    height: 48,
    note: "504 byte DCT3 startup bitmap.",
  },
  {
    key: "operator-7110",
    label: "Operator logo · 7110 (78 × 21)",
    kind: "operator",
    width: 78,
    height: 21,
    note: "Shown next to the network name on the idle screen.",
  },
  {
    key: "operator-6110",
    label: "Operator logo · 61xx / 33xx (72 × 14)",
    kind: "operator",
    width: 72,
    height: 14,
    note: "Classic DCT3 operator logo, needs the MCC/MNC network code.",
  },
  {
    key: "caller-72x14",
    label: "Caller group graphic (72 × 14)",
    kind: "caller",
    width: 72,
    height: 14,
    note: "Group icon shown for a caller group.",
  },
];

export interface ModelLogoSizes {
  model: string;
  phone: string;
  operator: { width: number; height: number };
  startup: { width: number; height: number };
  caller: { width: number; height: number };
}

/**
 * Logo geometry per Nokia type code. The 7110 (NSE-5) is the odd one out with
 * a 78×21 operator logo and a 96×65 startup logo; the classic DCT3 handsets
 * such as the 5130 (NSK-1) use 72×14 and 84×48.
 */
export const MODEL_LOGO_SIZES: ModelLogoSizes[] = [
  {
    model: "NSE-5",
    phone: "Nokia 7110",
    operator: { width: 78, height: 21 },
    startup: { width: 96, height: 65 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSB-5",
    phone: "Nokia 7190",
    operator: { width: 78, height: 21 },
    startup: { width: 96, height: 65 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NPE-3",
    phone: "Nokia 6210",
    operator: { width: 78, height: 21 },
    startup: { width: 96, height: 60 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NHM-3",
    phone: "Nokia 6250",
    operator: { width: 78, height: 21 },
    startup: { width: 96, height: 60 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSK-1",
    phone: "Nokia 5130",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSK-3",
    phone: "Nokia 6130",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSE-3",
    phone: "Nokia 6110",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSM-1",
    phone: "Nokia 6150",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSE-1",
    phone: "Nokia 5110",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NSE-8",
    phone: "Nokia 3210",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
  {
    model: "NHM-5",
    phone: "Nokia 3310",
    operator: { width: 72, height: 14 },
    startup: { width: 84, height: 48 },
    caller: { width: 72, height: 14 },
  },
];

export const DEFAULT_LOGO_SIZES: ModelLogoSizes = MODEL_LOGO_SIZES[0];

/** Match the reported type code (NSE-5) or the marketing name (Nokia 7110). */
export function logoSizesForModel(model?: string | null): ModelLogoSizes {
  if (!model) return DEFAULT_LOGO_SIZES;
  const needle = model.toUpperCase();
  const byCode = MODEL_LOGO_SIZES.find((m) => needle.includes(m.model));
  if (byCode) return byCode;
  const digits = needle.match(/\d{4}/)?.[0];
  if (digits) {
    const byPhone = MODEL_LOGO_SIZES.find((m) => m.phone.includes(digits));
    if (byPhone) return byPhone;
  }
  return DEFAULT_LOGO_SIZES;
}

export function emptyBits(width: number, height: number): string {
  return "0".repeat(width * height);
}

/** Nearest-neighbour fit so a drawn logo matches the phone's fixed bitmap size. */
export function fitBits(
  bits: string,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): string {
  if (srcW === dstW && srcH === dstH && bits.length >= srcW * srcH) return bits.slice(0, dstW * dstH);
  let out = "";
  for (let y = 0; y < dstH; y++) {
    const sy = srcH <= 1 ? 0 : Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = srcW <= 1 ? 0 : Math.min(srcW - 1, Math.floor((x * srcW) / dstW));
      out += bits[sy * srcW + sx] === "1" ? "1" : "0";
    }
  }
  return out;
}

export function bitsToMatrix(bits: string, width: number, height: number): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const row: number[] = [];
    for (let x = 0; x < width; x++) row.push(bits[y * width + x] === "1" ? 1 : 0);
    rows.push(row);
  }
  return rows;
}

export function setBit(bits: string, width: number, x: number, y: number, on: boolean): string {
  const idx = y * width + x;
  return bits.slice(0, idx) + (on ? "1" : "0") + bits.slice(idx + 1);
}

/**
 * OTA bitmap (Nokia Smart Messaging):
 *   [info field 0x00][width][height][depth 0x01][row data, each row byte aligned]
 */
export function toOtaBitmap(bits: string, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(4 + rowBytes * height);
  out[0] = 0x00;
  out[1] = width;
  out[2] = height;
  out[3] = 0x01;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x] === "1") {
        const byte = 4 + y * rowBytes + (x >> 3);
        out[byte] |= 0x80 >> (x & 7);
      }
    }
  }
  return out;
}

/** Raw bitmap body without the 4 byte OTA header. Rows are byte aligned. */
export function toRawBitmap(bits: string, width: number, height: number): Uint8Array {
  return toOtaBitmap(bits, width, height).subarray(4);
}

/**
 * Operator-logo packing for the FBUS frames.
 *
 * gammu PHONE_SetPointBitmap, case GSM_Nokia7110OperatorLogo / GSM_NokiaOperatorLogo:
 *
 *     pixel = width * y + x;
 *     buffer[pixel / 8] |= 1 << (7 - (pixel % 8));
 *
 * so the pixels are one continuous MSB-first stream with **no per-row
 * padding**, and the size is `(width*height + 7) / 8`.
 *
 * This matters for the 7110's 78×21 logo: 78 is not a multiple of 8, so
 * padding each row out to 10 bytes shifts every row two bits further along
 * than the phone expects and the image comes out sheared into a diagonal.
 * At 72×14 the two layouts are byte-identical, which is why DCT3 logos
 * always looked correct.
 */
export function toOperatorBitmap(bits: string, width: number, height: number): Uint8Array {
  const out = new Uint8Array(Math.ceil((width * height) / 8));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x] === "1") {
        const pixel = width * y + x;
        out[pixel >> 3] |= 1 << (7 - (pixel & 7));
      }
    }
  }
  return out;
}

/** Inverse of toOperatorBitmap, for logos read back off the phone. */
export function fromOperatorBitmap(data: Uint8Array, width: number, height: number): string {
  let bits = "";
  for (let i = 0; i < width * height; i++) {
    const byte = data[i >> 3] ?? 0;
    bits += (byte >> (7 - (i & 7))) & 1 ? "1" : "0";
  }
  return bits;
}

/**
 * 7110 / 6210 startup logo packing: gnokii's nk7110.txt notes the startup
 * bitmap is stored "like other bitmaps but pixels placed vertically" — i.e.
 * each byte holds 8 pixels going *down* a column, LSB at the top, and the
 * image is written row-band by row-band.
 */
export function toVerticalBitmap(bits: string, width: number, height: number): Uint8Array {
  const bands = Math.ceil(height / 8);
  const out = new Uint8Array(bands * width);
  for (let band = 0; band < bands; band++) {
    for (let x = 0; x < width; x++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const y = band * 8 + bit;
        if (y < height && bits[y * width + x] === "1") byte |= 1 << bit;
      }
      out[band * width + x] = byte;
    }
  }
  return out;
}

/** Inverse of toVerticalBitmap, for startup logos read back off the phone. */
export function fromVerticalBitmap(
  data: Uint8Array,
  width: number,
  height: number,
): string {
  const bands = Math.ceil(height / 8);
  const grid: string[] = new Array(width * height).fill("0");
  for (let band = 0; band < bands; band++) {
    for (let x = 0; x < width; x++) {
      const byte = data[band * width + x] ?? 0;
      for (let bit = 0; bit < 8; bit++) {
        const y = band * 8 + bit;
        if (y < height && (byte >> bit) & 1) grid[y * width + x] = "1";
      }
    }
  }
  return grid.join("");
}

/** Nokia text fields are big-endian UCS-2. */
export function encodeUcs2(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i * 2] = (c >> 8) & 0xff;
    out[i * 2 + 1] = c & 0xff;
  }
  return out;
}

export function fromOtaBitmap(data: Uint8Array): { width: number; height: number; bits: string } {
  const width = data[1];
  const height = data[2];
  const rowBytes = Math.ceil(width / 8);
  let bits = "";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = data[4 + y * rowBytes + (x >> 3)] ?? 0;
      bits += (byte >> (7 - (x & 7))) & 1 ? "1" : "0";
    }
  }
  return { width, height, bits };
}

/** MCC/MNC → the 3 byte swapped-nibble network code used by operator logos. */
export function encodeNetworkCode(code: string): Uint8Array {
  const clean = code.replace(/[^0-9]/g, "");
  const mcc = clean.slice(0, 3).padEnd(3, "0");
  const mnc = clean.slice(3).padEnd(2, "f");
  const d = (i: number, s: string) => {
    const c = s[i];
    return c === "f" ? 0x0f : parseInt(c, 10);
  };
  return Uint8Array.from([
    d(1, mcc) * 16 + d(0, mcc),
    (mnc.length > 2 ? d(2, mnc) : 0x0f) * 16 + d(2, mcc),
    d(1, mnc) * 16 + d(0, mnc),
  ]);
}

/** Threshold RGBA pixels (from a canvas) into a bit string. */
export function pixelsToBits(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 128,
  invert = false,
): string {
  let bits = "";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = data[i + 3] / 255;
      const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * a + 255 * (1 - a);
      const on = lum < threshold;
      bits += (invert ? !on : on) ? "1" : "0";
    }
  }
  return bits;
}
