"use client";

import { useCallback, useEffect, useState } from "react";
import { smsLength, type DecodedSms } from "@/lib/nokia/sms";
import { deleteSms, listSms, saveSms, type StoredSms } from "@/lib/storage/stores";

export interface SmsRead {
  location: number;
  folder: number;
  status: number;
  decoded: DecodedSms;
  rawHex: string;
}

interface Props {
  connected: boolean;
  busy: string | null;
  family: "7110" | "dct3";
  /** late, unsolicited network verdict for the last send */
  verdict: { ok: boolean; message: string } | null;
  onReadCentre: () => Promise<string | null>;
  onEnableClasses: () => Promise<boolean>;
  onRead: (from: number, to: number, folder: number) => Promise<SmsRead[]>;
  onSend: (
    smsc: string,
    to: string,
    text: string,
    opts: { requestReport: boolean; onProgress: (sent: number, total: number) => void },
  ) => Promise<{ ok: boolean; message: string; parts: number; sent: number }>;
  onSaveToPhone: (
    smsc: string,
    to: string,
    text: string,
    folder: number,
  ) => Promise<{ ok: boolean; message: string }>;
  onDelete: (location: number, folder: number) => Promise<boolean>;
}

const FOLDERS_7110 = [
  { id: 0x08, label: "Inbox (read)" },
  { id: 0xf8, label: "Inbox (unread)" },
  { id: 0x10, label: "Outbox" },
  { id: 0x18, label: "Sent" },
  { id: 0x20, label: "Templates" },
];

const STATUS: Record<number, string> = {
  0x01: "read",
  0x03: "unread",
  0x05: "sent",
  0x07: "not sent",
};

export function SmsPanel(props: Props) {
  const [smsc, setSmsc] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [requestReport, setRequestReport] = useState(false);
  const [folder, setFolder] = useState(0x08);
  const [from, setFrom] = useState(1);
  const [until, setUntil] = useState(10);
  const [messages, setMessages] = useState<SmsRead[]>([]);
  const [saved, setSaved] = useState<StoredSms[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [selected, setSelected] = useState<SmsRead | null>(null);

  const loadSaved = useCallback(async () => {
    try {
      setSaved(listSms());
    } catch {
      setSaved([]);
    }
  }, []);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const disabled = !props.connected || working || Boolean(props.busy);
  const len = smsLength(text);

  async function archive(m: SmsRead) {
    saveSms({
      direction: m.decoded.pdu === "submit" ? "out" : "in",
      address: m.decoded.address,
      body: m.decoded.text,
      smsc: m.decoded.smsc,
      folder: m.folder,
      location: m.location,
      sentAt: m.decoded.timestamp,
      rawHex: m.rawHex,
    });
    await loadSaved();
  }

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">SMS</h2>
        <p className="mt-1 max-w-4xl text-xs leading-relaxed text-lime-200/55">
          Messages travel as a raw GSM 03.40 TPDU with a 12 byte service-centre field in front,
          carried on FBUS message type <span className="mono">0x02</span> for sending and{" "}
          <span className="mono">0x14</span> for folder reads. Field offsets follow the DCT3
          layouts, so the text is packed 7 bits per character exactly as the phone expects.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            disabled={disabled}
            onClick={async () => {
              setWorking(true);
              try {
                const c = await props.onReadCentre();
                if (c) setSmsc(c);
                setStatus(c ? `Service centre: ${c}` : "Could not read the service centre");
              } finally {
                setWorking(false);
              }
            }}
            className="rounded border border-lime-400/40 px-3 py-1.5 text-sm text-lime-100 disabled:opacity-40"
          >
            Read service centre
          </button>
          <button
            disabled={disabled}
            onClick={async () => {
              setWorking(true);
              try {
                const ok = await props.onEnableClasses();
                setStatus(
                  ok
                    ? "Message classes enabled — the phone will now answer on SMS."
                    : "The phone did not acknowledge the class-enable frame.",
                );
              } finally {
                setWorking(false);
              }
            }}
            className="rounded border border-lime-400/40 px-3 py-1.5 text-sm text-lime-100 disabled:opacity-40"
            title="Sends 0x10 to switch on the SMS message classes. Runs automatically at wake-up."
          >
            Enable SMS classes
          </button>
          {status && <span className="text-xs text-lime-200/70">{status}</span>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* compose */}
        <div className="panel space-y-3 p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">WRITE MESSAGE</h3>
          <label className="block text-xs text-lime-200/60">
            Service centre
            <input
              value={smsc}
              onChange={(e) => setSmsc(e.target.value)}
              placeholder="+447785016005"
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
            />
          </label>
          <label className="block text-xs text-lime-200/60">
            To
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="+447700900123"
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
            />
          </label>
          <label className="block text-xs text-lime-200/60">
            Message
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              className="mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-2 text-sm"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lime-200/45">
            <span>
              {len.septets} septets
              {len.parts > 1
                ? ` · ${len.parts} concatenated parts (${len.limit} each)`
                : ` / ${len.limit}`}
            </span>
            <span className="mono">7 bit GSM alphabet</span>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-lime-200/60">
            <input
              type="checkbox"
              checked={requestReport}
              onChange={(e) => setRequestReport(e.target.checked)}
            />
            Ask the network for a delivery report
          </label>
          <button
            disabled={disabled || !to || !smsc || !text}
            onClick={async () => {
              setWorking(true);
              setStatus(len.parts > 1 ? `Sending part 1 of ${len.parts}…` : "Sending…");
              try {
                const r = await props.onSend(smsc, to, text, {
                  requestReport,
                  onProgress: (sent, total) =>
                    setStatus(total > 1 ? `Sent ${sent} of ${total} parts…` : "Sending…"),
                });
                setStatus(r.message);
                if (r.ok) {
                  saveSms({ direction: "out", address: to, body: text, smsc });
                  await loadSaved();
                  setText("");
                }
              } catch (err) {
                setStatus((err as Error).message);
              } finally {
                setWorking(false);
              }
            }}
            className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
          >
            {working
              ? "Sending…"
              : len.parts > 1
                ? `Send ${len.parts} parts`
                : "Send message"}
          </button>
          <button
            disabled={disabled || !to || !smsc || !text}
            onClick={async () => {
              setWorking(true);
              setStatus("Saving to the phone…");
              try {
                const r = await props.onSaveToPhone(smsc, to, text, 0x10);
                setStatus(r.message);
              } catch (err) {
                setStatus((err as Error).message);
              } finally {
                setWorking(false);
              }
            }}
            className="rounded border border-lime-400/40 px-4 py-2 text-sm text-lime-100 disabled:opacity-40"
            title="Store the message in the phone's Outbox without sending it"
          >
            Save to phone
          </button>
          {props.verdict && (
            <p
              className={`rounded border px-3 py-2 text-[11px] ${
                props.verdict.ok
                  ? "border-lime-400/40 bg-lime-400/10 text-lime-200"
                  : "border-orange-400/40 bg-orange-400/10 text-orange-200"
              }`}
            >
              Network verdict: {props.verdict.message}
            </p>
          )}
          <p className="text-[11px] text-lime-200/40">
            Messages go out on the SIM in the handset — the recipient sees that number and that
            account is billed. The phone accepts the message first; the network&apos;s verdict
            arrives separately and appears here and in the monitor when it does.
          </p>
        </div>

        {/* read */}
        <div className="panel space-y-3 p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">READ MESSAGES</h3>
          <div className="grid grid-cols-3 gap-2 text-xs">
            {props.family === "7110" && (
              <label className="col-span-3 text-lime-200/60">
                Folder
                <select
                  value={folder}
                  onChange={(e) => setFolder(Number(e.target.value))}
                  className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1"
                >
                  {FOLDERS_7110.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-lime-200/60">
              From
              <input
                type="number"
                min={1}
                value={from}
                onChange={(e) => setFrom(Number(e.target.value))}
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1"
              />
            </label>
            <label className="text-lime-200/60">
              To
              <input
                type="number"
                min={1}
                value={until}
                onChange={(e) => setUntil(Number(e.target.value))}
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1"
              />
            </label>
            <div className="flex items-end">
              <button
                disabled={disabled}
                onClick={async () => {
                  setWorking(true);
                  setStatus("Reading…");
                  setMessages([]);
                  try {
                    const list = await props.onRead(from, until, folder);
                    setMessages(list);
                    setStatus(`${list.length} message(s) found`);
                  } catch (err) {
                    setStatus((err as Error).message);
                  } finally {
                    setWorking(false);
                  }
                }}
                className="w-full rounded bg-lime-400 px-3 py-1.5 font-semibold text-emerald-950 disabled:opacity-40"
              >
                Read
              </button>
            </div>
          </div>

          <div className="max-h-72 space-y-2 overflow-auto">
            {messages.length === 0 && (
              <p className="text-xs text-lime-200/35">Nothing read yet.</p>
            )}
            {messages.map((m) => (
              <button
                key={`${m.folder}-${m.location}`}
                onClick={() => setSelected(m)}
                className="w-full rounded border border-lime-400/15 bg-black/30 p-2 text-left hover:border-lime-400/40"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="mono text-lime-100">{m.decoded.address || "(no number)"}</span>
                  <span className="text-lime-200/40">
                    #{m.location} · {STATUS[m.status] ?? m.decoded.pdu}
                  </span>
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-lime-200/70">
                  {m.decoded.text || "(empty)"}
                </div>
                {m.decoded.timestamp && (
                  <div className="mono mt-1 text-[10px] text-lime-200/35">
                    {m.decoded.timestamp}
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {selected && (
        <div className="panel p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
                MESSAGE #{selected.location}
              </h3>
              <dl className="mono mt-2 space-y-1 text-xs">
                <div className="flex gap-3">
                  <dt className="w-24 text-lime-200/40">from</dt>
                  <dd className="text-lime-100">{selected.decoded.address || "—"}</dd>
                </div>
                <div className="flex gap-3">
                  <dt className="w-24 text-lime-200/40">centre</dt>
                  <dd className="text-lime-100">{selected.decoded.smsc || "—"}</dd>
                </div>
                <div className="flex gap-3">
                  <dt className="w-24 text-lime-200/40">sent</dt>
                  <dd className="text-lime-100">{selected.decoded.timestamp || "—"}</dd>
                </div>
                <div className="flex gap-3">
                  <dt className="w-24 text-lime-200/40">type</dt>
                  <dd className="text-lime-100">
                    {selected.decoded.pdu} · DCS 0x{selected.decoded.dcs.toString(16)}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void archive(selected)}
                className="rounded border border-lime-400/30 px-2 py-1 text-xs text-lime-200/80"
              >
                Save to database
              </button>
              <button
                onClick={() => {
                  setTo(selected.decoded.address ?? "");
                  setText("");
                }}
                className="rounded border border-lime-400/30 px-2 py-1 text-xs text-lime-200/80"
              >
                Reply
              </button>
              <button
                disabled={disabled}
                onClick={async () => {
                  if (!window.confirm(`Delete message #${selected.location} from the phone?`)) return;
                  await props.onDelete(selected.location, selected.folder);
                  setMessages((ms) => ms.filter((x) => x.location !== selected.location));
                  setSelected(null);
                }}
                className="rounded border border-red-400/40 px-2 py-1 text-xs text-red-200 disabled:opacity-40"
              >
                Delete
              </button>
            </div>
          </div>
          <p className="mt-3 rounded border border-lime-400/15 bg-black/30 p-3 text-sm whitespace-pre-wrap text-lime-100">
            {selected.decoded.text || "(empty)"}
          </p>
          <details className="mt-2 text-xs text-lime-200/50">
            <summary className="cursor-pointer">Raw frame</summary>
            <pre className="mono mt-1 max-h-32 overflow-auto rounded bg-black/40 p-2 text-[10px] break-all whitespace-pre-wrap">
              {selected.rawHex}
            </pre>
          </details>
        </div>
      )}

      <div className="panel p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            SAVED MESSAGES
          </h3>
          <button onClick={() => void loadSaved()} className="text-xs text-lime-200/50">
            refresh
          </button>
        </div>
        <div className="mt-2 max-h-60 space-y-1 overflow-auto">
          {saved.length === 0 && <p className="text-xs text-lime-200/35">Nothing archived yet.</p>}
          {saved.map((s) => (
            <div
              key={s.id}
              className="flex items-start justify-between gap-3 rounded border border-lime-400/10 bg-black/25 px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <div className="mono text-lime-100">
                  <span
                    className={s.direction === "out" ? "text-sky-300" : "text-lime-300"}
                  >
                    {s.direction === "out" ? "SENT" : "RECV"}
                  </span>{" "}
                  {s.address ?? "—"}
                </div>
                <div className="truncate text-lime-200/60">{s.body}</div>
              </div>
              <button
                onClick={async () => {
                  if (
                    !window.confirm(
                      `Delete this saved message${s.address ? ` to ${s.address}` : ""}?`,
                    )
                  )
                    return;
                  deleteSms(s.id);
                  await loadSaved();
                }}
                title="Delete from your local archive"
                aria-label="Delete saved message"
                className="shrink-0 text-red-300/70 hover:text-red-200"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
