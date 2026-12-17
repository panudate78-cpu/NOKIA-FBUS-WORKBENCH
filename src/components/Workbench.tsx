"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_OPTIONS,
  FbusLink,
  type LinkOptions,
  type LinkStats,
  type LogEntry,
  type PhoneIdentity,
  type PmRecord,
  type StrategyResult,
  type WakeResult,
} from "@/lib/fbus/link";
import { fromHex } from "@/lib/fbus/protocol";
import { run6310iIdleTest } from "@/lib/nokia/6310i-idle-test";
import { KeepAlive6310i, type KeepAliveStatus } from "@/lib/nokia/6310i-keepalive";
import { expandTemplate, type TemplateVars } from "@/lib/nokia/commands";
import type { MemoryStatus, PhoneFamily, PhonebookEntry } from "@/lib/nokia/phonebook";
import type { CommandTemplateDTO } from "@/lib/types";
import { LinkPanel } from "./LinkPanel";
import { LogView } from "./LogView";
import { IdentityPanel } from "./IdentityPanel";
import { PmPanel } from "./PmPanel";
import { PhonebookPanel } from "./PhonebookPanel";
import { RingtonePanel } from "./RingtonePanel";
import { ConsolePanel } from "./ConsolePanel";
import { HistoryPanel } from "./HistoryPanel";
import { SecurityPanel } from "./SecurityPanel";
import { OperatorLogoStudio, type StoredLogo } from "./OperatorLogoStudio";
import { ReadOnly6310iLogo } from "./ReadOnly6310iLogo";
import { SmsPanel, type SmsRead } from "./SmsPanel";
import type { SimlockInfo } from "@/lib/nokia/service";
import {
  appendFrameLog,
  listTemplates,
  savePhonebookEntry,
  savePmRecord,
  saveTemplate,
  startSession,
  updateSession,
} from "@/lib/storage/stores";

type Tab =
  | "link"
  | "identity"
  | "pm"
  | "security"
  | "phonebook"
  | "sms"
  | "oplogo"
  | "ringtones"
  | "console"
  | "history";

const TABS: { key: Tab; label: string; step?: number; needsIdentity?: boolean }[] = [
  { key: "link", label: "Link", step: 1 },
  { key: "identity", label: "Identity", step: 2 },
  { key: "pm", label: "PM / EEPROM", step: 3, needsIdentity: true },
  { key: "security", label: "Security", step: 4, needsIdentity: true },
  { key: "phonebook", label: "Phonebook", step: 5, needsIdentity: true },
  { key: "sms", label: "SMS", step: 6, needsIdentity: true },
  { key: "oplogo", label: "Logo Studio", step: 7, needsIdentity: true },
  { key: "ringtones", label: "Ringtones", step: 8, needsIdentity: true },
  { key: "console", label: "Commands" },
  { key: "history", label: "History" },
];

const EMPTY_STATS: LinkStats = {
  txBytes: 0,
  rxBytes: 0,
  txFrames: 0,
  phoneFrames: 0,
  echoFrames: 0,
  strayBytes: 0,
  badChecksums: 0,
  timeouts: 0,
  retries: 0,
};

export default function Workbench() {
  const linkRef = useRef<FbusLink | null>(null);
  const pending = useRef<LogEntry[]>([]);
  const sessionRef = useRef<number | null>(null);
  const keepAliveRef = useRef<KeepAlive6310i | null>(null);
  const phoneOperations = useRef(0);
  const [keepAliveStatus, setKeepAliveStatus] = useState<KeepAliveStatus>({ state: "off", message: "Keep-alive is off." });

  const [supported, setSupported] = useState(true);
  const [tab, setTab] = useState<Tab>("link");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [stats, setStats] = useState<LinkStats>(EMPTY_STATS);
  const [identity, setIdentity] = useState<PhoneIdentity>({});
  const [wake, setWake] = useState<WakeResult | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [portLabel, setPortLabel] = useState("");
  const [options, setOptions] = useState<LinkOptions>({ ...DEFAULT_OPTIONS });
  const [templates, setTemplates] = useState<CommandTemplateDTO[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [versionProbes, setVersionProbes] = useState<StrategyResult[]>([]);
  const [imeiProbes, setImeiProbes] = useState<StrategyResult[]>([]);
  const [pmRecords, setPmRecords] = useState<PmRecord[]>([]);
  const [unlocked, setUnlocked] = useState(false);
  const [pbEntries, setPbEntries] = useState<PhonebookEntry[]>([]);
  const [pbStatus, setPbStatus] = useState<MemoryStatus | null>(null);
  const [simlock, setSimlock] = useState<SimlockInfo | null>(null);
  const [securityCode, setSecurityCode] = useState<string | null>(null);
  const [pinState, setPinState] = useState<string | null>(null);
  const [productCode, setProductCode] = useState<string | null>(null);
  const [sendVerdict, setSendVerdict] = useState<{ ok: boolean; message: string } | null>(null);

  const identified = Boolean(identity.softwareVersion || identity.model);

  const loadTemplates = useCallback(async () => {
    try {
      setTemplates(listTemplates());
    } catch (err) {
      setTemplates([]);
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    setSupported(typeof navigator !== "undefined" && "serial" in navigator);
    void loadTemplates();
  }, [loadTemplates]);

  const flush = useCallback(async () => {
    if (!pending.current.length) return;
    const batch = pending.current.splice(0, pending.current.length);
    try {
      for (const e of batch) {
        appendFrameLog({
          sessionId: sessionRef.current,
          direction: e.kind === "ack" || e.kind === "ok" ? "rx" : e.kind,
          classification: e.kind,
          msgType: e.msgType ?? null,
          seq: e.seq ?? null,
          rawHex: e.hex ?? "",
          summary: e.text,
        });
      }
    } catch {
      /* logging must never break the link */
    }
  }, []);

  useEffect(() => {
    const t = setInterval(() => void flush(), 2500);
    return () => clearInterval(t);
  }, [flush]);

  const getLink = useCallback(() => {
    if (!linkRef.current) {
      const link = new FbusLink();
      link.onLog = (e) => {
        pending.current.push(e);
        setLogs((prev) => (prev.length > 900 ? [...prev.slice(-800), e] : [...prev, e]));
      };
      link.onStats = (s) => setStats(s);
      // The SMS verdict arrives long after the send returns, so surface it
      // whenever it turns up rather than making the send wait for it.
      link.onSendVerdict = (v) => setSendVerdict(v);
      linkRef.current = link;
    }
    return linkRef.current;
  }, []);

  const requireLink = useCallback(() => {
    const link = linkRef.current;
    if (!link || !link.connected) throw new Error("Serial port is not open");
    return link;
  }, []);

  useEffect(() => () => keepAliveRef.current?.dispose(), []);

  const withPhoneOperation = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    phoneOperations.current++;
    try {
      const keepAlive = keepAliveRef.current;
      return keepAlive ? await keepAlive.runForeground(fn) : await fn();
    } finally {
      phoneOperations.current--;
    }
  }, []);

  function startKeepAlive() {
    try {
      if (phoneOperations.current || busy) throw new Error("Wait for the current phone operation to finish.");
      const link = requireLink();
      if (!keepAliveRef.current) {
        keepAliveRef.current = new KeepAlive6310i(
          () => link.read6310iOperatorLogo(),
          () => linkRef.current === link && link.connected && link.options.family === "6310i" && link.identity.model?.trim().toUpperCase() === "NPL-1",
          setKeepAliveStatus,
        );
      }
      keepAliveRef.current.start();
    } catch (err) {
      setKeepAliveStatus({ state: "failed", message: (err as Error).message });
    }
  }

  const saveProbes = useCallback(async (kind: string, rows: StrategyResult[]) => {
    if (!rows.length) return;
    for (const r of rows) {
      savePmRecord({
        sessionId: sessionRef.current,
        key: `${kind}:${r.key}`,
        label: r.label,
        group: kind,
        value: r.detail,
        rawHex: "",
        ok: r.ok,
      });
    }
  }, []);

  const syncSession = useCallback(async (link: FbusLink, extra: Record<string, unknown> = {}) => {
    if (!sessionRef.current) return;
    updateSession(sessionRef.current, {
      phoneModel: link.identity.model ?? "",
      softwareVersion: link.identity.softwareVersion ?? "",
      imei: link.identity.imei ?? "",
      txBytes: link.stats.txBytes,
      rxBytes: link.stats.rxBytes,
      echoFrames: link.stats.echoFrames,
      phoneFrames: link.stats.phoneFrames,
      ...extra,
    });
  }, []);

  /* ------------------------- link lifecycle ------------------------- */

  const runWake = useCallback(async () => {
    const link = requireLink();
    setBusy("wake");
    try {
      const result = await withPhoneOperation(async () => {
        if (!link.connected) throw new Error("Serial port is not open.");
        link.options = { ...link.options, ...options };
        return link.wake();
      });
      // Detection may have switched an NPL-1 to the restricted 6310i profile.
      setOptions((current) => ({ ...current, family: link.options.family }));
      setWake(result);
      setIdentity({ ...link.identity });
      setVersionProbes(result.strategies);
      await saveProbes("version", result.strategies);
      await flush();
      await syncSession(link, { wokeUp: result.ok, echoOnly: result.echoOnly });
      if (result.ok) setTab("identity");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }, [flush, options, requireLink, saveProbes, syncSession, withPhoneOperation]);

  async function connect() {
    setError(null);
    setBusy("connect");
    try {
      const link = getLink();
      link.options = { ...options };
      await link.selectPort();
      setPortLabel(link.portLabel);
      await link.open(options);
      setConnected(true);
      const session = startSession({
        portLabel: link.portLabel,
        baudRate: options.baudRate,
        wakeupBytes: options.wakeupBytes,
        dtr: options.dtr,
        rts: options.rts,
      });
      sessionRef.current = session.id;
      await runWake();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    const link = linkRef.current;
    if (!link) return;
    setBusy("disconnect");
    const keepAlive = keepAliveRef.current;
    if (keepAlive) {
      await keepAlive.stop();
      keepAlive.dispose();
      keepAliveRef.current = null;
    }
    await link.close();
    await flush();
    await syncSession(link, { ended: true });
    sessionRef.current = null;
    linkRef.current = null;
    setConnected(false);
    setWake(null);
    setIdentity({});
    setVersionProbes([]);
    setImeiProbes([]);
    setPortLabel("");
    setTab("link");
    setUnlocked(false);
    setBusy(null);
  }

  /* ------------------------- identity ------------------------- */

  async function readVersion(force: boolean) {
    try {
      const link = requireLink();
      setBusy("version");
      const { tried } = await withPhoneOperation(() => link.readVersion(force));
      setOptions((current) => ({ ...current, family: link.options.family }));
      setVersionProbes(tried);
      setIdentity({ ...link.identity });
      await saveProbes("version", tried);
      await syncSession(link);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function readImei(force: boolean) {
    try {
      const link = requireLink();
      setBusy("imei");
      const { tried } = await withPhoneOperation(() => link.readImei(force));
      setImeiProbes(tried);
      setIdentity({ ...link.identity });
      await saveProbes("imei", tried);
      await syncSession(link);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function probeAll() {
    try {
      const link = requireLink();
      setBusy("probe");
      const v = await withPhoneOperation(() => link.readVersion(true));
      setVersionProbes(v.tried);
      setOptions((current) => ({ ...current, family: link.options.family }));
      setIdentity({ ...link.identity });
      if (link.options.family === "6310i") return;
      const i = await withPhoneOperation(() => link.readImei(true));
      setImeiProbes(i.tried);
      setIdentity({ ...link.identity });
      await saveProbes("version", v.tried);
      await saveProbes("imei", i.tried);
      await syncSession(link);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /* ------------------------- permanent memory ------------------------- */

  async function readPm(keys: string[]) {
    try {
      const link = requireLink();
      setBusy("pm");
      setPmRecords([]);
      const records = await link.readPermanentMemory(keys, (r) =>
        setPmRecords((prev) => [...prev.filter((x) => x.key !== r.key), r]),
      );
      setUnlocked(link.serviceUnlocked);
      await fetch("/api/pm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          records: records.map((r) => ({ ...r, sessionId: sessionRef.current })),
        }),
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function unlockService() {
    try {
      const link = requireLink();
      setBusy("pm");
      const ok = await link.enableExtendedCommands(true);
      setUnlocked(ok);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /* ------------------------- phonebook ------------------------- */

  async function readPbStatus(memory: string) {
    try {
      const link = requireLink();
      setBusy("phonebook");
      setPbStatus(await link.readMemoryStatus(memory));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function readPhonebook(memory: string, from: number, to: number) {
    try {
      const link = requireLink();
      setBusy("phonebook");
      setPbEntries([]);
      await link.readPhonebook(memory, from, to, (e) =>
        setPbEntries((prev) => [...prev.filter((x) => x.location !== e.location), e]),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function savePhonebook(entries: PhonebookEntry[]) {
    for (const e of entries) {
      savePhonebookEntry({
        memory: e.memory,
        location: e.location,
        name: e.name,
        number: e.number,
      });
    }
  }

  /* ------------------------- uploads ------------------------- */

  const uploadWithTemplate = useCallback(
    async (templateKey: string, vars: TemplateVars) => {
      const link = requireLink();
      const t = templates.find((x) => x.key === templateKey);
      if (!t) throw new Error(`Unknown command template ${templateKey}`);
      const payload = expandTemplate(t.payloadHex, vars);
      const write = /^(set_|clear_)/.test(templateKey);
      await link.request(t.msgType, payload, {
        expectType: t.expectType ?? undefined,
        timeoutMs: 8000,
        retries: 1,
        burst: write,
        acceptAckOnly: write,
        label: t.label,
      });
    },
    [requireLink, templates],
  );

  async function readLocks() {
    const link = requireLink();
    setBusy("security");
    setError(null);
    try {
      setSimlock(await link.readSimlockInfo());
    } finally {
      setBusy(null);
    }
  }

  async function readPassword() {
    const link = requireLink();
    setBusy("security");
    setError(null);
    try {
      setSecurityCode(await link.readSecurityCode());
    } finally {
      setBusy(null);
    }
  }

  async function readPin() {
    const link = requireLink();
    setBusy("security");
    try {
      setPinState(await link.readPinState());
    } finally {
      setBusy(null);
    }
  }

  async function readSecurityAll() {
    const link = requireLink();
    setBusy("security");
    setError(null);
    try {
      const [locks, code, pin, pm] = await Promise.all([
        link.readSimlockInfo(),
        link.readSecurityCode(),
        link.readPinState(),
        link.readPermanentMemory(["pm_product_code"]),
      ]);
      setSimlock(locks);
      setSecurityCode(code);
      setPinState(pin);
      const product = pm.find((r) => r.key === "pm_product_code");
      if (product?.ok) setProductCode(product.value);
      setIdentity({ ...link.identity });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function setFamily(family: PhoneFamily) {
    setOptions((o) => ({ ...o, family }));
    if (linkRef.current) linkRef.current.options.family = family;
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-[1500px] flex-col gap-4 p-4 lg:p-6">
      <header className="panel flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="flex items-center gap-4">
          <div className="lcd rounded-md px-3 py-2 text-xs leading-tight">
            <div className="font-bold">NOKIA</div>
            <div>FBUS</div>
          </div>
          <div>
            <h1 className="text-lg font-semibold text-lime-100">Nokia FBUS Workbench</h1>
          </div>
        </div>
        <div className="mono text-right text-xs text-lime-200/60">
          <div>{connected ? `LINK OPEN · ${portLabel}` : "LINK CLOSED"}</div>
          <div>
            TX {stats.txBytes}B · RX {stats.rxBytes}B · echo {stats.echoFrames} · phone{" "}
            {stats.phoneFrames} · retries {stats.retries}
          </div>
          <div className={identified ? "text-lime-300" : "text-amber-300/70"}>
            {identified
              ? `${identity.model ?? "?"} ${identity.softwareVersion ?? ""}`
              : "not identified"}
          </div>
        </div>
      </header>

      {error && (
        <div className="rounded border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      {connected && options.family === "6310i" && (
        <section className="rounded border border-amber-400/30 bg-amber-500/5 p-3 text-xs text-amber-100" aria-label="6310i experimental keep-alive">
          <div className="flex flex-wrap items-center gap-3">
            <strong>6310i experimental keep-alive</strong>
            {keepAliveStatus.state === "running" || keepAliveStatus.state === "paused" ? (
              <button onClick={() => void keepAliveRef.current?.stop()} className="rounded border border-amber-300/50 px-3 py-1">Stop keep-alive</button>
            ) : (
              <button onClick={startKeepAlive}
                disabled={Boolean(busy) || keepAliveStatus.state === "stopping" || identity.model?.trim().toUpperCase() !== "NPL-1"}
                className="rounded border border-amber-300/50 px-3 py-1 disabled:opacity-40">Start keep-alive</button>
            )}
            <span role="status">{keepAliveStatus.message}</span>
          </div>
          <p className="mt-2 text-amber-100/70">Opt-in only: repeats the read-only logo request about once per second after each reply. Pauses during phone operations; stops if its own reply is missing or invalid, or when the port closes. Not proven to keep the connection alive indefinitely.</p>
        </section>
      )}

      <nav className="flex flex-wrap gap-2">
        {TABS.map((t) => {
          const restricted = options.family === "6310i" && !["link", "identity", "oplogo", "history"].includes(t.key);
          const locked = restricted || (Boolean(t.needsIdentity) && !identified);
          return (
            <button
              key={t.key}
              disabled={restricted}
              onClick={() => setTab(t.key)}
              title={restricted ? "Not yet supported for the 6310i" : locked ? "Identify the phone first" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm ${
                tab === t.key
                  ? "bg-lime-400 font-semibold text-emerald-950"
                  : locked
                    ? "border border-lime-400/15 text-lime-200/30"
                    : "border border-lime-400/25 text-lime-200/70 hover:bg-lime-400/10"
              }`}
            >
              {t.step ? `${t.step}. ` : ""}
              {t.label}
              {locked ? " 🔒" : ""}
            </button>
          );
        })}
      </nav>

      <div className="grid flex-1 gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0">
          {tab === "link" && (
            <LinkPanel
              supported={supported}
              connected={connected}
              busy={busy}
              options={options}
              stats={stats}
              identity={identity}
              wake={wake}
              portLabel={portLabel}
              onOptions={(patch) => setOptions((o) => ({ ...o, ...patch }))}
              onConnect={() => void connect()}
              onDisconnect={() => void disconnect()}
              onWake={() => void runWake()}
              onIdentify={() => void (options.family === "6310i" ? readVersion(true) : probeAll())}
            />
          )}
          {tab === "identity" && (
            <IdentityPanel
              connected={connected}
              busy={busy}
              identity={identity}
              limited6310i={options.family === "6310i"}
              versionProbes={versionProbes}
              imeiProbes={imeiProbes}
              onReadVersion={(f) => void readVersion(f)}
              onReadImei={(f) => void readImei(f)}
              onProbeAll={() => void probeAll()}
            />
          )}
          {tab === "pm" && (
            <PmPanel
              connected={connected}
              busy={busy}
              records={pmRecords}
              unlocked={unlocked}
              onRead={(keys) => void readPm(keys)}
              onUnlock={() => void unlockService()}
            />
          )}
          {tab === "security" && (
            <SecurityPanel
              connected={connected}
              busy={busy}
              identity={identity}
              simlock={simlock}
              securityCode={securityCode}
              pinState={pinState}
              productCode={productCode}
              onReadLocks={readLocks}
              onReadPassword={readPassword}
              onReadStatus={readPin}
              onReadAll={readSecurityAll}
              onNetmonitor={async (mode) => {
                const link = requireLink();
                setBusy("security");
                try {
                  await link.setNetmonitor(mode);
                } finally {
                  setBusy(null);
                }
              }}
              onResetSettings={async (scope) => {
                const link = requireLink();
                setBusy("security");
                try {
                  await link.resetPhoneSettings(scope);
                } finally {
                  setBusy(null);
                }
              }}
              onResetCounters={async () => {
                const link = requireLink();
                setBusy("security");
                try {
                  await link.resetLockAttempts();
                  setSimlock(await link.readSimlockInfo());
                } finally {
                  setBusy(null);
                }
              }}
              onExitServiceMode={async () => {
                const link = requireLink();
                setBusy("security");
                try {
                  await link.disableExtendedCommands();
                } finally {
                  setBusy(null);
                }
              }}
              onRemoveLocks={async (mask) => {
                const link = requireLink();
                setBusy("security");
                try {
                  const res = await link.unlockNetworkDirect(mask);
                  setSimlock(res.after ?? res.before);
                  return { ok: res.ok, steps: res.steps };
                } finally {
                  setBusy(null);
                }
              }}
            />
          )}
          {tab === "sms" && (
            <SmsPanel
              connected={connected}
              busy={busy}
              family={options.family === "6310i" ? "7110" : options.family}
              verdict={sendVerdict}
              onReadCentre={async () => {
                const link = requireLink();
                setBusy("sms");
                try {
                  return await link.readSmsCentre();
                } finally {
                  setBusy(null);
                }
              }}
              onEnableClasses={async () => {
                const link = requireLink();
                setBusy("sms");
                try {
                  return await link.enableFunctionClasses();
                } finally {
                  setBusy(null);
                }
              }}
              onRead={async (f, t, folder) => {
                const link = requireLink();
                setBusy("sms");
                try {
                  const list = await link.readSmsRange(f, t, folder);
                  return list as SmsRead[];
                } finally {
                  setBusy(null);
                }
              }}
              onSend={async (smsc, to, text, o) => {
                const link = requireLink();
                setBusy("sms");
                try {
                  return await link.sendSms({
                    smsc,
                    recipient: to,
                    text,
                    requestReport: o.requestReport,
                    onProgress: o.onProgress,
                  });
                } finally {
                  setBusy(null);
                }
              }}
              onSaveToPhone={async (smsc, to, text, folder) => {
                const link = requireLink();
                setBusy("sms");
                try {
                  return await link.saveSmsToPhone({
                    smsc,
                    recipient: to,
                    text,
                    folder,
                  });
                } finally {
                  setBusy(null);
                }
              }}
              onDelete={async (loc, folder) => {
                const link = requireLink();
                setBusy("sms");
                try {
                  return await link.deleteSms(loc, folder);
                } finally {
                  setBusy(null);
                }
              }}
            />
          )}
          {tab === "oplogo" && options.family === "6310i" && (
            <ReadOnly6310iLogo
              key={`${connected}-${identity.model ?? ""}`}
              connected={connected}
              busy={Boolean(busy)}
              identifiedModel={identity.model}
              onTest={async (mode, signal, onReply) => {
                const link = requireLink();
                setBusy("6310i-connection-test");
                try {
                  return await withPhoneOperation(() => run6310iIdleTest(() => {
                    if (linkRef.current !== link || !link.connected) throw new Error("Serial port is no longer open.");
                    return link.read6310iOperatorLogo();
                  }, signal, onReply, undefined, mode));
                } finally {
                  setBusy(null);
                }
              }}
              onRead={async () => {
                const link = requireLink();
                setBusy("oplogo");
                try {
                  return await withPhoneOperation(() => link.read6310iOperatorLogo());
                } finally {
                  setBusy(null);
                }
              }}
            />
          )}
          {tab === "oplogo" && options.family !== "6310i" && (
            <OperatorLogoStudio
              connected={connected}
              busy={busy}
              identity={identity}
              onUpload={async (kind, bits, width, height, netcode) => {
                const link = requireLink();
                setBusy("oplogo");
                try {
                  const { result, trace } = await link.captureTrace(() =>
                    kind === "startup"
                      ? link.uploadStartupLogo({ bits, width, height })
                      : link.uploadOperatorLogo({
                          bits,
                          width,
                          height,
                          networkCode: netcode,
                        }),
                  );
                  return { ...result, trace };
                } finally {
                  setBusy(null);
                }
              }}
              onReadBack={async () => {
                const link = requireLink();
                setBusy("oplogo");
                try {
                  const { result, trace } = await link.captureTrace(() =>
                    link.readOperatorLogoEntries(),
                  );
                  return {
                    entries: result.entries as StoredLogo[],
                    registeredNetwork: result.registeredNetwork,
                    trace,
                  };
                } finally {
                  setBusy(null);
                }
              }}
              onReadStartup={async () => {
                const link = requireLink();
                setBusy("oplogo");
                try {
                  const { result, trace } = await link.captureTrace(() =>
                    link.readStartupLogo(),
                  );
                  return { logo: result, trace };
                } finally {
                  setBusy(null);
                }
              }}
              onClear={async (slot) => {
                const link = requireLink();
                setBusy("oplogo");
                try {
                  return await link.clearOperatorLogo({ slot });
                } finally {
                  setBusy(null);
                }
              }}
            />
          )}
          {tab === "phonebook" && (
            <PhonebookPanel
              connected={connected}
              busy={busy}
              family={options.family}
              entries={pbEntries}
              status={pbStatus}
              onFamily={setFamily}
              onStatus={(m) => void readPbStatus(m)}
              onRead={(m, f, t) => void readPhonebook(m, f, t)}
              onSave={(e) => void savePhonebook(e)}
            />
          )}
          {tab === "ringtones" && (
            <RingtonePanel
              templates={templates}
              connected={connected}
              onUpload={uploadWithTemplate}
              onUploadRingtoneDirect={async (name, binary, slot, method) => {
                const link = requireLink();
                const is7110 =
                  link.options.family === "7110" ||
                  link.identity.model === "NSE-5" ||
                  /7110/.test(link.identity.model ?? "");
                const base = is7110 ? 0x75 : 0x8a;
                return link.uploadRingtone({
                  name,
                  binary,
                  location: method === "7110" ? base + Math.max(0, slot - 1) : slot,
                  method,
                });
              }}
            />
          )}
          {tab === "console" && (
            <ConsolePanel
              templates={templates}
              connected={connected}
              onRun={async (t) => {
                try {
                  const link = requireLink();
                  await link.sendCustom(t.msgType, t.payloadHex, t.expectType ?? undefined);
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
              onSaveTemplate={async (t) => {
                try {
                  saveTemplate({
                    key: t.key,
                    label: t.label,
                    msgType: t.msgType,
                    payloadHex: t.payloadHex,
                    expectType: t.expectType,
                  });
                  await loadTemplates();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
              onSendRawBytes={async (hex) => {
                try {
                  const link = requireLink();
                  await link.sendRaw(fromHex(hex), "TX → raw bytes");
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
              onSendMessage={async (msgType, payloadHex, expectType) => {
                try {
                  const link = requireLink();
                  await link.request(msgType, Array.from(fromHex(payloadHex)), {
                    expectType,
                    retries: 1,
                  });
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            />
          )}
          {tab === "history" && <HistoryPanel />}
        </div>

        <div className="min-h-[420px] xl:sticky xl:top-4 xl:h-[calc(100vh-190px)]">
          <LogView entries={logs} />
        </div>
      </div>

      <footer className="panel p-4 text-xs leading-relaxed text-lime-200/50">
        <p className="mb-1 text-lime-200/70">Reliable wake-up &amp; identify sequence</p>
        <p>
          1 · <span className="mono">DTR=1, RTS=0</span> at 115200 8N1 selects the FBUS pins of the
          DAU-9P. 2 · The <span className="mono">0x55</span> preamble is written in{" "}
          <span className="mono">{options.wakeupChunk}</span>-byte chunks{" "}
          <span className="mono">{options.wakeupChunkDelayMs} ms</span> apart so the phone&apos;s
          UART can lock onto the bit clock — one huge write is often too fast. 3 · Identity is read
          with <span className="mono">0x1B/0x0003</span> (version) and{" "}
          <span className="mono">0x1B/0x0001</span> (IMEI), which are repeatable, falling back to{" "}
          <span className="mono">0x40/0xC8 0x01</span> and only then to the one-shot{" "}
          <span className="mono">0xD1</span>. 4 · The FBUS sequence number advances on every
          request and is force-bumped whenever an identical payload is repeated, so the phone never
          mistakes a new request for a retransmission. 5 · Replies must arrive as{" "}
          <span className="mono">dest 0x0C / src 0x00</span> with valid XOR checksums and the
          expected sub-command; echo is discarded.
        </p>
      </footer>
    </main>
  );
}
