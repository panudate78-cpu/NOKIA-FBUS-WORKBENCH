import { fromHex } from "@/lib/fbus/protocol";

/**
 * FBUS command templates. Payload hex may contain placeholders which are
 * expanded before the frame is built:
 *   {BITMAP}   raw bitmap bytes, horizontal packing (no OTA header)
 *   {VBITMAP}  raw bitmap bytes, vertical packing (7110 startup logo)
 *   {OTA}      OTA bitmap incl. 4 byte header
 *   {WIDTH} {HEIGHT}
 *   {SIZE_HI} {SIZE_LO}   16 bit length of the payload blob
 *   {NETCODE}  3 byte swapped MCC/MNC
 *   {RINGTONE} Nokia Smart Messaging ringtone binary
 *   {RTLEN}    single byte ringtone length
 *   {NAME}     UCS-2 encoded name
 *
 * Frames are taken from gnokii Docs/protocol/nk7110.txt and nk6110.txt. The
 * block convention is `00 01 <sub hi> <sub lo> <args>`, except for the 0x40
 * service family which is `00 01 <cmd> <args>`.
 */
export interface TemplateSeed {
  key: string;
  label: string;
  msgType: number;
  payloadHex: string;
  expectType?: number;
  description: string;
}

export const TEMPLATE_SEEDS: TemplateSeed[] = [
  /* ---------------- identity ---------------- */
  {
    key: "id_version_7110",
    label: "Version · 0x1B sub 0x0003 (7110/6210, repeatable)",
    msgType: 0x1b,
    payloadHex: "00 01 00 03 01 32",
    expectType: 0x1b,
    description:
      "The 7110's native version read. Reply is 0x1B sub 0x0004 with \"V xx.xx / date / model / (c) NMP\". Unlike 0xD1 this can be issued as often as you like.",
  },
  {
    key: "id_imei_7110",
    label: "IMEI · 0x1B sub 0x0001 (7110/6210, repeatable)",
    msgType: 0x1b,
    payloadHex: "00 01 00 01",
    expectType: 0x1b,
    description: "Reply 0x1B sub 0x0002 carries the IMEI as ASCII followed by 0x00.",
  },
  {
    key: "id_version_dct3",
    label: "Version · 0xD1 → 0xD2 (DCT3 bootstrap, one-shot)",
    msgType: 0xd1,
    payloadHex: "00 01 00 03 00",
    expectType: 0xd2,
    description:
      "1E 00 0C D1 00 07 00 01 00 03 00 01 60 00 72 D5. A 7110 answers this once after power-up and then ignores repeats — use 0x1B instead.",
  },
  {
    key: "id_battery",
    label: "Battery level · 0x17 sub 0x0002",
    msgType: 0x17,
    payloadHex: "00 01 00 02",
    expectType: 0x17,
    description: "Reply { 0x0003, 0x0b, batt%, … }.",
  },
  {
    key: "id_network",
    label: "Network status · 0x0A sub 0x0070",
    msgType: 0x0a,
    payloadHex: "00 01 00 70",
    expectType: 0x0a,
    description: "Operator code, cell id, LAC and the current operator logo.",
  },

  /* ---------------- service / permanent memory ---------------- */
  {
    key: "svc_enable",
    label: "Service · enable extended commands (0x40 / 64 01)",
    msgType: 0x40,
    payloadHex: "00 01 64 01",
    expectType: 0x40,
    description:
      "Confirmed from a live gnokii trace. Must precede most factory-data reads. 64 00 turns them off again.",
  },
  {
    key: "svc_phone_info",
    label: "Service · phone info (0x40 / C8 01)",
    msgType: 0x40,
    payloadHex: "00 01 C8 01",
    expectType: 0x40,
    description: "Second repeatable source of the version string.",
  },
  {
    key: "svc_imei",
    label: "Service · IMEI (0x40 / 66)",
    msgType: 0x40,
    payloadHex: "00 01 66",
    expectType: 0x40,
    description: "Reply { 0x66, 0x01, IMEI, 0x00 }.",
  },
  {
    key: "svc_product_code",
    label: "Service · product code (0x40 / CA 01)",
    msgType: 0x40,
    payloadHex: "00 01 CA 01",
    expectType: 0x40,
    description: "Permanent-memory product code. CA 02 order no, CA 03 serial, CA 04 basic code.",
  },
  {
    key: "svc_pps",
    label: "Service · product profile settings (0x40 / 6A)",
    msgType: 0x40,
    payloadHex: "00 01 6A",
    expectType: 0x40,
    description: "Four raw permanent-memory configuration bytes.",
  },
  {
    key: "svc_simlock",
    label: "Service · SIM lock info (0x40 / 8A 00)",
    msgType: 0x40,
    payloadHex: "00 01 8A 00",
    expectType: 0x40,
    description: "Lock types, which locks are closed, and the four lock counters. Read only.",
  },

  /* ---------------- phonebook ---------------- */
  {
    key: "pb_status_7110",
    label: "Phonebook · memory status (0x03 sub 0x0103)",
    msgType: 0x03,
    payloadHex: "00 01 01 03 02 05",
    expectType: 0x03,
    description: "Last byte is the memory id: 05 phone, 06 SIM, 01 dialled, 02 missed, 03 received.",
  },
  {
    key: "pb_read_7110",
    label: "Phonebook · read location 1 (0x03 sub 0x0107)",
    msgType: 0x03,
    payloadHex: "00 01 01 07 01 01 00 01 00 05 00 01 00 00",
    expectType: 0x03,
    description:
      "{ 0x0107, 0x01, 0x01, 0x00, 0x01, memH, memL, locH, locL, 0x00, 0x00 }. Reply 0x0108 carries tagged sub-blocks.",
  },
  {
    key: "pb_read_dct3",
    label: "Phonebook · read location 1 (DCT3 0x03 / 00 07)",
    msgType: 0x03,
    payloadHex: "00 01 00 07 02 01 00",
    expectType: 0x03,
    description: "DCT3 flat form: memory type then 8 bit location.",
  },

  /* ---------------- logos ---------------- */
  {
    key: "set_startup_logo_7110",
    label: "Write startup logo · 7110 (0x7A sub 0x01EC, vertical packing)",
    msgType: 0x7a,
    payloadHex:
      "00 01 00 EC 15 00 00 00 04 C0 02 00 {HEIGHT} C0 03 00 {WIDTH} C0 04 03 00 {VBITMAP}",
    expectType: 0x7a,
    description:
      "Gnokii nk7110 startup write. Block header is 00 01 00 (same as the working 0x1B identify), not 00 01 01. Pixels are packed vertically. 96×65 = 864 bytes.",
  },
  {
    key: "get_startup_logo_7110",
    label: "Read startup logo · 7110 (0x7A sub 0x01EE)",
    msgType: 0x7a,
    payloadHex: "00 01 00 EE 15",
    expectType: 0x7a,
    description: "Reply 0x01ED returns the current startup bitmap. Header 00 01 00 matches the identify handshake.",
  },
  {
    key: "set_operator_logo_7110",
    label: "Write operator logo · 7110 (0x0A sub 0x01A3, 78×21)",
    msgType: 0x0a,
    payloadHex: "00 01 00 A3 01 01 {NETCODE} 00 04 {REST} {WIDTH} {HEIGHT} 00 {SIZE_LO} 00 00 {OPBITMAP}",
    expectType: 0x0a,
    description:
      "Gnokii SetOperatorBitmap. Header 00 01 00, then A3 01, logo-enabled, 3-byte MCC/MNC, 00 04, rest-length, width, height, 00, bitmap size, 00 00, raw bitmap. Reply 0x01A4.",
  },
  {
    key: "clear_operator_logo_7110",
    label: "Clear operator logo · 7110 (0x0A sub 0x00AF)",
    msgType: 0x0a,
    payloadHex: "00 01 00 AF 00",
    expectType: 0x0a,
    description: "Clears custom operator logo and restores default network operator text display.",
  },
  {
    key: "set_startup_logo_dct3",
    label: "Write startup logo · DCT3 84×48 (0x05 / 00 18)",
    msgType: 0x05,
    payloadHex: "00 01 00 18 01 01 00 {HEIGHT} {WIDTH} 01 {BITMAP}",
    expectType: 0x05,
    description: "DCT3 startup logo write, horizontal packing (84×48 = 504 bytes).",
  },
  {
    key: "set_operator_logo_dct3",
    label: "Write operator logo · DCT3 72×14 (0x05 / 00 30)",
    msgType: 0x05,
    payloadHex: "00 01 00 30 01 {NETCODE} 00 82 {BITMAP}",
    expectType: 0x05,
    description: "DCT3 operator logo write (72×14 = 126 bytes + 4 = 130 = 0x0082).",
  },

  /* ---------------- ringtones ---------------- */
  {
    key: "set_ringtone_7110",
    label: "Write ringtone · 7110 (0x1F sub 0x011F)",
    msgType: 0x1f,
    payloadHex: "00 01 00 1F 00 75 {NAME30} {RINGTONE}",
    expectType: 0x1f,
    description:
      "Gnokii SetRawRingtone. Header 00 01 00 (not 00 01 01), location 0x75 on a 7110, 30-byte UCS-2 name, then the Smart Messaging binary. The phone ACKs the frames and does not send a separate 0x1F reply.",
  },
  {
    key: "set_ringtone_service",
    label: "Write binary ringtone · service (0x40 / A0)",
    msgType: 0x40,
    payloadHex: "00 01 A0 00 00 {RINGTONE}",
    expectType: 0x40,
    description:
      "{ 0xa0, location, 0x00, contents }. Reply { 0xa0, location, error } where error 0x00 = stored, 0x0A = not set.",
  },
  {
    key: "get_ringtone_service",
    label: "Read binary ringtone · service (0x40 / 9E)",
    msgType: 0x40,
    payloadHex: "00 01 9E 00",
    expectType: 0x40,
    description: "{ 0x9e, location } → { 0x9e, location, error, contents }.",
  },
  {
    key: "set_ringtone_dct3",
    label: "Write ringtone · DCT3 (0x05 / 00 36)",
    msgType: 0x05,
    payloadHex: "00 01 00 36 01 7F 00 00 00 00 00 {RINGTONE}",
    expectType: 0x05,
    description: "Downloads a Smart Messaging ringtone into the user slot of 61xx/33xx phones.",
  },
];

export interface TemplateVars {
  bitmap?: Uint8Array;
  /** operator-logo packing: continuous stream, no per-row padding */
  opbitmap?: Uint8Array;
  vbitmap?: Uint8Array;
  ota?: Uint8Array;
  ringtone?: Uint8Array;
  width?: number;
  height?: number;
  netcode?: Uint8Array;
  name?: Uint8Array;
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
}

export function expandTemplate(payloadHex: string, vars: TemplateVars): Uint8Array {
  const blob =
    vars.opbitmap ?? vars.bitmap ?? vars.vbitmap ?? vars.ota ?? vars.ringtone ?? new Uint8Array();
  const size = blob.length;
  let out = payloadHex;

  // Name padded to 30 bytes for 7110 ringtone header
  const name30 = new Uint8Array(30);
  if (vars.name) {
    name30.set(vars.name.subarray(0, 30));
  }

  const repl: Record<string, string> = {
    "{BITMAP}": vars.bitmap ? hexOf(vars.bitmap) : "",
    "{OPBITMAP}": vars.opbitmap ? hexOf(vars.opbitmap) : "",
    "{VBITMAP}": vars.vbitmap ? hexOf(vars.vbitmap) : "",
    "{OTA}": vars.ota ? hexOf(vars.ota) : "",
    "{RINGTONE}": vars.ringtone ? hexOf(vars.ringtone) : "",
    "{NAME}": vars.name ? hexOf(vars.name) : "",
    "{NAME30}": hexOf(name30),
    "{NETCODE}": vars.netcode ? hexOf(vars.netcode) : "00 00 00",
    "{WIDTH}": vars.width !== undefined ? vars.width.toString(16).padStart(2, "0") : "00",
    "{HEIGHT}": vars.height !== undefined ? vars.height.toString(16).padStart(2, "0") : "00",
    "{SIZE_HI}": ((size >> 8) & 0xff).toString(16).padStart(2, "0"),
    "{SIZE_LO}": (size & 0xff).toString(16).padStart(2, "0"),
    "{REST}": ((8 + size) & 0xff).toString(16).padStart(2, "0"),
    "{RTLEN}": (size & 0xff).toString(16).padStart(2, "0"),
  };
  for (const [k, v] of Object.entries(repl)) out = out.split(k).join(v);
  return fromHex(out);
}
