"use client";

import { useState } from "react";
import type { PhoneIdentity } from "@/lib/fbus/link";
import type { SimlockInfo } from "@/lib/nokia/service";

interface Props {
  connected: boolean;
  busy: string | null;
  identity: PhoneIdentity;
  simlock: SimlockInfo | null;
  securityCode: string | null;
  pinState: string | null;
  productCode: string | null;
  onReadLocks: () => Promise<void>;
  onReadPassword: () => Promise<void>;
  onReadStatus: () => Promise<void>;
  onReadAll: () => Promise<void>;
  onNetmonitor: (mode: "off" | "field" | "developer" | "reset") => Promise<void>;
  onResetSettings: (scope: "ui" | "ui-and-counters") => Promise<void>;
  onResetCounters: () => Promise<void>;
  onRemoveLocks: (mask: number) => Promise<{ ok: boolean; steps: string[] }>;
  onExitServiceMode: () => Promise<void>;
}

const LOCKS = [
  { name: "Lock 1 · Network (SP lock)", hint: "NCK — the SIM must belong to one network" },
  { name: "Lock 2 · Network subset", hint: "NSCK" },
  { name: "Lock 3 · Service provider", hint: "SPCK" },
  { name: "Lock 4 · Corporate", hint: "CCK" },
];

export function SecurityPanel(props: Props) {
  const [showCode, setShowCode] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [unlockSteps, setUnlockSteps] = useState<string[]>([]);
  const busy = Boolean(props.busy);
  const off = !props.connected || busy;

  async function run(label: string, fn: () => Promise<void>) {
    setNote(label);
    try {
      await fn();
      setNote(null);
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-lime-200/80">
              SECURITY · NOKTOOL 1.8
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-lime-200/55">
              The same service screen Rolis Noktool shows over the DAU-9P cable: four network
              locks, the phone security code, PIN state, and the field-test / reset buttons.
              Reads use <span className="mono">0x40</span> after extended commands are enabled.
              Nothing here is written unless you press a button that says so.
            </p>
          </div>
          <button
            disabled={off}
            onClick={() => void run("Reading locks, password and status…", props.onReadAll)}
            className="rounded bg-lime-400 px-4 py-2 text-sm font-semibold text-emerald-950 disabled:opacity-40"
          >
            {props.busy === "security" ? "Reading…" : "Read phone info"}
          </button>
        </div>
        {note && <p className="mt-3 text-xs text-lime-200/70">{note}</p>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">NETWORK LOCKS</h3>
            <button
              disabled={off}
              onClick={() => void run("Reading SIM lock block 0x8A…", props.onReadLocks)}
              className="text-xs text-lime-200/70 hover:text-lime-100 disabled:opacity-40"
            >
              Refresh
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            {LOCKS.map((lock, i) => {
              const closed = props.simlock?.closed[i];
              const tries = props.simlock?.counters[i];
              const unknown = closed == null;
              return (
                <li
                  key={lock.name}
                  className="flex items-center justify-between gap-3 rounded border border-lime-400/15 bg-black/30 px-3 py-2"
                >
                  <div>
                    <div className="text-sm text-lime-100">{lock.name}</div>
                    <div className="text-[11px] text-lime-200/40">{lock.hint}</div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-xs font-semibold ${
                        unknown ? "text-lime-200/35" : closed ? "text-amber-300" : "text-lime-300"
                      }`}
                    >
                      {unknown ? "not read" : closed ? "CLOSED" : "OPEN"}
                    </div>
                    {tries != null && (
                      <div className="mono text-[10px] text-lime-200/40">{tries} failed tries</div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              disabled={off}
              onClick={async () => {
                if (
                  !window.confirm(
                    "Remove all four network locks from this phone?\n\nThis writes to the handset's lock data over FBUS. Only do this on a phone you own.",
                  )
                )
                  return;
                setUnlockSteps([]);
                setNote("Removing network locks…");
                try {
                  const res = await props.onRemoveLocks(0x0f);
                  setUnlockSteps(res.steps);
                  setNote(
                    res.ok
                      ? "All four locks report open — the phone is network unlocked."
                      : "Finished, but at least one lock still reports closed.",
                  );
                } catch (err) {
                  setNote((err as Error).message);
                }
              }}
              className="rounded bg-lime-400 px-3 py-1.5 text-xs font-bold text-emerald-950 disabled:opacity-40"
            >
              {props.busy === "security" ? "Working…" : "Remove network locks"}
            </button>
            <button
              disabled={off}
              onClick={() => void run("Resetting lock attempt counters…", props.onResetCounters)}
              className="rounded border border-lime-400/30 px-3 py-1.5 text-xs text-lime-100 disabled:opacity-40"
            >
              Reset attempt counters
            </button>
          </div>
          {unlockSteps.length > 0 && (
            <ol className="mono mt-3 max-h-40 space-y-0.5 overflow-auto rounded bg-black/40 p-2 text-[10px] text-lime-200/60">
              {unlockSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          )}
        </div>

        <div className="space-y-4">
          <div className="panel p-4">
            <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">PHONE PASSWORD</h3>
            <p className="mt-1 text-[11px] text-lime-200/45">
              Security code stored in the phone (0x40 / 0x6E). This is the code the handset itself
              holds, not a generated network unlock code.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <div className="mono flex-1 rounded border border-lime-400/25 bg-black/40 px-3 py-2 text-lg tracking-[0.3em] text-lime-100">
                {props.securityCode
                  ? showCode
                    ? props.securityCode
                    : "•".repeat(props.securityCode.length)
                  : "— — — — —"}
              </div>
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                className="rounded border border-lime-400/30 px-2 py-2 text-xs text-lime-200/80"
              >
                {showCode ? "Hide" : "Show"}
              </button>
            </div>
            <div className="mt-2 text-xs text-lime-200/55">
              PIN / lock prompt: {props.pinState ?? "not read"}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                disabled={off}
                onClick={() => void run("Reading security code…", props.onReadPassword)}
                className="rounded bg-lime-400 px-3 py-1.5 text-xs font-semibold text-emerald-950 disabled:opacity-40"
              >
                Read security code
              </button>
              <button
                disabled={off}
                onClick={() => void run("Reading PIN status…", props.onReadStatus)}
                className="rounded border border-lime-400/30 px-3 py-1.5 text-xs text-lime-100 disabled:opacity-40"
              >
                Read PIN status
              </button>
            </div>
          </div>

          <div className="panel p-4">
            <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">HANDSET</h3>
            <dl className="mono mt-2 space-y-1 text-xs">
              {[
                ["Model", props.identity.model],
                ["Software", props.identity.softwareVersion],
                ["Date", props.identity.softwareDate],
                ["IMEI", props.identity.imei],
                ["Product code", props.productCode],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-lime-200/40">{k}</dt>
                  <dd className="text-lime-100">{v || "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      <div className="panel p-4">
        <h3 className="text-xs font-semibold tracking-widest text-lime-200/70">SERVICE ACTIONS</h3>
        <p className="mt-1 text-[11px] text-lime-200/45">
          Netmonitor is the field-test menu Noktool turns on with 0x7E. Reset UI clears profiles,
          logos and user settings the way the Noktool reset button does. The phone will reboot.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            disabled={off}
            onClick={() => void run("Enabling field-test menus…", () => props.onNetmonitor("field"))}
            className="rounded border border-lime-400/40 px-3 py-1.5 text-xs text-lime-100 disabled:opacity-40"
          >
            Enable netmonitor
          </button>
          <button
            disabled={off}
            onClick={() => void run("Enabling developer menus…", () => props.onNetmonitor("developer"))}
            className="rounded border border-lime-400/30 px-3 py-1.5 text-xs text-lime-200/80 disabled:opacity-40"
          >
            Developer menus
          </button>
          <button
            disabled={off}
            onClick={() => void run("Turning netmonitor off…", () => props.onNetmonitor("off"))}
            className="rounded border border-lime-400/30 px-3 py-1.5 text-xs text-lime-200/80 disabled:opacity-40"
          >
            Netmonitor off
          </button>
          <button
            disabled={off}
            onClick={() => void run("Leaving service mode…", props.onExitServiceMode)}
            className="rounded border border-lime-400/40 px-3 py-1.5 text-xs text-lime-100 disabled:opacity-40"
            title="The reads on this screen put the phone into service mode, where it stops handling normal network traffic such as SMS"
          >
            Return to normal mode
          </button>
          <button
            disabled={off}
            onClick={() => {
              if (!window.confirm("Reset user-interface settings on the phone? Logos, profiles and notes are cleared.")) return;
              void run("Resetting UI settings…", () => props.onResetSettings("ui"));
            }}
            className="rounded border border-amber-400/40 px-3 py-1.5 text-xs text-amber-200 disabled:opacity-40"
          >
            Reset UI settings
          </button>
          <button
            disabled={off}
            onClick={() => {
              if (!window.confirm("Reset UI settings and call counters? This cannot be undone from the cable.")) return;
              void run("Resetting UI and counters…", () => props.onResetSettings("ui-and-counters"));
            }}
            className="rounded border border-red-400/40 px-3 py-1.5 text-xs text-red-200 disabled:opacity-40"
          >
            Reset UI + counters
          </button>
        </div>
      </div>
    </div>
  );
}
