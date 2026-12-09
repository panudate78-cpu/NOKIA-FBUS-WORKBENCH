"use client";

import { useCallback, useEffect, useState } from "react";
import { MEMORY_KINDS, type MemoryStatus, type PhonebookEntry } from "@/lib/nokia/phonebook";
import type { PhoneFamily } from "@/lib/nokia/phonebook";
import { listPhonebook } from "@/lib/storage/stores";

interface Props {
  connected: boolean;
  busy: string | null;
  family: PhoneFamily;
  entries: PhonebookEntry[];
  status: MemoryStatus | null;
  onFamily: (f: PhoneFamily) => void;
  onStatus: (memory: string) => void;
  onRead: (memory: string, from: number, to: number) => void;
  onSave: (entries: PhonebookEntry[]) => void;
}

interface StoredEntry {
  id: number;
  memory: string;
  location: number;
  name: string;
  number: string;
  readAt: string;
}

export function PhonebookPanel(props: Props) {
  const [memory, setMemory] = useState("ME");
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(20);
  const [stored, setStored] = useState<StoredEntry[]>([]);

  const loadStored = useCallback(async () => {
    try {
      setStored(listPhonebook() as unknown as StoredEntry[]);
    } catch {
      setStored([]);
    }
  }, []);

  useEffect(() => {
    void loadStored();
  }, [loadStored]);

  function exportCsv() {
    const rows = [
      ["memory", "location", "name", "number"],
      ...props.entries.map((e) => [e.memory, String(e.location), e.name, e.number]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `phonebook-${memory}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">PHONEBOOK READ</h2>
        <p className="mt-1 max-w-4xl text-xs leading-relaxed text-lime-200/55">
          7110 / 6210 use message type <span className="mono">0x03</span>, sub{" "}
          <span className="mono">0x0107</span> for a read and <span className="mono">0x0103</span>{" "}
          for memory status; entries come back as tagged sub-blocks (0x07 name, 0x0B number, 0x1E
          caller group) with UCS-2 text. DCT3 handsets use the flat{" "}
          <span className="mono">00 01 00 07</span> form with 8-bit text — pick the family below.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs text-lime-200/60">
            Phone family
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
              value={props.family}
              onChange={(e) => props.onFamily(e.target.value as PhoneFamily)}
            >
              <option value="7110">7110 / 6210 / 6250</option>
              <option value="dct3">DCT3 61xx / 51xx / 33xx</option>
            </select>
          </label>
          <label className="text-xs text-lime-200/60">
            Memory
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
              value={memory}
              onChange={(e) => setMemory(e.target.value)}
            >
              {MEMORY_KINDS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-lime-200/60">
            From
            <input
              type="number"
              min={1}
              value={from}
              onChange={(e) => setFrom(Number(e.target.value))}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
            />
          </label>
          <label className="text-xs text-lime-200/60">
            To
            <input
              type="number"
              min={1}
              value={to}
              onChange={(e) => setTo(Number(e.target.value))}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
            />
          </label>
          <div className="flex items-end gap-2">
            <button
              disabled={!props.connected || Boolean(props.busy)}
              onClick={() => props.onStatus(memory)}
              className="rounded border border-lime-400/40 px-3 py-1.5 text-xs text-lime-100 disabled:opacity-40"
            >
              Status
            </button>
            <button
              disabled={!props.connected || Boolean(props.busy)}
              onClick={() => props.onRead(memory, from, to)}
              className="rounded bg-lime-400 px-3 py-1.5 text-xs font-semibold text-emerald-950 disabled:opacity-40"
            >
              {props.busy === "phonebook" ? "Reading…" : "Read range"}
            </button>
          </div>
        </div>

        {props.status && (
          <p className="mono mt-3 rounded border border-lime-400/20 bg-black/30 px-3 py-2 text-xs text-lime-200/70">
            {memory}: {props.status.used} used · {props.status.free} free · {props.status.max} max
          </p>
        )}
      </div>

      <div className="panel overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-lime-400/20 px-4 py-2">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            ENTRIES READ ({props.entries.length})
          </h3>
          <div className="flex gap-2">
            <button
              disabled={props.entries.length === 0}
              onClick={() => props.onSave(props.entries)}
              className="rounded border border-lime-400/30 px-2 py-1 text-xs disabled:opacity-30"
            >
              Save to database
            </button>
            <button
              disabled={props.entries.length === 0}
              onClick={exportCsv}
              className="rounded border border-lime-400/30 px-2 py-1 text-xs disabled:opacity-30"
            >
              Export CSV
            </button>
            <button onClick={() => void loadStored()} className="text-xs text-lime-200/50">
              refresh saved
            </button>
          </div>
        </div>
        <div className="max-h-[360px] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-black/60">
              <tr className="text-left text-[10px] uppercase tracking-widest text-lime-200/35">
                <th className="px-3 py-1.5">loc</th>
                <th className="px-3 py-1.5">name</th>
                <th className="px-3 py-1.5">number</th>
                <th className="px-3 py-1.5">other fields</th>
              </tr>
            </thead>
            <tbody>
              {props.entries.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-lime-200/35">
                    Nothing read yet.
                  </td>
                </tr>
              )}
              {props.entries.map((e) => (
                <tr key={`${e.memory}-${e.location}`} className="border-t border-lime-400/10">
                  <td className="mono px-3 py-1.5 text-lime-200/50">{e.location}</td>
                  <td className="px-3 py-1.5 text-lime-100">{e.name || "—"}</td>
                  <td className="mono px-3 py-1.5 text-lime-200/85">{e.number || "—"}</td>
                  <td className="px-3 py-1.5 text-[11px] text-lime-200/45">
                    {e.fields
                      .filter((f) => f.kind !== "name" && f.kind !== "number")
                      .map((f) => `${f.kind}=${f.value}`)
                      .join(" · ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {stored.length > 0 && (
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            SAVED IN DATABASE ({stored.length})
          </h3>
          <div className="mono mt-2 max-h-40 overflow-auto text-[11px] text-lime-200/60">
            {stored.map((s) => (
              <div key={s.id}>
                {s.memory}[{s.location}] {s.name} · {s.number}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
