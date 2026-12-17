/**
 * Phonebook access, FBUS message type 0x03.
 *
 * 7110 / 6210 (gnokii nk7110.txt):
 *   s Get memory status { 0x0103, 0x02, memtype }
 *   r Get memory status { 0x0104, 0x00, xL, 0,0, y1H, y1L, 0x10, 0,0, z,
 *                         ymaxH, ymaxL, y2H, y2L, … }
 *   s Read memory  { 0x0107, 0x01, 0x01, 0x00, 0x01, xH, xL, yH, yL, 0x00, 0x00 }
 *   r Read memory  { 0x0108, 0x00, 0x01, code, 0x00, 0x00, z, xH, xL, yH, yL,
 *                    0x00, 0x00, 0x00, no.of blocks, { block }* }
 *     block = { id, 0, 0, blocksize, blockno, contents…, 0x00 }
 *     0x07 name   { len, unicode }
 *     0x0b number { type, 0,0,0, len, unicode }
 *     0x08 email · 0x09 postal · 0x0a note · 0x0c ringtone
 *     0x13 date · 0x1b group graphic · 0x1c graphic on · 0x1e group number
 *   Error: code == 0x0f && xH == 0x34 → location empty / not found.
 *
 * DCT3 61xx / 51xx / 33xx:
 *   s Read memory { 0x00 0x01 0x00 0x07, memtype, location, 0x00 }
 *   reply carries 8 bit (not UCS-2) text.
 */

import { asciiZ, block, decodeUcs2 } from "@/lib/fbus/protocol";

export type PhoneFamily = "7110" | "dct3" | "6310i";

export interface MemoryKind {
  key: string;
  label: string;
  /** 7110 / 6210 memory id */
  id7110: number;
  /** DCT3 memory id */
  idDct3: number;
  typical: number;
}

export const MEMORY_KINDS: MemoryKind[] = [
  { key: "ME", label: "Phone memory (ME)", id7110: 0x05, idDct3: 0x02, typical: 500 },
  { key: "SM", label: "SIM card (SM)", id7110: 0x06, idDct3: 0x03, typical: 160 },
  { key: "DC", label: "Dialled calls (DC)", id7110: 0x01, idDct3: 0x07, typical: 10 },
  { key: "MC", label: "Missed calls (MC)", id7110: 0x02, idDct3: 0x09, typical: 10 },
  { key: "RC", label: "Received calls (RC)", id7110: 0x03, idDct3: 0x08, typical: 10 },
  { key: "VM", label: "Voice mailbox (VM)", id7110: 0x09, idDct3: 0x0b, typical: 4 },
  { key: "SD", label: "Speed dials (SD)", id7110: 0x0e, idDct3: 0x0e, typical: 10 },
  { key: "CG", label: "Caller groups (CG)", id7110: 0x10, idDct3: 0x10, typical: 5 },
];

export function memoryId(key: string, family: PhoneFamily): number {
  const m = MEMORY_KINDS.find((x) => x.key === key) ?? MEMORY_KINDS[0];
  return family === "7110" ? m.id7110 : m.idDct3;
}

export const NUMBER_TYPES: Record<number, string> = {
  0x02: "Home",
  0x03: "Mobile",
  0x04: "Fax",
  0x06: "Work",
  0x0a: "General",
};

export interface PhonebookField {
  id: number;
  kind: string;
  value: string;
  numberType?: string;
  rawHex: string;
}

export interface PhonebookEntry {
  location: number;
  memory: string;
  name: string;
  number: string;
  fields: PhonebookField[];
  empty: boolean;
  rawHex: string;
}

export interface MemoryStatus {
  used: number;
  free: number;
  max: number;
  rawHex: string;
}

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

export function reqMemoryStatus(memType: number, family: PhoneFamily): Uint8Array {
  if (family === "7110") return block(0x0103, [0x02, memType]);
  // DCT3: 0x00 0x01 0x00 0x07 … status uses sub 0x000d in nk6110
  return block(0x000d, [memType]);
}

export function reqReadEntry(memType: number, location: number, family: PhoneFamily): Uint8Array {
  if (family === "7110") {
    return block(0x0107, [
      0x01,
      0x01,
      0x00,
      0x01,
      (memType >> 8) & 0xff,
      memType & 0xff,
      (location >> 8) & 0xff,
      location & 0xff,
      0x00,
      0x00,
    ]);
  }
  return block(0x0007, [memType, location & 0xff, 0x00]);
}

/* ------------------------------------------------------------------ */
/* Replies                                                             */
/* ------------------------------------------------------------------ */

const hex = (b: Uint8Array) =>
  Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0").toUpperCase())
    .join(" ");

export function parseMemoryStatus(body: Uint8Array, family: PhoneFamily): MemoryStatus | null {
  if (family === "7110") {
    // 00 01 01 04 00 xL 00 00 y1H y1L 10 00 00 z ymaxH ymaxL y2H y2L …
    if (body.length < 18) return null;
    const max = (body[14] << 8) | body[15];
    const used = (body[16] << 8) | body[17];
    return { used, free: Math.max(0, max - used), max, rawHex: hex(body) };
  }
  if (body.length < 8) return null;
  const max = body[5] ?? 0;
  const used = body[6] ?? 0;
  return { used, free: Math.max(0, max - used), max, rawHex: hex(body) };
}

function fieldKind(id: number): string {
  switch (id) {
    case 0x04:
      return "pointer";
    case 0x07:
      return "name";
    case 0x08:
      return "email";
    case 0x09:
      return "postal";
    case 0x0a:
      return "note";
    case 0x0b:
      return "number";
    case 0x0c:
      return "ringtone";
    case 0x13:
      return "date";
    case 0x1b:
      return "groupGraphic";
    case 0x1c:
      return "groupGraphicOn";
    case 0x1e:
      return "groupNumber";
    default:
      return `block0x${id.toString(16)}`;
  }
}

/** Parse a 7110 `0x0108` read-memory reply into an entry. */
export function parseEntry7110(body: Uint8Array, memory: string): PhonebookEntry {
  const rawHex = hex(body);
  const code = body[6] ?? 0;
  const location = ((body[12] ?? 0) << 8) | (body[13] ?? 0);
  const empty = code === 0x0f || code === 0x34 || (body[10] ?? 0) === 0x34;

  const entry: PhonebookEntry = {
    location,
    memory,
    name: "",
    number: "",
    fields: [],
    empty,
    rawHex,
  };
  if (empty) return entry;

  const count = body[17] ?? 0;
  let p = 18;
  for (let i = 0; i < count && p + 5 <= body.length; i++) {
    const id = body[p];
    const size = body[p + 3];
    if (!size || p + size > body.length) break;
    const contents = body.subarray(p + 5, p + size);
    const field: PhonebookField = {
      id,
      kind: fieldKind(id),
      value: "",
      rawHex: hex(contents),
    };

    switch (id) {
      case 0x07:
      case 0x08:
      case 0x09:
      case 0x0a: {
        const len = contents[0] ?? 0;
        field.value = decodeUcs2(contents.subarray(1), len);
        break;
      }
      case 0x0b: {
        const type = contents[0] ?? 0;
        const len = contents[4] ?? 0;
        field.numberType = NUMBER_TYPES[type] ?? `type 0x${type.toString(16)}`;
        field.value = decodeUcs2(contents.subarray(5), len);
        break;
      }
      case 0x0c:
      case 0x1e:
        field.value = String(contents[0] ?? 0);
        break;
      case 0x1c:
        field.value = contents[0] ? "on" : "off";
        break;
      case 0x1b:
        field.value = `${contents[0] ?? 0}×${contents[1] ?? 0} bitmap`;
        break;
      default:
        field.value = hex(contents);
    }

    if (field.kind === "name" && !entry.name) entry.name = field.value;
    if (field.kind === "number" && !entry.number) entry.number = field.value;
    entry.fields.push(field);
    p += size;
  }

  if (!entry.name && !entry.number && entry.fields.length === 0) entry.empty = true;
  return entry;
}

/** Tolerant DCT3 parser — 8 bit text, layout varies a little per firmware. */
export function parseEntryDct3(
  body: Uint8Array,
  memory: string,
  location: number,
): PhonebookEntry {
  const rawHex = hex(body);
  const entry: PhonebookEntry = {
    location,
    memory,
    name: "",
    number: "",
    fields: [],
    empty: false,
    rawHex,
  };
  // 00 01 00 08 <status> <namelen> <name…> <numlen> <number…>
  const status = body[4] ?? 0;
  if (status === 0x74 || body.length < 8) {
    entry.empty = true;
    return entry;
  }
  const nameLen = body[5] ?? 0;
  const name = asciiZ(body.subarray(6, 6 + nameLen));
  const numLen = body[6 + nameLen] ?? 0;
  const number = asciiZ(body.subarray(7 + nameLen, 7 + nameLen + numLen));
  entry.name = name.trim();
  entry.number = number.trim();
  if (entry.name) entry.fields.push({ id: 0x07, kind: "name", value: entry.name, rawHex: "" });
  if (entry.number)
    entry.fields.push({ id: 0x0b, kind: "number", value: entry.number, rawHex: "" });
  entry.empty = !entry.name && !entry.number;
  return entry;
}
