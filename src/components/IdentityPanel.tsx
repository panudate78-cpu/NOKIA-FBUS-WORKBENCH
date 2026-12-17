"use client";

import type { PhoneIdentity, StrategyResult } from "@/lib/fbus/link";

interface Props {
  connected: boolean;
  busy: string | null;
  identity: PhoneIdentity;
  limited6310i: boolean;
  versionProbes: StrategyResult[];
  imeiProbes: StrategyResult[];
  onReadVersion: (force: boolean) => void;
  onReadImei: (force: boolean) => void;
  onProbeAll: () => void;
}

function ProbeTable({ title, rows }: { title: string; rows: StrategyResult[] }) {
  if (!rows.length) return null;
  return (
    <div className="mt-3">
      <h4 className="text-[10px] uppercase tracking-widest text-lime-200/45">{title}</h4>
      <table className="mt-1 w-full text-xs">
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-lime-400/10 last:border-0">
              <td className="py-1 pr-2 align-top">
                <span className={r.ok ? "text-lime-300" : "text-amber-300/70"}>
                  {r.ok ? "✔" : "✕"}
                </span>
              </td>
              <td className="py-1 pr-2 align-top text-lime-100/85">{r.label}</td>
              <td className="mono py-1 pr-2 align-top text-lime-200/55">{r.detail}</td>
              <td className="mono py-1 text-right align-top text-lime-200/35">{r.ms} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IdentityPanel(props: Props) {
  const { identity } = props;
  const have = Boolean(identity.softwareVersion || identity.model);

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
              PHONE IDENTITY
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-lime-200/55">
              {props.limited6310i
                ? "6310i identification is experimental. The IMEI read uses a 6310i-family request and has not yet been tested on this handset. Service and logo operations are disabled. A repeated version request may require a phone restart."
                : "The app tries known identification routes and records the replies. Some firmware may not answer repeated version requests until restarted."}
            </p>
          </div>
          <div
            className={`rounded border px-3 py-1.5 text-xs ${
              have
                ? "border-lime-400/40 bg-lime-400/10 text-lime-200"
                : "border-amber-400/30 text-amber-200/80"
            }`}
          >
            {have ? "IDENTIFIED" : "NOT IDENTIFIED"}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            disabled={!props.connected || Boolean(props.busy)}
            onClick={() => props.onReadVersion(true)}
            className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
          >
            {props.busy === "version" ? "Reading…" : "Read version"}
          </button>
          <button
            disabled={!props.connected || Boolean(props.busy)}
            onClick={() => props.onReadImei(true)}
            className="rounded border border-lime-400/50 px-4 py-2 text-sm text-lime-100 disabled:opacity-40"
          >
            {props.busy === "imei" ? "Reading…" : "Read IMEI"}
          </button>
          <button
            disabled={!props.connected || Boolean(props.busy) || props.limited6310i}
            onClick={props.onProbeAll}
            className="rounded border border-lime-400/30 px-4 py-2 text-sm text-lime-200/80 disabled:opacity-40"
          >
            {props.busy === "probe" ? "Probing…" : "Probe every identify route"}
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">HANDSET</h3>
          <dl className="mono mt-3 space-y-1 text-sm">
            {[
              ["Model", identity.model],
              ["Firmware", identity.softwareVersion],
              ["Firmware date", identity.softwareDate],
              ["IMEI", identity.imei],
              ["Copyright", identity.copyright],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-3">
                <dt className="text-lime-200/45">{k}</dt>
                <dd className={v ? "text-lime-100" : "text-lime-200/30"}>{v ?? "—"}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 space-y-1 text-[11px] text-lime-200/45">
            {identity.versionSource && <div>version route: {identity.versionSource}</div>}
            {identity.imeiSource && <div>IMEI route: {identity.imeiSource}</div>}
          </div>
          {identity.raw && identity.raw.length > 0 && (
            <pre className="mono mt-3 max-h-28 overflow-auto rounded bg-black/40 p-2 text-[11px] text-lime-200/60">
              {identity.raw.join("\n")}
            </pre>
          )}
        </div>

        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            IDENTIFY ROUTES
          </h3>
          <p className="mt-1 text-xs text-lime-200/50">
            Tried best-first. A tick means the handset produced a real RX frame with a matching
            sub-command — never an echo.
          </p>
          <ProbeTable title="Version" rows={props.versionProbes} />
          <ProbeTable title="IMEI" rows={props.imeiProbes} />
          {props.versionProbes.length === 0 && props.imeiProbes.length === 0 && (
            <p className="mt-3 text-xs text-lime-200/35">No probes run yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
