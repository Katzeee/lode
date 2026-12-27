// Purpose: Persists local non-synced Command Line Frecency scores with Node-safe fallback and bounded table pruning.

import {
  DEFAULT_FRECENCY_HALF_LIFE_MS,
  pruneFrecencyTable,
  readFrecencyScore,
  recordFrecencyUse,
  type FrecencyTable,
} from "@lode/core/text-search";

const STORAGE_KEY = "lode:command-frecency:v1";
const MAX_ENTRIES = 300;

let currentTable: FrecencyTable = loadInitialTable();

function getBrowserStorage(): Storage | undefined {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined" ? window.localStorage : undefined;
}

function loadInitialTable(): FrecencyTable {
  try {
    const raw = getBrowserStorage()?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return {};
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (parsed === null || typeof parsed !== "object") {
      return {};
    }
    const clean: Record<string, { score: number; lastUsedAt: number }> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value !== null &&
        typeof value === "object" &&
        typeof (value as { score?: unknown }).score === "number" &&
        typeof (value as { lastUsedAt?: unknown }).lastUsedAt === "number"
      ) {
        clean[key] = {
          score: (value as { score: number }).score,
          lastUsedAt: (value as { lastUsedAt: number }).lastUsedAt,
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function persistTable(table: FrecencyTable): void {
  try {
    getBrowserStorage()?.setItem(STORAGE_KEY, JSON.stringify(table));
  } catch {
    // Ignore storage quota or sandbox errors; in-memory state stays authoritative for this session.
  }
}

/** Records one Command Line execution against a stable action `frecencyKey`. */
export function recordCommandUse(frecencyKey: string, now: number = Date.now()): void {
  const nextEntry = recordFrecencyUse(currentTable[frecencyKey], now, DEFAULT_FRECENCY_HALF_LIFE_MS);
  currentTable = pruneFrecencyTable(
    { ...currentTable, [frecencyKey]: nextEntry },
    MAX_ENTRIES,
    now,
    DEFAULT_FRECENCY_HALF_LIFE_MS,
  );
  persistTable(currentTable);
}

/** Reads the decayed Frecency score for a stable action `frecencyKey`. */
export function readCommandFrecencyScore(frecencyKey: string, now: number = Date.now()): number {
  return readFrecencyScore(currentTable[frecencyKey], now, DEFAULT_FRECENCY_HALF_LIFE_MS);
}

/** Resets local command Frecency scores (used by deterministic unit tests). */
export function resetCommandFrecency(): void {
  currentTable = {};
  persistTable(currentTable);
}
