// Purpose: Converts Japanese kana and (via pluggable IPADIC tokenizer) kanji into normalized hiragana and IME-friendly romaji variants.

import { TokenizerBuilder, type LoaderConfig } from "@patdx/kuromoji";
import { DIGRAPH_ROMAJI, MONOGRAPH_ROMAJI } from "./kana-tables.ts";
import { containsHan, containsKana, katakanaToHiragana, normalizeWidthPreserveKana } from "./normalize.ts";

export type JapaneseKanjiReader = (text: string) => readonly string[];

let registeredKanjiReader: JapaneseKanjiReader | undefined;

export function registerJapaneseKanjiReader(reader: JapaneseKanjiReader | undefined): void {
  registeredKanjiReader = reader;
}

export function getJapaneseKanjiReader(): JapaneseKanjiReader | undefined {
  return registeredKanjiReader;
}

export function hasJapaneseKanjiReader(): boolean {
  return registeredKanjiReader !== undefined;
}

/** Loads a Kuromoji IPADIC tokenizer through the caller's environment-specific dictionary loader. */
export async function loadKuromojiKanjiReader(loader: LoaderConfig): Promise<JapaneseKanjiReader> {
  const tokenizer = await new TokenizerBuilder({ loader }).build();
  return (text: string): readonly string[] => {
    const tokens = tokenizer.tokenize(text);
    const readings: string[] = [];
    for (const token of tokens) {
      const reading = token.reading !== undefined && token.reading !== "*" ? token.reading : token.surface_form;
      if (reading !== "") {
        readings.push(reading);
      }
    }
    return readings;
  };
}

const MAX_ROMAJI_VARIANTS = 4;

function lastVowelOf(text: string): string {
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i]!;
    if (ch === "a" || ch === "i" || ch === "u" || ch === "e" || ch === "o") {
      return ch;
    }
  }
  return "";
}

function appendVariant(acc: string[], options: readonly string[], maxVariants: number): string[] {
  if (options.length === 1) {
    const piece = options[0]!;
    return acc.map((prefix) => `${prefix}${piece}`);
  }
  const next: string[] = [];
  const seen = new Set<string>();
  for (const prefix of acc) {
    for (const option of options) {
      const combined = `${prefix}${option}`;
      if (!seen.has(combined)) {
        seen.add(combined);
        next.push(combined);
        if (next.length >= maxVariants) {
          return next;
        }
      }
    }
  }
  return next;
}

/** Converts normalized hiragana/katakana text into primary Hepburn and bounded IME-variant romaji strings. */
export function kanaToRomajiVariants(text: string): readonly string[] {
  const hiragana = katakanaToHiragana(normalizeWidthPreserveKana(text));
  let variants = [""];

  for (let i = 0; i < hiragana.length;) {
    const ch = hiragana[i]!;

    if (ch === "っ") {
      const nextPair = hiragana.slice(i + 1, i + 3);
      const nextSingle = hiragana[i + 1] ?? "";
      const nextRomaji = DIGRAPH_ROMAJI[nextPair] ?? MONOGRAPH_ROMAJI[nextSingle];
      if (nextRomaji !== undefined) {
        const doubled = nextRomaji.map((r) => {
          const lead = r[0] ?? "";
          if (lead === "c" && r.startsWith("ch")) {
            return `t${r}`;
          }
          return lead !== "" && !"aiueo".includes(lead) ? `${lead}${r}` : r;
        });
        const firstNext = nextRomaji[0];
        const alt = firstNext !== undefined && firstNext.startsWith("ch") ? [`${firstNext[0]}${firstNext}`] : [];
        variants = appendVariant(variants, [...doubled, ...alt], MAX_ROMAJI_VARIANTS);
        i += DIGRAPH_ROMAJI[nextPair] !== undefined ? 3 : 2;
        continue;
      }
      variants = appendVariant(variants, ["tsu"], MAX_ROMAJI_VARIANTS);
      i += 1;
      continue;
    }

    if (ch === "ー") {
      variants = variants.map((prefix) => `${prefix}${lastVowelOf(prefix)}`);
      i += 1;
      continue;
    }

    const pair = hiragana.slice(i, i + 2);
    const digraph = pair.length === 2 ? DIGRAPH_ROMAJI[pair] : undefined;
    if (digraph !== undefined) {
      variants = appendVariant(variants, digraph, MAX_ROMAJI_VARIANTS);
      i += 2;
      continue;
    }

    if (ch === "ん") {
      const nextPair = hiragana.slice(i + 1, i + 3);
      const nextSingle = hiragana[i + 1] ?? "";
      const nextRomaji = DIGRAPH_ROMAJI[nextPair]?.[0] ?? MONOGRAPH_ROMAJI[nextSingle]?.[0] ?? "";
      const lead = nextRomaji[0] ?? "";
      const needsDouble = lead === "" || "aiueoyn".includes(lead);
      variants = appendVariant(variants, needsDouble ? ["n", "nn"] : ["n"], MAX_ROMAJI_VARIANTS);
      i += 1;
      continue;
    }

    const mono = MONOGRAPH_ROMAJI[ch];
    if (mono !== undefined) {
      variants = appendVariant(variants, mono, MAX_ROMAJI_VARIANTS);
      i += 1;
      continue;
    }

    variants = appendVariant(variants, [ch.toLowerCase()], MAX_ROMAJI_VARIANTS);
    i += 1;
  }

  return variants.filter((entry) => entry.trim() !== "");
}

export type JapaneseExpansion = Readonly<{
  kanaReadings: readonly string[];
  romajiSpaced: readonly string[];
  romajiCompact: readonly string[];
  romajiInitials: readonly string[];
}>;

const EMPTY_JAPANESE: JapaneseExpansion = {
  kanaReadings: [],
  romajiSpaced: [],
  romajiCompact: [],
  romajiInitials: [],
};

function uniqueStrings(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed !== "" && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/** Expands Japanese kana and (when the IPADIC reader is registered) kanji text into hiragana and romaji forms. */
export function expandJapaneseReadings(text: string): JapaneseExpansion {
  const normalized = normalizeWidthPreserveKana(text);
  const hasKana = containsKana(normalized);
  const hasHan = containsHan(normalized);
  if (!hasKana && !hasHan) {
    return EMPTY_JAPANESE;
  }

  const kanaReadings: string[] = [];
  const romajiSpaced: string[] = [];
  const romajiCompact: string[] = [];
  const romajiInitials: string[] = [];

  if (hasKana && !hasHan) {
    const hira = katakanaToHiragana(normalized).toLowerCase();
    kanaReadings.push(hira);
    for (const variant of kanaToRomajiVariants(hira)) {
      romajiCompact.push(variant.replaceAll(/\s+/g, ""));
      romajiSpaced.push(variant);
    }
  }

  if (hasHan && registeredKanjiReader !== undefined) {
    const tokens = registeredKanjiReader(normalized);
    if (tokens.length > 0) {
      const hiraTokens = tokens.map((token) => katakanaToHiragana(normalizeWidthPreserveKana(token)).toLowerCase());
      const joinedKana = hiraTokens.join("");
      const spacedKana = hiraTokens.join(" ");
      if (containsKana(joinedKana)) {
        kanaReadings.push(joinedKana);
        if (spacedKana !== joinedKana) {
          kanaReadings.push(spacedKana);
        }
        const primaryTokens = hiraTokens.map((token) => kanaToRomajiVariants(token)[0] ?? "").filter(Boolean);
        if (primaryTokens.length > 0) {
          romajiSpaced.push(primaryTokens.join(" "));
          romajiCompact.push(primaryTokens.join(""));
          if (primaryTokens.length >= 2) {
            const initials = primaryTokens.map((token) => token[0]!).join("");
            if (initials.length >= 2) {
              romajiInitials.push(initials);
            }
          }
        }
        for (const variant of kanaToRomajiVariants(joinedKana)) {
          romajiCompact.push(variant.replaceAll(/\s+/g, ""));
        }
      }
    }
  } else if (hasKana && hasHan) {
    const hira = katakanaToHiragana(normalized).toLowerCase();
    kanaReadings.push(hira);
    for (const variant of kanaToRomajiVariants(hira)) {
      romajiSpaced.push(variant);
      romajiCompact.push(variant.replaceAll(/\s+/g, ""));
    }
  }

  return {
    kanaReadings: uniqueStrings(kanaReadings),
    romajiSpaced: uniqueStrings(romajiSpaced),
    romajiCompact: uniqueStrings(romajiCompact),
    romajiInitials: uniqueStrings(romajiInitials),
  };
}
