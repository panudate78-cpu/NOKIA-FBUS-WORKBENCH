"use client";

/**
 * Browser-local persistence.
 *
 * This app talks to a phone over a serial cable; everything it keeps is user
 * state — saved logos, ringtones, captured frames, session history. None of
 * that needs a server, so it lives in localStorage. That keeps the app a
 * static bundle you can package and run offline, with no database, no
 * connection string and no network round-trips.
 *
 * Every helper is safe to call during server rendering: without a `window`
 * the reads return empty and the writes are no-ops.
 */

const PREFIX = "nokia-fbus:";

export type WithId = { id: number };

function available(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    // Safari throws on localStorage access in some privacy modes.
    return false;
  }
}

export function readCollection<T>(name: string): T[] {
  if (!available()) return [];
  try {
    const raw = window.localStorage.getItem(PREFIX + name);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    // Corrupt or partially written entry: start clean rather than crash.
    return [];
  }
}

export function writeCollection<T>(name: string, rows: T[]): void {
  if (!available()) return;
  try {
    window.localStorage.setItem(PREFIX + name, JSON.stringify(rows));
  } catch (err) {
    // Quota exceeded is the realistic failure here, usually from frame logs.
    console.warn(`Could not save "${name}" locally:`, (err as Error).message);
  }
}

function nextId(rows: WithId[]): number {
  return rows.reduce((max, r) => Math.max(max, r.id ?? 0), 0) + 1;
}

/** Append a row, assigning an id. Returns the stored row. */
export function insertRow<T extends object>(name: string, row: T): T & WithId {
  const rows = readCollection<T & WithId>(name);
  const stored = { ...row, id: nextId(rows) } as T & WithId;
  rows.push(stored);
  writeCollection(name, rows);
  return stored;
}

/** Merge a patch into one row by id. Returns the updated row, if found. */
export function updateRow<T extends WithId>(
  name: string,
  id: number,
  patch: Partial<T>,
): T | undefined {
  const rows = readCollection<T>(name);
  const i = rows.findIndex((r) => r.id === id);
  if (i === -1) return undefined;
  rows[i] = { ...rows[i], ...patch };
  writeCollection(name, rows);
  return rows[i];
}

export function deleteRow(name: string, id: number): void {
  const rows = readCollection<WithId>(name);
  writeCollection(
    name,
    rows.filter((r) => r.id !== id),
  );
}

/**
 * Append, keeping only the newest `limit` rows. Frame logs can run to
 * thousands of entries in a session and would otherwise fill the quota.
 */
export function appendCapped<T extends object>(
  name: string,
  row: T,
  limit: number,
): T & WithId {
  const rows = readCollection<T & WithId>(name);
  const stored = { ...row, id: nextId(rows) } as T & WithId;
  rows.push(stored);
  writeCollection(name, rows.length > limit ? rows.slice(rows.length - limit) : rows);
  return stored;
}

export function clearAll(): void {
  if (!available()) return;
  const doomed: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k?.startsWith(PREFIX)) doomed.push(k);
  }
  for (const k of doomed) window.localStorage.removeItem(k);
}

/** Rough size of everything this app has stored, for the settings readout. */
export function storageBytes(): number {
  if (!available()) return 0;
  let total = 0;
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (!k?.startsWith(PREFIX)) continue;
    total += k.length + (window.localStorage.getItem(k)?.length ?? 0);
  }
  return total;
}

export const COLLECTIONS = {
  ringtones: "ringtones",
  logos: "logos",
  templates: "templates",
  sessions: "sessions",
  frameLogs: "frame-logs",
  pmRecords: "pm-records",
  phonebook: "phonebook",
  sms: "sms",
} as const;
