"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LogEntry, LogKind } from "@/lib/fbus/link";

const KIND_STYLE: Record<LogKind, { label: string; cls: string }> = {
  tx: { label: "TX", cls: "text-sky-300 border-sky-400/40" },
  rx: { label: "RX", cls: "text-lime-300 border-lime-400/50" },
  ok: { label: "OK", cls: "text-lime-200 border-lime-300/60" },
  ack: { label: "ACK", cls: "text-emerald-300 border-emerald-400/40" },
  echo: { label: "ECHO", cls: "text-amber-300/80 border-amber-400/30" },
  wake: { label: "WAKE", cls: "text-fuchsia-300 border-fuchsia-400/40" },
  info: { label: "INFO", cls: "text-slate-300 border-slate-400/30" },
  warn: { label: "WARN", cls: "text-orange-300 border-orange-400/40" },
  error: { label: "ERR", cls: "text-red-300 border-red-400/50" },
};

function formatLog(entries: LogEntry[]): string {
  return entries
    .map((e) => {
      const t = new Date(e.at).toISOString();
      const head = `[${t}] ${e.kind.toUpperCase()} ${e.text}`;
      return e.hex ? `${head}\n  ${e.hex}` : head;
    })
    .join("\n");
}

export function LogView({ entries }: { entries: LogEntry[] }) {
  const [hideEcho, setHideEcho] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(
    () => (hideEcho ? entries.filter((e) => e.kind !== "echo") : entries),
    [entries, hideEcho],
  );

  useEffect(() => {
    if (autoScroll && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [visible, autoScroll]);

  return (
    <div className="panel scan relative flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-lime-400/20 px-4 py-2">
        <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">FBUS MONITOR</h2>
        <div className="flex items-center gap-3 text-xs text-lime-200/60">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={hideEcho}
              onChange={(e) => setHideEcho(e.target.checked)}
            />
            hide echo
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
            />
            follow
          </label>
          <span>{entries.length} events</span>
          <button
            type="button"
            onClick={() => {
              const text = formatLog(visible);
              void navigator.clipboard.writeText(text || "(empty log)").then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
            className="rounded border border-lime-400/40 px-2 py-0.5 text-lime-100 hover:bg-lime-400/10"
          >
            {copied ? "Copied" : "Copy log"}
          </button>
        </div>
      </div>
      <div ref={boxRef} className="mono flex-1 overflow-y-auto px-3 py-2 text-[11px] leading-relaxed">
        {visible.length === 0 && (
          <p className="p-4 text-lime-200/40">
            Nothing on the wire yet. Connect the DAU-9P cable, pick the port and hit WAKE PHONE.
          </p>
        )}
        {visible.map((e) => {
          const s = KIND_STYLE[e.kind];
          return (
            <div key={e.id} className="mb-1 flex gap-2">
              <span className="shrink-0 text-lime-200/30">
                {new Date(e.at).toLocaleTimeString("en-GB", { hour12: false })}
              </span>
              <span className={`h-fit shrink-0 rounded border px-1 ${s.cls}`}>{s.label}</span>
              <span className="min-w-0 flex-1">
                <span className={s.cls.split(" ")[0]}>{e.text}</span>
                {e.hex && (
                  <span className="block break-all text-lime-200/35">
                    {e.hex.length > 260 ? `${e.hex.slice(0, 260)}…` : e.hex}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
