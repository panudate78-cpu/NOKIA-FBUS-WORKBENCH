"use client";

import { useCallback, useEffect, useState } from "react";
import type { FrameLogDTO, SessionDTO } from "@/lib/types";
import { listFrameLogs, listSessions } from "@/lib/storage/stores";

export function HistoryPanel() {
  const [sessions, setSessions] = useState<SessionDTO[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [logs, setLogs] = useState<FrameLogDTO[]>([]);
  const [copied, setCopied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions(listSessions());
      setLoadError(null);
    } catch (err) {
      setSessions([]);
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!active) return;
    void (async () => {
      try {
        setLogs(listFrameLogs(active, 300));
      } catch {
        setLogs([]);
      }
    })();
  }, [active]);

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className="panel p-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">SESSIONS</h3>
          <button onClick={() => void load()} className="text-xs text-lime-200/50">
            refresh
          </button>
        </div>
        <ul className="mt-2 space-y-1">
          {sessions.length === 0 && (
            <li className="p-2 text-xs text-lime-200/40">No sessions recorded yet.</li>
          )}
          {sessions.map((s) => (
            <li key={s.id}>
              <button
                onClick={() => setActive(s.id)}
                className={`w-full rounded px-2 py-1.5 text-left text-xs ${
                  active === s.id ? "bg-lime-400/20 text-lime-100" : "text-lime-200/70 hover:bg-lime-400/10"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span>{new Date(s.startedAt).toLocaleString()}</span>
                  <span
                    className={
                      s.wokeUp ? "text-lime-300" : s.echoOnly ? "text-amber-300" : "text-red-300/80"
                    }
                  >
                    {s.wokeUp ? "AWAKE" : s.echoOnly ? "ECHO ONLY" : "NO REPLY"}
                  </span>
                </div>
                <div className="mono text-[10px] text-lime-200/45">
                  {s.phoneModel ?? "unknown model"} · {s.softwareVersion ?? "—"} · TX {s.txBytes}B /
                  RX {s.rxBytes}B · echo {s.echoFrames} / phone {s.phoneFrames}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="panel overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-lime-400/20 px-4 py-2">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">RECORDED FRAMES</h3>
          <button
            type="button"
            disabled={logs.length === 0}
            onClick={() => {
              const text = logs
                .slice()
                .reverse()
                .map((l) => {
                  const head = `[${new Date(l.createdAt).toISOString()}] ${l.direction.toUpperCase()} ${l.summary ?? ""}`;
                  return l.rawHex ? `${head}\n  ${l.rawHex}` : head;
                })
                .join("\n");
              void navigator.clipboard.writeText(text).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
            className="rounded border border-lime-400/40 px-2 py-0.5 text-xs text-lime-100 hover:bg-lime-400/10 disabled:opacity-40"
          >
            {copied ? "Copied" : "Copy history"}
          </button>
        </div>
        <div className="mono max-h-[520px] overflow-auto p-3 text-[11px]">
          {logs.length === 0 && <p className="text-lime-200/40">Select a session.</p>}
          {logs
            .slice()
            .reverse()
            .map((l) => (
              <div key={l.id} className="mb-1">
                <span className="text-lime-200/30">
                  {new Date(l.createdAt).toLocaleTimeString("en-GB", { hour12: false })}{" "}
                </span>
                <span
                  className={
                    l.direction === "rx"
                      ? "text-lime-300"
                      : l.direction === "echo"
                        ? "text-amber-300/80"
                        : "text-sky-300"
                  }
                >
                  [{l.direction.toUpperCase()}]
                </span>{" "}
                <span className="text-lime-100/80">{l.summary}</span>
                {l.rawHex && <div className="break-all text-lime-200/35">{l.rawHex}</div>}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
