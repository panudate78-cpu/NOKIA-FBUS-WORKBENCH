"use client";

import { useState } from "react";
import type { CommandTemplateDTO } from "@/lib/types";

interface Props {
  templates: CommandTemplateDTO[];
  connected: boolean;
  onRun: (t: CommandTemplateDTO) => Promise<void>;
  onSaveTemplate: (t: CommandTemplateDTO) => Promise<void>;
  onSendRawBytes: (hex: string) => Promise<void>;
  onSendMessage: (msgType: number, payloadHex: string, expectType?: number) => Promise<void>;
}

const hex2 = (n: number) => `0x${n.toString(16).padStart(2, "0").toUpperCase()}`;

export function ConsolePanel({
  templates,
  connected,
  onRun,
  onSaveTemplate,
  onSendRawBytes,
  onSendMessage,
}: Props) {
  const [editing, setEditing] = useState<CommandTemplateDTO | null>(null);
  const [rawHex, setRawHex] = useState("1E 00 0C D1 00 07 00 01 00 03 00 01 60 00 72 D5");
  const [msgType, setMsgType] = useState("D1");
  const [payload, setPayload] = useState("00 01 00 03 00");
  const [expect, setExpect] = useState("D2");

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
          COMMAND TEMPLATES
        </h3>
        <p className="mt-1 text-xs text-lime-200/50">
          Payload placeholders: <span className="mono">{"{BITMAP} {OTA} {RINGTONE} {WIDTH} {HEIGHT} {NETCODE} {SIZE_HI} {SIZE_LO} {RTLEN}"}</span>.
          Frame headers differ between firmware builds — edit and re-run until the phone answers
          instead of NAKing.
        </p>
        <div className="mt-3 grid gap-2">
          {templates.map((t) => (
            <div
              key={t.key}
              className="rounded border border-lime-400/15 bg-black/25 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm text-lime-100">{t.label}</div>
                  <div className="mono text-[11px] text-lime-200/50">
                    type {hex2(t.msgType)}
                    {t.expectType !== null ? ` · expect ${hex2(t.expectType)}` : ""} · {t.payloadHex}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setEditing(editing?.key === t.key ? null : { ...t })}
                    className="rounded border border-lime-400/30 px-2 py-1"
                  >
                    {editing?.key === t.key ? "Close" : "Edit"}
                  </button>
                  <button
                    disabled={!connected || t.payloadHex.includes("{")}
                    onClick={() => void onRun(t)}
                    className="rounded bg-lime-400 px-2 py-1 font-semibold text-emerald-950 disabled:opacity-30"
                    title={t.payloadHex.includes("{") ? "Has placeholders — run it from the ringtone/logo tab" : "Send"}
                  >
                    Run
                  </button>
                </div>
              </div>
              {t.description && <p className="mt-2 text-lime-200/45">{t.description}</p>}
              {editing?.key === t.key && (
                <div className="mt-3 grid gap-2 sm:grid-cols-[100px_1fr_110px]">
                  <input
                    className="mono rounded border border-lime-400/25 bg-black/40 px-2 py-1"
                    value={editing.msgType.toString(16).toUpperCase()}
                    onChange={(e) =>
                      setEditing({ ...editing, msgType: parseInt(e.target.value || "0", 16) || 0 })
                    }
                  />
                  <input
                    className="mono rounded border border-lime-400/25 bg-black/40 px-2 py-1"
                    value={editing.payloadHex}
                    onChange={(e) => setEditing({ ...editing, payloadHex: e.target.value })}
                  />
                  <input
                    className="mono rounded border border-lime-400/25 bg-black/40 px-2 py-1"
                    value={editing.expectType === null ? "" : editing.expectType.toString(16).toUpperCase()}
                    placeholder="expect"
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        expectType: e.target.value ? parseInt(e.target.value, 16) : null,
                      })
                    }
                  />
                  <button
                    onClick={async () => {
                      await onSaveTemplate(editing);
                      setEditing(null);
                    }}
                    className="rounded bg-lime-400 px-2 py-1 font-semibold text-emerald-950 sm:col-span-3"
                  >
                    Save template
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            BUILD &amp; SEND A MESSAGE
          </h3>
          <p className="mt-1 text-xs text-lime-200/50">
            The frame header, FramesToGo, sequence byte, padding and both XOR checksums are added
            for you.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[90px_1fr_90px]">
            <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
              Msg type
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
                value={msgType}
                onChange={(e) => setMsgType(e.target.value)}
              />
            </label>
            <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
              Payload hex
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
              />
            </label>
            <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
              Expect
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
                value={expect}
                onChange={(e) => setExpect(e.target.value)}
              />
            </label>
          </div>
          <button
            disabled={!connected}
            onClick={() =>
              void onSendMessage(
                parseInt(msgType, 16) || 0,
                payload,
                expect ? parseInt(expect, 16) : undefined,
              )
            }
            className="mt-3 rounded bg-lime-400 px-3 py-1.5 text-sm font-semibold text-emerald-950 disabled:opacity-40"
          >
            Send message
          </button>
        </div>

        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">RAW BYTES</h3>
          <p className="mt-1 text-xs text-lime-200/50">
            Sent verbatim — useful to replay a capture. Anything that comes back matching these
            bytes is flagged as echo.
          </p>
          <textarea
            rows={3}
            value={rawHex}
            onChange={(e) => setRawHex(e.target.value)}
            spellCheck={false}
            className="mono mt-3 w-full rounded border border-lime-400/25 bg-black/40 p-2 text-xs"
          />
          <button
            disabled={!connected}
            onClick={() => void onSendRawBytes(rawHex)}
            className="mt-2 rounded border border-lime-400/40 px-3 py-1.5 text-sm text-lime-100 disabled:opacity-40"
          >
            Transmit raw
          </button>
        </div>
      </div>
    </div>
  );
}
