// Purpose: Implements pure exponential-decay Frecency scoring and pruning decoupled from storage.

export type FrecencyEntry = Readonly<{
  score: number;
  lastUsedAt: number;
}>;

export type FrecencyTable = Readonly<Record<string, FrecencyEntry>>;

/** Default half-life of 14 days so recent usage leads while older frequent commands decay smoothly. */
export const DEFAULT_FRECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

/** Computes the decayed Frecency score of `entry` at timestamp `now`. */
export function readFrecencyScore(
  entry: FrecencyEntry | undefined,
  now: number,
  halfLifeMs: number = DEFAULT_FRECENCY_HALF_LIFE_MS,
): number {
  if (entry === undefined || !Number.isFinite(entry.score) || entry.score <= 0) {
    return 0;
  }
  const elapsed = Math.max(0, now - entry.lastUsedAt);
  return elapsed === 0 || halfLifeMs <= 0 ? entry.score : entry.score * 0.5 ** (elapsed / halfLifeMs);
}

/** Records one use at timestamp `now`, decaying any prior score before incrementing by 1. */
export function recordFrecencyUse(
  entry: FrecencyEntry | undefined,
  now: number,
  halfLifeMs: number = DEFAULT_FRECENCY_HALF_LIFE_MS,
): FrecencyEntry {
  return {
    score: readFrecencyScore(entry, now, halfLifeMs) + 1,
    lastUsedAt: now,
  };
}

/**
 * Converts a raw Frecency score into a bounded, logarithmic tie-break boost for Command Line ranking
 * so habitual commands float ahead within the same match tier without overriding exact or primary hits.
 */
export function frecencyBoost(score: number): number {
  return !Number.isFinite(score) || score <= 0 ? 0 : Math.min(2.4, Math.log1p(score) * 0.55);
}

/** Prunes a Frecency table to at most `maxEntries` entries ranked by decayed score at `now`. */
export function pruneFrecencyTable(
  table: FrecencyTable,
  maxEntries: number,
  now: number,
  halfLifeMs: number = DEFAULT_FRECENCY_HALF_LIFE_MS,
): FrecencyTable {
  const keys = Object.keys(table);
  if (keys.length <= maxEntries) {
    return table;
  }
  const kept = keys
    .map((key) => ({ key, entry: table[key]!, score: readFrecencyScore(table[key], now, halfLifeMs) }))
    .sort((a, b) => b.score - a.score || b.entry.lastUsedAt - a.entry.lastUsedAt)
    .slice(0, maxEntries);
  const next: Record<string, FrecencyEntry> = {};
  for (const { key, entry } of kept) {
    next[key] = entry;
  }
  return next;
}
