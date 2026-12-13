import { useSyncExternalStore } from "react";
import type {
  StudioIncident,
  StudioIncidentSeverity,
  StudioIncidentSource,
} from "../types/atharStudio";

export const STUDIO_DIAGNOSTICS_STORAGE_KEY = "athar_studio_diagnostics_v1";
export const MAX_STUDIO_INCIDENTS = 30;

export interface RecordStudioIncidentInput {
  id?: string;
  severity: StudioIncidentSeverity;
  source: StudioIncidentSource;
  messageAr: string;
  technicalDetails: string;
  timestamp?: string;
  actionUrl?: string;
  read?: boolean;
  fingerprint?: string;
}

export type ServerStudioIncidentInput = Omit<StudioIncident, "read"> & {
  read?: boolean;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let cachedIncidents: StudioIncident[] | null = null;

function getSafeStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== "undefined" &&
      "localStorage" in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted/private storage environments
  }
  return null;
}

function isValidSeverity(val: unknown): val is StudioIncidentSeverity {
  return val === "critical" || val === "warning";
}

function isValidSource(val: unknown): val is StudioIncidentSource {
  return (
    val === "GitHub Actions" ||
    val === "Supabase" ||
    val === "API" ||
    val === "توليد الفيديو"
  );
}

function normalizeIncident(raw: unknown): StudioIncident | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const messageAr = String(obj.messageAr || "").trim();
  if (!messageAr) return null;

  const timestampRaw = String(obj.timestamp || "").trim();
  const parsedTs = Date.parse(timestampRaw);
  const timestamp = Number.isFinite(parsedTs)
    ? new Date(parsedTs).toISOString()
    : new Date().toISOString();

  const id =
    String(obj.id || "").trim() ||
    `inc-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  return {
    id,
    severity: isValidSeverity(obj.severity) ? obj.severity : "critical",
    source: isValidSource(obj.source) ? obj.source : "API",
    messageAr,
    technicalDetails: String(obj.technicalDetails || "").trim(),
    timestamp,
    ...(typeof obj.actionUrl === "string" && obj.actionUrl.trim()
      ? { actionUrl: obj.actionUrl.trim() }
      : {}),
    read: Boolean(obj.read),
    ...(typeof obj.fingerprint === "string" && obj.fingerprint.trim()
      ? { fingerprint: obj.fingerprint.trim() }
      : {}),
  };
}

function sortAndTrimIncidents(items: StudioIncident[]): StudioIncident[] {
  return [...items]
    .sort((a, b) => {
      const ta = Date.parse(a.timestamp);
      const tb = Date.parse(b.timestamp);
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    })
    .slice(0, MAX_STUDIO_INCIDENTS);
}

function readFromStorage(): StudioIncident[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STUDIO_DIAGNOSTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized = parsed
      .map((item) => normalizeIncident(item))
      .filter((item): item is StudioIncident => item !== null);
    return sortAndTrimIncidents(normalized);
  } catch {
    return [];
  }
}

function writeToStorage(items: StudioIncident[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STUDIO_DIAGNOSTICS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function ensureLoaded(): StudioIncident[] {
  if (cachedIncidents === null) {
    cachedIncidents = readFromStorage();
  }
  return cachedIncidents;
}

function commitIncidents(next: StudioIncident[]): StudioIncident[] {
  const trimmed = sortAndTrimIncidents(next);
  cachedIncidents = trimmed;
  writeToStorage(trimmed);
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Keep notification loop resilient
    }
  }
  return trimmed;
}

/**
 * Reload cached store state from localStorage (helpful in tests or cross-tab sync).
 */
export function reloadStudioDiagnosticsFromStorage(): StudioIncident[] {
  cachedIncidents = readFromStorage();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore
    }
  }
  return cachedIncidents;
}

export function getStudioDiagnostics(): StudioIncident[] {
  return ensureLoaded();
}

export function getUnreadErrorCount(): number {
  return ensureLoaded().reduce((count, item) => (item.read ? count : count + 1), 0);
}

export function subscribeStudioDiagnostics(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordStudioIncident(input: RecordStudioIncidentInput): StudioIncident {
  const current = ensureLoaded();
  const timestamp = input.timestamp || new Date().toISOString();
  const normalized = normalizeIncident({
    id:
      input.id ||
      `inc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    severity: input.severity,
    source: input.source,
    messageAr: input.messageAr,
    technicalDetails: input.technicalDetails,
    timestamp,
    actionUrl: input.actionUrl,
    read: input.read ?? false,
    fingerprint: input.fingerprint,
  });

  if (!normalized) {
    throw new Error("Studio incident messageAr must be non-empty.");
  }

  let nextList: StudioIncident[];
  if (normalized.fingerprint) {
    const existingIdx = current.findIndex(
      (item) => item.fingerprint === normalized.fingerprint,
    );
    if (existingIdx >= 0) {
      nextList = current.map((item, idx) =>
        idx === existingIdx ? { ...normalized, id: item.id, read: input.read ?? false } : item,
      );
    } else {
      nextList = [normalized, ...current];
    }
  } else {
    nextList = [normalized, ...current];
  }

  commitIncidents(nextList);
  return normalized;
}

export function mergeServerDiagnostics(
  serverIncidents: ServerStudioIncidentInput[],
  options: { markRead?: boolean } = {},
): StudioIncident[] {
  if (!Array.isArray(serverIncidents) || serverIncidents.length === 0) {
    return ensureLoaded();
  }

  const current = [...ensureLoaded()];
  for (const raw of serverIncidents) {
    const normalized = normalizeIncident({
      ...raw,
      read: options.markRead ? true : Boolean(raw.read),
    });
    if (!normalized) continue;

    const matchIdx = current.findIndex(
      (item) =>
        (normalized.fingerprint && item.fingerprint === normalized.fingerprint) ||
        item.id === normalized.id,
    );

    if (matchIdx >= 0) {
      const existing = current[matchIdx];
      current[matchIdx] = {
        ...normalized,
        id: existing.id,
        read: options.markRead ? true : existing.read,
      };
    } else {
      current.unshift({
        ...normalized,
        read: options.markRead ? true : Boolean(raw.read),
      });
    }
  }

  return commitIncidents(current);
}

export function markAllDiagnosticsRead(): void {
  const current = ensureLoaded();
  if (current.every((item) => item.read)) return;
  commitIncidents(current.map((item) => (item.read ? item : { ...item, read: true })));
}

export function clearStudioDiagnostics(): void {
  commitIncidents([]);
}

export function useStudioDiagnostics() {
  const incidents = useSyncExternalStore(
    subscribeStudioDiagnostics,
    getStudioDiagnostics,
    getStudioDiagnostics,
  );
  const unreadErrorCount = incidents.reduce(
    (count, item) => (item.read ? count : count + 1),
    0,
  );

  return {
    incidents,
    unreadErrorCount,
    recordIncident: recordStudioIncident,
    mergeServerDiagnostics,
    markAllRead: markAllDiagnosticsRead,
    clearAll: clearStudioDiagnostics,
  };
}
