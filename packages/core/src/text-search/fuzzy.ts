// Purpose: Implements reference-aligned fzy DP fuzzy scoring with finite exact-match scores and source-index highlight mapping.

import { foldWithIndexMap, type FoldedTextMap } from "./normalize.ts";

// Constants aligned with reference `fzy.js` (`vendor-CLhVQrjo.js` `z1e`/`B1e`).
const SCORE_MIN = -Number.MAX_VALUE;
const SCORE_GAP_LEADING = -0.005;
const SCORE_GAP_TRAILING = -0.005;
const SCORE_GAP_INNER = -0.01;
const SCORE_MATCH_CONSECUTIVE = 1.0;
const SCORE_MATCH_SLASH = 0.9;
const SCORE_MATCH_WORD = 0.8;
const SCORE_MATCH_CAPITAL = 0.7;
const SCORE_MATCH_DOT = 0.6;
// Intentional deviation from reference `fzy.js`: reference returns `+Infinity` when needle and haystack have
// equal length, which overflows arithmetic scaling (`Infinity * 0.5 === Infinity`) and lets an exact synonym
// tie or overtake a primary label. Lode keeps exact matches finite and separates match tiers explicitly.
const SCORE_EXACT_BONUS = 20.0;
const MAX_DP_HAYSTACK = 512;

export type MatchKind = "exact" | "prefix" | "wordPrefix" | "substring" | "fuzzy";

export type FuzzyMatch = Readonly<{
  kind: MatchKind;
  score: number;
  /** Matched UTF-16 indices in the original text (sorted, unique). */
  positions: readonly number[];
}>;

/** Fast ordered subsequence pre-check on already-folded strings (aligned with reference `ix`). */
export function isSubsequence(needle: string, haystack: string): boolean {
  if (needle.length === 0) {
    return true;
  }
  if (needle.length > haystack.length) {
    return false;
  }
  let pos = 0;
  for (let i = 0; i < needle.length; i += 1) {
    const found = haystack.indexOf(needle[i]!, pos);
    if (found === -1) {
      return false;
    }
    pos = found + 1;
  }
  return true;
}

function isWordSeparator(ch: string): boolean {
  return ch === " " || ch === "-" || ch === "_" || ch === ":" || ch === "(" || ch === ")" || ch === "#" || ch === "@";
}

function computeBonus(folded: string, wasUpper: readonly boolean[]): Float64Array {
  const m = folded.length;
  const bonus = new Float64Array(m);
  let lastCh = "/";
  let lastUpper = false;
  for (let i = 0; i < m; i += 1) {
    const ch = folded[i]!;
    const upper = wasUpper[i] === true;
    if (lastCh === "/") {
      bonus[i] = SCORE_MATCH_SLASH;
    } else if (isWordSeparator(lastCh)) {
      bonus[i] = SCORE_MATCH_WORD;
    } else if (lastCh === ".") {
      bonus[i] = SCORE_MATCH_DOT;
    } else if (!lastUpper && upper && lastCh >= "a" && lastCh <= "z") {
      bonus[i] = SCORE_MATCH_CAPITAL;
    } else {
      bonus[i] = 0;
    }
    lastCh = ch;
    lastUpper = upper;
  }
  return bonus;
}

function classifySingleMatch(needle: string, haystack: string): MatchKind {
  if (needle === haystack) {
    return "exact";
  }
  if (haystack.startsWith(needle)) {
    return "prefix";
  }
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    if (idx === 0 || isWordSeparator(haystack[idx - 1]!) || haystack[idx - 1] === "/" || haystack[idx - 1] === ".") {
      return "wordPrefix";
    }
    idx = haystack.indexOf(needle, idx + 1);
  }
  return haystack.includes(needle) ? "substring" : "fuzzy";
}

function mapSourcePositions(foldedPositions: readonly number[], map: FoldedTextMap): readonly number[] {
  const result: number[] = [];
  let prev = -1;
  for (const pos of foldedPositions) {
    const mapped = map.sourceIndices[pos];
    if (mapped !== undefined && mapped !== prev) {
      result.push(mapped);
      prev = mapped;
    }
  }
  return result;
}

function fzySingleFolded(needle: string, map: FoldedTextMap): FuzzyMatch | undefined {
  const haystack = map.folded;
  const n = needle.length;
  const m = haystack.length;
  if (n === 0 || m === 0 || n > m) {
    return undefined;
  }
  if (!isSubsequence(needle, haystack)) {
    return undefined;
  }

  const kind = classifySingleMatch(needle, haystack);
  if (n === m) {
    const allPos: number[] = [];
    for (let i = 0; i < m; i += 1) {
      allPos.push(i);
    }
    return {
      kind: "exact",
      score: SCORE_EXACT_BONUS + n * SCORE_MATCH_CONSECUTIVE,
      positions: mapSourcePositions(allPos, map),
    };
  }

  // Bound DP table size on very long text while preserving exact/substring matching.
  if (m > MAX_DP_HAYSTACK) {
    const found = haystack.indexOf(needle);
    if (found !== -1) {
      const positions: number[] = [];
      for (let i = 0; i < n; i += 1) {
        positions.push(found + i);
      }
      return {
        kind,
        score: n * SCORE_MATCH_CONSECUTIVE + (found === 0 ? SCORE_MATCH_SLASH : SCORE_GAP_LEADING * found),
        positions: mapSourcePositions(positions, map),
      };
    }
    const positions: number[] = [];
    let pos = 0;
    for (let i = 0; i < n; i += 1) {
      const at = haystack.indexOf(needle[i]!, pos);
      positions.push(at);
      pos = at + 1;
    }
    return {
      kind: "fuzzy",
      score: Math.max(-5, n * 0.25 + SCORE_GAP_INNER * (positions[n - 1]! - positions[0]!)),
      positions: mapSourcePositions(positions, map),
    };
  }

  const bonus = computeBonus(haystack, map.wasUpper);
  const D = new Float64Array(n * m);
  const M = new Float64Array(n * m);

  for (let i = 0; i < n; i += 1) {
    let prevScore = SCORE_MIN;
    const gapScore = i === n - 1 ? SCORE_GAP_TRAILING : SCORE_GAP_INNER;
    const rowOffset = i * m;
    const prevRowOffset = (i - 1) * m;
    const needleCh = needle[i]!;

    for (let j = 0; j < m; j += 1) {
      if (needleCh === haystack[j]!) {
        let score = SCORE_MIN;
        if (i === 0) {
          score = j * SCORE_GAP_LEADING + bonus[j]!;
        } else if (j > 0) {
          const diagD = D[prevRowOffset + j - 1]! + SCORE_MATCH_CONSECUTIVE;
          const diagM = M[prevRowOffset + j - 1]! + bonus[j]!;
          score = Math.max(diagD, diagM);
        }
        D[rowOffset + j] = score;
        prevScore = Math.max(score, prevScore + gapScore);
        M[rowOffset + j] = prevScore;
      } else {
        D[rowOffset + j] = SCORE_MIN;
        prevScore += gapScore;
        M[rowOffset + j] = prevScore;
      }
    }
  }

  const finalScore = M[(n - 1) * m + (m - 1)]!;
  if (finalScore <= SCORE_MIN / 2) {
    return undefined;
  }

  // Backtrack optimal match positions (aligned with reference `fzy.positions`).
  const foldedPositions = new Array<number>(n);
  let matchRequired = false;
  for (let i = n - 1, j = m - 1; i >= 0; i -= 1) {
    const rowOffset = i * m;
    for (; j >= 0; j -= 1) {
      if (D[rowOffset + j]! !== SCORE_MIN && (matchRequired || D[rowOffset + j]! === M[rowOffset + j]!)) {
        matchRequired = i > 0 && j > 0 && M[rowOffset + j]! === D[(i - 1) * m + j - 1]! + SCORE_MATCH_CONSECUTIVE;
        foldedPositions[i] = j;
        j -= 1;
        break;
      }
    }
  }

  return {
    kind,
    score: finalScore,
    positions: mapSourcePositions(foldedPositions, map),
  };
}

/** Fast-path fzy matcher for already-folded strings (transliteration/pinyin/kana/romaji) that do not need source highlight mapping. */
export function fzyMatchAlreadyFolded(foldedQuery: string, alreadyFolded: string): FuzzyMatch | undefined {
  if (foldedQuery === "" || alreadyFolded === "") {
    return undefined;
  }
  const map: FoldedTextMap = { folded: alreadyFolded, sourceIndices: [], wasUpper: [] };
  const direct = fzySingleFolded(foldedQuery, map);
  if (direct !== undefined) {
    return direct;
  }
  const tokens = foldedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return undefined;
  }
  let totalScore = 0;
  let allPrefixOrWord = true;
  for (const token of tokens) {
    const hit = fzySingleFolded(token, map);
    if (hit === undefined) {
      return undefined;
    }
    totalScore += hit.score;
    if (hit.kind !== "exact" && hit.kind !== "prefix" && hit.kind !== "wordPrefix") {
      allPrefixOrWord = false;
    }
  }
  return { kind: allPrefixOrWord ? "wordPrefix" : "fuzzy", score: totalScore / tokens.length - 0.15, positions: [] };
}

/**
 * Matches `query` against `rawText` using index-aligned Unicode folding (fixing reference `cafe` -> `Café noir`)
 * and `fzy` DP scoring, falling back to multi-token AND matching for whitespace-separated queries.
 */
export function fzyMatch(query: string, rawText: string, precomputedMap?: FoldedTextMap): FuzzyMatch | undefined {
  const foldedQuery = foldWithIndexMap(query.trim()).folded;
  if (foldedQuery === "") {
    return undefined;
  }
  const map = precomputedMap ?? foldWithIndexMap(rawText);
  const direct = fzySingleFolded(foldedQuery, map);
  if (direct !== undefined) {
    return direct;
  }

  const tokens = foldedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return undefined;
  }
  let totalScore = 0;
  let allPrefixOrWord = true;
  const posSet = new Set<number>();
  for (const token of tokens) {
    const hit = fzySingleFolded(token, map);
    if (hit === undefined) {
      return undefined;
    }
    totalScore += hit.score;
    if (hit.kind !== "exact" && hit.kind !== "prefix" && hit.kind !== "wordPrefix") {
      allPrefixOrWord = false;
    }
    for (const p of hit.positions) {
      posSet.add(p);
    }
  }
  const positions = [...posSet].sort((a, b) => a - b);
  return {
    kind: allPrefixOrWord ? "wordPrefix" : "fuzzy",
    score: totalScore / tokens.length - 0.15,
    positions,
  };
}
