"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fromHex, toHex } from "@/lib/fbus/protocol";
import { encodeUcs2 } from "@/lib/nokia/bitmap";
import { chirpFailure, chirpSuccess } from "@/lib/ui/chirp";
import { deleteRingtone, listRingtones, saveRingtone } from "@/lib/storage/stores";
import type { TemplateVars } from "@/lib/nokia/commands";
import {
  noteDurationMs,
  noteFrequency,
  parseRtttl,
  rtttlToNokia,
  rtttlToNokiaRaw,
  songDurationMs,
} from "@/lib/nokia/rtttl";
import type { CommandTemplateDTO, RingtoneDTO } from "@/lib/types";

interface Props {
  templates: CommandTemplateDTO[];
  connected: boolean;
  onUpload: (templateKey: string, vars: TemplateVars) => Promise<void>;
  onUploadRingtoneDirect?: (
    name: string,
    binary: Uint8Array,
    slot: number,
    method: "7110" | "service" | "dct3",
  ) => Promise<{ ok: boolean; message: string }>;
}

const EXAMPLE = "Bond:d=4,o=5,b=80:16c#6,32d#6,32d#6,16d#6,8d#6,16c#6,16c#6,16c#6,16c#6,32e6,32e6,16e6,8e6,16d#6,16d#6,16d#6";

export function RingtonePanel({
  templates,
  connected,
  onUpload,
  onUploadRingtoneDirect,
}: Props) {
  const [items, setItems] = useState<RingtoneDTO[]>([]);
  const [selected, setSelected] = useState<RingtoneDTO | null>(null);
  const [name, setName] = useState("New tune");
  const [rtttl, setRtttl] = useState(EXAMPLE);
  const [binHex, setBinHex] = useState("");
  const [slot, setSlot] = useState(1);
  const [method, setMethod] = useState<"7110" | "service" | "dct3">("7110");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [templateKey, setTemplateKey] = useState("set_ringtone_7110");
  const audioRef = useRef<AudioContext | null>(null);
  const previewOsc = useRef<OscillatorNode | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setItems(listRingtones());
      setLoadError(null);
    } catch (err) {
      setItems([]);
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setError(null);
    if (!rtttl.trim()) return;
    try {
      // The 0x1F and service uploads take the raw note-pair format; only the
      // DCT3 profile write uses the Smart Messaging bitstream.
      const bytes = method === "dct3" ? rtttlToNokia(rtttl) : rtttlToNokiaRaw(rtttl);
      setBinHex(toHex(bytes));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [rtttl, method]);

  function pick(r: RingtoneDTO) {
    setSelected(r);
    setName(r.name);
    if (r.rtttl) setRtttl(r.rtttl);
    if (r.binaryHex && !r.rtttl) setBinHex(toHex(fromHex(r.binaryHex)));
  }

  function stopPreview() {
    previewOsc.current?.stop();
    previewOsc.current = null;
    setPreviewing(false);
  }

  async function play(source?: string) {
    try {
      const song = parseRtttl(source ?? rtttl);
      const ctx = audioRef.current ?? new AudioContext();
      audioRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      let t = ctx.currentTime + 0.05;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.connect(ctx.destination);
      const osc = ctx.createOscillator();
      osc.type = "square";
      osc.connect(gain);
      osc.start(t);
      for (const n of song.notes) {
        const ms = noteDurationMs(n, song.bpm) / 1000;
        const f = noteFrequency(n);
        if (f > 0) {
          osc.frequency.setValueAtTime(f, t);
          gain.gain.setValueAtTime(0.18, t);
        } else {
          gain.gain.setValueAtTime(0.0001, t);
        }
        gain.gain.setValueAtTime(0.0001, t + ms * 0.9);
        t += ms;
      }
      osc.stop(t + 0.05);
      previewOsc.current?.stop();
      previewOsc.current = osc;
      setPreviewing(true);
      osc.onended = () => {
        if (previewOsc.current === osc) {
          previewOsc.current = null;
          setPreviewing(false);
        }
      };
      setStatus(`Previewing ${Math.round(songDurationMs(song) / 100) / 10}s of ${song.name}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function save() {
    try {
      saveRingtone({
        name,
        rtttl,
        binaryHex: error ? binHex.replace(/\s/g, "") : undefined,
      });
      setStatus("Saved to your local library");
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(id: number, label?: string) {
    // Local storage has no undo, so a saved tune is confirmed before it goes.
    if (!window.confirm(`Delete "${label ?? "this tune"}" from your local library?`)) return;
    deleteRingtone(id);
    if (selected?.id === id) setSelected(null);
    setStatus(`Deleted "${label ?? "tune"}" from the local library`);
    await load();
  }

  async function importBinary(file: File) {
    const buf = new Uint8Array(await file.arrayBuffer());
    setBinHex(toHex(buf));
    setName(file.name.replace(/\.[^.]+$/, ""));
    setStatus(`Loaded ${buf.length} raw bytes from ${file.name} (binary mode — RTTTL ignored)`);
  }

  async function send() {
    setUploading(true);
    setStatus("Sending ringtone with the 00 01 00 handshake…");
    try {
      const binary = fromHex(binHex);
      if (onUploadRingtoneDirect) {
        const res = await onUploadRingtoneDirect(name, binary, slot, method);
        setStatus(res.message);
        if (res.ok) chirpSuccess();
        else chirpFailure();
      } else {
        await onUpload(templateKey, {
          ringtone: binary,
          name: encodeUcs2(name.slice(0, 15)),
        });
        setStatus("Ringtone frames acknowledged by the phone.");
        chirpSuccess();
      }
    } catch (err) {
      chirpFailure();
      setStatus(`Upload failed: ${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  }

  const ringtoneTemplates = templates.filter((t) => t.payloadHex.includes("{RINGTONE}"));
  const bytes = fromHex(binHex);

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <div className="panel flex flex-col p-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            RINGTONE LIBRARY
          </h3>
          <span className="text-[10px] text-lime-200/35">{items.length} saved</span>
        </div>

        <ul className="mt-2 space-y-1">
          {items.length === 0 && (
            <li className="px-2 py-3 text-[11px] text-lime-200/35">
              Nothing saved yet. Write a tune and press Save.
            </li>
          )}
          {items.map((r) => (
            <li key={r.id} className="flex items-center gap-1">
              <button
                onClick={() => pick(r)}
                className={`flex-1 rounded px-2 py-1 text-left text-xs ${
                  selected?.id === r.id
                    ? "bg-lime-400/20 text-lime-100 ring-1 ring-lime-400/50"
                    : "text-lime-200/70 hover:bg-lime-400/10"
                }`}
                title={r.rtttl ?? `${(r.binaryHex?.length ?? 0) / 2} bytes binary`}
              >
                <span className="block truncate">{r.name}</span>
              </button>
              <button
                onClick={() => void remove(r.id, r.name)}
                title={`Delete "${r.name}"`}
                aria-label={`Delete ${r.name}`}
                className="rounded px-1 text-xs text-red-300/70 hover:text-red-200"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-3 space-y-2 border-t border-lime-400/15 pt-3">
          <button
            disabled={!selected}
            onClick={() => selected && void remove(selected.id, selected.name)}
            className="w-full rounded border border-red-400/40 px-2 py-1 text-xs text-red-200 disabled:opacity-30"
            title={selected ? `Delete "${selected.name}"` : "Select a tune in the list first"}
          >
            {selected ? `Delete "${selected.name.slice(0, 18)}"` : "Delete selected"}
          </button>
          <button
            onClick={() => {
              setSelected(null);
              setName("New tune");
              setRtttl(EXAMPLE);
            }}
            className="w-full rounded border border-lime-400/30 px-2 py-1 text-xs"
          >
            New from example
          </button>
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-sm"
        />
        <textarea
          value={rtttl}
          onChange={(e) => setRtttl(e.target.value)}
          rows={4}
          spellCheck={false}
          className="mono w-full rounded border border-lime-400/25 bg-black/40 px-2 py-2 text-xs"
        />
        {error && <p className="text-xs text-red-300">RTTTL error: {error}</p>}

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            onClick={() => (previewing ? stopPreview() : void play())}
            className="rounded border border-lime-400/40 px-3 py-1"
          >
            {previewing ? "■ Stop" : "▶ Preview in browser"}
          </button>
          <button onClick={save} className="rounded bg-lime-400 px-3 py-1 font-semibold text-emerald-950">
            Save to library
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="rounded border border-lime-400/30 px-3 py-1"
          >
            Import .ott / .nrt binary
          </button>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importBinary(f);
            }}
          />
        </div>

        <div className="rounded border border-lime-400/15 bg-black/30 p-3">
          <div className="flex items-center justify-between text-xs text-lime-200/60">
            <span>
              {method === "dct3" ? "Smart Messaging binary" : "Raw note-pair binary"} (
              {bytes.length} bytes)
            </span>
            <span className="mono">{bytes.length > 0 ? `starts ${toHex(bytes.subarray(0, 3))}` : "—"}</span>
          </div>
          <textarea
            value={binHex}
            onChange={(e) => setBinHex(e.target.value)}
            rows={3}
            spellCheck={false}
            className="mono mt-2 w-full rounded bg-black/50 p-2 text-[10px] break-all"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-lime-200/60">
            Handshake
            <select
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs"
              value={method}
              onChange={(e) => setMethod(e.target.value as "7110" | "service" | "dct3")}
            >
              <option value="7110">7110 / 6210 · 00 01 00 1F</option>
              <option value="dct3">DCT3 · 00 01 00 36</option>
              <option value="service">Service EEPROM · 0x40 / A0</option>
            </select>
          </label>
          <label className="text-xs text-lime-200/60">
            User slot
            <input
              type="number"
              min={1}
              max={5}
              value={slot}
              onChange={(e) => setSlot(Number(e.target.value) || 1)}
              className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs"
            />
          </label>
          <div className="flex items-end">
            <button
              onClick={send}
              disabled={!connected || bytes.length === 0 || uploading}
              className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
            >
              {uploading ? "Writing…" : "Write ringtone to phone"}
            </button>
          </div>
        </div>
        <p className="text-[11px] text-lime-200/45">
          Uses the same <span className="mono">00 01 00</span> block header as the identify route that
          the phone answers. Frames are sent back-to-back, then the phone&apos;s ACKs are collected.
        </p>
        {status && <p className="text-xs text-lime-200/60">{status}</p>}
      </div>
    </div>
  );
}
