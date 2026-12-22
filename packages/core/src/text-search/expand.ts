// Purpose: Expands text once for multi-script search (Unicode folding, acronyms, Chinese pinyin, Japanese kana/romaji) and scores queries.

import { fzyMatch, fzyMatchAlreadyFolded, isSubsequence, type FuzzyMatch, type MatchKind } from "./fuzzy.ts";
import { expandJapaneseReadings, hasJapaneseKanjiReader } from "./japanese.ts";
import {
  containsKana,
  extractWordAcronym,
  foldSearchText,
  foldWithIndexMap,
  stripKanaVoicing,
  type AcronymExtraction,
  type FoldedTextMap,
} from "./normalize.ts";
import { expandChinesePinyin } from "./pinyin.ts";

export type MatchSource = "literal" | "acronym" | "transliteration" | "looseKana";

export type ExpandedSearchText = Readonly<{
  raw: string;
  folded: string;
  foldedMap?: FoldedTextMap;
  acronym?: AcronymExtraction;
  pinyinSpaced: readonly string[];
  pinyinCompact: readonly string[];
  pinyinInitials: readonly string[];
  kanaReadings: readonly string[];
  romajiSpaced: readonly string[];
  romajiCompact: readonly string[];
  romajiInitials: readonly string[];
  looseKana?: string;
}>;

export type ExpandedMatchResult = Readonly<{
  kind: MatchKind;
  source: MatchSource;
  /** Coarse relevance tier (higher is better): 6 exact literal -> 1 loose kana. */
  tier: number;
  /** Finite score within the tier. */
  score: number;
  /** UTF-16 character indices in `expanded.raw` to highlight (populated for literal/acronym matches). */
  positions: readonly number[];
}>;

const EXPANSION_CACHE_LIMIT = 32768;
const expansionCache = new Map<string, ExpandedSearchText>();

/** Clears the in-memory expansion cache (e.g. after registering a new Japanese Kanji reader). */
export function clearSearchExpansionCache(): void {
  expansionCache.clear();
}

/** Expands `raw` into folded text, word/camelCase acronyms, Chinese pinyin, and Japanese kana/romaji representations. */
export function expandTextForSearch(raw: string): ExpandedSearchText {
  const cacheKey = `${hasJapaneseKanjiReader() ? "1" : "0"}:${raw}`;
  const cached = expansionCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const foldedMap = foldWithIndexMap(raw);
  const acronym = extractWordAcronym(raw);
  const pinyin = expandChinesePinyin(raw);
  const japanese = expandJapaneseReadings(raw);

  let looseKana: string | undefined;
  const kanaSource = containsKana(foldedMap.folded) ? foldedMap.folded : japanese.kanaReadings[0];
  if (kanaSource !== undefined) {
    const stripped = stripKanaVoicing(kanaSource);
    if (stripped !== "" && stripped !== kanaSource) {
      looseKana = stripped;
    }
  }

  const expanded: ExpandedSearchText = {
    raw,
    folded: foldedMap.folded,
    foldedMap,
    acronym,
    pinyinSpaced: pinyin.spaced,
    pinyinCompact: pinyin.compact,
    pinyinInitials: pinyin.initials,
    kanaReadings: japanese.kanaReadings,
    romajiSpaced: japanese.romajiSpaced,
    romajiCompact: japanese.romajiCompact,
    romajiInitials: japanese.romajiInitials,
    looseKana,
  };

  if (expansionCache.size >= EXPANSION_CACHE_LIMIT) {
    expansionCache.clear();
  }
  expansionCache.set(cacheKey, expanded);
  return expanded;
}

function tierFor(source: MatchSource, kind: MatchKind): number {
  if (source === "literal") {
    switch (kind) {
      case "exact":
        return 6;
      case "prefix":
        return 5;
      case "wordPrefix":
        return 4;
      case "substring":
        return 3;
      case "fuzzy":
        return 2;
    }
  }
  if (source === "acronym" || source === "transliteration") {
    switch (kind) {
      case "exact":
        return 4;
      case "prefix":
      case "wordPrefix":
        return 3;
      case "substring":
      case "fuzzy":
        return 2;
    }
  }
  return 1;
}

function sourcePreference(source: MatchSource): number {
  return source === "literal" ? 3 : source === "acronym" ? 2 : source === "transliteration" ? 1 : 0;
}

function betterMatch(candidate: ExpandedMatchResult, best: ExpandedMatchResult | undefined): boolean {
  if (best === undefined) {
    return true;
  }
  if (candidate.tier !== best.tier) {
    return candidate.tier > best.tier;
  }
  return candidate.source !== best.source && Math.abs(candidate.score - best.score) < 0.75
    ? sourcePreference(candidate.source) > sourcePreference(best.source)
    : candidate.score > best.score;
}

function scoreSingleToken(query: string, expanded: ExpandedSearchText): ExpandedMatchResult | undefined {
  const foldedQuery = foldSearchText(query.trim());
  if (foldedQuery === "") {
    return undefined;
  }

  let best: ExpandedMatchResult | undefined;
  const consider = (source: MatchSource, hit: FuzzyMatch | undefined, positions: readonly number[], bonus = 0) => {
    if (hit === undefined) {
      return;
    }
    const result: ExpandedMatchResult = {
      kind: hit.kind,
      source,
      tier: tierFor(source, hit.kind),
      score: hit.score + bonus,
      positions,
    };
    if (betterMatch(result, best)) {
      best = result;
    }
  };

  // Pre-check subsequence on `expanded.folded` in O(n) before calling `fzyMatch` so non-matching
  // deserialized rows avoid folding while matching rows preserve exact camelCase `wasUpper` bonuses.
  const literalHit =
    expanded.foldedMap !== undefined
      ? fzyMatch(foldedQuery, expanded.raw, expanded.foldedMap)
      : isSubsequence(foldedQuery, expanded.folded) ||
          (foldedQuery.includes(" ") &&
            foldedQuery
              .split(/\s+/)
              .filter(Boolean)
              .every((token) => isSubsequence(token, expanded.folded)))
        ? fzyMatch(foldedQuery, expanded.raw)
        : undefined;
  consider("literal", literalHit, literalHit?.positions ?? []);

  if (expanded.acronym !== undefined && foldedQuery.length >= 2) {
    const acronymHit =
      expanded.acronym.sourceIndices.length > 0
        ? fzyMatch(foldedQuery, expanded.acronym.text)
        : fzyMatchAlreadyFolded(foldedQuery, expanded.acronym.text);
    if (acronymHit !== undefined) {
      const mappedPositions =
        expanded.acronym.sourceIndices.length > 0
          ? acronymHit.positions
              .map((idx) => expanded.acronym!.sourceIndices[idx])
              .filter((idx): idx is number => idx !== undefined)
          : [];
      consider("acronym", acronymHit, mappedPositions);
    }
  }

  for (let i = 0; i < expanded.pinyinSpaced.length; i += 1) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, expanded.pinyinSpaced[i]!), [], i === 0 ? 0.15 : 0);
  }
  for (let i = 0; i < expanded.pinyinCompact.length; i += 1) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, expanded.pinyinCompact[i]!), [], i === 0 ? 0.15 : 0);
  }
  for (let i = 0; i < expanded.pinyinInitials.length; i += 1) {
    consider(
      "transliteration",
      fzyMatchAlreadyFolded(foldedQuery, expanded.pinyinInitials[i]!),
      [],
      i === 0 ? 0.15 : 0,
    );
  }

  for (const reading of expanded.kanaReadings) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, reading), [], 0.2);
  }
  for (const romaji of expanded.romajiSpaced) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, romaji), [], 0.15);
  }
  for (const romaji of expanded.romajiCompact) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, romaji), [], 0.15);
  }
  for (const initials of expanded.romajiInitials) {
    consider("transliteration", fzyMatchAlreadyFolded(foldedQuery, initials), [], 0.1);
  }

  // Loose voicing-stripped kana matching applies only when the query itself carries no explicit
  // voicing marks (e.g. `はん` -> `ばん`/`ぱん`), keeping local scoring aligned with FTS5 recall.
  if (expanded.looseKana !== undefined && containsKana(foldedQuery) && foldedQuery === stripKanaVoicing(foldedQuery)) {
    consider("looseKana", fzyMatchAlreadyFolded(foldedQuery, expanded.looseKana), []);
  }

  return best;
}

/** Scores `query` against a pre-expanded candidate text, including cross-script multi-token queries. */
export function scoreExpandedText(query: string, expanded: ExpandedSearchText): ExpandedMatchResult | undefined {
  const trimmed = query.trim();
  if (trimmed === "") {
    return undefined;
  }

  const single = scoreSingleToken(trimmed, expanded);
  if (single !== undefined) {
    return single;
  }

  const tokens = foldSearchText(trimmed).split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return undefined;
  }
  let minTier = Number.POSITIVE_INFINITY;
  let scoreSum = 0;
  let allLiteral = true;
  const positions = new Set<number>();
  for (const token of tokens) {
    const hit = scoreSingleToken(token, expanded);
    if (hit === undefined) {
      return undefined;
    }
    minTier = Math.min(minTier, hit.tier);
    scoreSum += hit.score;
    if (hit.source !== "literal" && hit.source !== "acronym") {
      allLiteral = false;
    }
    for (const pos of hit.positions) {
      positions.add(pos);
    }
  }
  return {
    kind: minTier >= 3 ? "wordPrefix" : "fuzzy",
    source: allLiteral ? "literal" : "transliteration",
    tier: Math.min(3, minTier),
    score: scoreSum / tokens.length - 0.2,
    positions: [...positions].sort((a, b) => a - b),
  };
}
