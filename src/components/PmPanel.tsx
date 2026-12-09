"use client";

import { useState } from "react";
import type { PmRecord } from "@/lib/fbus/link";
import { SERVICE_COMMANDS } from "@/lib/nokia/service";

interface Props {
  connected: boolean;
  busy: string | null;
  records: PmRecord[];
  unlocked: boolean;
  onRead: (keys: string[]) => void;
  onUnlock: () => void;
}

const GROUPS: { key: string; label: string }[] = [
  { key: "identity", label: "Identity" },
  { key: "factory", label: "Factory data" },
  { key: "software", label: "Software" },
  { key: "hardware", label: "Hardware" },
  { key: "security", label: "Security / product profile" },
];

export function PmPanel({ connected, busy, records, unlocked, onRead, onUnlock }: Props) {
  const [selected, setSelected] = useState<string[]>(SERVICE_COMMANDS.map((c) => c.key));

  const toggle = (key: string) =>
    setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));

  const byKey = new Map(records.map((r) => [r.key, r]));

  function exportJson() {
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "nokia-pm-dump.json";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
          PERMANENT MEMORY / EEPROM READ
        </h2>
        <p className="mt-1 max-w-4xl text-xs leading-relaxed text-lime-200/55">
          DCT3 factory data lives behind the <span className="mono">0x40</span> security/service
          message family, block layout <span className="mono">00 01 &lt;cmd&gt; &lt;args&gt;</span>.
          Everything here is a <strong className="text-lime-200/80">read</strong>; nothing is
          written back. Most reads require extended commands to be enabled first with{" "}
          <span className="mono">0x40 / 00 01 64 01</span>, which this panel does automatically.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            disabled={!connected || Boolean(busy)}
            onClick={onUnlock}
            className="rounded border border-lime-400/40 px-3 py-1.5 text-sm text-lime-100 disabled:opacity-40"
          >
            Enable extended commands
          </button>
          <button
            disabled={!connected || Boolean(busy) || selected.length === 0}
            onClick={() => onRead(selected)}
            className="rounded bg-lime-400 px-4 py-1.5 text-sm font-semibold text-emerald-950 disabled:opacity-40"
          >
            {busy === "pm" ? "Reading…" : `Read ${selected.length} field(s)`}
          </button>
          <button
            disabled={records.length === 0}
            onClick={exportJson}
            className="rounded border border-lime-400/25 px-3 py-1.5 text-sm text-lime-200/70 disabled:opacity-30"
          >
            Export JSON
          </button>
          <span className={`text-xs ${unlocked ? "text-lime-300" : "text-amber-300/70"}`}>
            {unlocked ? "service mode unlocked" : "service mode not confirmed"}
          </span>
        </div>
      </div>

      {GROUPS.map((g) => {
        const cmds = SERVICE_COMMANDS.filter((c) => c.group === g.key);
        if (!cmds.length) return null;
        return (
          <div key={g.key} className="panel p-4">
            <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
              {g.label.toUpperCase()}
            </h3>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-widest text-lime-200/35">
                    <th className="py-1 pr-2">read</th>
                    <th className="py-1 pr-2">field</th>
                    <th className="py-1 pr-2">command</th>
                    <th className="py-1 pr-2">value</th>
                  </tr>
                </thead>
                <tbody>
                  {cmds.map((c) => {
                    const rec = byKey.get(c.key);
                    return (
                      <tr key={c.key} className="border-t border-lime-400/10 align-top">
                        <td className="py-1.5 pr-2">
                          <input
                            type="checkbox"
                            checked={selected.includes(c.key)}
                            onChange={() => toggle(c.key)}
                          />
                        </td>
                        <td className="py-1.5 pr-2 text-lime-100/85">
                          {c.label}
                          {c.note && (
                            <div className="text-[10px] text-lime-200/35">{c.note}</div>
                          )}
                        </td>
                        <td className="mono py-1.5 pr-2 whitespace-nowrap text-lime-200/50">
                          0x40 · 00 01{" "}
                          {c.cmd.map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ")}
                        </td>
                        <td className="mono py-1.5 pr-2">
                          {rec ? (
                            <span
                              className={
                                rec.ok
                                  ? "text-lime-200"
                                  : // An explicit "not supported" is a normal
                                    // answer from the handset, so it is muted
                                    // rather than flagged as a problem.
                                    "text-lime-200/40"
                              }
                            >
                              {rec.value}
                              {rec.ok && rec.rawHex && (
                                <div className="text-[10px] break-all text-lime-200/30">
                                  {rec.rawHex.slice(0, 120)}
                                </div>
                              )}
                            </span>
                          ) : (
                            <span className="text-lime-200/25">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
