// Purpose: Expands Chinese Han text into contextual pinyin, syllable-spaced pinyin, initials, and bounded polyphone variants.

import { pinyin } from "pinyin-pro";
import { containsHan, foldSearchText } from "./normalize.ts";

export type PinyinExpansion = Readonly<{
  spaced: readonly string[];
  compact: readonly string[];
  initials: readonly string[];
}>;

const EMPTY_PINYIN: PinyinExpansion = {
  spaced: [],
  compact: [],
  initials: [],
};

const MAX_POLYPHONE_READINGS = 6;
const singleCharPinyinCache = new Map<string, readonly string[]>();

function isHanChar(ch: string): boolean {
  return containsHan(ch);
}

function readingsForHanChar(ch: string): readonly string[] {
  const cached = singleCharPinyinCache.get(ch);
  if (cached !== undefined) {
    return cached;
  }
  const raw = pinyin(ch, { toneType: "none", multiple: true, type: "array", v: true });
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = item.trim().toLowerCase();
    if (clean !== "" && !seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  singleCharPinyinCache.set(ch, unique);
  return unique;
}

type Segment =
  | Readonly<{ isHan: true; primary: string; alternatives: readonly string[] }>
  | Readonly<{ isHan: false; text: string }>;

function pushUnique(target: string[], seen: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (trimmed !== "" && !seen.has(trimmed)) {
    seen.add(trimmed);
    target.push(trimmed);
  }
}

/** Expands text containing Han characters into contextual full pinyin, syllable-spaced forms, initials, and polyphone variants. */
export function expandChinesePinyin(text: string): PinyinExpansion {
  if (!containsHan(text)) {
    return EMPTY_PINYIN;
  }

  // Segment text into alternating Han runs and non-Han runs so contextual pinyin-pro phrase readings stay accurate.
  const segments: Segment[] = [];
  let nonHanBuffer = "";
  let hanBuffer = "";

  const flushNonHan = () => {
    if (nonHanBuffer !== "") {
      const folded = foldSearchText(nonHanBuffer).trim();
      if (folded !== "") {
        segments.push({ isHan: false, text: folded });
      }
      nonHanBuffer = "";
    }
  };

  const flushHan = () => {
    if (hanBuffer === "") {
      return;
    }
    const chars = [...hanBuffer];
    const contextual = pinyin(hanBuffer, { toneType: "none", type: "array", v: true });
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i]!;
      const primary = (contextual[i] ?? "").trim().toLowerCase();
      const all = readingsForHanChar(ch);
      const ordered = primary !== "" ? [primary, ...all.filter((alt) => alt !== primary)] : all;
      if (ordered.length > 0) {
        segments.push({ isHan: true, primary: ordered[0]!, alternatives: ordered });
      }
    }
    hanBuffer = "";
  };

  for (const ch of text) {
    if (isHanChar(ch)) {
      flushNonHan();
      hanBuffer += ch;
    } else {
      flushHan();
      nonHanBuffer += ch;
    }
  }
  flushHan();
  flushNonHan();

  if (segments.length === 0) {
    return EMPTY_PINYIN;
  }

  // Start with the contextual primary syllable sequence, then add bounded polyphone alternatives.
  const primarySyllables = segments.map((seg) => (seg.isHan ? seg.primary : seg.text));
  const readings: string[][] = [primarySyllables];
  const readingKeys = new Set<string>([primarySyllables.join(" ")]);

  // First add single-position polyphone swaps so every common polyphone (e.g. 重 in 重命名) is guaranteed representation.
  for (let i = 0; i < segments.length && readings.length < MAX_POLYPHONE_READINGS; i += 1) {
    const seg = segments[i]!;
    if (!seg.isHan || seg.alternatives.length <= 1) {
      continue;
    }
    for (let k = 1; k < seg.alternatives.length && readings.length < MAX_POLYPHONE_READINGS; k += 1) {
      const candidate = [...primarySyllables];
      candidate[i] = seg.alternatives[k]!;
      const key = candidate.join(" ");
      if (!readingKeys.has(key)) {
        readingKeys.add(key);
        readings.push(candidate);
      }
    }
  }

  const spaced: string[] = [];
  const compact: string[] = [];
  const initials: string[] = [];
  const spacedSeen = new Set<string>();
  const compactSeen = new Set<string>();
  const initialsSeen = new Set<string>();

  for (const syllables of readings) {
    pushUnique(spaced, spacedSeen, syllables.join(" "));
    pushUnique(compact, compactSeen, syllables.join("").replaceAll(/\s+/g, ""));
    const init = syllables.map((part) => part.trim()[0] ?? "").join("");
    if (init.length >= 2) {
      pushUnique(initials, initialsSeen, init);
    }
  }

  return { spaced, compact, initials };
}
