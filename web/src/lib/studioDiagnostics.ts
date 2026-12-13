import { useSyncExternalStore } from "react";
import type {
  StudioIncident,
  StudioIncidentSeverity,
  StudioIncidentSource,
} from "../types/atharStudio";

export const STUDIO_DIAGNOSTICS_STORAGE_KEY = "athar_studio_diagnostics_v1";
export const STUDIO_DISMISSED_FINGERPRINTS_STORAGE_KEY = "athar_studio_dismissed_fingerprints_v1";
export const MAX_STUDIO_INCIDENTS = 30;
export const MAX_DISMISSED_FINGERPRINTS = 120;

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
  historical?: boolean;
}

export type ServerStudioIncidentInput = Omit<StudioIncident, "read"> & {
  read?: boolean;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let cachedIncidents: StudioIncident[] | null = null;
let cachedDismissed: string[] | null = null;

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

function ensureRunScopedFingerprint(
  source: StudioIncidentSource,
  fingerprint: string | undefined,
  technicalDetails: string,
  id: string,
): string | undefined {
  if (!fingerprint) return undefined;
  if (source !== "GitHub Actions") return fingerprint;
  const runIdMatch =
    technicalDetails.match(/(?:^|\n)run_id:\s*([^\s\n]+)/i) ||
    id.match(/^gh-run-failure-(.+)$/);
  const runId = runIdMatch ? runIdMatch[1].trim() : "";
  if (!runId || runId === "N/A") return fingerprint;
  const segments = fingerprint.split(":");
  if (segments.includes(runId)) return fingerprint;
  return `${fingerprint}:${runId}`;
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
  const source: StudioIncidentSource = isValidSource(obj.source) ? obj.source : "API";
  const technicalDetails = String(obj.technicalDetails || "").trim();
  const rawFingerprint =
    typeof obj.fingerprint === "string" && obj.fingerprint.trim()
      ? obj.fingerprint.trim()
      : undefined;
  const fingerprint = ensureRunScopedFingerprint(source, rawFingerprint, technicalDetails, id);

  return {
    id,
    severity: isValidSeverity(obj.severity) ? obj.severity : "critical",
    source,
    messageAr,
    technicalDetails,
    timestamp,
    ...(typeof obj.actionUrl === "string" && obj.actionUrl.trim()
      ? { actionUrl: obj.actionUrl.trim() }
      : {}),
    read: Boolean(obj.read) || Boolean(obj.historical),
    ...(fingerprint ? { fingerprint } : {}),
    ...(typeof obj.historical === "boolean" ? { historical: obj.historical } : {}),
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

function readDismissedFromStorage(): string[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STUDIO_DISMISSED_FINGERPRINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => String(item || "").trim())
      .filter(Boolean)
      .slice(0, MAX_DISMISSED_FINGERPRINTS);
  } catch {
    return [];
  }
}

function writeDismissedToStorage(keys: string[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(
      STUDIO_DISMISSED_FINGERPRINTS_STORAGE_KEY,
      JSON.stringify(keys.slice(0, MAX_DISMISSED_FINGERPRINTS)),
    );
  } catch {
    // Ignore storage errors
  }
}

function ensureDismissedLoaded(): string[] {
  if (cachedDismissed === null) {
    cachedDismissed = readDismissedFromStorage();
  }
  return cachedDismissed;
}

function ensureLoaded(): StudioIncident[] {
  if (cachedIncidents === null) {
    cachedIncidents = readFromStorage();
  }
  ensureDismissedLoaded();
  return cachedIncidents;
}

function commitDismissed(nextKeys: string[]): string[] {
  const deduped = Array.from(
    new Set(nextKeys.map((k) => String(k || "").trim()).filter(Boolean)),
  ).slice(0, MAX_DISMISSED_FINGERPRINTS);
  cachedDismissed = deduped;
  writeDismissedToStorage(deduped);
  return deduped;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Keep notification loop resilient
    }
  }
}

function commitIncidents(next: StudioIncident[]): StudioIncident[] {
  const trimmed = sortAndTrimIncidents(next);
  cachedIncidents = trimmed;
  writeToStorage(trimmed);
  notifyListeners();
  return trimmed;
}

/**
 * Reload cached store state from localStorage (helpful in tests or cross-tab sync).
 */
export function reloadStudioDiagnosticsFromStorage(): StudioIncident[] {
  cachedIncidents = readFromStorage();
  cachedDismissed = readDismissedFromStorage();
  notifyListeners();
  return cachedIncidents;
}

export function getStudioDiagnostics(): StudioIncident[] {
  return ensureLoaded();
}

export function getDismissedIncidentFingerprints(): string[] {
  return ensureDismissedLoaded();
}

export function getUnreadErrorCount(): number {
  return ensureLoaded().reduce(
    (count, item) => (item.read || item.historical ? count : count + 1),
    0,
  );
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
  options: { markRead?: boolean; includeDismissed?: boolean } = {},
): StudioIncident[] {
  if (!Array.isArray(serverIncidents) || serverIncidents.length === 0) {
    return ensureLoaded();
  }

  const dismissedSet = options.includeDismissed ? new Set<string>() : new Set(ensureDismissedLoaded());
  const current = [...ensureLoaded()];
  for (const raw of serverIncidents) {
    const normalized = normalizeIncident({
      ...raw,
      read: Boolean(raw.historical) || (options.markRead ? true : Boolean(raw.read)),
    });
    if (!normalized) continue;

    if (
      dismissedSet.has(normalized.id) ||
      (normalized.fingerprint && dismissedSet.has(normalized.fingerprint))
    ) {
      continue;
    }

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
        read: Boolean(raw.historical) || (options.markRead ? true : existing.read),
      };
    } else {
      current.unshift({
        ...normalized,
        read: Boolean(raw.historical) || (options.markRead ? true : Boolean(raw.read)),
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

export function dismissStudioIncident(idOrFingerprint: string): StudioIncident[] {
  const target = String(idOrFingerprint || "").trim();
  if (!target) return ensureLoaded();

  const current = ensureLoaded();
  const keysToDismiss = [target];
  const nextList = current.filter((item) => {
    const matches = item.id === target || item.fingerprint === target;
    if (matches) {
      keysToDismiss.push(item.id);
      if (item.fingerprint) keysToDismiss.push(item.fingerprint);
    }
    return !matches;
  });

  commitDismissed([...keysToDismiss, ...ensureDismissedLoaded()]);
  return commitIncidents(nextList);
}

export function restoreDismissedDiagnostics(): void {
  commitDismissed([]);
  notifyListeners();
}

export function clearStudioDiagnostics(extraFingerprints: string[] = []): void {
  const current = ensureLoaded();
  const keysToDismiss: string[] = [];
  for (const item of current) {
    if (item.fingerprint) keysToDismiss.push(item.fingerprint);
    if (item.id) keysToDismiss.push(item.id);
  }
  for (const extra of extraFingerprints) {
    if (extra && String(extra).trim()) keysToDismiss.push(String(extra).trim());
  }
  if (keysToDismiss.length > 0) {
    commitDismissed([...keysToDismiss, ...ensureDismissedLoaded()]);
  }
  commitIncidents([]);
}

export function useStudioDiagnostics() {
  const incidents = useSyncExternalStore(
    subscribeStudioDiagnostics,
    getStudioDiagnostics,
    getStudioDiagnostics,
  );
  const dismissedFingerprints = useSyncExternalStore(
    subscribeStudioDiagnostics,
    getDismissedIncidentFingerprints,
    getDismissedIncidentFingerprints,
  );
  const unreadErrorCount = incidents.reduce(
    (count, item) => (item.read || item.historical ? count : count + 1),
    0,
  );

  return {
    incidents,
    dismissedFingerprints,
    unreadErrorCount,
    recordIncident: recordStudioIncident,
    mergeServerDiagnostics,
    markAllRead: markAllDiagnosticsRead,
    dismissIncident: dismissStudioIncident,
    restoreDismissed: restoreDismissedDiagnostics,
    clearAll: clearStudioDiagnostics,
  };
}
