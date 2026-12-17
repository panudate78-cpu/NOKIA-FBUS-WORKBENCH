"use client";

import type { LinkOptions, LinkStats, PhoneIdentity, WakeResult } from "@/lib/fbus/link";

interface Props {
  supported: boolean;
  connected: boolean;
  busy: string | null;
  options: LinkOptions;
  stats: LinkStats;
  identity: PhoneIdentity;
  wake: WakeResult | null;
  portLabel: string;
  onOptions: (patch: Partial<LinkOptions>) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onWake: () => void;
  onIdentify: () => void;
}

function Stat({ label, value, tone = "" }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-md border border-lime-400/15 bg-black/25 px-3 py-2">
      <div className="text-[10px] uppercase tracking-widest text-lime-200/45">{label}</div>
      <div className={`mono text-lg ${tone || "text-lime-200"}`}>{value}</div>
    </div>
  );
}

export function LinkPanel(props: Props) {
  const { options, stats, identity, wake } = props;
  const awake = Boolean(wake?.ok);

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
              DAU-9P SERIAL LINK
            </h2>
            <p className="text-xs text-lime-200/50">
              FBUS 2 · 115200 8N1 · DTR high / RTS low selects the FBUS pins on the phone&apos;s
              system connector.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                awake ? "bg-lime-400 shadow-[0_0_10px] shadow-lime-400" : props.connected ? "bg-amber-400" : "bg-red-500/70"
              }`}
            />
            <span className="text-xs text-lime-200/70">
              {awake ? "PHONE AWAKE" : props.connected ? "PORT OPEN" : "DISCONNECTED"}
            </span>
          </div>
        </div>

        {!props.supported && (
          <p className="mt-3 rounded-md border border-red-400/40 bg-red-500/10 p-3 text-xs text-red-200">
            This browser has no Web Serial API. Use Chrome, Edge or Opera on desktop over HTTPS or
            localhost — the serial port is opened directly from the page, the server never touches
            the cable.
          </p>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-lime-200/60">
            Baud rate
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.baudRate}
              disabled={props.connected}
              onChange={(e) => props.onOptions({ baudRate: Number(e.target.value) })}
            >
              <option value={115200}>115200 (FBUS)</option>
              <option value={9600}>9600 (MBUS-ish)</option>
              <option value={19200}>19200</option>
            </select>
          </label>
          <label className="text-xs text-lime-200/60">
            Wake-up 0x55 bytes
            <input
              type="number"
              min={16}
              max={255}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.wakeupBytes}
              onChange={(e) => props.onOptions({ wakeupBytes: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-lime-200/60">
            Wake settle (ms)
            <input
              type="number"
              min={0}
              max={2000}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.wakeupDelayMs}
              onChange={(e) => props.onOptions({ wakeupDelayMs: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-lime-200/60">
            Attempts
            <input
              type="number"
              min={1}
              max={8}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.attempts}
              onChange={(e) => props.onOptions({ attempts: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-lime-200/60">
            Preamble chunk (bytes)
            <input
              type="number"
              min={1}
              max={128}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.wakeupChunk}
              onChange={(e) => props.onOptions({ wakeupChunk: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-lime-200/60">
            Chunk gap (ms)
            <input
              type="number"
              min={0}
              max={50}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.wakeupChunkDelayMs}
              onChange={(e) => props.onOptions({ wakeupChunkDelayMs: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-lime-200/60">
            Sequence base
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.seqBase}
              onChange={(e) => props.onOptions({ seqBase: Number(e.target.value) })}
            >
              <option value={0x40}>0x40 (gnokii standard)</option>
              <option value={0x60}>0x60 (alternate captures)</option>
            </select>
          </label>
          <label className="text-xs text-lime-200/60">
            Phone family
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm text-lime-100"
              value={options.family}
              disabled={props.connected || Boolean(props.busy)}
              onChange={(e) =>
                props.onOptions({ family: e.target.value as LinkOptions["family"] })
              }
            >
              <option value="7110">7110 / 6210 / 6250 (DCT3)</option>
              <option value="dct3">5130 / other DCT3 61xx / 51xx / 33xx</option>
              <option value="6310i">6310i (DCT4, identification only)</option>
            </select>
          </label>
        </div>

        {options.family === "6310i" && (
          <p className="mt-3 rounded border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
            6310i support is experimental: version identification and an untested IMEI read are available.
            Logo, security, SMS and other operations are disabled until their DCT4 protocols are verified.
            Select the model before opening the port.
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-lime-200/70">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={options.dtr}
              onChange={(e) => props.onOptions({ dtr: e.target.checked })}
            />
            DTR high
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={options.rts}
              onChange={(e) => props.onOptions({ rts: e.target.checked })}
            />
            RTS high
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={options.rewakeOnTimeout}
              onChange={(e) => props.onOptions({ rewakeOnTimeout: e.target.checked })}
            />
            re-send preamble on timeout
          </label>
          <span className="text-lime-200/40">
            {options.dtr && !options.rts
              ? "✔ classic DAU-9P FBUS line state"
              : "⚠ non-standard line state — the phone may stay in MBUS/echo mode"}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {!props.connected ? (
            <button
              onClick={props.onConnect}
              disabled={!props.supported || Boolean(props.busy)}
              className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
            >
              {props.busy === "connect" ? "Opening…" : "Select port & open"}
            </button>
          ) : (
            <button
              onClick={props.onDisconnect}
              className="rounded border border-red-400/50 px-4 py-2 text-sm text-red-200"
            >
              Close port
            </button>
          )}
          <button
            onClick={props.onWake}
            disabled={!props.connected || Boolean(props.busy)}
            className="rounded border border-lime-400/50 px-4 py-2 text-sm text-lime-200 disabled:opacity-40"
          >
            {props.busy === "wake" ? "Waking…" : "Wake phone (0x55 preamble)"}
          </button>
          <button
            onClick={props.onIdentify}
            disabled={!props.connected || Boolean(props.busy)}
            className="rounded border border-lime-400/30 px-4 py-2 text-sm text-lime-200/80 disabled:opacity-40"
          >
            Re-read identity
          </button>
          {props.portLabel && (
            <span className="self-center text-xs text-lime-200/40">{props.portLabel}</span>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="TX bytes" value={stats.txBytes} />
        <Stat label="RX bytes" value={stats.rxBytes} />
        <Stat
          label="Phone frames"
          value={stats.phoneFrames}
          tone={stats.phoneFrames > 0 ? "text-lime-300" : "text-lime-200/40"}
        />
        <Stat
          label="Echo frames"
          value={stats.echoFrames}
          tone={stats.echoFrames > 0 ? "text-amber-300" : "text-lime-200/40"}
        />
        <Stat label="Stray bytes" value={stats.strayBytes} />
        <Stat
          label="Timeouts / retries"
          value={`${stats.timeouts} / ${stats.retries}`}
          tone={stats.timeouts ? "text-amber-300" : "text-lime-200/40"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">HANDSET</h3>
          <dl className="mono mt-3 space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-lime-200/45">Model</dt>
              <dd>{identity.model ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-lime-200/45">Firmware</dt>
              <dd>{identity.softwareVersion ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-lime-200/45">Firmware date</dt>
              <dd>{identity.softwareDate ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-lime-200/45">IMEI</dt>
              <dd>{identity.imei ?? "—"}</dd>
            </div>
          </dl>
          {identity.raw && identity.raw.length > 0 && (
            <pre className="mono mt-3 max-h-24 overflow-auto rounded bg-black/40 p-2 text-[11px] text-lime-200/60">
              {identity.raw.join("\n")}
            </pre>
          )}
        </div>

        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            ECHO vs REAL RX
          </h3>
          <p className="mt-2 text-xs leading-relaxed text-lime-200/60">
            Every frame we transmit is addressed <span className="mono">dest 0x00 / src 0x0C</span>.
            A cable that loops TX back into RX returns exactly those bytes — that is an echo and it
            is dropped, never counted as an answer. Only frames with{" "}
            <span className="mono">dest 0x0C / src 0x00</span> and a valid two-byte XOR checksum
            mark the phone as awake.
          </p>
          {wake && (
            <p
              className={`mt-3 rounded border p-3 text-xs ${
                wake.ok
                  ? "border-lime-400/40 bg-lime-400/10 text-lime-200"
                  : "border-amber-400/40 bg-amber-400/10 text-amber-200"
              }`}
            >
              {wake.ok ? "✔ " : "⚠ "}
              {wake.diagnosis} ({wake.attempts} attempt{wake.attempts === 1 ? "" : "s"})
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
