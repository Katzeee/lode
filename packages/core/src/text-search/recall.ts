// Purpose: Serializes expanded search text for SQLite caching and builds lossless FTS5 unigram recall tokens.

import type { ExpandedSearchText } from "./expand.ts";
import { foldSearchText } from "./normalize.ts";

/** Compact JSON-serializable snapshot stored inside the Daemon SQLite search index. */
export type SerializedExpandedText = Readonly<{
  r: string;
  f: string;
  a?: string;
  ps?: readonly string[];
  pc?: readonly string[];
  pi?: readonly string[];
  kr?: readonly string[];
  rs?: readonly string[];
  rc?: readonly string[];
  ri?: readonly string[];
  lk?: string;
}>;

export function serializeExpandedText(expanded: ExpandedSearchText): SerializedExpandedText {
  return {
    r: expanded.raw,
    f: expanded.folded,
    ...(expanded.acronym !== undefined ? { a: expanded.acronym.text } : {}),
    ...(expanded.pinyinSpaced.length > 0 ? { ps: expanded.pinyinSpaced } : {}),
    ...(expanded.pinyinCompact.length > 0 ? { pc: expanded.pinyinCompact } : {}),
    ...(expanded.pinyinInitials.length > 0 ? { pi: expanded.pinyinInitials } : {}),
    ...(expanded.kanaReadings.length > 0 ? { kr: expanded.kanaReadings } : {}),
    ...(expanded.romajiSpaced.length > 0 ? { rs: expanded.romajiSpaced } : {}),
    ...(expanded.romajiCompact.length > 0 ? { rc: expanded.romajiCompact } : {}),
    ...(expanded.romajiInitials.length > 0 ? { ri: expanded.romajiInitials } : {}),
    ...(expanded.looseKana !== undefined ? { lk: expanded.looseKana } : {}),
  };
}

export function deserializeExpandedText(data: SerializedExpandedText): ExpandedSearchText {
  return {
    raw: data.r,
    folded: data.f,
    acronym: data.a !== undefined ? { text: data.a, sourceIndices: [] } : undefined,
    pinyinSpaced: data.ps ?? [],
    pinyinCompact: data.pc ?? [],
    pinyinInitials: data.pi ?? [],
    kanaReadings: data.kr ?? [],
    romajiSpaced: data.rs ?? [],
    romajiCompact: data.rc ?? [],
    romajiInitials: data.ri ?? [],
    looseKana: data.lk,
  };
}

function collectUnigramTokens(text: string, into: Set<string>): void {
  for (const ch of text) {
    if (ch.trim() === "") {
      continue;
    }
    into.add(`u${ch.codePointAt(0)!.toString(16)}`);
  }
}

/**
 * Generates lossless single-codepoint FTS5 recall tokens across all expanded forms of a text.
 * Every subsequence, acronym, pinyin, kana, and romaji match is guaranteed to be recalled.
 */
export function buildRecallTokens(expanded: ExpandedSearchText): readonly string[] {
  const tokens = new Set<string>();
  collectUnigramTokens(expanded.folded, tokens);
  if (expanded.acronym !== undefined) {
    collectUnigramTokens(expanded.acronym.text, tokens);
  }
  for (const value of expanded.pinyinCompact) {
    collectUnigramTokens(value, tokens);
  }
  for (const value of expanded.pinyinInitials) {
    collectUnigramTokens(value, tokens);
  }
  for (const value of expanded.kanaReadings) {
    collectUnigramTokens(value, tokens);
  }
  for (const value of expanded.romajiCompact) {
    collectUnigramTokens(value, tokens);
  }
  for (const value of expanded.romajiInitials) {
    collectUnigramTokens(value, tokens);
  }
  if (expanded.looseKana !== undefined) {
    collectUnigramTokens(expanded.looseKana, tokens);
  }
  return [...tokens];
}

/** Builds FTS5 query unigram tokens for `query` matching `buildRecallTokens`. */
export function buildQueryRecallTokens(query: string): readonly string[] {
  const folded = foldSearchText(query.trim());
  const tokens = new Set<string>();
  collectUnigramTokens(folded, tokens);
  return [...tokens];
}
