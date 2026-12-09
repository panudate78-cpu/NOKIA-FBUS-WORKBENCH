"use client";

/**
 * Typed stores replacing what used to be the `/api/*` routes.
 *
 * Same shapes as before, so the panels barely change — but these run in the
 * browser against localStorage instead of a database over HTTP.
 */

import { TEMPLATE_SEEDS } from "@/lib/nokia/commands";
import type {
  CommandTemplateDTO,
  FrameLogDTO,
  LogoDTO,
  RingtoneDTO,
  SessionDTO,
} from "@/lib/types";
import {
  COLLECTIONS,
  appendCapped,
  deleteRow,
  insertRow,
  readCollection,
  updateRow,
  writeCollection,
} from "./local";

const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ */
/* Command templates                                                   */
/* ------------------------------------------------------------------ */

const KEY_MAX = 48;
const LABEL_MAX = 96;

/**
 * Built-ins come from the code, so protocol corrections always reach you.
 * Only user edits and user-created templates are persisted, and a stored
 * edit to a built-in wins over the seed.
 */
export function listTemplates(): CommandTemplateDTO[] {
  const overrides = readCollection<CommandTemplateDTO>(COLLECTIONS.templates);
  const byKey = new Map(overrides.map((t) => [t.key, t]));

  const seeded: CommandTemplateDTO[] = TEMPLATE_SEEDS.map((s, i) => {
    const override = byKey.get(s.key);
    byKey.delete(s.key);
    return (
      override ?? {
        id: i + 1,
        key: s.key,
        label: s.label,
        msgType: s.msgType,
        payloadHex: s.payloadHex,
        expectType: s.expectType ?? null,
        description: s.description ?? null,
        builtin: true,
      }
    );
  });

  // Anything left in the map is a template the user invented.
  return [...seeded, ...byKey.values()];
}

export function saveTemplate(t: Partial<CommandTemplateDTO> & { key: string }): CommandTemplateDTO {
  const key = (t.key ?? "").trim();
  if (!key) throw new Error("A template key is required");
  if (key.length > KEY_MAX) {
    throw new Error(`Key must be ${KEY_MAX} characters or fewer (got ${key.length})`);
  }

  const msgType = Number.isFinite(Number(t.msgType)) ? Number(t.msgType) : 0;
  const expectType =
    t.expectType === null || t.expectType === undefined || !Number.isFinite(Number(t.expectType))
      ? null
      : Number(t.expectType);

  const rows = readCollection<CommandTemplateDTO>(COLLECTIONS.templates);
  const existing = rows.find((r) => r.key === key);
  const seed = TEMPLATE_SEEDS.find((s) => s.key === key);

  const row: CommandTemplateDTO = {
    id: existing?.id ?? rows.reduce((m, r) => Math.max(m, r.id), 1000) + 1,
    key,
    label: (t.label ?? seed?.label ?? key).slice(0, LABEL_MAX),
    msgType,
    payloadHex: t.payloadHex ?? seed?.payloadHex ?? "",
    expectType,
    description: t.description ?? seed?.description ?? null,
    builtin: Boolean(seed),
  };

  if (existing) updateRow<CommandTemplateDTO>(COLLECTIONS.templates, existing.id, row);
  else writeCollection(COLLECTIONS.templates, [...rows, row]);
  return row;
}

/** Drop user edits so the built-in definitions apply again. */
export function resetTemplates(): void {
  writeCollection<CommandTemplateDTO>(COLLECTIONS.templates, []);
}

/* ------------------------------------------------------------------ */
/* Ringtones                                                           */
/* ------------------------------------------------------------------ */

export function listRingtones(): RingtoneDTO[] {
  return readCollection<RingtoneDTO>(COLLECTIONS.ringtones).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function saveRingtone(input: {
  name: string;
  rtttl?: string | null;
  binaryHex?: string | null;
  notes?: string | null;
}): RingtoneDTO {
  if (!input.name?.trim()) throw new Error("A name is required");
  if (!input.rtttl && !input.binaryHex) throw new Error("Provide RTTTL text or binary hex");
  return insertRow<Omit<RingtoneDTO, "id">>(COLLECTIONS.ringtones, {
    name: input.name.trim().slice(0, 64),
    rtttl: input.rtttl ?? null,
    binaryHex: input.binaryHex ?? null,
    source: input.rtttl ? "rtttl" : "binary",
    notes: input.notes ?? null,
    createdAt: now(),
  });
}

export function deleteRingtone(id: number): void {
  deleteRow(COLLECTIONS.ringtones, id);
}

/* ------------------------------------------------------------------ */
/* Logos                                                               */
/* ------------------------------------------------------------------ */

export function listLogos(): LogoDTO[] {
  return readCollection<LogoDTO>(COLLECTIONS.logos).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function saveLogo(input: {
  name: string;
  kind: string;
  width: number;
  height: number;
  bits: string;
  networkCode?: string | null;
}): LogoDTO {
  return insertRow<Omit<LogoDTO, "id">>(COLLECTIONS.logos, {
    name: input.name.slice(0, 64),
    kind: input.kind,
    width: input.width,
    height: input.height,
    bits: input.bits,
    networkCode: input.networkCode ?? null,
    createdAt: now(),
  });
}

export function updateLogo(id: number, patch: Partial<LogoDTO>): LogoDTO | undefined {
  return updateRow<LogoDTO>(COLLECTIONS.logos, id, patch);
}

export function deleteLogo(id: number): void {
  deleteRow(COLLECTIONS.logos, id);
}

/* ------------------------------------------------------------------ */
/* Sessions and frame logs                                             */
/* ------------------------------------------------------------------ */

const FRAME_LOG_LIMIT = 4000;

export function listSessions(): SessionDTO[] {
  return readCollection<SessionDTO>(COLLECTIONS.sessions).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export function startSession(input: Partial<SessionDTO>): SessionDTO {
  return insertRow<Omit<SessionDTO, "id">>(COLLECTIONS.sessions, {
    portLabel: input.portLabel ?? "serial",
    baudRate: input.baudRate ?? 115200,
    wakeupBytes: input.wakeupBytes ?? 128,
    dtr: input.dtr ?? true,
    rts: input.rts ?? false,
    phoneModel: input.phoneModel ?? null,
    softwareVersion: input.softwareVersion ?? null,
    imei: input.imei ?? null,
    wokeUp: input.wokeUp ?? false,
    echoOnly: input.echoOnly ?? false,
    txBytes: input.txBytes ?? 0,
    rxBytes: input.rxBytes ?? 0,
    echoFrames: input.echoFrames ?? 0,
    phoneFrames: input.phoneFrames ?? 0,
    startedAt: now(),
    endedAt: null,
  });
}

export function updateSession(id: number, patch: Partial<SessionDTO>): void {
  updateRow<SessionDTO>(COLLECTIONS.sessions, id, patch);
}

export function listFrameLogs(sessionId: number | null, limit = 300): FrameLogDTO[] {
  const rows = readCollection<FrameLogDTO>(COLLECTIONS.frameLogs);
  const filtered = sessionId === null ? rows : rows.filter((r) => r.sessionId === sessionId);
  return filtered.slice(-limit);
}

export function appendFrameLog(input: Omit<FrameLogDTO, "id" | "createdAt">): void {
  appendCapped<Omit<FrameLogDTO, "id">>(
    COLLECTIONS.frameLogs,
    { ...input, createdAt: now() },
    FRAME_LOG_LIMIT,
  );
}

/* ------------------------------------------------------------------ */
/* Permanent memory, phonebook, SMS                                    */
/* ------------------------------------------------------------------ */

export interface StoredPmRecord {
  id: number;
  sessionId: number | null;
  key: string;
  label: string;
  group: string;
  value: string;
  rawHex: string;
  ok: boolean;
  createdAt: string;
}

export function listPmRecords(): StoredPmRecord[] {
  return readCollection<StoredPmRecord>(COLLECTIONS.pmRecords);
}

export function savePmRecord(input: Omit<StoredPmRecord, "id" | "createdAt">): void {
  // One row per field: replace any earlier reading of the same key.
  const rows = readCollection<StoredPmRecord>(COLLECTIONS.pmRecords).filter(
    (r) => r.key !== input.key,
  );
  writeCollection(COLLECTIONS.pmRecords, [
    ...rows,
    { ...input, id: rows.reduce((m, r) => Math.max(m, r.id), 0) + 1, createdAt: now() },
  ]);
}

export interface StoredPhonebookEntry {
  id: number;
  memory: string;
  location: number;
  name: string;
  number: string;
  createdAt: string;
}

export function listPhonebook(): StoredPhonebookEntry[] {
  return readCollection<StoredPhonebookEntry>(COLLECTIONS.phonebook).sort(
    (a, b) => a.location - b.location,
  );
}

export function savePhonebookEntry(input: {
  memory: string;
  location: number;
  name: string;
  number: string;
}): void {
  const rows = readCollection<StoredPhonebookEntry>(COLLECTIONS.phonebook).filter(
    (r) => !(r.memory === input.memory && r.location === input.location),
  );
  writeCollection(COLLECTIONS.phonebook, [
    ...rows,
    { ...input, id: rows.reduce((m, r) => Math.max(m, r.id), 0) + 1, createdAt: now() },
  ]);
}

export interface StoredSms {
  id: number;
  direction: string;
  address: string | null;
  body: string;
  smsc: string | null;
  folder: number | null;
  location: number | null;
  sentAt: string | null;
  rawHex: string | null;
  createdAt: string;
}

export function listSms(): StoredSms[] {
  return readCollection<StoredSms>(COLLECTIONS.sms).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function saveSms(input: Partial<StoredSms>): StoredSms {
  return insertRow<Omit<StoredSms, "id">>(COLLECTIONS.sms, {
    direction: input.direction ?? "in",
    address: input.address ?? null,
    body: input.body ?? "",
    smsc: input.smsc ?? null,
    folder: input.folder ?? null,
    location: input.location ?? null,
    sentAt: input.sentAt ?? null,
    rawHex: input.rawHex ?? null,
    createdAt: now(),
  });
}

export function deleteSms(id: number): void {
  deleteRow(COLLECTIONS.sms, id);
}
