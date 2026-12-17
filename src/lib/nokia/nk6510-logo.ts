/**
 * Read-only Nokia 6510-family operator-logo response, including the 6310i.
 * Layout and the 18-byte empty response follow gnokii's NK6510_IncomingNetwork:
 * https://github.com/pkot/gnokii/blob/pkot-test/common/phones/nk6510.c
 *
 * An empty reply is a phone report, not independent proof of the contents of
 * every possible logo slot. Malformed data must never be displayed as empty.
 */
export type Nk6510Logo =
  | { status: "empty" }
  | { status: "present"; networkCode: string; width: number; height: number; bits: string };

export function parseNk6510Logo(body: Uint8Array): Nk6510Logo {
  if (body.length < 4 || body[2] !== 0x00 || body[3] !== 0x24) {
    throw new Error("The phone returned an unexpected operator-logo response.");
  }
  if (body.length === 18) return { status: "empty" };
  if (body.length < 26) throw new Error("The operator-logo reply is too short to decode.");

  const width = body[20];
  const height = body[21];
  const size = body[25];
  // These are the dimensions used by gnokii's 6310i/6510 driver. Reject
  // unfamiliar layouts until we have a captured response to validate them.
  // GN_BMP_NewOperatorLogo uses vertical 8-pixel bands, not the
  // continuous, horizontal packing used by older operator logos.
  if (width !== 78 || height !== 21 || size !== width * Math.ceil(height / 8)) {
    throw new Error(`Unrecognised operator-logo dimensions or size (${width}×${height}, ${size} bytes).`);
  }
  if (body.length < 26 + size) throw new Error("The operator-logo bitmap is truncated.");

  const a = body[12], b = body[13], c = body[14];
  const digits = [a & 15, a >> 4, b & 15, c & 15, c >> 4];
  const thirdMnc = b >> 4;
  if (digits.some((n) => n > 9) || (thirdMnc > 9 && thirdMnc !== 15)) {
    throw new Error("The operator-logo reply contains an invalid network code.");
  }
  const networkCode = `${digits.slice(0, 3).join("")} ${digits.slice(3).join("")}${thirdMnc === 15 ? "" : thirdMnc}`;
  const bitmap = body.subarray(26, 26 + size);
  let bits = "";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      bits += (bitmap[Math.floor(y / 8) * width + x] & (1 << (y % 8))) ? "1" : "0";
    }
  }
  return { status: "present", networkCode, width, height, bits };
}
