"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emptyBits,
  fitBits,
  logoSizesForModel,
  pixelsToBits,
  toOtaBitmap,
  toRawBitmap,
  type ModelLogoSizes,
} from "@/lib/nokia/bitmap";
import {
  buildNgg,
  buildNlm,
  buildNol,
  isNokiaLogoContainer,
  parseLogoFile,
} from "@/lib/nokia/logofile";
import { toHex } from "@/lib/fbus/protocol";
import type { LogEntry, PhoneIdentity } from "@/lib/fbus/link";
import {
  GSM_NETWORKS,
  describeNetwork,
  formatNetworkCode,
  lookupNetwork,
  networkDigits,
} from "@/lib/nokia/networks";
import { chirpFailure, chirpSuccess } from "@/lib/ui/chirp";

export interface StoredLogo {
  source: "current-network" | "slot";
  slot?: number;
  available: boolean;
  width: number;
  height: number;
  bits: string;
  networkCode?: string;
  rawHex: string;
}

export interface ReadBackResult {
  entries: StoredLogo[];
  registeredNetwork?: string;
  trace: LogEntry[];
}

interface Props {
  connected: boolean;
  busy: string | null;
  identity: PhoneIdentity;
  onUpload: (
    kind: "operator" | "startup",
    bits: string,
    width: number,
    height: number,
    netcode: string,
  ) => Promise<{ ok: boolean; message: string; trace: LogEntry[] }>;
  onReadBack: () => Promise<ReadBackResult>;
  onReadStartup: () => Promise<{
    logo: { available: boolean; width: number; height: number; bits: string } | null;
    trace: LogEntry[];
  }>;
  onClear: (slot?: number | "all") => Promise<{ ok: boolean; message: string }>;
}

const digits = networkDigits;
const sameNet = (a?: string | null, b?: string | null) =>
  Boolean(a && b && digits(a) === digits(b));

/* ------------------------------------------------------------------ */
/* Pixel grid                                                          */
/* ------------------------------------------------------------------ */

function PixelGrid({
  bits,
  width,
  height,
  tool,
  onChange,
}: {
  bits: string;
  width: number;
  height: number;
  tool: "draw" | "erase";
  onChange: (b: string) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const painting = useRef<null | "1" | "0">(null);
  const scale = Math.max(3, Math.min(12, Math.floor(620 / width)));

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    ctx.fillStyle = "#9ecb2f";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#12301c";
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (bits[y * width + x] === "1") ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
    if (scale >= 5) {
      ctx.strokeStyle = "rgba(0,0,0,0.10)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= width; x++) {
        ctx.beginPath();
        ctx.moveTo(x * scale + 0.5, 0);
        ctx.lineTo(x * scale + 0.5, height * scale);
        ctx.stroke();
      }
      for (let y = 0; y <= height; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * scale + 0.5);
        ctx.lineTo(width * scale, y * scale + 0.5);
        ctx.stroke();
      }
    }
  }, [bits, width, height, scale]);

  const paint = useCallback(
    (ev: React.MouseEvent<HTMLCanvasElement>, value: "1" | "0") => {
      const cv = ref.current;
      if (!cv) return;
      const rect = cv.getBoundingClientRect();
      const x = Math.floor(((ev.clientX - rect.left) / rect.width) * width);
      const y = Math.floor(((ev.clientY - rect.top) / rect.height) * height);
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const idx = y * width + x;
      if (bits[idx] === value) return;
      onChange(bits.slice(0, idx) + value + bits.slice(idx + 1));
    },
    [bits, width, height, onChange],
  );

  return (
    <canvas
      ref={ref}
      width={width * scale}
      height={height * scale}
      className="w-full cursor-crosshair rounded border border-lime-400/30"
      style={{ imageRendering: "pixelated" }}
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={(e) => {
        painting.current = e.button === 2 || tool === "erase" ? "0" : "1";
        paint(e, painting.current);
      }}
      onMouseMove={(e) => {
        if (painting.current) paint(e, painting.current);
      }}
      onMouseUp={() => (painting.current = null)}
      onMouseLeave={() => (painting.current = null)}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Idle screen preview, sized to the detected handset                  */
/* ------------------------------------------------------------------ */

function PhonePreview({
  bits,
  width,
  height,
  sizes,
  operator,
}: {
  bits: string;
  width: number;
  height: number;
  sizes: ModelLogoSizes;
  operator: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const screenW = sizes.startup.width;
  const screenH = sizes.startup.height;
  const scale = 4;

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#9ecb2f";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#12301c";

    const px = (x: number, y: number) => ctx.fillRect(x * scale, y * scale, scale, scale);

    // signal bars top-left, battery top-right
    for (let b = 0; b < 5; b++) {
      const h = 2 + b * 2;
      for (let x = 0; x < 3; x++) for (let y = 0; y < h; y++) px(2 + b * 4 + x, 11 - y);
      }
    for (let b = 0; b < 5; b++) {
      const h = 2 + b * 2;
      for (let x = 0; x < 3; x++) for (let y = 0; y < h; y++) px(screenW - 4 - b * 4 - x, 11 - y);
    }

    // the operator logo sits under the indicators
    const top = 15;
    const left = Math.max(0, Math.floor((screenW - width) / 2));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (bits[y * width + x] === "1" && top + y < screenH) px(left + x, top + y);
      }
    }

    // operator name under the logo, drawn as a simple 3×5 block font
    ctx.font = `${7 * scale / 2}px monospace`;
    ctx.fillStyle = "#12301c";
    ctx.fillText(operator, 4 * scale, (top + height + 12) * scale);
  }, [bits, width, height, screenW, screenH, operator]);

  return (
    <div className="mx-auto w-full max-w-[280px] rounded-2xl border-2 border-lime-400/20 bg-neutral-900 p-3 shadow-inner">
      <div className="mb-2 text-center text-[10px] tracking-[0.3em] text-lime-200/40">NOKIA</div>
      {/*
        The canvas keeps its full pixel resolution for a sharp image, but is
        allowed to scale down with the column. Without w-full it renders at a
        fixed screenW*scale and spills over the neighbouring panel on narrow
        layouts.
      */}
      <canvas
        ref={ref}
        width={screenW * scale}
        height={screenH * scale}
        className="block h-auto w-full rounded"
        style={{ imageRendering: "pixelated" }}
      />
      <div className="mt-2 text-center text-[10px] text-lime-200/35">
        {screenW}×{screenH} idle screen
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function TraceView({ trace }: { trace: LogEntry[] }) {
  if (trace.length === 0)
    return (
      <p className="text-xs text-lime-200/35">
        No transfer yet. Upload or read back to capture the frames.
      </p>
    );
  const acks = trace.filter((t) => t.kind === "ack").length;
  const tx = trace.filter((t) => t.kind === "tx").length;
  const rx = trace.filter((t) => t.kind === "rx").length;
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-3 text-[11px]">
        <span className="text-sky-300">TX {tx}</span>
        <span className="text-lime-300">RX {rx}</span>
        <span className="text-emerald-300">ACK {acks}</span>
        <span className="text-amber-300/80">
          {trace.filter((t) => t.kind === "echo").length} echo
        </span>
        <span className="text-orange-300">{trace.filter((t) => t.kind === "warn").length} warn</span>
      </div>
      <div className="mono max-h-56 overflow-auto rounded bg-black/50 p-2 text-[10px] leading-relaxed">
        {trace.map((t) => (
          <div key={t.id} className="mb-0.5">
            <span
              className={
                t.kind === "rx"
                  ? "text-lime-300"
                  : t.kind === "tx"
                    ? "text-sky-300"
                    : t.kind === "ack"
                      ? "text-emerald-300"
                      : t.kind === "echo"
                        ? "text-amber-300/70"
                        : t.kind === "warn" || t.kind === "error"
                          ? "text-orange-300"
                          : "text-lime-200/50"
              }
            >
              [{t.kind.toUpperCase()}]
            </span>{" "}
            <span className="text-lime-100/80">{t.text}</span>
            {t.hex && <div className="break-all text-lime-200/30">{t.hex}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function OperatorLogoStudio(props: Props) {
  const sizes = useMemo(() => logoSizesForModel(props.identity.model), [props.identity.model]);
  const [kind, setKind] = useState<"operator" | "startup">("operator");
  const [width, setWidth] = useState(sizes.operator.width);
  const [height, setHeight] = useState(sizes.operator.height);
  const [bits, setBits] = useState(() => emptyBits(sizes.operator.width, sizes.operator.height));
  const [tool, setTool] = useState<"draw" | "erase">("draw");
  const [netcode, setNetcode] = useState("234 15");
  const [threshold, setThreshold] = useState(140);
  const [status, setStatus] = useState<string | null>(null);
  const [trace, setTrace] = useState<LogEntry[]>([]);
  const [entries, setEntries] = useState<StoredLogo[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [registered, setRegistered] = useState<string | undefined>();
  const [lastWritten, setLastWritten] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [sourceName, setSourceName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const entryKey = (e: StoredLogo) =>
    e.source === "slot" ? `slot-${e.slot}` : `net-${e.networkCode ?? "current"}`;
  const stored = entries.find((e) => entryKey(e) === selectedKey) ?? entries[0] ?? null;

  // follow the detected handset unless the user already drew something
  useEffect(() => {
    setWidth((w) => (w === sizes.operator.width ? w : sizes.operator.width));
    setHeight((h) => (h === sizes.operator.height ? h : sizes.operator.height));
    setBits((b) =>
      b.length === sizes.operator.width * sizes.operator.height
        ? b
        : fitBits(b, width, height, sizes.operator.width, sizes.operator.height),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes.operator.width, sizes.operator.height]);

  const disabled = !props.connected || working || Boolean(props.busy);

  async function importFile(file: File) {
    const buf = new Uint8Array(await file.arrayBuffer());
    setSourceName(file.name);

    if (isNokiaLogoContainer(file.name)) {
      const parsed = parseLogoFile(file.name, buf);
      const next = fitBits(parsed.bits, parsed.width, parsed.height, width, height);
      setBits(next);
      if (parsed.networkCode) setNetcode(parsed.networkCode);
      setStatus(
        `Loaded ${parsed.format} ${parsed.width}×${parsed.height}` +
          (parsed.networkCode ? ` for network ${parsed.networkCode}` : "") +
          (parsed.width !== width || parsed.height !== height ? ` — rescaled to ${width}×${height}` : ""),
      );
      return;
    }

    const bmp = await createImageBitmap(file);
    const cv = document.createElement("canvas");
    cv.width = width;
    cv.height = height;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    const ratio = Math.min(cv.width / bmp.width, cv.height / bmp.height);
    const w = bmp.width * ratio;
    const h = bmp.height * ratio;
    ctx.drawImage(bmp, (cv.width - w) / 2, (cv.height - h) / 2, w, h);
    const img = ctx.getImageData(0, 0, cv.width, cv.height);
    setBits(pixelsToBits(img.data, cv.width, cv.height, threshold, false));
    setStatus(`Converted ${file.name} to a ${width}×${height} operator bitmap`);
  }

  function download(name: string, data: Uint8Array, mime = "application/octet-stream") {
    const ab = new ArrayBuffer(data.byteLength);
    new Uint8Array(ab).set(data);
    const url = URL.createObjectURL(new Blob([ab], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function upload() {
    setWorking(true);
    setStatus(kind === "startup" ? "Uploading startup logo…" : "Uploading operator logo…");
    try {
      const res = await props.onUpload(kind, bits, width, height, netcode);
      setTrace(res.trace);
      setStatus(res.message);
      if (res.ok) {
        chirpSuccess();
        if (kind === "operator") {
          setLastWritten(netcode);
          // Read the same network straight back so the result is verified.
          await readBack(netcode, res.trace);
        }
      } else {
        chirpFailure();
      }
    } catch (err) {
      chirpFailure();
      setStatus((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  /** Pull one stored entry into the editor so it can be changed and rewritten. */
  function editEntry(e: StoredLogo) {
    if (!e.available) {
      setStatus(`${describeNetwork(e.networkCode)} has no stored bitmap to edit.`);
      return;
    }
    const w = sizes.operator.width;
    const h = sizes.operator.height;
    setKind("operator");
    setWidth(w);
    setHeight(h);
    setBits(fitBits(e.bits, e.width, e.height, w, h));
    if (e.networkCode) setNetcode(formatNetworkCode(e.networkCode));
    setSourceName(`stored ${describeNetwork(e.networkCode)}`);
    setStatus(`Loaded ${describeNetwork(e.networkCode)} into the editor. Change it, then upload.`);
  }

  /** Read the startup logo off the phone and load it into the editor. */
  async function readStartup() {
    setWorking(true);
    setStatus("Reading the startup logo…");
    try {
      const res = await props.onReadStartup();
      setTrace(res.trace);
      if (!res.logo) {
        setStatus("The phone did not return a startup logo.");
        return;
      }
      setKind("startup");
      setWidth(res.logo.width);
      setHeight(res.logo.height);
      setBits(res.logo.bits);
      setSourceName(`startup logo from the phone`);
      setStatus(
        res.logo.available
          ? `Startup logo loaded: ${res.logo.width}×${res.logo.height}. Edit it and upload to replace.`
          : `The startup logo slot is ${res.logo.width}×${res.logo.height} but empty.`,
      );
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  async function deleteEntry(e: StoredLogo) {
    const label = describeNetwork(e.networkCode);
    const target = e.source === "slot" && typeof e.slot === "number" ? e.slot : "all";
    const warning =
      target === "all"
        ? `Delete the operator logo for ${label}?\n\nThe phone does not expose which slot holds it, so this clears all five operator logo slots.`
        : `Delete the operator logo in slot ${target} (${label})?`;
    if (!window.confirm(warning)) return;

    setWorking(true);
    setStatus("Deleting…");
    try {
      const res = await props.onClear(target);
      setStatus(res.message);
      if (res.ok) {
        chirpSuccess();
        await readBack(e.networkCode ?? netcode);
      } else {
        chirpFailure();
      }
    } catch (err) {
      chirpFailure();
      setStatus((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  /** @param target network code to prefer when choosing which entry to show */
  async function readBack(target?: string, keepTrace?: LogEntry[]) {
    setWorking(true);
    setStatus(target ? `Reading network ${target} back…` : "Reading stored logos…");
    try {
      const res = await props.onReadBack();
      setTrace(keepTrace ? [...keepTrace, ...res.trace] : res.trace);
      setEntries(res.entries);
      setRegistered(res.registeredNetwork);

      const want = digits(target ?? lastWritten ?? netcode);
      const hit = res.entries.find((e) => digits(e.networkCode) === want);
      setSelectedKey(hit ? entryKey(hit) : res.entries[0] ? entryKey(res.entries[0]) : null);

      if (res.entries.length === 0) {
        setStatus("The phone did not answer the read-back request.");
      } else if (hit) {
        setStatus(
          hit.available
            ? `Network ${hit.networkCode}: ${hit.width}×${hit.height} logo stored.`
            : `Network ${hit.networkCode} has no logo stored.`,
        );
      } else {
        const got = res.entries.map((e) => e.networkCode ?? "?").join(", ");
        setStatus(
          `The phone returned ${got}, not ${target ?? want}. This handset only hands back the logo for the network it is registered to.`,
        );
      }
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  const ota = toOtaBitmap(bits, width, height);
  const raw = toRawBitmap(bits, width, height);
  const ink = bits.split("").filter((c) => c === "1").length;
  const match =
    stored?.available &&
    stored.width === width &&
    stored.height === height &&
    stored.bits === bits;

  return (
    <div className="space-y-4">
      {/* header */}
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
              OPERATOR LOGO STUDIO
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-lime-200/55">
              Drop in a PNG, JPG, BMP, <span className="mono">.nol</span>,{" "}
              <span className="mono">.ngg</span> or <span className="mono">.nlm</span>, tidy it up
              on the grid, then write it to the phone and read it straight back to confirm.
            </p>
          </div>
          <div className="space-y-1 text-right text-[11px]">
            <div className="rounded border border-lime-400/25 px-3 py-1.5">
              <div className="text-lime-200/45">detected handset</div>
              <div className="mono text-lime-100">
                {props.identity.model ?? "unknown"} · {sizes.phone}
              </div>
              <div className="mono text-lime-200/50">
                operator {sizes.operator.width}×{sizes.operator.height}
              </div>
            </div>
            <div
              className={`rounded border px-3 py-1.5 ${
                registered
                  ? "border-lime-400/40 bg-lime-400/10"
                  : "border-lime-400/15 text-lime-200/40"
              }`}
            >
              <div className="text-lime-200/45">registered network</div>
              <div className="mono text-lime-100">
                {registered ? describeNetwork(registered) : "read back to detect"}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        {/* editor */}
        <div className="panel min-w-0 space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              className="rounded bg-lime-400 px-3 py-1.5 font-semibold text-emerald-950"
              onClick={() => fileRef.current?.click()}
            >
              Upload image or .nol / .ngg
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".nol,.ngg,.nlm,.otb,.ota,image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = "";
              }}
            />
            <button
              className={`rounded border px-2 py-1 ${tool === "draw" ? "border-lime-300 bg-lime-400/20" : "border-lime-400/30"}`}
              onClick={() => setTool("draw")}
            >
              Pencil
            </button>
            <button
              className={`rounded border px-2 py-1 ${tool === "erase" ? "border-lime-300 bg-lime-400/20" : "border-lime-400/30"}`}
              onClick={() => setTool("erase")}
            >
              Eraser
            </button>
            <button
              className="rounded border border-lime-400/30 px-2 py-1"
              onClick={() => setBits(emptyBits(width, height))}
            >
              Clear
            </button>
            <button
              className="rounded border border-lime-400/30 px-2 py-1"
              onClick={() =>
                setBits(
                  bits
                    .split("")
                    .map((c) => (c === "1" ? "0" : "1"))
                    .join(""),
                )
              }
            >
              Invert
            </button>
            <label className="flex items-center gap-1 text-lime-200/60">
              threshold
              <input
                type="range"
                min={20}
                max={240}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="w-24"
              />
            </label>
          </div>

          <div
            className="rounded border border-dashed border-lime-400/30 bg-black/20 p-3"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void importFile(f);
            }}
          >
            <PixelGrid bits={bits} width={width} height={height} tool={tool} onChange={setBits} />
            <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px] text-lime-200/45">
              <span>
                {width}×{height} · {ink} lit pixels · {raw.length} byte bitmap
              </span>
              <span>{sourceName ?? "drag a file onto the grid"}</span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-lime-200/60">
              Network
              <select
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs"
                value={
                  GSM_NETWORKS.some((n) => sameNet(n.code, netcode))
                    ? formatNetworkCode(netcode)
                    : "custom"
                }
                onChange={(e) => {
                  if (e.target.value !== "custom") setNetcode(e.target.value);
                }}
              >
                <option value="custom">Custom…</option>
                {GSM_NETWORKS.map((n) => (
                  <option key={n.code} value={n.code}>
                    {n.code} · {n.name} ({n.country})
                  </option>
                ))}
              </select>
              <input
                value={netcode}
                onChange={(e) => setNetcode(e.target.value)}
                placeholder="234 15"
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs"
              />
              <span className="mt-1 block text-[10px] text-lime-200/45">
                {describeNetwork(netcode)}
                {registered && !sameNet(registered, netcode) && (
                  <span className="text-amber-300/80">
                    {" "}
                    · phone is on {formatNetworkCode(registered)}
                  </span>
                )}
              </span>
            </label>
            <label className="text-xs text-lime-200/60">
              Logo type
              <select
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs"
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as "operator" | "startup";
                  const target = k === "startup" ? sizes.startup : sizes.operator;
                  setBits(fitBits(bits, width, height, target.width, target.height));
                  setWidth(target.width);
                  setHeight(target.height);
                  setKind(k);
                }}
              >
                <option value="operator">
                  Operator · {sizes.operator.width}×{sizes.operator.height}
                </option>
                <option value="startup">
                  Startup · {sizes.startup.width}×{sizes.startup.height}
                </option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <button
                disabled={disabled}
                onClick={upload}
                className="rounded bg-lime-400 px-3 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
              >
                {working ? "Working…" : "Upload operator logo"}
              </button>
              <button
                disabled={disabled}
                onClick={() => (kind === "startup" ? void readStartup() : void readBack(netcode))}
                className="rounded border border-lime-400/40 px-3 py-2 text-sm text-lime-100 disabled:opacity-40"
              >
                Read back
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <button
              disabled={disabled}
              onClick={() => void readStartup()}
              className="rounded border border-lime-400/30 px-2 py-1 text-lime-100 disabled:opacity-40"
              title="Read the current startup logo off the phone and load it for editing"
            >
              Read startup logo
            </button>
            <button
              className="rounded border border-lime-400/25 px-2 py-1 text-lime-200/70"
              onClick={() => download("operator.nol", buildNol(bits, width, height, netcode))}
            >
              Export .nol
            </button>
            <button
              className="rounded border border-lime-400/25 px-2 py-1 text-lime-200/70"
              onClick={() => download("logo.ngg", buildNgg(bits, width, height))}
            >
              Export .ngg
            </button>
            <button
              className="rounded border border-lime-400/25 px-2 py-1 text-lime-200/70"
              onClick={() => download("logo.nlm", buildNlm(bits, width, height, "operator"))}
            >
              Export .nlm
            </button>
            <button
              className="rounded border border-lime-400/25 px-2 py-1 text-lime-200/70"
              onClick={() => download("logo.otb", ota)}
            >
              Export OTA
            </button>
            <button
              className="rounded border border-lime-400/25 px-2 py-1 text-lime-200/70"
              onClick={() => void navigator.clipboard.writeText(toHex(raw))}
            >
              Copy bitmap hex
            </button>
            <button
              disabled={disabled}
              onClick={async () => {
                if (!window.confirm("Clear all five operator logo slots on the phone?")) return;
                setWorking(true);
                try {
                  const r = await props.onClear("all");
                  setStatus(r.message);
                  if (r.ok) chirpSuccess();
                  else chirpFailure();
                } finally {
                  setWorking(false);
                }
              }}
              className="rounded border border-amber-400/40 px-2 py-1 text-amber-200 disabled:opacity-40"
            >
              Clear all logos
            </button>
          </div>

          {status && <p className="text-xs text-lime-200/80">{status}</p>}
        </div>

        {/* preview */}
        <div className="panel min-w-0 space-y-3 overflow-hidden p-4 text-center">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            LIVE PHONE PREVIEW
          </h3>
          <PhonePreview
            bits={bits}
            width={width}
            height={height}
            sizes={sizes}
            operator={netcode}
          />
        </div>
      </div>

      {/* comparison */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            STORED ENTRIES
          </h3>

          {entries.length > 0 && (
            <div className="mt-2 space-y-1">
              {entries.map((e) => {
                const k = entryKey(e);
                const isTarget = sameNet(e.networkCode, lastWritten);
                const isRegistered = sameNet(e.networkCode, registered);
                const net = lookupNetwork(e.networkCode);
                return (
                  <div
                    key={k}
                    className={`rounded border px-2 py-1.5 text-xs ${
                      k === selectedKey
                        ? "border-lime-300 bg-lime-400/15"
                        : "border-lime-400/15 hover:border-lime-400/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button onClick={() => setSelectedKey(k)} className="min-w-0 flex-1 text-left">
                        <div className="mono text-lime-100">
                          {formatNetworkCode(e.networkCode) || "unknown"}
                          {net && <span className="ml-2 text-lime-200/80">{net.name}</span>}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-2 text-[10px] text-lime-200/45">
                          <span>
                            {e.source === "slot" ? `slot ${e.slot}` : "current network"} ·{" "}
                            {e.available ? `${e.width}×${e.height}` : "empty"}
                          </span>
                          {net?.renamedTo && <span>later {net.renamedTo}</span>}
                          {isRegistered && <span className="text-lime-300">registered</span>}
                          {isTarget && <span className="text-lime-300">just written</span>}
                        </div>
                      </button>
                      <div className="flex shrink-0 gap-1">
                        <button
                          onClick={() => {
                            setSelectedKey(k);
                            void readBack(e.networkCode ?? undefined);
                          }}
                          disabled={disabled}
                          className="rounded border border-lime-400/30 px-1.5 py-0.5 text-[10px] text-lime-100 disabled:opacity-40"
                          title="Re-read this network from the phone"
                        >
                          Read
                        </button>
                        <button
                          onClick={() => editEntry(e)}
                          disabled={!e.available}
                          className="rounded border border-lime-400/30 px-1.5 py-0.5 text-[10px] text-lime-100 disabled:opacity-30"
                          title="Load into the editor"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => void deleteEntry(e)}
                          disabled={disabled}
                          className="rounded border border-red-400/40 px-1.5 py-0.5 text-[10px] text-red-200 disabled:opacity-40"
                          title="Clear this logo on the phone"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {registered && lastWritten && !sameNet(registered, lastWritten) && (
            <div className="mt-2 rounded border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
              You wrote the logo for <span className="mono">{lastWritten}</span>, but the phone is
              registered to <span className="mono">{registered}</span>. This handset only returns
              the logo for the network it is camped on, so {lastWritten} cannot be read back — and
              it will only appear on screen once the phone is on that network.
            </div>
          )}

          {!stored ? (
            <p className="mt-2 text-xs text-lime-200/40">
              Press <strong>Read back</strong> after an upload to compare what the phone actually kept.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              <div
                className={`rounded border px-3 py-1.5 text-xs ${
                  match
                    ? "border-lime-400/40 bg-lime-400/10 text-lime-200"
                    : "border-amber-400/40 bg-amber-400/10 text-amber-200"
                }`}
              >
                {match
                  ? "Stored bitmap matches what you uploaded, pixel for pixel."
                  : sameNet(stored.networkCode, lastWritten)
                    ? "Stored bitmap differs from the editor contents."
                    : `Showing ${stored.networkCode ?? "another network"}, which is not the one you just wrote.`}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 text-[11px] text-lime-200/45">In the editor</div>
                  <MiniBitmap bits={bits} width={width} height={height} />
                </div>
                <div>
                  <div className="mb-1 text-[11px] text-lime-200/45">On the phone</div>
                  {stored.available ? (
                    <MiniBitmap bits={stored.bits} width={stored.width} height={stored.height} />
                  ) : (
                    <div className="rounded border border-lime-400/20 p-3 text-xs text-lime-200/40">
                      none stored
                    </div>
                  )}
                </div>
              </div>
              <dl className="mono space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <dt className="text-lime-200/40">stored size</dt>
                  <dd className="text-lime-100">
                    {stored.available ? `${stored.width}×${stored.height}` : "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-lime-200/40">stored MCC / MNC</dt>
                  <dd className="text-lime-100">{describeNetwork(stored.networkCode)}</dd>
                </div>
              </dl>
              {stored.available && (
                <button
                  className="rounded border border-lime-400/30 px-2 py-1 text-xs text-lime-200/80"
                  onClick={() => {
                    setBits(fitBits(stored.bits, stored.width, stored.height, width, height));
                    if (stored.networkCode) setNetcode(stored.networkCode);
                    setStatus("Pulled the stored logo into the editor");
                  }}
                >
                  Load stored logo into editor
                </button>
              )}
            </div>
          )}
        </div>

        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            FBUS TRANSFER TRACE
          </h3>
          <p className="mt-1 mb-2 text-[11px] text-lime-200/45">
            Every frame for the last upload or read-back, with ACK accounting.
          </p>
          <TraceView trace={trace} />
        </div>
      </div>
    </div>
  );
}

function MiniBitmap({ bits, width, height }: { bits: string; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = Math.max(2, Math.floor(260 / Math.max(1, width)));
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    ctx.fillStyle = "#9ecb2f";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#12301c";
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (bits[y * width + x] === "1") ctx.fillRect(x * scale, y * scale, scale, scale);
  }, [bits, width, height, scale]);
  return (
    <canvas
      ref={ref}
      width={width * scale}
      height={height * scale}
      className="w-full rounded border border-lime-400/25"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
