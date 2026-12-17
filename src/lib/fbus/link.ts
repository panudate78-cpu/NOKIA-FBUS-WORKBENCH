"use client";

import {
  DEV_PC,
  DEV_PHONE,
  FBUS_FRAME_ID,
  FbusFrame,
  FbusParser,
  MAX_CONTENT_LENGTH,
  MSG_ACK,
  SEQ_BASE,
  asciiZ,
  block,
  buildAck,
  buildFrame,
  decodeImeiBody,
  decodeVersionBody,
  describeFrame,
  digitRuns,
  parseVersionText,
  serviceBlock,
  toHex,
  type VersionInfo,
} from "./protocol";
import {
  encodeNetworkCode,
  encodeUcs2,
  fitBits,
  fromOperatorBitmap,
  fromVerticalBitmap,
  toOperatorBitmap,
  toRawBitmap,
  toVerticalBitmap,
} from "@/lib/nokia/bitmap";
import {
  decodeSimlock,
  type SimlockInfo,
} from "@/lib/nokia/service";
import {
  buildSaveSmsArgs,
  buildSendSmsArgs,
  decodeNumberField,
  decodeSmsBuffer,
  splitForConcat,
  type DecodedSms,
} from "@/lib/nokia/sms";
import {
  DISABLE_EXTENDED,
  ENABLE_EXTENDED,
  SERVICE_COMMANDS,
  type ServiceCommand,
} from "@/lib/nokia/service";
import {
  MEMORY_KINDS,
  memoryId,
  parseEntry7110,
  parseEntryDct3,
  parseMemoryStatus,
  reqMemoryStatus,
  reqReadEntry,
  type MemoryStatus,
  type PhoneFamily,
  type PhonebookEntry,
} from "@/lib/nokia/phonebook";
import { SerialPortLike, describePort, getSerial } from "./webserial";
import { parseNk6510Logo, type Nk6510Logo } from "@/lib/nokia/nk6510-logo";

export type LogKind = "tx" | "rx" | "echo" | "wake" | "info" | "warn" | "error" | "ack" | "ok";

export interface LogEntry {
  id: number;
  at: number;
  kind: LogKind;
  text: string;
  hex?: string;
  msgType?: number;
  seq?: number;
}

export interface LinkStats {
  txBytes: number;
  rxBytes: number;
  txFrames: number;
  phoneFrames: number;
  echoFrames: number;
  strayBytes: number;
  badChecksums: number;
  timeouts: number;
  retries: number;
}

export interface LinkOptions {
  baudRate: number;
  wakeupBytes: number;
  dtr: boolean;
  rts: boolean;
  wakeupDelayMs: number;
  attempts: number;
  ackTimeoutMs: number;
  replyTimeoutMs: number;
  /** pace the 0x55 burst in chunks so the phone UART can lock on */
  wakeupChunk: number;
  wakeupChunkDelayMs: number;
  /** re-send the 0x55 preamble before every request that times out */
  rewakeOnTimeout: boolean;
  family: PhoneFamily;
  /** first-block sequence base: 0x40 (gnokii) or 0x60 (seen in the wild) */
  seqBase: number;
}

export const DEFAULT_OPTIONS: LinkOptions = {
  baudRate: 115200,
  wakeupBytes: 128,
  dtr: true,
  rts: false,
  wakeupDelayMs: 120,
  attempts: 3,
  ackTimeoutMs: 700,
  replyTimeoutMs: 2500,
  wakeupChunk: 16,
  wakeupChunkDelayMs: 4,
  rewakeOnTimeout: true,
  family: "7110",
  seqBase: SEQ_BASE,
};

export interface PhoneIdentity {
  model?: string;
  softwareVersion?: string;
  softwareDate?: string;
  copyright?: string;
  imei?: string;
  raw?: string[];
  versionSource?: string;
  imeiSource?: string;
}

export interface StrategyResult {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface WakeResult {
  ok: boolean;
  echoOnly: boolean;
  attempts: number;
  identity: PhoneIdentity;
  diagnosis: string;
  strategies: StrategyResult[];
}

export interface PmRecord {
  key: string;
  label: string;
  group: string;
  value: string;
  rawHex: string;
  ok: boolean;
  /**
   * False when the handset explicitly declined the command (reply cmd 0xFF)
   * or stayed silent. That is a normal answer, not an error, so the UI shows
   * it in a muted style rather than as a failure.
   */
  supported?: boolean;
}

interface Waiter {
  match: (f: FbusFrame) => boolean;
  resolve: (f: FbusFrame) => void;
  timer: ReturnType<typeof setTimeout>;
  reject: (e: Error) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface OperatorLogoEntry {
  /** where the entry came from: the registered network, or a probed slot */
  source: "current-network" | "slot";
  slot?: number;
  /** "MCC MNC", e.g. "234 15" */
  networkCode?: string;
  available: boolean;
  width: number;
  height: number;
  bits: string;
  rawHex: string;
}

/** Compare network codes written in any of "23415" / "234 15" / "234-15". */
export function sameNetwork(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.replace(/\D/g, "") === b.replace(/\D/g, "");
}

/**
 * Operator logos come back as one continuous MSB-first stream with no
 * per-row padding, matching the packing used on the way in.
 */
function rowsToBits(data: Uint8Array, width: number, height: number): string {
  return fromOperatorBitmap(data, width, height);
}

/**
 * 0x0A reply 0x0071. Tagged blocks after a 6 byte header; block 0x01 holds the
 * operator details (network code in swapped nibbles), block 0x04 the logo.
 * Blocks advance by blockstart[1].
 */
function parseUsedNetworkReply(body: Uint8Array): {
  networkCode?: string;
  available: boolean;
  width: number;
  height: number;
  bits: string;
} {
  const blocks = body[4] ?? 0;
  let networkCode: string | undefined;
  let width = 0;
  let height = 0;
  let bits = "";
  let available = false;

  let p = 6;
  for (let i = 0; i < blocks && p + 1 < body.length; i++) {
    const id = body[p];
    const stride = body[p + 1] || 0;
    if (id === 0x01) {
      const b8 = body[p + 8] ?? 0;
      const b9 = body[p + 9] ?? 0;
      const b10 = body[p + 10] ?? 0;
      networkCode = `${b8 & 0x0f}${b8 >> 4}${b9 & 0x0f} ${b10 & 0x0f}${b10 >> 4}`;
    } else if (id === 0x04) {
      width = body[p + 2] ?? 0;
      height = body[p + 3] ?? 0;
      const size = body[p + 5] ?? 0;
      available = size > 0 && width > 0 && height > 0;
      if (available) bits = rowsToBits(body.subarray(p + 8, p + 8 + size), width, height);
    }
    if (stride <= 0) break;
    p += stride;
  }
  return { networkCode, available, width, height, bits };
}

/** DCT3 reply 0x0034: location, MCC1, MCC2, MNC, lenhi, lenlo, OTA bitmap. */
function parseDct3OplogoReply(body: Uint8Array): {
  networkCode: string;
  available: boolean;
  width: number;
  height: number;
  bits: string;
} | null {
  if (body.length < 12) return null;
  const mcc1 = body[5] ?? 0;
  const mcc2 = body[6] ?? 0;
  const mncB = body[7] ?? 0;
  const networkCode = `${mcc1 & 0x0f}${mcc1 >> 4}${mcc2 & 0x0f} ${mncB & 0x0f}${mncB >> 4}`;
  if (/[a-f]/i.test(networkCode.replace(/\s/g, ""))) return null;

  const ota = body.subarray(10);
  const width = ota[1] || 0;
  const height = ota[2] || 0;
  if (width === 0 || height === 0 || width > 128 || height > 128) {
    return { networkCode, available: false, width: 0, height: 0, bits: "" };
  }
  return {
    networkCode,
    available: true,
    width,
    height,
    bits: rowsToBits(ota.subarray(4), width, height),
  };
}

export interface RequestOptions {
  expectType?: number;
  /** 16 bit subcommand the reply must carry (body[2..3]) */
  expectSub?: number;
  /** single byte command the reply must carry (0x40 family, body[2]) */
  expectCmd?: number;
  /** custom matcher, wins over the above */
  match?: (f: FbusFrame) => boolean;
  timeoutMs?: number;
  retries?: number;
  expectAck?: boolean;
  /**
   * For commands where the phone only returns FBUS frame ACKs (e.g. 0x1F ringtone
   * or bitmap uploads on several firmware builds): once all block ACKs arrive,
   * consider the transfer a success even if no separate data reply frame is sent.
   */
  acceptAckOnly?: boolean;
  /**
   * Send every block back-to-back, then collect ACKs. Gnokii does this for
   * logo/ringtone writes; waiting for an ACK between blocks makes a 7110 drop
   * the rest of a multi-frame message.
   */
  burst?: boolean;
  label?: string;
  /** don't re-send the wake preamble even if the request times out */
  noRewake?: boolean;
}

/** FBUS link over Web Serial with strict echo rejection. */
export class FbusLink {
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private parser = new FbusParser();
  private waiters: Waiter[] = [];
  private recentTx: string[] = [];
  private seq = 0;
  private logId = 0;
  private readLoopDone: Promise<void> | null = null;
  /** partial multi-frame messages, keyed by message type */
  private assembly = new Map<number, number[]>();
  private extendedEnabled = false;
  /** whether the 0x10 class-enable frame has been accepted this session */
  private functionsEnabled = false;
  /** active captureTrace() listeners */
  private traceTaps = new Set<(e: LogEntry) => void>();
  /** the identify strategy that worked last time, tried first next time */
  private stickyVersionStrategy: string | null = null;
  private stickyImeiStrategy: string | null = null;
  private lastTxSignature = "";

  options: LinkOptions = { ...DEFAULT_OPTIONS };
  stats: LinkStats = {
    txBytes: 0,
    rxBytes: 0,
    txFrames: 0,
    phoneFrames: 0,
    echoFrames: 0,
    strayBytes: 0,
    badChecksums: 0,
    timeouts: 0,
    retries: 0,
  };
  identity: PhoneIdentity = {};
  portLabel = "";
  connected = false;

  onLog: (e: LogEntry) => void = () => {};
  onStats: (s: LinkStats) => void = () => {};

  private log(kind: LogKind, text: string, hex?: string, msgType?: number, seq?: number) {
    const entry: LogEntry = { id: ++this.logId, at: Date.now(), kind, text, hex, msgType, seq };
    for (const tap of this.traceTaps) tap(entry);
    this.onLog(entry);
  }

  private pushStats() {
    this.onStats({ ...this.stats });
  }

  isSupported() {
    return getSerial() !== null;
  }

  /* ---------------------------------------------------------------- */
  /* Port lifecycle                                                    */
  /* ---------------------------------------------------------------- */

  async selectPort(): Promise<void> {
    const serial = getSerial();
    if (!serial)
      throw new Error("Web Serial is unavailable. Use Chrome/Edge/Opera over HTTPS or localhost.");
    this.port = await serial.requestPort();
    this.portLabel = describePort(this.port);
    this.log("info", `Port selected: ${this.portLabel}`);
  }

  async open(options?: Partial<LinkOptions>): Promise<void> {
    this.options = { ...this.options, ...options };
    if (!this.port) await this.selectPort();
    if (!this.port) throw new Error("No serial port selected");

    await this.port.open({
      baudRate: this.options.baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      bufferSize: 8192,
      flowControl: "none",
    });

    try {
      await this.port.setSignals({
        dataTerminalReady: this.options.dtr,
        requestToSend: this.options.rts,
      });
    } catch {
      this.log("warn", "Driver refused setSignals(); DTR/RTS left at driver defaults.");
    }

    this.parser.reset();
    this.assembly.clear();
    this.extendedEnabled = false;
    this.connected = true;
    this.writer = this.port.writable?.getWriter() ?? null;
    if (!this.writer) throw new Error("Serial port is not writable");
    this.readLoopDone = this.readLoop();
    this.log(
      "info",
      `Port open @ ${this.options.baudRate} 8N1 · DTR=${this.options.dtr ? 1 : 0} RTS=${
        this.options.rts ? 1 : 0
      } · family ${this.options.family}`,
    );
  }

  async close(): Promise<void> {
    this.connected = false;
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(new Error("Link closed"));
    }
    this.waiters = [];
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    try {
      this.reader?.releaseLock();
    } catch {
      /* ignore */
    }
    try {
      await this.readLoopDone;
    } catch {
      /* ignore */
    }
    try {
      await this.writer?.close();
    } catch {
      /* ignore */
    }
    try {
      this.writer?.releaseLock();
    } catch {
      /* ignore */
    }
    this.writer = null;
    this.reader = null;
    try {
      await this.port?.close();
    } catch {
      /* ignore */
    }
    this.log("info", "Port closed");
  }

  /* ---------------------------------------------------------------- */
  /* Receive path                                                      */
  /* ---------------------------------------------------------------- */

  private async readLoop(): Promise<void> {
    if (!this.port?.readable) return;
    this.reader = this.port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;
        this.stats.rxBytes += value.length;
        const { frames, discarded } = this.parser.feed(value);
        if (discarded.length) {
          this.stats.strayBytes += discarded.length;
          const wake = discarded.filter((b) => b === 0x55).length;
          if (wake > 0) {
            this.log(
              "echo",
              `${wake} × 0x55 looped back on RX — the cable is echoing the wake-up burst, not the phone.`,
            );
          } else {
            this.log(
              "warn",
              `Dropped ${discarded.length} unsynced byte(s): ${toHex(
                Uint8Array.from(discarded.slice(0, 16)),
              )}`,
            );
          }
        }
        for (const f of frames) this.handleFrame(f);
        this.pushStats();
      }
    } catch (err) {
      if (this.connected) this.log("error", `Read loop stopped: ${(err as Error).message}`);
    }
  }

  private handleFrame(f: FbusFrame) {
    const hex = toHex(f.raw);
    const isOurs = this.recentTx.includes(hex);

    if (f.classification === "echo" || isOurs) {
      this.stats.echoFrames += 1;
      this.log(
        "echo",
        `ECHO ignored — ${describeFrame(f)}${
          isOurs ? " (byte-identical to our TX)" : " (dest 0x00/src 0x0C)"
        }`,
        hex,
        f.msgType,
        f.seq,
      );
      return;
    }

    if (f.classification === "foreign") {
      this.log(
        "warn",
        `Frame with unexpected addressing dest=0x${f.dest.toString(16)} src=0x${f.src.toString(16)}`,
        hex,
      );
      return;
    }

    if (!f.checksumOk) {
      this.stats.badChecksums += 1;
      this.log("warn", `Bad checksum on RX frame — ${describeFrame(f)}`, hex, f.msgType, f.seq);
      return;
    }

    this.stats.phoneFrames += 1;
    this.log(f.isAck ? "ack" : "rx", `RX ← phone · ${describeFrame(f)}`, hex, f.msgType, f.seq);

    if (f.isAck) {
      this.dispatch(f);
      return;
    }

    // The phone expects an ACK for every data frame or it stops talking.
    void this.sendAck(f);

    // Multi-frame message reassembly (FramesToGo counts down to 1).
    if (f.framesToGo > 1) {
      const acc = this.assembly.get(f.msgType) ?? [];
      acc.push(...Array.from(f.body));
      this.assembly.set(f.msgType, acc);
      this.log("info", `Buffered frame part (${f.framesToGo - 1} more to come)`);
      return;
    }

    const acc = this.assembly.get(f.msgType);
    let full = f;
    if (acc && acc.length) {
      this.assembly.delete(f.msgType);
      const merged = Uint8Array.from([...acc, ...Array.from(f.body)]);
      full = { ...f, body: merged, sub: merged.length >= 4 ? (merged[2] << 8) | merged[3] : -1 };
      this.log("info", `Reassembled ${merged.length} byte message from multiple frames`);
    }

    this.dispatch(full);
  }

  private dispatch(f: FbusFrame) {
    for (const w of [...this.waiters]) {
      if (w.match(f)) {
        clearTimeout(w.timer);
        this.waiters = this.waiters.filter((x) => x !== w);
        w.resolve(f);
      }
    }
  }

  private async sendAck(f: FbusFrame) {
    try {
      await this.writeRaw(buildAck(f.msgType, f.seq & 0x0f), "ack");
    } catch (err) {
      this.log("warn", `Could not ACK frame: ${(err as Error).message}`);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Transmit path                                                     */
  /* ---------------------------------------------------------------- */

  private async writeRaw(bytes: Uint8Array, kind: LogKind = "tx", label?: string) {
    if (!this.writer) throw new Error("Port is not open");
    const hex = toHex(bytes);
    if (bytes[0] === 0x1e || bytes[0] === 0x1c || bytes[0] === 0x1f) {
      this.recentTx.push(hex);
      if (this.recentTx.length > 16) this.recentTx.shift();
    }
    await this.writer.write(bytes);
    this.stats.txBytes += bytes.length;
    if (kind === "tx") this.stats.txFrames += 1;
    this.log(kind, label ?? (kind === "ack" ? "TX → ACK" : `TX → ${bytes.length} bytes`), hex);
    this.pushStats();
  }

  private waitFor(match: (f: FbusFrame) => boolean, timeoutMs: number, what: string) {
    return new Promise<FbusFrame | null>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        this.stats.timeouts += 1;
        resolve(null);
      }, timeoutMs);
      this.waiters.push({
        match,
        resolve: (f) => resolve(f),
        reject: () => resolve(null),
        timer,
      });
      void what;
    });
  }

  /**
   * The phone treats a repeated (msgType, payload, sequence) triple as a
   * retransmission and silently drops it — that is exactly why a second
   * identical 0xD1 gets ignored. Always move the sequence counter on, and
   * force an extra step whenever we are about to repeat ourselves.
   */
  private nextSeq(signature: string): number {
    if (signature && signature === this.lastTxSignature) {
      this.seq = (this.seq + 1) & 0x07;
      this.log(
        "info",
        `Repeat of an identical request detected — advancing sequence to 0x${(
          (this.options.seqBase ?? SEQ_BASE) | this.seq
        ).toString(16)} so the phone does not treat it as a retransmission.`,
      );
    }
    this.lastTxSignature = signature;
    const s = this.seq;
    this.seq = (this.seq + 1) & 0x07;
    return s;
  }

  /** Raw byte blast (manual console). */
  async sendRaw(bytes: Uint8Array, label?: string) {
    await this.writeRaw(bytes, "tx", label);
  }

  /** Paced 0x55 preamble — a single huge write is often too fast to lock on. */
  async sendWakeup(count?: number): Promise<void> {
    const total = count ?? this.options.wakeupBytes;
    const chunk = Math.max(1, this.options.wakeupChunk);
    try {
      await this.port?.setSignals({
        dataTerminalReady: this.options.dtr,
        requestToSend: this.options.rts,
      });
    } catch {
      /* driver may not support it */
    }
    let sent = 0;
    while (sent < total) {
      const n = Math.min(chunk, total - sent);
      await this.writeRaw(new Uint8Array(n).fill(0x55), "wake", `WAKE → ${n} × 0x55`);
      sent += n;
      if (sent < total && this.options.wakeupChunkDelayMs > 0)
        await sleep(this.options.wakeupChunkDelayMs);
    }
    await sleep(this.options.wakeupDelayMs);
  }

  /**
   * Send one message (splitting long payloads) and wait for the reply.
   * Retries with a fresh sequence number, optionally re-sending the preamble.
   */
  async request(
    msgType: number,
    payload: Uint8Array | number[],
    opts: RequestOptions = {},
  ): Promise<FbusFrame | null> {
    const data = Uint8Array.from(payload);
    const retries = opts.retries ?? 2;
    const timeout = opts.timeoutMs ?? this.options.replyTimeoutMs;
    const expectAck = opts.expectAck ?? true;

    const matcher =
      opts.match ??
      ((f: FbusFrame) => {
        if (f.isAck) return false;
        if (opts.expectType !== undefined && f.msgType !== opts.expectType) return false;
        if (opts.expectSub !== undefined && f.sub !== opts.expectSub) return false;
        if (opts.expectCmd !== undefined && f.cmd !== opts.expectCmd) return false;
        return opts.expectType !== undefined || opts.expectSub !== undefined || opts.expectCmd !== undefined;
      });

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        this.stats.retries += 1;
        if (this.options.rewakeOnTimeout && !opts.noRewake) {
          this.log("warn", `Retry ${attempt}/${retries} — re-sending the 0x55 preamble first.`);
          await this.sendWakeup(Math.min(255, this.options.wakeupBytes));
        } else {
          this.log("warn", `Retry ${attempt}/${retries}.`);
        }
      }

      const replyPromise =
        opts.expectType !== undefined || opts.expectSub !== undefined || opts.expectCmd !== undefined || opts.match
          ? this.waitFor(matcher, timeout, opts.label ?? "reply")
          : Promise.resolve(null);

      const blocks: Uint8Array[] = [];
      const n = Math.max(1, Math.ceil(data.length / MAX_CONTENT_LENGTH));
      for (let i = 0; i < n; i++)
        blocks.push(data.subarray(i * MAX_CONTENT_LENGTH, (i + 1) * MAX_CONTENT_LENGTH));

      let allAcksOk = true;
      const ackTimeout = blocks.length > 2 ? Math.max(1200, this.options.ackTimeoutMs) : this.options.ackTimeoutMs;
      const useBurst = Boolean(opts.burst) || blocks.length > 1;

      if (useBurst) {
        // Gnokii writes every frame, then collects ACKs. Pausing for an ACK
        // between blocks is what makes a 7110 abandon a logo/ringtone transfer.
        const sequences = blocks.map(() => this.nextSeq(""));
        const acknowledged = new Set<number>();
        const ackAll = expectAck
          ? this.waitFor(
              (f) => {
                const sequence = f.data[1] & 0x07;
                if (f.isAck && f.data.length >= 2 && f.data[0] === msgType && sequences.includes(sequence)) {
                  acknowledged.add(sequence);
                  return acknowledged.size >= blocks.length;
                }
                return false;
              },
              Math.max(4000, ackTimeout * blocks.length),
              "burst ACK",
            )
          : Promise.resolve(null);
        for (let i = 0; i < blocks.length; i++) {
          const seq = sequences[i];
          const base = i === 0 ? (this.options.seqBase ?? SEQ_BASE) : 0x00;
          const frame = buildFrame({
            msgType,
            payload: blocks[i],
            seq,
            seqBase: base,
            framesToGo: blocks.length - i,
            dest: DEV_PHONE,
            src: DEV_PC,
          });
          await this.writeRaw(
            frame,
            "tx",
            `TX → ${opts.label ?? `type 0x${msgType.toString(16).padStart(2, "0")}`} · block ${
              i + 1
            }/${blocks.length} · seq 0x${(base | seq).toString(16)} · burst`,
          );
        }
        const ack = await ackAll;
        if (expectAck && !ack) {
          allAcksOk = false;
          this.log(
            "warn",
            `Phone ACKed ${acknowledged.size}/${blocks.length} blocks of 0x${msgType.toString(16)} — transfer not confirmed.`,
          );
        }
      } else {
        for (let i = 0; i < blocks.length; i++) {
          const sig = `${msgType}:${toHex(blocks[i], "")}:${i}`;
          const seq = this.nextSeq(sig);
          const base = this.options.seqBase ?? SEQ_BASE;
          const frame = buildFrame({
            msgType,
            payload: blocks[i],
            seq,
            seqBase: base,
            framesToGo: blocks.length - i,
            dest: DEV_PHONE,
            src: DEV_PC,
          });
          const ackPromise = expectAck
            ? this.waitFor((f) => f.isAck && f.data[0] === msgType, ackTimeout, "ACK")
            : Promise.resolve(null);
          await this.writeRaw(
            frame,
            "tx",
            `TX → ${opts.label ?? `type 0x${msgType.toString(16).padStart(2, "0")}`} · block ${
              i + 1
            }/${blocks.length} · seq 0x${(base | seq).toString(16)}`,
          );
          const ack = await ackPromise;
          if (expectAck && !ack) {
            allAcksOk = false;
            this.log("warn", `No ACK for 0x${msgType.toString(16)} block ${i + 1}/${blocks.length}`);
          }
        }
      }

      // A same-type unsolicited frame must not override missing transport ACKs.
      // Do not automatically repeat a possibly partially applied write.
      if (opts.acceptAckOnly && expectAck && !allAcksOk) return null;

      // ACKs confirm receipt of frames only; callers must verify the operation separately.
      if (opts.acceptAckOnly && allAcksOk) {
        const reply = await Promise.race([
          replyPromise,
          sleep(1000).then(() => null),
        ]);
        if (reply) return reply;
        this.log("ok", `${opts.label ?? `0x${msgType.toString(16)}`} — all ${blocks.length} block(s) ACKed by phone.`);
        return {
          raw: new Uint8Array(),
          frameId: FBUS_FRAME_ID,
          dest: DEV_PC,
          src: DEV_PHONE,
          msgType,
          length: 0,
          body: new Uint8Array(),
          data: new Uint8Array(),
          framesToGo: 0,
          seq: 0,
          checksumOk: true,
          isAck: true,
          classification: "phone",
          sub: 0,
          cmd: 0,
        };
      }

      const reply = await replyPromise;
      if (reply) return reply;
      if (allAcksOk && opts.expectType === undefined && opts.expectSub === undefined && opts.expectCmd === undefined && !opts.match) {
        return {
          raw: new Uint8Array(),
          frameId: FBUS_FRAME_ID,
          dest: DEV_PC,
          src: DEV_PHONE,
          msgType,
          length: 0,
          body: new Uint8Array(),
          data: new Uint8Array(),
          framesToGo: 0,
          seq: 0,
          checksumOk: true,
          isAck: true,
          classification: "phone",
          sub: 0,
          cmd: 0,
        };
      }
      this.log("warn", `No reply to ${opts.label ?? `0x${msgType.toString(16)}`} within ${timeout} ms.`);
    }
    return null;
  }

  /** Backwards-compatible wrapper used by the manual console. */
  async sendMessage(
    msgType: number,
    payload: Uint8Array | number[],
    opts: { expectType?: number; expectAck?: boolean; replyTimeoutMs?: number } = {},
  ): Promise<{ ack?: FbusFrame; reply?: FbusFrame }> {
    const reply = await this.request(msgType, payload, {
      expectType: opts.expectType,
      expectAck: opts.expectAck,
      timeoutMs: opts.replyTimeoutMs,
      retries: 1,
    });
    return { reply: reply ?? undefined };
  }

  async sendCustom(msgType: number, payloadHex: string, expectType?: number) {
    const payload =
      payloadHex
        .replace(/0x/gi, "")
        .replace(/[^0-9a-fA-F]/g, "")
        .match(/.{1,2}/g)
        ?.map((h) => parseInt(h, 16)) ?? [];
    return this.sendMessage(msgType, payload, { expectType });
  }

  /* ---------------------------------------------------------------- */
  /* Identity — the reliability ladder                                 */
  /* ---------------------------------------------------------------- */

  /**
   * Version read strategies, best first.
   *
   * 0xD1 is the DCT3 *bootstrap* request. A 7110 / 6210 answers it once after
   * power-up and then ignores repeats — which is precisely the "second 0xD1 is
   * ignored" symptom. The 7110's own driver uses 0x1B/0x0003, which is
   * repeatable, so that is tried first and remembered.
   */
  private versionStrategies(): {
    key: string;
    label: string;
    run: () => Promise<VersionInfo | null>;
  }[] {
    return [
      {
        key: "1b_0003",
        label: "0x1B sub 0x0003 (7110/6210 native, repeatable)",
        run: async () => {
          const r = await this.request(0x1b, block(0x0003, [0x01, 0x32]), {
            expectType: 0x1b,
            expectSub: 0x0004,
            retries: 1,
            label: "0x1B get HW&SW version",
          });
          return r ? decodeVersionBody(r.body, 4, "0x1B/0x0004") : null;
        },
      },
      {
        key: "40_c801",
        label: "0x40 cmd 0xC8 0x01 (service 'info about phone')",
        run: async () => {
          await this.enableExtendedCommands();
          const r = await this.request(0x40, serviceBlock(0xc8, [0x01]), {
            expectType: 0x40,
            expectCmd: 0xc8,
            retries: 1,
            label: "0x40 phone info",
          });
          return r ? parseVersionText(asciiZ(r.body.subarray(5)), "0x40/0xC8 0x01") : null;
        },
      },
      {
        key: "d1_d2",
        label: "0xD1 → 0xD2 (DCT3 bootstrap, answers once per power-up)",
        run: async () => {
          const r = await this.request(0xd1, block(0x0003, [0x00]), {
            expectType: 0xd2,
            retries: 1,
            label: "0xD1 get HW&SW version",
          });
          return r ? decodeVersionBody(r.body, 4, "0xD2") : null;
        },
      },
      {
        key: "40_c810",
        label: "0x40 cmd 0xC8 0x10 (PPM version string)",
        run: async () => {
          await this.enableExtendedCommands();
          const r = await this.request(0x40, serviceBlock(0xc8, [0x10]), {
            expectType: 0x40,
            expectCmd: 0xc8,
            retries: 1,
            label: "0x40 PPM version",
          });
          return r ? parseVersionText(asciiZ(r.body.subarray(5)), "0x40/0xC8 0x10") : null;
        },
      },
    ];
  }

  private imeiStrategies(): { key: string; label: string; run: () => Promise<string | undefined> }[] {
    return [
      {
        key: "1b_0001",
        label: "0x1B sub 0x0001 (7110/6210 native, repeatable)",
        run: async () => {
          const r = await this.request(0x1b, block(0x0001), {
            expectType: 0x1b,
            expectSub: 0x0002,
            retries: 1,
            label: "0x1B get IMEI",
          });
          return r ? decodeImeiBody(r.body, 4) : undefined;
        },
      },
      {
        key: "40_66",
        label: "0x40 cmd 0x66 (service IMEI read)",
        run: async () => {
          await this.enableExtendedCommands();
          const r = await this.request(0x40, serviceBlock(0x66), {
            expectType: 0x40,
            expectCmd: 0x66,
            retries: 1,
            label: "0x40 get IMEI",
          });
          return r ? decodeImeiBody(r.body, 4) : undefined;
        },
      },
      {
        key: "40_cc01",
        label: "0x40 cmd 0xCC 0x01 (original factory IMEI)",
        run: async () => {
          await this.enableExtendedCommands();
          const r = await this.request(0x40, serviceBlock(0xcc, [0x01]), {
            expectType: 0x40,
            expectCmd: 0xcc,
            retries: 1,
            label: "0x40 original IMEI",
          });
          return r ? decodeImeiBody(r.body, 5) : undefined;
        },
      },
      {
        key: "dct3_1b_0041",
        label: "0x1B '00 41' (older DCT3 firmware variant)",
        run: async () => {
          const r = await this.request(0x1b, [0x00, 0x41], {
            expectType: 0x1b,
            retries: 1,
            label: "0x1B legacy IMEI",
          });
          return r ? decodeImeiBody(r.body, 2) : undefined;
        },
      },
    ];
  }

  /** Read the version, trying every known route until one answers. */
  async readVersion(force = false): Promise<{ info: VersionInfo | null; tried: StrategyResult[] }> {
    const tried: StrategyResult[] = [];
    if (!force && this.identity.softwareVersion && this.identity.model) {
      return { info: { ...this.identity, raw: this.identity.raw ?? [] }, tried };
    }
    // The 6310i has responded to this read-only version query in the field.
    // Do not probe 7110 security commands on a selected DCT4 handset.
    const all = this.versionStrategies().filter((s) => this.options.family !== "6310i" || s.key === "d1_d2");
    const ordered = this.stickyVersionStrategy
      ? [
          ...all.filter((s) => s.key === this.stickyVersionStrategy),
          ...all.filter((s) => s.key !== this.stickyVersionStrategy),
        ]
      : all;

    for (const s of ordered) {
      const t0 = performance.now();
      let info: VersionInfo | null = null;
      try {
        info = await s.run();
      } catch (err) {
        this.log("warn", `${s.label} threw: ${(err as Error).message}`);
      }
      const ms = Math.round(performance.now() - t0);
      const ok = Boolean(info && (info.softwareVersion || info.model));
      tried.push({
        key: s.key,
        label: s.label,
        ok,
        detail: ok
          ? `${info?.model ?? "?"} ${info?.softwareVersion ?? ""} ${info?.softwareDate ?? ""}`.trim()
          : "no usable answer",
        ms,
      });
      if (ok && info) {
        if (/^NPL-1$/i.test(info.model?.trim() ?? "")) {
          if (this.options.family !== "6310i") this.log("warn", "NPL-1 detected: switching to the restricted 6310i profile.");
          this.options.family = "6310i";
        }
        this.stickyVersionStrategy = s.key;
        this.identity = {
          ...this.identity,
          model: info.model ?? this.identity.model,
          softwareVersion: info.softwareVersion ?? this.identity.softwareVersion,
          softwareDate: info.softwareDate ?? this.identity.softwareDate,
          copyright: info.copyright ?? this.identity.copyright,
          raw: info.raw,
          versionSource: info.source,
        };
        this.log("ok", `Version via ${s.label}: ${tried[tried.length - 1].detail}`);
        return { info, tried };
      }
      this.log("warn", `${s.label} did not answer — falling through to the next route.`);
    }
    return { info: null, tried };
  }

  async readImei(force = false): Promise<{ imei?: string; tried: StrategyResult[] }> {
    if (this.options.family === "6310i") {
      if (!force && this.identity.imei) return { imei: this.identity.imei, tried: [] };
      const started = performance.now();
      // nk6510 identity request: 00 01 00 00 41, reply subtype 0001.
      // Validate the bounded ASCII payload; error replies are not IMEIs.
      const r = await this.request(0x1b, [0x00, 0x01, 0x00, 0x00, 0x41], {
        expectType: 0x1b, expectSub: 0x0001, retries: 0, label: "6310i read IMEI",
      });
      const length = r?.body[9] ?? 0;
      const raw = r && length > 0 && r.body.length >= 10 + length - 1
        ? asciiZ(r.body.subarray(10, Math.min(r.body.length, 10 + length))) : "";
      const imei = /^\d{14,15}$/.test(raw) ? raw : undefined;
      if (imei) {
        this.identity.imei = imei;
        this.identity.imeiSource = "6310i 0x1B/0x0001";
      }
      const tried: StrategyResult[] = [{
        key: "nk6510_imei", label: "6310i IMEI (0x1B)", ok: Boolean(imei),
        detail: imei ? "IMEI received" : "No valid IMEI reply; check *#06# on the phone.",
        ms: Math.round(performance.now() - started),
      }];
      return { imei, tried };
    }
    const tried: StrategyResult[] = [];
    if (!force && this.identity.imei) return { imei: this.identity.imei, tried };
    const all = this.imeiStrategies();
    const ordered = this.stickyImeiStrategy
      ? [
          ...all.filter((s) => s.key === this.stickyImeiStrategy),
          ...all.filter((s) => s.key !== this.stickyImeiStrategy),
        ]
      : all;

    for (const s of ordered) {
      const t0 = performance.now();
      let imei: string | undefined;
      try {
        imei = await s.run();
      } catch (err) {
        this.log("warn", `${s.label} threw: ${(err as Error).message}`);
      }
      const ms = Math.round(performance.now() - t0);
      tried.push({
        key: s.key,
        label: s.label,
        ok: Boolean(imei),
        detail: imei ?? "no usable answer",
        ms,
      });
      if (imei) {
        this.stickyImeiStrategy = s.key;
        this.identity.imei = imei;
        this.identity.imeiSource = s.label;
        this.log("ok", `IMEI via ${s.label}: ${imei}`);
        return { imei, tried };
      }
    }
    return { tried };
  }

  /* ---------------------------------------------------------------- */
  /* Wake-up                                                           */
  /* ---------------------------------------------------------------- */

  async wake(): Promise<WakeResult> {
    const startEcho = this.stats.echoFrames;
    let attempts = 0;
    let strategies: StrategyResult[] = [];

    for (let attempt = 1; attempt <= this.options.attempts; attempt++) {
      attempts = attempt;
      await this.sendWakeup();

      const { info, tried } = await this.readVersion(true);
      strategies = tried;

      if (info) {
        if (this.options.family === "6310i") {
          return {
            ok: true, echoOnly: false, attempts, identity: this.identity,
            diagnosis: "Phone identified. The 6310i profile permits identification and experimental read-only logo access; write and service operations are disabled.",
            strategies,
          };
        }
        await this.readImei(true);
        // The 7110 family will not originate SMS traffic until the message
        // classes are switched on, so do it as soon as the phone answers.
        await this.enableFunctionClasses();
        return {
          ok: true,
          echoOnly: false,
          attempts,
          identity: this.identity,
          diagnosis: `Phone answered with a genuine FBUS frame via ${info.source}. This route is repeatable and will be used first from now on.`,
          strategies,
        };
      }

      this.log("warn", `Attempt ${attempt}: no identify route answered. Lengthening the preamble.`);
      this.options.wakeupBytes = Math.min(255, Math.round(this.options.wakeupBytes * 1.5));
      await sleep(250);
    }

    const echoOnly = this.stats.echoFrames > startEcho && this.stats.phoneFrames === 0;
    const diagnosis = echoOnly
      ? "Only loopback seen: every byte received matched what we transmitted. The cable is echoing (MBUS/loopback wiring or wrong DTR/RTS). For a DAU-9P set DTR=1, RTS=0."
      : this.stats.rxBytes === 0
        ? "No bytes at all on RX. Check cable seating, the phone battery, and that nothing else holds the port."
        : "Bytes arrived but no identify route produced a valid answer. Try the Commands tab and probe 0x1B/0x0003 and 0x40/0xC8 0x01 manually.";
    this.log("error", `Wake-up failed. ${diagnosis}`);
    return { ok: false, echoOnly, attempts, identity: this.identity, diagnosis, strategies };
  }

  /* ---------------------------------------------------------------- */
  /* Service / permanent memory                                        */
  /* ---------------------------------------------------------------- */

  /** 0x40 / 00 01 64 01 — needed before most factory-data reads. */
  async enableExtendedCommands(force = false): Promise<boolean> {
    if (this.extendedEnabled && !force) return true;
    const r = await this.request(0x40, serviceBlock(ENABLE_EXTENDED[0], [ENABLE_EXTENDED[1]]), {
      expectType: 0x40,
      expectCmd: 0x64,
      retries: 1,
      timeoutMs: 1500,
      label: "0x40 enable extended commands",
    });
    // A 6310i can return 01 2E <cmd> F0 ... for an unsupported request.
    // Matching the echoed command byte alone is not confirmation.
    this.extendedEnabled = Boolean(r && !(r.body[1] === 0x2e && r.body[3] === 0xf0));
    if (this.extendedEnabled) this.log("info", "Extended-command reply received; service state is not independently verified.");
    else this.log("warn", "Phone did not confirm extended commands — factory reads may fail.");
    return this.extendedEnabled;
  }

  async disableExtendedCommands(): Promise<void> {
    await this.request(0x40, serviceBlock(DISABLE_EXTENDED[0], [DISABLE_EXTENDED[1]]), {
      expectType: 0x40,
      expectCmd: 0x64,
      retries: 0,
      timeoutMs: 1000,
      label: "0x40 disable extended commands",
    });
    this.extendedEnabled = false;
  }

  private formatServiceValue(c: ServiceCommand, body: Uint8Array): string {
    const value = body.subarray(Math.min(c.skip, body.length));
    switch (c.kind) {
      case "text":
        return asciiZ(value).trim() || toHex(value.subarray(0, 16));
      case "version": {
        const v = parseVersionText(asciiZ(value));
        return [v.softwareVersion, v.softwareDate, v.model].filter(Boolean).join(" · ") || asciiZ(value);
      }
      case "hex":
        return toHex(value.subarray(0, 16));
      case "pps":
        return Array.from(value.subarray(0, 4))
          .map((b) => b.toString(2).padStart(8, "0"))
          .join(" ");
      case "simlock": {
        const closed = [0, 1, 2, 3].filter((i) => (value[4] ?? 0) & (1 << i)).map((i) => i + 1);
        return closed.length ? `locks closed: ${closed.join(", ")}` : "all locks open";
      }
      default:
        return toHex(value);
    }
  }

  /** Read the whole permanent-memory / factory-data set over 0x40. */
  async readPermanentMemory(
    keys?: string[],
    onRecord?: (r: PmRecord) => void,
  ): Promise<PmRecord[]> {
    const wanted = keys?.length
      ? SERVICE_COMMANDS.filter((c) => keys.includes(c.key))
      : SERVICE_COMMANDS;
    if (wanted.some((c) => c.needsUnlock)) await this.enableExtendedCommands();

    const out: PmRecord[] = [];
    for (const c of wanted) {
      // A handset that does not implement a 0x40 sub-command answers with
      // cmd 0xFF rather than staying silent — the protocol notes list this
      // as "function of 0x40 msgtype not supported". Accept that reply as a
      // valid answer, otherwise it looks like a timeout and gets retried
      // pointlessly against a phone that has already told us no.
      const r = await this.request(0x40, serviceBlock(c.cmd[0], c.cmd.slice(1)), {
        expectType: 0x40,
        match: (f) =>
          f.msgType === 0x40 && !f.isAck && (f.cmd === c.cmd[0] || f.cmd === 0xff),
        retries: 1,
        timeoutMs: 2000,
        label: `PM ${c.label}`,
      });

      const unsupported = Boolean(r && r.cmd === 0xff);
      const rec: PmRecord = {
        key: c.key,
        label: c.label,
        group: c.group,
        value: unsupported
          ? "Not supported on this handset"
          : r
            ? this.formatServiceValue(c, r.body)
            : "No reply — not supported on this handset",
        rawHex: r ? toHex(r.body) : "",
        ok: Boolean(r) && !unsupported,
        supported: Boolean(r) && !unsupported,
      };
      out.push(rec);
      onRecord?.(rec);

      if (unsupported) {
        this.log("info", `PM ${c.label}: not supported on this handset (phone replied 0xFF).`);
      } else if (r) {
        this.log("ok", `PM ${c.label}: ${rec.value}`);
      } else {
        this.log("info", `PM ${c.label}: no reply — not supported on this handset.`);
      }
      await sleep(40);
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* Phonebook                                                         */
  /* ---------------------------------------------------------------- */

  async readMemoryStatus(memoryKey: string): Promise<MemoryStatus | null> {
    const family = this.options.family;
    const mem = memoryId(memoryKey, family);
    const r = await this.request(0x03, reqMemoryStatus(mem, family), {
      expectType: 0x03,
      expectSub: family === "7110" ? 0x0104 : undefined,
      match:
        family === "7110"
          ? undefined
          : (f) => f.msgType === 0x03 && !f.isAck,
      retries: 1,
      timeoutMs: 3000,
      label: `memory status ${memoryKey}`,
    });
    if (!r) return null;
    const st = parseMemoryStatus(r.body, family);
    if (st) this.log("ok", `${memoryKey}: ${st.used} used of ${st.max}`);
    return st;
  }

  async readPhonebookEntry(memoryKey: string, location: number): Promise<PhonebookEntry | null> {
    const family = this.options.family;
    const mem = memoryId(memoryKey, family);
    const r = await this.request(0x03, reqReadEntry(mem, location, family), {
      expectType: 0x03,
      expectSub: family === "7110" ? 0x0108 : undefined,
      match: family === "7110" ? undefined : (f) => f.msgType === 0x03 && !f.isAck,
      retries: 1,
      timeoutMs: 4000,
      label: `read ${memoryKey}[${location}]`,
    });
    if (!r) return null;
    const entry =
      family === "7110"
        ? parseEntry7110(r.body, memoryKey)
        : parseEntryDct3(r.body, memoryKey, location);
    entry.location = entry.location || location;
    if (!entry.empty)
      this.log("ok", `${memoryKey}[${location}] ${entry.name || "(no name)"} ${entry.number}`);
    return entry;
  }

  /** Walk a memory, stopping after a run of empty locations. */
  async readPhonebook(
    memoryKey: string,
    from: number,
    to: number,
    onEntry?: (e: PhonebookEntry) => void,
    stopAfterEmpty = 0,
  ): Promise<PhonebookEntry[]> {
    const out: PhonebookEntry[] = [];
    let emptyRun = 0;
    for (let loc = from; loc <= to; loc++) {
      const e = await this.readPhonebookEntry(memoryKey, loc);
      if (!e) {
        emptyRun++;
        if (stopAfterEmpty && emptyRun >= stopAfterEmpty) break;
        continue;
      }
      if (e.empty) {
        emptyRun++;
        if (stopAfterEmpty && emptyRun >= stopAfterEmpty) break;
      } else {
        emptyRun = 0;
        out.push(e);
        onEntry?.(e);
      }
      await sleep(30);
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* Ringtone & Logo Uploads                                           */
  /* ---------------------------------------------------------------- */

  /**
   * Upload an RTTTL-converted Nokia Smart Messaging ringtone to the phone.
   * Handles 7110 native slot (0x1F), service EEPROM (0x40/A0), and DCT3 profile (0x05/36).
   */
  async uploadRingtone(opts: {
    name: string;
    binary: Uint8Array;
    location?: number;
    method?: "7110" | "service" | "dct3";
  }): Promise<{ ok: boolean; message: string }> {
    const method = opts.method ?? (this.options.family === "7110" ? "7110" : "dct3");
    const name = opts.name.trim() || "Tune";

    if (!opts.binary || opts.binary.length === 0) {
      throw new Error("Ringtone binary is empty");
    }

    this.log("info", `Starting ringtone upload: "${name}" (${opts.binary.length} bytes, method: ${method})`);

    if (method === "7110") {
      // 7110 / 6210 native ringtone write via 0x1F
      // Location: 0x72 + user_slot (e.g. 0x75 on 7110; 0x89..0x8E on 6210)
      const is7110 =
        this.options.family === "7110" ||
        this.identity.model === "NSE-5" ||
        /7110/.test(this.identity.model ?? "");
      const loc = opts.location ?? (is7110 ? 0x75 : 0x8a);
      const nameUcs = encodeUcs2(name.slice(0, 15));
      const paddedName = new Uint8Array(30);
      paddedName.set(nameUcs.subarray(0, 30));

      // Gnokii FBUS_FRAME_HEADER is 00 01 00 — the same block the working
      // 0x1B identify uses. 00 01 01 is a different driver and this phone ignores it.
      const payload = new Uint8Array(6 + paddedName.length + opts.binary.length);
      payload[0] = 0x00;
      payload[1] = 0x01;
      payload[2] = 0x00;
      payload[3] = 0x1f;
      payload[4] = 0x00;
      payload[5] = loc & 0xff;
      payload.set(paddedName, 6);
      payload.set(opts.binary, 6 + paddedName.length);
      this.log("info", `Ringtone handshake 00 01 00 1F 00 ${loc.toString(16).padStart(2, "0")} (${payload.length} bytes)`);

      const res = await this.request(0x1f, payload, {
        expectAck: true,
        acceptAckOnly: true,
        burst: true,
        timeoutMs: 5000,
        retries: 1,
        label: `7110 ringtone "${name}" to slot 0x${loc.toString(16)}`,
      });

      if (!res) throw new Error("Phone did not acknowledge ringtone frames");

      // Brief pause then quick ping to confirm the phone is responsive
      await sleep(400);
      try {
        await this.request(0x17, [0x00, 0x01, 0x00, 0x02], { timeoutMs: 1500, retries: 0 });
      } catch {
        /* ignore ping */
      }

      this.log("ok", `Ringtone "${name}" uploaded successfully to 7110 slot 0x${loc.toString(16)}`);
      return { ok: true, message: `Ringtone "${name}" uploaded to slot 0x${loc.toString(16)}` };
    }

    if (method === "service") {
      // Service EEPROM write via 0x40 / 0xA0
      await this.enableExtendedCommands();
      const loc = (opts.location ?? 1) - 1; // 0..4
      const payload = new Uint8Array(5 + opts.binary.length);
      payload[0] = 0x00;
      payload[1] = 0x01;
      payload[2] = 0xa0;
      payload[3] = loc & 0x07;
      payload[4] = 0x00;
      payload.set(opts.binary, 5);

      const res = await this.request(0x40, payload, {
        expectType: 0x40,
        expectCmd: 0xa0,
        acceptAckOnly: true,
        timeoutMs: 4000,
        retries: 1,
        label: `Service ringtone to slot ${loc + 1}`,
      });

      if (!res) throw new Error("Phone did not confirm EEPROM ringtone write");
      this.log("ok", `Ringtone written to EEPROM user slot ${loc + 1}`);
      return { ok: true, message: `Ringtone written to EEPROM user slot ${loc + 1}` };
    }

    // DCT3 profile slot via 0x05 / 00 36
    const loc = (opts.location ?? 1) - 1;
    const payload = new Uint8Array(7 + opts.binary.length);
    payload[0] = 0x00;
    payload[1] = 0x01;
    payload[2] = 0x00;
    payload[3] = 0x36;
    payload[4] = loc & 0x0f;
    payload[5] = 0x00;
    payload[6] = 0x78;
    payload.set(opts.binary, 7);

    const res = await this.request(0x05, payload, {
      expectAck: true,
      acceptAckOnly: true,
      burst: true,
      timeoutMs: 5000,
      retries: 1,
      label: `DCT3 ringtone to slot ${loc + 1}`,
    });

    if (!res) throw new Error("Phone did not acknowledge DCT3 ringtone upload");
    this.log("ok", `DCT3 ringtone uploaded to slot ${loc + 1}`);
    return { ok: true, message: `DCT3 ringtone uploaded to slot ${loc + 1}` };
  }

  /**
   * Upload a startup logo to the phone.
   * 7110 uses vertical bitmap packing (96×65 = 864 bytes) over message type 0x7A.
   */
  async uploadStartupLogo(opts: {
    bits: string;
    width: number;
    height: number;
    method?: "7110" | "dct3";
  }): Promise<{ ok: boolean; message: string }> {
    const method = opts.method ?? (this.options.family === "7110" ? "7110" : "dct3");

    this.log("info", `Starting startup logo upload: ${opts.width}×${opts.height} (method: ${method})`);

    if (method === "7110") {
      const width = 96;
      const height =
        this.identity.model === "NSE-5" || this.options.family === "7110" ? 65 : opts.height || 65;
      const bits = fitBits(opts.bits, opts.width || width, opts.height || height, width, height);
      const vbitmap = toVerticalBitmap(bits, width, height);

      // Gnokii SetStartupBitmap: FBUS_FRAME_HEADER (00 01 00) then EC 15 …
      const header = [
        0x00, 0x01, 0x00,
        0xec, 0x15,
        0x00, 0x00, 0x00, 0x04,
        0xc0, 0x02, 0x00, height & 0xff,
        0xc0, 0x03, 0x00, width & 0xff,
        0xc0, 0x04, 0x03, 0x00,
      ];

      const payload = new Uint8Array(header.length + vbitmap.length);
      payload.set(header, 0);
      payload.set(vbitmap, header.length);

      this.log("info", `Startup-logo handshake 00 01 00 EC 15 (${payload.length} bytes, ${Math.ceil(payload.length / 120)} frames)`);
      const res = await this.request(0x7a, payload, {
        expectType: 0x7a,
        acceptAckOnly: true,
        burst: true,
        timeoutMs: 8000,
        retries: 1,
        label: `7110 startup logo (${width}×${height}, ${vbitmap.length}B)`,
      });

      if (!res) throw new Error("Phone did not acknowledge startup logo frames");
      this.log("ok", `Startup logo written successfully (${width}×${height})`);
      return { ok: true, message: `Startup logo (${width}×${height}) written to phone` };
    }

    // DCT3 84×48
    const width = opts.width || 84;
    const height = opts.height || 48;
    const bitmap = toRawBitmap(opts.bits, width, height);
    const header = [0x00, 0x01, 0x00, 0x18, 0x01, 0x01, 0x00, height & 0xff, width & 0xff, 0x01];
    const payload = new Uint8Array(header.length + bitmap.length);
    payload.set(header, 0);
    payload.set(bitmap, header.length);

    const res = await this.request(0x05, payload, {
      expectType: 0x05,
      acceptAckOnly: true,
      burst: true,
      timeoutMs: 8000,
      retries: 1,
      label: `DCT3 startup logo (${width}×${height})`,
    });

    if (!res) throw new Error("Phone did not acknowledge DCT3 startup logo frames");
    this.log("ok", `DCT3 startup logo written successfully (${width}×${height})`);
    return { ok: true, message: `DCT3 startup logo written to phone` };
  }

  /**
   * Upload an operator logo to the phone with the given MCC/MNC network code.
   * 7110 uses 78×21 (210 bytes) over 0x0A sub 0x01A3.
   */
  async uploadOperatorLogo(opts: {
    bits: string;
    width: number;
    height: number;
    networkCode: string;
    method?: "7110" | "dct3";
  }): Promise<{ ok: boolean; message: string }> {
    if (this.options.family === "6310i") {
      throw new Error("Operator logo uploads for the 6310i are not yet supported.");
    }
    const method = opts.method ?? (this.options.family === "7110" ? "7110" : "dct3");
    const netcode = encodeNetworkCode(opts.networkCode || "23415");

    this.log(
      "info",
      `Starting operator logo upload: ${opts.width}×${opts.height}, netcode ${opts.networkCode} (method: ${method})`,
    );

    if (method === "7110") {
      const width = 78;
      const height = 21;
      const bits = fitBits(opts.bits, opts.width || width, opts.height || height, width, height);
      // Continuous MSB-first stream, no per-row padding: (78*21+7)/8 = 205 bytes.
      // Row padding here is what sheared the image into a diagonal.
      const bitmap = toOperatorBitmap(bits, width, height);
      const bmpSize = bitmap.length;

      // Gnokii SetOperatorBitmap: 00 01 00 A3 01, logo enabled, MCC/MNC, bitmap.
      const header = [
        0x00, 0x01, 0x00,
        0xa3, 0x01,
        0x01,
        netcode[0], netcode[1], netcode[2],
        0x00, 0x04,
        (8 + bmpSize) & 0xff,
        width & 0xff,
        height & 0xff,
        0x00,
        bmpSize & 0xff,
        0x00, 0x00,
      ];

      const payload = new Uint8Array(header.length + bmpSize);
      payload.set(header, 0);
      payload.set(bitmap, header.length);

      this.log("info", `Operator-logo handshake 00 01 00 A3 01 (${payload.length} bytes) net ${opts.networkCode}`);
      const res = await this.request(0x0a, payload, {
        // Network-status broadcasts also use type 0x0A; they are not write replies.
        acceptAckOnly: true,
        burst: true,
        timeoutMs: 8000,
        retries: 1,
        label: `7110 operator logo (${width}×${height}, ${bmpSize}B)`,
      });

      if (!res) throw new Error("Not all operator logo frames were acknowledged; the result is unknown. Check the phone before retrying.");
      this.log("warn", `Operator logo frames acknowledged for ${opts.networkCode}; the write is not verified.`);
      return { ok: false, message: `Frames acknowledged for ${opts.networkCode}, but the logo write is not verified. Check the phone or read the logo back.` };
    }

    // DCT3 72×14 — same continuous packing; identical to row-padded at width 72.
    const width = opts.width || 72;
    const height = opts.height || 14;
    const bitmap = toOperatorBitmap(opts.bits, width, height);
    const bmpSize = bitmap.length;
    const totalSize = bmpSize + 4;

    const header = [
      0x00, 0x01, 0x00,
      0x30, 0x01,
      netcode[0], netcode[1], netcode[2],
      (totalSize >> 8) & 0xff,
      totalSize & 0xff,
    ];

    const payload = new Uint8Array(header.length + bmpSize);
    payload.set(header, 0);
    payload.set(bitmap, header.length);

    const res = await this.request(0x05, payload, {
      acceptAckOnly: true,
      burst: true,
      timeoutMs: 8000,
      retries: 1,
      label: `DCT3 operator logo (${width}×${height})`,
    });

    if (!res) throw new Error("Not all operator logo frames were acknowledged; the result is unknown. Check the phone before retrying.");
    this.log("warn", `DCT3 operator logo frames acknowledged for ${opts.networkCode}; the write is not verified.`);
    return { ok: false, message: `Frames acknowledged for ${opts.networkCode}, but the logo write is not verified. Check the phone or read the logo back.` };
  }

  /** Clear custom operator logo and restore default network operator text */
  /**
   * Delete a stored operator logo.
   *
   * 7110 / 6210: `0x0A 00 01 00 AF <slot>` clears one of the five slots.
   * Clearing everything means walking 0..4 and then sending the 0x01A3 frame
   * with the logo-enabled byte at 0, which is what commits the change — the
   * same order gammu's SetOperatorBitmap uses for its clear path.
   */
  async clearOperatorLogo(
    opts: { slot?: number | "all"; method?: "7110" | "dct3" } = {},
  ): Promise<{ ok: boolean; message: string }> {
    const is7110 = (opts.method ?? this.options.family) === "7110";
    const slot = opts.slot ?? "all";

    if (is7110) {
      const slots = slot === "all" ? [0, 1, 2, 3, 4] : [slot];
      let cleared = 0;
      for (const s of slots) {
        const r = await this.request(0x0a, [0x00, 0x01, 0x00, 0xaf, s & 0xff], {
          expectType: 0x0a,
          acceptAckOnly: true,
          timeoutMs: 3000,
          label: `clear operator logo slot ${s}`,
        });
        if (r) cleared += 1;
        await sleep(40);
      }

      if (slot === "all") {
        // commit: 0x01A3 with "logo enabled" = 0 and an empty network code
        const disable = [
          0x00, 0x01, 0x00, 0xa3, 0x01, 0x00, 0x00, 0xf0, 0x00, 0x00, 0x04, 0x08, 0x00, 0x00,
          0x00, 0x00, 0x00, 0x00,
        ];
        await this.request(0x0a, disable, {
          expectType: 0x0a,
          acceptAckOnly: true,
          timeoutMs: 3000,
          label: "commit operator logo clear",
        });
      }

      const ok = cleared > 0;
      const message = ok
        ? slot === "all"
          ? `Cleared ${cleared} of 5 operator logo slots`
          : `Cleared operator logo slot ${slot}`
        : "The phone did not acknowledge the clear request";
      this.log(ok ? "ok" : "warn", message);
      return { ok, message };
    }

    // DCT3: write an empty logo back to the slot
    const r = await this.request(
      0x05,
      [0x00, 0x01, 0x00, 0x30, typeof slot === "number" ? slot : 0x01, 0x00, 0x00, 0x00, 0x00, 0x04],
      {
        expectType: 0x05,
        acceptAckOnly: true,
        timeoutMs: 3000,
        label: "clear operator logo (DCT3)",
      },
    );
    const ok = Boolean(r);
    this.log(ok ? "ok" : "warn", ok ? "Operator logo cleared" : "Clear was not confirmed");
    return { ok, message: ok ? "Operator logo cleared" : "Clear was not confirmed" };
  }

  /* ---------------------------------------------------------------- */
  /* Network Unlock (SIM Lock / SP Lock)                              */
  /* ---------------------------------------------------------------- */

  /** Read SIM lock status: lock types, closed locks (1..4) and attempt counters */
  async readSimlockInfo(): Promise<SimlockInfo | null> {
    // Always re-assert, never trust the cached flag. The security family is
    // gated behind 0x40/0x64 0x01, and if the handset has reset since we last
    // enabled it the gate is shut again — in which case 0x8A is dropped with
    // no ACK at all, which looks identical to a dead link.
    const enabled = await this.enableExtendedCommands(true);
    if (!enabled) {
      this.log(
        "warn",
        "Extended commands were not confirmed, so the lock read will probably be ignored.",
      );
    }

    const r = await this.request(0x40, serviceBlock(0x8a, [0x00]), {
      expectType: 0x40,
      expectCmd: 0x8a,
      retries: 2,
      timeoutMs: 4000,
      label: "0x40 read SIM lock info",
    });
    if (!r) {
      this.log(
        "warn",
        "The phone never answered 0x40 / 0x8A. The frame was well formed, so either the " +
          "security family is still locked or this firmware does not implement the lock block.",
      );
      return null;
    }
    const info = decodeSimlock(r.body);
    const closedList = info.closed
      .map((c, i) => (c ? `Lock ${i + 1}` : null))
      .filter(Boolean)
      .join(", ");
    this.log(
      info.allOpen ? "ok" : "warn",
      `SIM lock info: ${info.allOpen ? "ALL 4 LOCKS OPEN (unlocked)" : `CLOSED: [${closedList}]`} · attempts [${info.counters.join(", ")}]`,
    );
    return info;
  }

  /**
   * One-click direct FBUS Network Unlock.
   * Opens all active locks directly via 0x40 security commands and resets attempt counters.
   */
  async unlockNetworkDirect(lockMask = 0x0f): Promise<{
    ok: boolean;
    before: SimlockInfo | null;
    after: SimlockInfo | null;
    steps: string[];
  }> {
    const steps: string[] = [];
    this.log("info", "Starting direct FBUS network unlock sequence...");

    // Step 1: Enable extended commands
    steps.push("Enabling extended security commands (0x40 / 00 01 64 01)...");
    const unlocked = await this.enableExtendedCommands(true);
    if (!unlocked) steps.push("Warning: extended commands not explicitly confirmed by phone.");

    // Step 2: Read baseline state
    steps.push("Querying baseline lock status (0x40 / 00 01 8A 00)...");
    const before = await this.readSimlockInfo();

    // Step 3: Send lock opening commands for requested locks (1, 2, 4, 8)
    const lockDefs = [
      { id: 1, bit: 0x01, name: "Lock 1 (Network / NCK)" },
      { id: 2, bit: 0x02, name: "Lock 2 (Network Subset / NSCK)" },
      { id: 4, bit: 0x04, name: "Lock 3 (Service Provider / SPCK)" },
      { id: 8, bit: 0x08, name: "Lock 4 (Corporate / CCK)" },
    ];

    for (const l of lockDefs) {
      if (lockMask & l.bit) {
        steps.push(`Opening ${l.name} (0x40 / 00 01 81 01 0${l.id.toString(16)}...)...`);
        await this.request(
          0x40,
          serviceBlock(0x81, [0x01, l.id, 0x10, 0x10, 0x10, 0x10, 0x10]),
          { expectType: 0x40, expectCmd: 0x81, acceptAckOnly: true, timeoutMs: 2000, label: `Open ${l.name}` },
        );
        await sleep(50);
      }
    }

    // Also send master simlock open: 0x40 / 00 01 02 03 1F 11 01 01 10 00
    steps.push("Executing master simlock open (0x40 / 00 01 02 03...)...");
    await this.request(
      0x40,
      serviceBlock(0x02, [0x03, 0x1f, 0x11, 0x01, 0x01, 0x10, 0x00]),
      { expectType: 0x40, expectCmd: 0x02, acceptAckOnly: true, timeoutMs: 2000, label: "Master simlock open" },
    );
    await sleep(50);

    // Step 4: Reset permanent attempt counters: 0x40 / 00 01 74 01 01 0E
    steps.push("Resetting permanent lock attempt counters (0x40 / 00 01 74 01 01 0E)...");
    await this.request(
      0x40,
      serviceBlock(0x74, [0x01, 0x01, 0x0e]),
      { expectType: 0x40, expectCmd: 0x74, acceptAckOnly: true, timeoutMs: 2000, label: "Reset lock counters" },
    );
    await sleep(200);

    // Step 5: Verify post-unlock state
    steps.push("Re-querying SIM lock status to verify...");
    const after = await this.readSimlockInfo();
    const ok = Boolean(after && after.allOpen);

    if (ok) {
      steps.push("SUCCESS: All 4 locks are open. Phone is network-unlocked!");
      this.log("ok", "DIRECT NETWORK UNLOCK SUCCESSFUL — ALL LOCKS OPEN!");
    } else {
      steps.push(
        after
          ? `Finished: ${after.closedCount} lock(s) still reporting closed.`
          : "Finished: could not verify lock state.",
      );
    }

    return { ok, before, after, steps };
  }

  /**
   * Record every monitor line produced while `fn` runs, so a panel can show
   * the exact TX / RX / ACK frames for one operation.
   */
  async captureTrace<T>(fn: () => Promise<T>): Promise<{ result: T; trace: LogEntry[] }> {
    const trace: LogEntry[] = [];
    const tap = (e: LogEntry) => trace.push(e);
    this.traceTaps.add(tap);
    try {
      const result = await fn();
      return { result, trace };
    } finally {
      this.traceTaps.delete(tap);
    }
  }

  /** Read-only NK6510 operator-logo query. Never falls back to DCT3 slot probes. */
  async read6310iOperatorLogo(): Promise<Nk6510Logo | null> {
    if (this.options.family !== "6310i" || this.identity.model?.trim().toUpperCase() !== "NPL-1") {
      throw new Error("Identify an NPL-1 with the 6310i profile before reading its logo.");
    }
    // gnokii NK6510 GetOperatorBitmap: 00 01 00 23 00 00 55 55 55.
    // Only subtype 0024 is a logo reply; 001e is an unsolicited network update.
    const reply = await this.request(0x0a, [0x00, 0x01, 0x00, 0x23, 0x00, 0x00, 0x55, 0x55, 0x55], {
      expectType: 0x0a,
      expectSub: 0x0024,
      timeoutMs: 4000,
      retries: 0,
      noRewake: true,
      label: "6310i read operator logo",
    });
    if (!reply) {
      this.log("warn", "The 6310i logo read received no matching reply. The logo state is unknown.");
      return null;
    }
    const logo = parseNk6510Logo(reply.body);
    this.log("info", logo.status === "empty"
      ? "The 6310i returned its empty-logo response."
      : `The 6310i returned a ${logo.width}×${logo.height} operator logo for ${logo.networkCode}.`);
    return logo;
  }

  /**
   * Enumerate the operator logos the phone will show us.
   *
   * Important limitation, and the reason a logo written for 234 15 reads back
   * as 234 10: on the 7110 / 6210 the only documented read is
   * 0x0A `00 01 00 70` ("get used network"), which returns the logo for the
   * network the handset is *currently registered to*. There is no documented
   * per-slot read in the 0x0A family — only `0x00AF x` with x = 0..4 to clear,
   * which is how we know five slots exist.
   *
   * The DCT3 frame 0x05 `00 01 00 33 <location>` does answer with
   * `0x0034, location, MCC1, MCC2, MNC, lenhi, lenlo, OTABitmap`, so where the
   * firmware still honours it we can enumerate real per-slot entries. We probe
   * it on both families; it is a read, so a phone that ignores it just times
   * out and we fall back to the current-network entry.
   */
  async readOperatorLogoEntries(options?: { method?: "7110" | "dct3"; probeSlots?: boolean }): Promise<{
    entries: OperatorLogoEntry[];
    registeredNetwork?: string;
  }> {
    if (this.options.family === "6310i") {
      throw new Error("Legacy logo probes are unavailable on the 6310i. Use the read-only 6310i logo screen.");
    }
    const is7110 = (options?.method ?? this.options.family) === "7110";
    const entries: OperatorLogoEntry[] = [];
    let registeredNetwork: string | undefined;

    if (is7110) {
      const r = await this.request(0x0a, [0x00, 0x01, 0x00, 0x70], {
        expectType: 0x0a,
        expectSub: 0x0071,
        retries: 1,
        timeoutMs: 4000,
        label: "read operator logo (0x0A / 0x0070, current network)",
      });
      if (r) {
        const parsed = parseUsedNetworkReply(r.body);
        registeredNetwork = parsed.networkCode;
        entries.push({
          source: "current-network",
          networkCode: parsed.networkCode,
          available: parsed.available,
          width: parsed.width,
          height: parsed.height,
          bits: parsed.bits,
          rawHex: toHex(r.body),
        });
        this.log(
          parsed.available ? "ok" : "warn",
          parsed.available
            ? `Current network ${parsed.networkCode ?? "?"} has a ${parsed.width}×${parsed.height} logo stored`
            : `Current network ${parsed.networkCode ?? "?"} has no operator logo stored`,
        );
      }
    }

    if (options?.probeSlots !== false) {
      for (let loc = 1; loc <= 5; loc++) {
        const r = await this.request(0x05, [0x00, 0x01, 0x00, 0x33, loc], {
          expectType: 0x05,
          retries: 0,
          timeoutMs: 1500,
          noRewake: true,
          match: (f) => f.msgType === 0x05 && !f.isAck,
          label: `probe operator logo slot ${loc} (0x05 / 0x0033)`,
        });
        if (!r) continue;
        // 0x0035 is "invalid location"
        if (r.sub === 0x0035) continue;

        const parsed = parseDct3OplogoReply(r.body);
        if (!parsed) continue;
        entries.push({
          source: "slot",
          slot: loc,
          networkCode: parsed.networkCode,
          available: parsed.available,
          width: parsed.width,
          height: parsed.height,
          bits: parsed.bits,
          rawHex: toHex(r.body),
        });
        this.log("ok", `Slot ${loc}: network ${parsed.networkCode}, ${parsed.width}×${parsed.height}`);
        await sleep(30);
      }
    }

    if (entries.length === 0) this.log("warn", "No operator-logo entries could be read.");
    return { entries, registeredNetwork };
  }

  /** Back-compat single read: the entry for the currently registered network. */
  async readOperatorLogo(method?: "7110" | "dct3") {
    const { entries } = await this.readOperatorLogoEntries({ method });
    return entries[0] ?? null;
  }

  /**
   * Read the startup logo back off the phone.
   *
   * 7110 / 6210: phone setting 0x15, read with `0x7A / .. EE 15`. The reply
   * 0x01ED carries `00 00 00 04 C0 02 00 <height> C0 03 00 <width> C0 04 03
   * 00` then the bitmap, with pixels packed vertically (column bands of 8).
   *
   * DCT3 keeps the startup logo in the profile block instead: 0x05 sub
   * 0x0016 returns the welcome note, where block id 1 is the startup logo
   * with a plain row-packed bitmap.
   */
  async readStartupLogo(method?: "7110" | "dct3"): Promise<{
    available: boolean;
    width: number;
    height: number;
    bits: string;
    rawHex: string;
  } | null> {
    const is7110 = (method ?? this.options.family) === "7110";

    if (is7110) {
      // gnokii and gammu disagree on the third header byte, so try both.
      for (const header of [
        [0x00, 0x01, 0x00],
        [0x00, 0x01, 0x01],
      ]) {
        const r = await this.request(0x7a, [...header, 0xee, 0x15], {
          expectType: 0x7a,
          retries: 0,
          timeoutMs: 4000,
          noRewake: true,
          match: (f) => f.msgType === 0x7a && !f.isAck,
          label: `read startup logo (0x7A / EE 15, header ${toHex(Uint8Array.from(header))})`,
        });
        if (!r) continue;

        const body = r.body;
        // locate the C0 02 00 <height> ... C0 03 00 <width> descriptor
        let height = 0;
        let width = 0;
        let bitmapAt = -1;
        for (let i = 0; i + 3 < body.length; i++) {
          if (body[i] === 0xc0 && body[i + 1] === 0x02 && body[i + 2] === 0x00) {
            height = body[i + 3];
          } else if (body[i] === 0xc0 && body[i + 1] === 0x03 && body[i + 2] === 0x00) {
            width = body[i + 3];
          } else if (body[i] === 0xc0 && body[i + 1] === 0x04 && body[i + 2] === 0x03) {
            bitmapAt = i + 4;
            break;
          }
        }

        if (width === 0 || height === 0 || bitmapAt < 0) {
          this.log("warn", `Startup logo reply did not contain a bitmap. Raw: ${toHex(body)}`);
          continue;
        }

        const expected = Math.ceil(height / 8) * width;
        const data = body.subarray(bitmapAt, bitmapAt + expected);
        const bits = fromVerticalBitmap(data, width, height);
        const lit = bits.split("").filter((c) => c === "1").length;

        this.log(
          "ok",
          `Startup logo read back: ${width}×${height}, ${lit} lit pixels (${data.length} bytes)`,
        );
        return { available: lit > 0, width, height, bits, rawHex: toHex(body) };
      }
      this.log("warn", "No startup logo reply from the phone.");
      return null;
    }

    // DCT3: welcome note block, id 1 = startup logo
    const r = await this.request(0x05, [0x00, 0x01, 0x00, 0x16], {
      expectType: 0x05,
      retries: 0,
      timeoutMs: 4000,
      noRewake: true,
      match: (f) => f.msgType === 0x05 && !f.isAck,
      label: "read startup logo (DCT3 0x05 / 0x0016)",
    });
    if (!r) return null;

    const body = r.body;
    // { 0x0017, no.of blocks, { id, ... } } — block id 1 is { y, x, bitmap }
    let p = 5;
    const blocks = body[4] ?? 0;
    for (let i = 0; i < blocks && p < body.length; i++) {
      const id = body[p];
      if (id === 0x01) {
        const height = body[p + 1] ?? 48;
        const width = body[p + 2] ?? 84;
        const size = Math.ceil(width / 8) * height;
        const data = body.subarray(p + 3, p + 3 + size);
        let bits = "";
        const rowBytes = Math.ceil(width / 8);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const byte = data[y * rowBytes + (x >> 3)] ?? 0;
            bits += (byte >> (7 - (x & 7))) & 1 ? "1" : "0";
          }
        }
        const lit = bits.split("").filter((c) => c === "1").length;
        this.log("ok", `Startup logo read back: ${width}×${height}, ${lit} lit pixels`);
        return { available: lit > 0, width, height, bits, rawHex: toHex(body) };
      }
      p += 1;
    }
    this.log("warn", "No startup logo block in the DCT3 welcome-note reply.");
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* SMS                                                               */
  /* ---------------------------------------------------------------- */

  /**
   * Tell the phone which message classes we want to use.
   *
   * This is the step the 7110 / 6210 driver performs at initialisation and
   * the one this app was missing. `N71_65_EnableFunctions` sends message type
   * 0x10 with the list of classes to switch on, and the 7110 driver asks for
   * `01 02 06 0A 14 17`:
   *
   *   0x01 call info   0x02 SMS      0x06 call divert
   *   0x0A network     0x14 folders  0x17 battery
   *
   * Until this is sent the handset will not originate traffic on those
   * classes. That is why logo writes always worked — they use 0x0A and 0x7A,
   * and 0x7A is not gated — while SMS silently did nothing: the send
   * confirmation on 0x02 arrives as an *unsolicited* frame, so with the class
   * disabled the phone simply never answers.
   *
   * It is fire-and-forget in gammu (a plain WriteMessage with no reply), so
   * a missing ACK here is not treated as a failure.
   */
  async enableFunctionClasses(classes = [0x01, 0x02, 0x06, 0x0a, 0x14, 0x17]): Promise<boolean> {
    const payload = block(0x0010, [classes.length, ...classes]);
    this.log(
      "info",
      `Enabling message classes ${classes
        .map((c) => `0x${c.toString(16).padStart(2, "0")}`)
        .join(" ")} (0x10 — required before SMS will work)`,
    );
    const r = await this.request(0x10, payload, {
      expectAck: true,
      acceptAckOnly: true,
      timeoutMs: 2500,
      retries: 1,
      label: "enable function classes",
    });
    this.functionsEnabled = Boolean(r);
    if (!this.functionsEnabled) {
      this.log(
        "warn",
        "The phone did not acknowledge the class-enable frame. SMS may not respond.",
      );
    }
    return this.functionsEnabled;
  }

  /** 0x02 / `00 01 00 33 64 <location>` — the service centre number. */
  async readSmsCentre(location = 1): Promise<string | null> {
    const r = await this.request(0x02, [0x00, 0x01, 0x00, 0x33, 0x64, location & 0xff], {
      expectType: 0x02,
      retries: 1,
      timeoutMs: 3000,
      label: "read SMS centre",
    });
    if (!r) return null;

    // Reply 0x0034:
    //   0..3   00 01 00 34
    //   4      priority      5  checksum     6  format/type
    //   7..8   validity      (one byte on some 6110 firmware, two on 7110)
    //   9..20  default recipient number (12 bytes)
    //   21..32 service centre number (12 bytes)
    //
    // The number field is { length, type, BCD... } where type is 0x81, 0x91
    // or 0xD0. Reading one byte late makes the type byte look like a length
    // of 145, which decodes to nonsense and then silently fails to send, so
    // the offset is verified before it is trusted.
    const body = r.body;
    const plausible = (at: number) => {
      const len = body[at];
      const type = body[at + 1];
      return len >= 2 && len <= 12 && (type === 0x81 || type === 0x91 || type === 0xd0);
    };

    let at = -1;
    if (plausible(21)) at = 21;
    else if (plausible(22)) at = 22; // firmware with a one-byte validity field
    else {
      // Last resort: find the second number-shaped field (the first is the
      // default recipient, the second is the centre).
      const hits: number[] = [];
      for (let i = 9; i + 1 < body.length; i++) if (plausible(i)) hits.push(i);
      if (hits.length >= 2) at = hits[1];
      else if (hits.length === 1) at = hits[0];
    }

    if (at < 0) {
      this.log("warn", `Could not locate the service centre in the reply. Raw: ${toHex(body)}`);
      return null;
    }

    const num = decodeNumberField(body.subarray(at, at + 12), "octets");
    if (!num) {
      this.log("warn", `Service centre field at offset ${at} was empty. Raw: ${toHex(body)}`);
      return null;
    }
    this.log("ok", `SMS centre: ${num} (field at offset ${at})`);
    return num;
  }

  /** Send a text message. 0x02 / 0x0001 with a GSM 03.40 SMS-SUBMIT TPDU. */
  /**
   * Hand one TPDU to the phone.
   *
   * This is deliberately fire-and-forget, because that is what the reference
   * implementation does: `DCT3_SendSMSMessage` calls `WriteMessage` and
   * returns, while commands that genuinely expect an answer use `GSM_WaitFor`
   * instead. The send confirmation (0x02 sub 0x0002, or 0x0003 on failure) is
   * registered as an *incoming* frame and delivered to a callback whenever
   * the network gets round to it — which can be many seconds later, and on
   * some firmware never at all.
   *
   * Treating a missing confirmation as failure was wrong: the message has
   * already gone to the network by then. Success here means the phone
   * accepted the frame; the network's verdict is reported separately if and
   * when it arrives.
   */
  private async sendOneSms(
    args: Uint8Array,
    label: string,
  ): Promise<{ ok: boolean; message: string }> {
    const payload = block(0x0001, [args]);

    // Print the decoded TPDU next to the raw bytes. Sending failures are
    // almost always a bad field rather than a bad frame, and this makes the
    // service centre and recipient visible in the monitor without a sniffer.
    const buf = args.subarray(2);
    this.log(
      "info",
      `TPDU · SMSC ${decodeNumberField(buf.subarray(0, 12), "octets") || "(empty)"}` +
        ` · to ${decodeNumberField(buf.subarray(17, 29), "digits") || "(empty)"}` +
        ` · first 0x${(buf[12] ?? 0).toString(16)} DCS 0x${(buf[15] ?? 0).toString(16)}` +
        ` UDL ${buf[16] ?? 0} VP 0x${(buf[29] ?? 0).toString(16)}`,
      toHex(payload),
    );

    // Both the block ACK and the network verdict are watched in the
    // background. Neither may gate the send, and in particular a missing ACK
    // must never be retried: if the phone did receive the frame and only the
    // ACK was lost, resending would put the message out twice and bill it
    // twice. gammu has the same shape — DCT3_SendSMSMessage hands the bytes
    // to WriteMessage and returns without waiting for anything.
    void this.watchSendAck(label);
    void this.watchSendVerdict(label);

    await this.request(0x02, payload, {
      expectAck: false,
      acceptAckOnly: true,
      burst: true,
      timeoutMs: 1500,
      retries: 0,
      label,
    });

    this.log("ok", `${label}: handed to the phone.`);
    return { ok: true, message: "Handed to the phone for sending" };
  }

  /** Observe the block ACK for a send, for the log only. Never retries. */
  private async watchSendAck(label: string): Promise<void> {
    try {
      const f = await this.waitFor((x) => x.isAck && x.data[0] === 0x02, 6000, "send ACK");
      if (f) {
        this.log("ack", `${label}: the phone acknowledged the frame.`);
      } else {
        this.log(
          "info",
          `${label}: no block ACK seen. The frame was well formed, so it has most likely still ` +
            "been taken. Not resending, because a duplicate would be billed twice.",
        );
      }
    } catch {
      /* diagnostics must never affect the send */
    }
  }

  /** GSM 04.11 causes, as the phone reports them on a failed send. */
  private static readonly SMS_CAUSES: Record<number, string> = {
    0x01: "unassigned number",
    0x08: "operator barred",
    0x0a: "call barred",
    0x15: "short message rejected",
    0x1c: "invalid number format",
    0x1f: "normal, unspecified",
    0x26: "network out of order",
    0x29: "temporary failure",
    0x2a: "congestion",
    0x45: "no SMS service centre",
    0x60: "invalid mandatory information",
  };

  /**
   * Listen once for an unsolicited 0x02 send verdict and report it to the
   * monitor. Never throws and never blocks the caller.
   */
  private async watchSendVerdict(label: string): Promise<void> {
    try {
      const f = await this.waitFor(
        (x) => x.msgType === 0x02 && !x.isAck && (x.sub === 0x0002 || x.sub === 0x0003),
        45000,
        "send verdict",
      );
      if (!f) {
        this.log(
          "info",
          `${label}: no network verdict came back. On this firmware that is normal — check the recipient actually received it.`,
        );
        return;
      }
      if (f.sub === 0x0002) {
        this.log("ok", `${label}: the network confirmed delivery to the service centre.`);
        this.onSendVerdict?.({ ok: true, message: "Network accepted the message" });
        return;
      }
      const err = f.body[6] ?? 0;
      const why = FbusLink.SMS_CAUSES[err] ?? `error 0x${err.toString(16)}`;
      this.log("error", `${label}: the network rejected it — ${why}`);
      this.onSendVerdict?.({ ok: false, message: `Network rejected the message — ${why}` });
    } catch {
      /* diagnostics must never break the link */
    }
  }

  /** Optional hook so the UI can show the late verdict when it arrives. */
  onSendVerdict?: (v: { ok: boolean; message: string }) => void;

  /**
   * Send a text message through the handset's own SIM.
   *
   * The phone relays it exactly as if it had been typed on the keypad: it
   * goes out on the SIM's number, through the SIM's service centre, and is
   * billed to that account. Text longer than one message is split into
   * concatenated parts with a UDH so the receiving handset reassembles them.
   */
  async sendSms(opts: {
    smsc: string;
    recipient: string;
    text: string;
    requestReport?: boolean;
    onProgress?: (sent: number, total: number) => void;
  }): Promise<{ ok: boolean; message: string; parts: number; sent: number }> {
    if (!opts.smsc) throw new Error("The service centre number is required to send");
    if (!opts.recipient) throw new Error("A recipient number is required");
    if (!opts.text) throw new Error("The message is empty");

    // A wrong service centre is the most common reason a message is accepted
    // by the phone and then never arrives, so check it looks like a number.
    const smscDigits = opts.smsc.replace(/\D/g, "");
    if (smscDigits.length < 6 || smscDigits.length > 15) {
      throw new Error(
        `"${opts.smsc}" does not look like a service centre number. Press "Read service centre" to take it from the SIM.`,
      );
    }
    if (opts.recipient.replace(/\D/g, "").length < 3) {
      throw new Error(`"${opts.recipient}" does not look like a phone number.`);
    }

    // The security/PM screens switch the phone into extended (service) mode
    // with 0x40 / 64 01. In that mode the handset stops servicing ordinary
    // network traffic, so a perfectly formed 0x02 frame is simply ignored —
    // no ACK, no reply. Leave service mode before sending anything.
    if (this.extendedEnabled) {
      this.log(
        "info",
        "Leaving extended (service) mode — the phone will not send messages while it is in it.",
      );
      await this.disableExtendedCommands();
      await sleep(200);
    }

    // Safety net: if the wake-up path did not run (or the handset reset),
    // the SMS class will still be off and the phone will ignore us.
    if (!this.functionsEnabled) await this.enableFunctionClasses();

    const parts = splitForConcat(opts.text);
    // One 8 bit reference ties the parts together on the receiving phone.
    const ref = Math.floor(Math.random() * 256);

    this.log(
      "info",
      `Sending to ${opts.recipient} via ${opts.smsc}` +
        (parts.length > 1 ? ` as ${parts.length} concatenated parts (ref ${ref})` : ""),
    );

    let sent = 0;
    for (let i = 0; i < parts.length; i++) {
      const args = buildSendSmsArgs({
        smsc: opts.smsc,
        recipient: opts.recipient,
        text: parts[i],
        requestReport: opts.requestReport,
        concat:
          parts.length > 1 ? { ref, total: parts.length, index: i + 1 } : undefined,
      });

      const label = parts.length > 1 ? `send SMS part ${i + 1}/${parts.length}` : "send SMS";
      const res = await this.sendOneSms(args, label);
      if (!res.ok) {
        return {
          ok: false,
          message:
            parts.length > 1
              ? `${res.message} on part ${i + 1} of ${parts.length}. ${sent} part(s) already went out.`
              : res.message,
          parts: parts.length,
          sent,
        };
      }
      sent += 1;
      opts.onProgress?.(sent, parts.length);
      // The network needs a moment between parts of a long message.
      if (i < parts.length - 1) await sleep(600);
    }

    return {
      ok: true,
      message:
        parts.length > 1
          ? `All ${parts.length} parts handed to the phone. Watch the monitor for the network verdict.`
          : "Handed to the phone. Watch the monitor for the network verdict.",
      parts: parts.length,
      sent,
    };
  }

  /**
   * Store a message in the phone without sending it.
   * 7110: 0x14 sub 0x0104. DCT3: 0x14 sub 0x0004.
   * Folder 0x10 is Outbox, 0x08 Inbox; status 0x07 is "stored, not sent".
   */
  async saveSmsToPhone(opts: {
    smsc: string;
    recipient: string;
    text: string;
    folder?: number;
    status?: number;
    method?: "7110" | "dct3";
  }): Promise<{ ok: boolean; message: string }> {
    const is7110 = (opts.method ?? this.options.family) === "7110";
    const args = buildSaveSmsArgs({
      smsc: opts.smsc,
      recipient: opts.recipient,
      text: opts.text,
      folder: opts.folder ?? 0x10,
      status: opts.status ?? 0x07,
    });

    const payload = is7110 ? block(0x0104, [args]) : block(0x0004, [args]);
    const r = await this.request(0x14, payload, {
      expectType: 0x14,
      burst: true,
      timeoutMs: 8000,
      retries: 0,
      match: (f) => f.msgType === 0x14 && !f.isAck,
      label: "save SMS to phone",
    });

    if (!r) return { ok: false, message: "The phone did not confirm the save" };
    // 0x0106 / 0x0006 are the failure replies
    const failed = r.sub === 0x0106 || r.sub === 0x0006;
    if (failed) {
      const code = r.body[4] ?? 0;
      const why =
        code === 0x02
          ? "all locations are full"
          : code === 0x03
            ? "invalid location"
            : `error 0x${code.toString(16)}`;
      this.log("warn", `Could not save to the phone: ${why}`);
      return { ok: false, message: `Could not save: ${why}` };
    }

    const loc = ((r.body[5] ?? 0) << 8) | (r.body[6] ?? 0);
    this.log("ok", `Message stored in the phone at location ${loc}`);
    return { ok: true, message: `Stored in the phone at location ${loc}` };
  }

  /**
   * Read one stored message.
   * 7110: 0x14 `00 01 00 07 <folder> <locH> <locL> 01 65 01`
   * DCT3: 0x14 `00 01 00 07 02 <location> 01 64`
   */
  async readSms(
    location: number,
    folder = 0x08,
    method?: "7110" | "dct3",
  ): Promise<{
    location: number;
    folder: number;
    status: number;
    decoded: DecodedSms;
    rawHex: string;
  } | null> {
    const is7110 = (method ?? this.options.family) === "7110";
    const payload = is7110
      ? [0x00, 0x01, 0x00, 0x07, folder & 0xff, (location >> 8) & 0xff, location & 0xff, 0x01, 0x65, 0x01]
      : [0x00, 0x01, 0x00, 0x07, 0x02, location & 0xff, 0x01, 0x64];

    const r = await this.request(0x14, payload, {
      expectType: 0x14,
      retries: 0,
      timeoutMs: 4000,
      match: (f) => f.msgType === 0x14 && !f.isAck,
      label: `read SMS ${location}`,
    });
    if (!r) return null;

    // 0x09 = read failed (empty / bad location)
    if (r.body[3] === 0x09) return null;

    const status = r.body[4] ?? 0;
    // The SMS buffer (SMSC field first) starts right after the folder header.
    const buf = r.body.subarray(9);
    const decoded = decodeSmsBuffer(buf);
    return { location, folder, status, decoded, rawHex: toHex(r.body) };
  }

  /** Walk a folder and return everything that decodes. */
  async readSmsRange(
    from: number,
    to: number,
    folder = 0x08,
    onMessage?: (m: {
      location: number;
      folder: number;
      status: number;
      decoded: DecodedSms;
      rawHex: string;
    }) => void,
  ) {
    const out: {
      location: number;
      folder: number;
      status: number;
      decoded: DecodedSms;
      rawHex: string;
    }[] = [];
    for (let loc = from; loc <= to; loc++) {
      const m = await this.readSms(loc, folder);
      if (m) {
        out.push(m);
        onMessage?.(m);
      }
      await sleep(40);
    }
    this.log("ok", `Read ${out.length} message(s) from folder 0x${folder.toString(16)}`);
    return out;
  }

  /** Delete a stored message. 0x14 / `00 01 00 0A <folder> <loc>`. */
  async deleteSms(location: number, folder = 0x08, method?: "7110" | "dct3"): Promise<boolean> {
    const is7110 = (method ?? this.options.family) === "7110";
    const payload = is7110
      ? [0x00, 0x01, 0x00, 0x0a, folder & 0xff, (location >> 8) & 0xff, location & 0xff]
      : [0x00, 0x01, 0x00, 0x0a, 0x02, location & 0xff];
    const r = await this.request(0x14, payload, {
      expectType: 0x14,
      acceptAckOnly: true,
      timeoutMs: 3000,
      label: `delete SMS ${location}`,
    });
    return Boolean(r);
  }

  /**
   * Read the phone security code (Noktool "Read security code").
   * FBUS 0x40 / 0x6E, code type 1. Only the handset's own code is returned.
   */
  /**
   * Read the phone security code.
   *
   * The two DCT3 families use completely different commands, which is the
   * usual cause of an `allowed=0` refusal:
   *
   *  - 6110 / 5110 / 3310: service command `0x40` / `00 01 6E 01`, replying
   *    `{ 0x6e, codetype, allowed, code }`. `allowed = 0` means "no".
   *  - 7110 / 6210 / 9210: this command does not exist. The code lives in
   *    phone setting `0x1C`, read with message type `0x7A` / `.. EE 1C`
   *    and returned by setting reply `0x01ED` as plain ASCII.
   *
   * Asking a 7110 the 6110 question gets a polite refusal rather than an
   * error, so we try the route that matches the handset first and fall back.
   * gammu and gnokii also disagree on the third header byte (`00 01 01` vs
   * `00 01 00`), so both are attempted.
   */
  async readSecurityCode(): Promise<string | null> {
    // Re-assert rather than trusting the cached flag: if the handset reset,
    // a stale "already enabled" is itself a cause of refusals.
    await this.enableExtendedCommands(true);

    const pickCode = (body: Uint8Array, from: number) =>
      digitRuns(body.subarray(from), 3)
        .filter((s) => s.length >= 4 && s.length <= 10)
        .sort((a, b) => b.length - a.length)[0] ?? null;

    type Probe = { key: string; label: string; run: () => Promise<string | null> };

    const settingProbe = (header: number[], label: string): Probe => ({
      key: label,
      label,
      run: async () => {
        const r = await this.request(0x7a, [...header, 0xee, 0x1c], {
          expectType: 0x7a,
          retries: 0,
          timeoutMs: 2500,
          noRewake: true,
          match: (f) => f.msgType === 0x7a && !f.isAck,
          label,
        });
        if (!r) return null;
        // reply 0x01ED: 00 01 .. ED 1C 00 <code ascii> 00 — code at offset 6
        return pickCode(r.body, 4);
      },
    });

    const serviceProbe: Probe = {
      key: "40_6e",
      label: "0x40 / 6E 01 (6110 family service read)",
      run: async () => {
        const r = await this.request(0x40, serviceBlock(0x6e, [0x01]), {
          expectType: 0x40,
          expectCmd: 0x6e,
          retries: 0,
          timeoutMs: 2500,
          noRewake: true,
          label: "0x40 read security code",
        });
        if (!r) return null;
        const allowed = r.body[4];
        const code = pickCode(r.body, 3);
        if (!code && allowed === 0x00) {
          this.log(
            "info",
            "0x40/0x6E answered allowed=0 — this command is 6110-family only, so a 7110 declines it. Trying the 0x7A phone-setting route.",
          );
        }
        return code;
      },
    };

    const is7110 =
      this.options.family === "7110" ||
      this.identity.model === "NSE-5" ||
      /7110|6210|6250|9210/.test(this.identity.model ?? "");

    const order: Probe[] = is7110
      ? [
          settingProbe([0x00, 0x01, 0x00], "0x7A / EE 1C (7110 setting, gnokii header)"),
          settingProbe([0x00, 0x01, 0x01], "0x7A / EE 1C (7110 setting, gammu header)"),
          serviceProbe,
        ]
      : [
          serviceProbe,
          settingProbe([0x00, 0x01, 0x00], "0x7A / EE 1C (7110 setting, gnokii header)"),
          settingProbe([0x00, 0x01, 0x01], "0x7A / EE 1C (7110 setting, gammu header)"),
        ];

    for (const probe of order) {
      let code: string | null = null;
      try {
        code = await probe.run();
      } catch (err) {
        this.log("warn", `${probe.label} threw: ${(err as Error).message}`);
      }
      if (code) {
        this.log("ok", `Security code: ${code}  (via ${probe.label})`);
        return code;
      }
      await sleep(40);
    }

    this.log(
      "warn",
      "No route returned a security code. On some firmware the code is only readable in local/test mode; the Commands tab can probe 0x7A / 00 01 00 EE 1C by hand.",
    );
    return null;
  }

  /** 0x08 / 0x0007 — whether the phone is waiting for PIN or the security code. */
  async readPinState(): Promise<string | null> {
    const r = await this.request(0x08, block(0x0007, [0x01]), {
      expectType: 0x08,
      retries: 0,
      timeoutMs: 2000,
      label: "PIN / security status",
    });
    if (!r) return null;
    const code = r.body[4] ?? r.body[3] ?? 0;
    const labels: Record<number, string> = {
      0x06: "Ready — no code waiting",
      0x0c: "Ready — no code waiting",
      0x08: "Waiting for PIN",
      0x02: "Waiting for security code",
      0x03: "Waiting for PIN2",
    };
    const label = labels[code] ?? `status byte 0x${code.toString(16).padStart(2, "0")}`;
    this.log("ok", `Security status: ${label}`);
    return label;
  }

  /**
   * Noktool netmonitor button. 0x40 / 0x7E.
   * field = field-test menus, developer = developer menus, off / reset to leave them.
   */
  async setNetmonitor(mode: "off" | "field" | "developer" | "reset"): Promise<boolean> {
    const field = { off: 0xf1, field: 0xf2, developer: 0xf3, reset: 0xf0 }[mode];
    await this.enableExtendedCommands();
    const r = await this.request(0x40, serviceBlock(0x7e, [field]), {
      expectType: 0x40,
      expectCmd: 0x7e,
      acceptAckOnly: true,
      timeoutMs: 2500,
      label: `netmonitor ${mode}`,
    });
    const ok = Boolean(r);
    this.log(ok ? "ok" : "warn", ok ? `Netmonitor set to ${mode}` : `Netmonitor ${mode} was not confirmed`);
    return ok;
  }

  /** Noktool reset. 0x08 = UI settings only. 0x38 also clears SCM and call counters. */
  async resetPhoneSettings(scope: "ui" | "ui-and-counters"): Promise<boolean> {
    await this.enableExtendedCommands();
    const value = scope === "ui" ? 0x08 : 0x38;
    const r = await this.request(0x40, serviceBlock(0x65, [value, 0x00]), {
      expectType: 0x40,
      expectCmd: 0x65,
      acceptAckOnly: true,
      timeoutMs: 4000,
      label: scope === "ui" ? "reset UI settings" : "reset UI and counters",
    });
    const ok = Boolean(r);
    this.log(ok ? "ok" : "warn", ok ? `Phone settings reset (${scope})` : "Settings reset was not confirmed");
    return ok;
  }

  /** Reset keypad attempt counters back to 0 so manual unlock code entry is allowed */
  async resetLockAttempts(): Promise<boolean> {
    await this.enableExtendedCommands();
    const r = await this.request(
      0x40,
      serviceBlock(0x74, [0x01, 0x01, 0x0e]),
      { expectType: 0x40, expectCmd: 0x74, acceptAckOnly: true, timeoutMs: 2000, label: "Reset attempt counters" },
    );
    const ok = Boolean(r);
    this.log(ok ? "ok" : "warn", `Reset attempt counters: ${ok ? "successful" : "no confirmation"}`);
    return ok;
  }

  /**
   * Simulate keypress sequence on phone via FBUS keypress frames.
   * Useful to auto-dial unlock codes (#pw+CODE+N#).
   */
  async sendKeySequence(sequence: string): Promise<boolean> {
    this.log("info", `Sending key sequence to phone: "${sequence}"`);

    for (const char of sequence) {
      let keycode = 0;
      if (char >= "0" && char <= "9") keycode = char.charCodeAt(0);
      else if (char === "*") keycode = 0x2a;
      else if (char === "#") keycode = 0x23;
      else if (char.toLowerCase() === "p") {
        // 'p' is 3 presses of '*'
        for (let j = 0; j < 3; j++) {
          await this.sendKey(0x2a);
          await sleep(150);
        }
        continue;
      } else if (char.toLowerCase() === "w") {
        // 'w' is 4 presses of '*'
        for (let j = 0; j < 4; j++) {
          await this.sendKey(0x2a);
          await sleep(150);
        }
        continue;
      } else if (char === "+") {
        // '+' is 2 presses of '*'
        for (let j = 0; j < 2; j++) {
          await this.sendKey(0x2a);
          await sleep(150);
        }
        continue;
      } else {
        continue;
      }

      await this.sendKey(keycode);
      await sleep(180);
    }

    this.log("ok", "Key sequence transmitted to phone.");
    return true;
  }

  private async sendKey(keycode: number): Promise<void> {
    // Press key: 0xD2 sub 0x46 / or 0x0C sub 0x01
    // N6110_FRAME_HEADER (00 01 00), 0x46, keycode, 0x01
    await this.request(
      0xd1,
      [0x00, 0x01, 0x00, 0x46, keycode & 0xff, 0x01],
      { acceptAckOnly: true, timeoutMs: 500, label: `Press key 0x${keycode.toString(16)}` },
    );
    await sleep(60);
    // Release key: 0x47
    await this.request(
      0xd1,
      [0x00, 0x01, 0x00, 0x47, keycode & 0xff, 0x01],
      { acceptAckOnly: true, timeoutMs: 500, label: `Release key 0x${keycode.toString(16)}` },
    );
  }

  get memoryKinds() {
    return MEMORY_KINDS;
  }

  get maxContentLength() {
    return MAX_CONTENT_LENGTH;
  }

  get ackType() {
    return MSG_ACK;
  }

  get serviceUnlocked() {
    return this.extendedEnabled;
  }
}
