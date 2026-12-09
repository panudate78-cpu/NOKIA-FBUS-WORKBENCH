/**
 * RTTTL → Nokia Smart Messaging "ringing tone programming" binary.
 *
 * The binary is a bit stream (Smart Messaging spec §3.8):
 *   byte  command-length              0x02 (ringing-tone-programming + sound)
 *   7 bit <ringing-tone-programming>  0100101
 *   7 bit <sound>                     0001110
 *   3 bit <basic-song-type>           100        -> the classic 02 4A 3A prefix
 *   4 bit song-title length, then 8-bit ISO-8859-1 characters
 *   3 bit pattern-header (000), 2 bit pattern-id, 4 bit loop, 8 bit instr count
 *   instructions: 001 note(4) duration(3) specifier(2)
 *                 010 scale(2) · 011 style(2) · 100 tempo(5) · 101 volume(4)
 *   byte  command-end                 0x00 (after octet padding)
 */

export interface RtttlNote {
  /** 0 = pause, 1 = c … 12 = b */
  value: number;
  /** RTTTL duration denominator: 1, 2, 4, 8, 16, 32 */
  duration: number;
  octave: number;
  dotted: boolean;
  label: string;
}

export interface ParsedRtttl {
  name: string;
  defaultDuration: number;
  defaultOctave: number;
  bpm: number;
  notes: RtttlNote[];
}

const NOTE_INDEX: Record<string, number> = {
  p: 0,
  c: 1,
  "c#": 2,
  d: 3,
  "d#": 4,
  e: 5,
  f: 6,
  "f#": 7,
  g: 8,
  "g#": 9,
  a: 10,
  "a#": 11,
  b: 12,
  h: 12,
};

export const NOKIA_TEMPOS = [
  25, 28, 31, 35, 40, 45, 50, 56, 63, 70, 80, 90, 100, 112, 125, 140, 160, 180, 200, 225, 250, 285,
  320, 355, 400, 450, 500, 565, 635, 715, 800, 900,
];

const DURATION_CODE: Record<number, number> = { 1: 0, 2: 1, 4: 2, 8: 3, 16: 4, 32: 5 };

export function parseRtttl(input: string): ParsedRtttl {
  const raw = input.trim().replace(/\s+/g, "");
  const parts = raw.split(":");
  if (parts.length < 2) throw new Error("RTTTL must contain at least name:defaults:notes");
  const name = (parts.length >= 3 ? parts[0] : "Tune").slice(0, 15) || "Tune";
  const defaults = parts.length >= 3 ? parts[1] : "";
  const body = parts.length >= 3 ? parts.slice(2).join(":") : parts.slice(1).join(":");

  let defaultDuration = 4;
  let defaultOctave = 6;
  let bpm = 63;
  for (const kv of defaults.split(",")) {
    const [k, v] = kv.split("=");
    if (!k || !v) continue;
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) continue;
    if (k.toLowerCase() === "d") defaultDuration = n;
    if (k.toLowerCase() === "o") defaultOctave = n;
    if (k.toLowerCase() === "b") bpm = n;
  }

  const notes: RtttlNote[] = [];
  for (const token of body.split(",")) {
    if (!token) continue;
    // Accidentals in the wild: "#" and "s" for sharp, "_" / "b" / "-" for flat.
    // Community RTTTL lists lean heavily on "_" (f_5) and also emit enharmonic
    // spellings such as e# and c_ that need wrapping to the next octave.
    const m = /^(\d*)([a-hp])([#s_-]?)(\.?)(\d*)(\.?)$/i.exec(token.toLowerCase());
    if (!m) throw new Error(`Unparsable note "${token}"`);
    const duration = m[1] ? parseInt(m[1], 10) : defaultDuration;
    const letter = m[2];
    const accidental = m[3];
    const dotted = Boolean(m[4] || m[6]);
    let octave = m[5] ? parseInt(m[5], 10) : defaultOctave;

    const base = NOTE_INDEX[letter];
    if (base === undefined) throw new Error(`Unknown note "${letter}"`);

    let value = base;
    if (base !== 0) {
      if (accidental === "#" || accidental === "s") value = base + 1;
      else if (accidental === "_" || accidental === "-") value = base - 1;

      // c_ falls to the b below; b#/h# rises to the c above.
      if (value < 1) {
        value = 12;
        octave -= 1;
      } else if (value > 12) {
        value = 1;
        octave += 1;
      }
    }

    notes.push({ value, duration, octave, dotted, label: token });
  }
  if (!notes.length) throw new Error("No notes found");
  return { name, defaultDuration, defaultOctave, bpm, notes };
}

class BitWriter {
  private bits: number[] = [];
  write(value: number, width: number) {
    for (let i = width - 1; i >= 0; i--) this.bits.push((value >> i) & 1);
  }
  alignByte() {
    while (this.bits.length % 8 !== 0) this.bits.push(0);
  }
  get bitLength() {
    return this.bits.length;
  }
  toBytes(): Uint8Array {
    this.alignByte();
    const out = new Uint8Array(this.bits.length / 8);
    for (let i = 0; i < out.length; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | this.bits[i * 8 + j];
      out[i] = b;
    }
    return out;
  }
}

function nearestTempoIndex(bpm: number): number {
  let best = 0;
  let bestDelta = Infinity;
  NOKIA_TEMPOS.forEach((t, i) => {
    const d = Math.abs(t - bpm);
    if (d < bestDelta) {
      bestDelta = d;
      best = i;
    }
  });
  return best;
}

function durationCode(d: number): number {
  if (DURATION_CODE[d] !== undefined) return DURATION_CODE[d];
  // snap to the closest legal Nokia duration
  const legal = [1, 2, 4, 8, 16, 32];
  const closest = legal.reduce((a, b) => (Math.abs(b - d) < Math.abs(a - d) ? b : a), 4);
  return DURATION_CODE[closest];
}

export interface EncodeOptions {
  /** 0 = off … 15; the phone overrides this with the profile volume anyway */
  volume?: number;
  /** 0 natural, 1 continuous, 2 staccato */
  style?: number;
  loop?: number;
}

export function encodeNokiaRingtone(song: ParsedRtttl, opts: EncodeOptions = {}): Uint8Array {
  const { volume = 10, style = 0, loop = 1 } = opts;
  const w = new BitWriter();

  w.write(0x25, 7); // <ringing-tone-programming>
  w.write(0x0e, 7); // <sound>
  w.write(0b100, 3); // <basic-song-type>

  const title = song.name.slice(0, 15);
  w.write(title.length, 4);
  for (const ch of title) w.write(ch.charCodeAt(0) & 0xff, 8);

  // Build the instruction list first so we can write the count.
  const instructions: { id: number; fields: [number, number][] }[] = [];
  instructions.push({ id: 0b100, fields: [[nearestTempoIndex(song.bpm), 5]] });
  instructions.push({ id: 0b101, fields: [[volume & 0x0f, 4]] });
  instructions.push({ id: 0b011, fields: [[style & 0x03, 2]] });

  let currentScale = -1;
  for (const n of song.notes) {
    const scale = Math.min(3, Math.max(0, n.octave - 4));
    if (n.value !== 0 && scale !== currentScale) {
      instructions.push({ id: 0b010, fields: [[scale, 2]] });
      currentScale = scale;
    }
    instructions.push({
      id: 0b001,
      fields: [
        [n.value, 4],
        [durationCode(n.duration), 3],
        [n.dotted ? 1 : 0, 2],
      ],
    });
  }

  // pattern-header · pattern-id (A part) · loop count · instruction count
  w.write(0b000, 3);
  w.write(0b00, 2);
  w.write(loop & 0x0f, 4);
  w.write(Math.min(255, instructions.length), 8);
  for (const ins of instructions) {
    w.write(ins.id, 3);
    for (const [v, bits] of ins.fields) w.write(v, bits);
  }
  w.alignByte();

  const payload = w.toBytes();
  const out = new Uint8Array(payload.length + 2);
  out[0] = 0x02; // command-length: 2 command parts
  out.set(payload, 1);
  out[out.length - 1] = 0x00; // <command-end>
  return out;
}

export function rtttlToNokia(rtttl: string, opts?: EncodeOptions): Uint8Array {
  return encodeNokiaRingtone(parseRtttl(rtttl), opts);
}

/**
 * "Raw" ringtone format used by the 0x1F upload on the 7110 / 6210.
 *
 * This is NOT the Smart Messaging bitstream above. Sending an SM 2.0 stream
 * here is the reason a tune would store but only sound its first note: the
 * phone reads two bytes as a note, plays them, then hits bytes that make no
 * sense as note pairs and stops.
 *
 * The layout comes from gnokii `pnok_ringtone_to_raw`:
 *
 *   header  00 02 FC 0A 01
 *   notes   pairs of (tone, length-1), repeated while length > 1
 *           tone 0x40 means silence
 *           every sounded note is followed by 40 01, a one-unit gap
 *   vibra   0A 01 / 0A FE toggled roughly every 300 units
 *   tailer  0A 0A 0A FE 40 20 07 0B FF FF FF FF
 *
 * tone  = 12 * (octave - 4) + semitone + 114     (114 is the DCT3 base)
 * units = 1875000 * dur128 / bpm / 8000, i.e. 8 ms per unit
 *
 * The total length is rounded down to a multiple of four, as the phone
 * expects whole 4 byte groups.
 */
export function encodeNokiaRawRingtone(
  song: ParsedRtttl,
  opts: { dct4?: boolean } = {},
): Uint8Array {
  const base = opts.dct4 ? 90 : 114;
  const out: number[] = [0x00, 0x02, 0xfc, 0x0a, 0x01];

  let vibraTime = 0;
  let vibraOn = true;

  for (const n of song.notes) {
    // The handset buzzes in bursts; toggle it on the same cadence gnokii uses.
    if (vibraTime >= 300) {
      out.push(0x0a, vibraOn ? 0xfe : 0x01);
      vibraTime = 0;
      vibraOn = !vibraOn;
    }

    // duration as 128ths of a whole note, then converted to 8 ms units
    const dur128 = (128 / n.duration) * (n.dotted ? 1.5 : 1);
    let units = Math.floor((1875000 * dur128) / song.bpm / 8000);
    if (units < 2) units = 2; // anything shorter is inaudible
    vibraTime += units;

    let tone: number;
    if (n.value === 0) {
      tone = 0x40; // silence
      units += 1;
    } else {
      const octave = Math.min(7, Math.max(4, n.octave));
      tone = 12 * (octave - 4) + (n.value - 1) + base;
    }

    // Long notes are emitted as repeated pairs, since length is one byte.
    while (units > 1) {
      const len = units > 0xff ? 0xff : units - 1;
      out.push(tone, len);
      units -= len;
    }
    // A sounded note needs a short gap after it or notes run together.
    if (tone !== 0x40) out.push(0x40, 0x01);
  }

  out.push(0x0a, 0x0a, 0x0a, 0xfe, 0x40, 0x20, 0x07, 0x0b, 0xff, 0xff, 0xff, 0xff);

  return Uint8Array.from(out.slice(0, out.length & ~3));
}

export function rtttlToNokiaRaw(rtttl: string, opts?: { dct4?: boolean }): Uint8Array {
  return encodeNokiaRawRingtone(parseRtttl(rtttl), opts);
}

const SEMITONE_FROM_VALUE: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  7: 6,
  8: 7,
  9: 8,
  10: 9,
  11: 10,
  12: 11,
};

/** Frequency in Hz for browser preview playback (value 0 = pause). */
export function noteFrequency(note: RtttlNote): number {
  if (note.value === 0) return 0;
  const semitone = SEMITONE_FROM_VALUE[note.value];
  // C4 = 261.63 Hz
  const n = semitone + (note.octave - 4) * 12;
  return 261.63 * Math.pow(2, n / 12);
}

export function noteDurationMs(note: RtttlNote, bpm: number): number {
  const whole = (60000 / bpm) * 4;
  return (whole / note.duration) * (note.dotted ? 1.5 : 1);
}

export function songDurationMs(song: ParsedRtttl): number {
  return song.notes.reduce((acc, n) => acc + noteDurationMs(n, song.bpm), 0);
}
