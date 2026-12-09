"use client";

import { useEffect, useState } from "react";
import type { PhoneIdentity } from "@/lib/fbus/link";
import {
  CARRIER_PRESETS,
  calculateDct3Codes,
  type CarrierPreset,
  type GeneratedCode,
} from "@/lib/nokia/unlock";
import type { SimlockInfo } from "@/lib/nokia/service";

interface Props {
  connected: boolean;
  busy: string | null;
  identity: PhoneIdentity;
  simlockInfo: SimlockInfo | null;
  onReadSimlock: () => Promise<void>;
  onDirectUnlock: (mask: number) => Promise<void>;
  onResetCounters: () => Promise<void>;
  onSendKeys: (seq: string) => Promise<void>;
}

export function UnlockPanel(props: Props) {
  const { identity, simlockInfo, busy, connected } = props;

  const [imei, setImei] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<CarrierPreset>(CARRIER_PRESETS[0]);
  const [mcc, setMcc] = useState("234");
  const [mnc, setMnc] = useState("15");
  const [codes, setCodes] = useState<GeneratedCode[]>([]);
  const [unlockStatus, setUnlockStatus] = useState<string | null>(null);

  // Sync IMEI from identity when available
  useEffect(() => {
    if (identity.imei && !imei) {
      setImei(identity.imei);
    }
  }, [identity.imei, imei]);

  // Recalculate codes whenever IMEI, MCC, or MNC changes
  useEffect(() => {
    if (imei.length >= 14 && mcc && mnc) {
      setCodes(calculateDct3Codes(imei, mcc, mnc));
    } else {
      setCodes([]);
    }
  }, [imei, mcc, mnc]);

  function handlePresetChange(presetName: string) {
    const p = CARRIER_PRESETS.find((x) => x.name === presetName);
    if (!p) return;
    setSelectedPreset(p);
    setMcc(p.mcc);
    setMnc(p.mnc);
  }

  const isUnlocked = simlockInfo ? simlockInfo.allOpen : false;

  const lockNames = [
    { name: "Lock 1: Network (NCK)", bit: 0x01 },
    { name: "Lock 2: Network Subset (NSCK)", bit: 0x02 },
    { name: "Lock 3: Service Provider (SPCK)", bit: 0x04 },
    { name: "Lock 4: Corporate (CCK)", bit: 0x08 },
  ];

  return (
    <div className="space-y-4">
      {/* Overview & Direct Unlock */}
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
              NETWORK UNLOCK (SIM LOCK / SP LOCK)
            </h2>
            <p className="mt-1 max-w-4xl text-xs leading-relaxed text-lime-200/55">
              Unlock vintage Nokia handsets from carrier
              restrictions. You can unlock <strong className="text-lime-200/80">directly over the DAU-9P cable</strong> via FBUS
              in one click (no codes required), or generate the official keypad unlock codes
              (<span className="mono">#pw+CODE+N#</span>) and transmit them.
            </p>
          </div>
          <div
            className={`rounded border px-3 py-1.5 text-xs font-semibold ${
              simlockInfo
                ? isUnlocked
                  ? "border-lime-400/40 bg-lime-400/10 text-lime-200"
                  : "border-red-400/40 bg-red-400/10 text-red-200"
                : "border-lime-400/20 text-lime-200/50"
            }`}
          >
            {simlockInfo
              ? isUnlocked
                ? "PHONE UNLOCKED ✔"
                : `LOCKED (${simlockInfo.closedCount}/4 locks)`
              : "STATUS UNKNOWN"}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            disabled={!connected || Boolean(busy)}
            onClick={props.onReadSimlock}
            className="rounded border border-lime-400/50 px-4 py-2 text-sm text-lime-100 disabled:opacity-40"
          >
            {busy === "simlock" ? "Reading..." : "Read SIM lock status"}
          </button>
          <button
            disabled={!connected || Boolean(busy)}
            onClick={() => props.onDirectUnlock(0x0f)}
            className="rounded bg-lime-400 px-4 py-2 text-sm font-bold text-emerald-950 shadow-md shadow-lime-400/20 disabled:opacity-40"
          >
            {busy === "unlock" ? "Unlocking phone..." : "🔓 Direct FBUS Unlock (All Locks)"}
          </button>
          <button
            disabled={!connected || Boolean(busy)}
            onClick={props.onResetCounters}
            className="rounded border border-lime-400/30 px-3 py-2 text-sm text-lime-200/75 disabled:opacity-40"
            title="Clears failed key attempt counters back to 0/5"
          >
            Reset attempt counters
          </button>
        </div>

        {unlockStatus && (
          <p className="mt-3 rounded border border-lime-400/20 bg-black/40 p-2 text-xs text-lime-200/80">
            {unlockStatus}
          </p>
        )}
      </div>

      {/* Lock Details Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* SIM Lock State */}
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            CURRENT LOCK STATUS
          </h3>
          <p className="mt-1 text-xs text-lime-200/45">
            Query results from 0x40 security command 0x8A.
          </p>

          <div className="mt-3 space-y-2">
            {lockNames.map((l, i) => {
              const isClosed = simlockInfo ? simlockInfo.closed[i] : null;
              const count = simlockInfo ? simlockInfo.counters[i] ?? 0 : null;

              return (
                <div
                  key={l.name}
                  className="flex items-center justify-between rounded border border-lime-400/10 bg-black/25 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-medium text-lime-100">{l.name}</span>
                    {count !== null && (
                      <span className="mono ml-2 text-[10px] text-lime-200/40">
                        ({count} failed attempts)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`mono font-semibold ${
                        isClosed === null
                          ? "text-lime-200/30"
                          : isClosed
                            ? "text-red-300"
                            : "text-lime-300"
                      }`}
                    >
                      {isClosed === null ? "—" : isClosed ? "CLOSED (LOCKED)" : "OPEN (UNLOCKED)"}
                    </span>
                    {isClosed && (
                      <button
                        disabled={!connected || Boolean(busy)}
                        onClick={() => props.onDirectUnlock(l.bit)}
                        className="rounded border border-lime-400/30 px-2 py-0.5 text-[11px] text-lime-200 hover:bg-lime-400/10 disabled:opacity-30"
                      >
                        Unlock
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {simlockInfo && (
            <div className="mono mt-3 rounded bg-black/40 p-2 text-[10px] text-lime-200/50">
              Raw 0x8A reply: {simlockInfo.raw}
            </div>
          )}
        </div>

        {/* Code Generator */}
        <div className="panel p-4">
          <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">
            KEYPAD UNLOCK CODE GENERATOR
          </h3>
          <p className="mt-1 text-xs text-lime-200/45">
            Generates standard DCT3 keypad unlock codes for offline manual entry.
          </p>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
                Handset IMEI
              </label>
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs text-lime-100"
                value={imei}
                onChange={(e) => setImei(e.target.value)}
                placeholder="350601234567890"
              />
            </div>

            <div>
              <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
                Original Network Carrier
              </label>
              <select
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs text-lime-100"
                value={selectedPreset.name}
                onChange={(e) => handlePresetChange(e.target.value)}
              >
                {CARRIER_PRESETS.map((p) => (
                  <option key={p.name} value={p.name}>
                    [{p.country}] {p.name} ({p.mcc}-{p.mnc})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
                MCC (Country Code)
              </label>
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs text-lime-100"
                value={mcc}
                onChange={(e) => setMcc(e.target.value)}
              />
            </div>

            <div>
              <label className="text-[10px] uppercase tracking-widest text-lime-200/45">
                MNC (Network Code)
              </label>
              <input
                className="mono mt-1 w-full rounded border border-lime-400/25 bg-black/40 px-2 py-1 text-xs text-lime-100"
                value={mnc}
                onChange={(e) => setMnc(e.target.value)}
              />
            </div>
          </div>

          {/* Generated Codes List */}
          <div className="mt-4 space-y-1.5">
            {codes.length === 0 ? (
              <p className="text-xs text-lime-200/35">Enter at least 14 digits of IMEI to compute codes.</p>
            ) : (
              codes.map((c) => (
                <div
                  key={c.level}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                    c.recommended
                      ? "border-lime-400/40 bg-lime-400/10 text-lime-100"
                      : "border-lime-400/10 bg-black/20 text-lime-200/75"
                  }`}
                >
                  <div>
                    <span className="font-medium">{c.label}</span>
                    <span className="mono block font-bold text-lime-200">{c.keypadString}</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(c.keypadString);
                        setUnlockStatus(`Copied ${c.keypadString} to clipboard`);
                      }}
                      className="rounded border border-lime-400/30 px-2 py-1 text-[11px]"
                    >
                      Copy
                    </button>
                    <button
                      disabled={!connected || Boolean(busy)}
                      onClick={() => props.onSendKeys(c.keypadString)}
                      className="rounded bg-lime-400 px-2.5 py-1 text-[11px] font-semibold text-emerald-950 disabled:opacity-40"
                      title="Sends the characters to the phone using FBUS keypress frames"
                    >
                      Dial on phone
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="mt-3 text-[11px] text-lime-200/40">
            <strong>Keypad instructions:</strong> On phone screen with no SIM, press <span className="mono">*</span> 3 times for <span className="mono">p</span>, 4 times for <span className="mono">w</span>, and 2 times for <span className="mono">+</span>.
          </div>
        </div>
      </div>
    </div>
  );
}
