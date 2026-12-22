// Purpose: Exposes the unified UI-free text normalization, transliteration, fuzzy scoring, recall, and Frecency kernel.

export {
  clearSearchExpansionCache,
  expandTextForSearch,
  scoreExpandedText,
  type ExpandedMatchResult,
  type ExpandedSearchText,
  type MatchSource,
} from "./expand.ts";
export {
  DEFAULT_FRECENCY_HALF_LIFE_MS,
  frecencyBoost,
  pruneFrecencyTable,
  readFrecencyScore,
  recordFrecencyUse,
  type FrecencyEntry,
  type FrecencyTable,
} from "./frecency.ts";
export { fzyMatch, isSubsequence, type FuzzyMatch, type MatchKind } from "./fuzzy.ts";
export {
  expandJapaneseReadings,
  getJapaneseKanjiReader,
  hasJapaneseKanjiReader,
  kanaToRomajiVariants,
  loadKuromojiKanjiReader,
  registerJapaneseKanjiReader,
  type JapaneseExpansion,
  type JapaneseKanjiReader,
} from "./japanese.ts";
export {
  containsHan,
  containsKana,
  extractWordAcronym,
  foldSearchText,
  foldWithIndexMap,
  katakanaToHiragana,
  normalizeWidthPreserveKana,
  stripKanaVoicing,
  type AcronymExtraction,
  type FoldedTextMap,
} from "./normalize.ts";
export { expandChinesePinyin, type PinyinExpansion } from "./pinyin.ts";
export {
  buildQueryRecallTokens,
  buildRecallTokens,
  deserializeExpandedText,
  serializeExpandedText,
  type SerializedExpandedText,
} from "./recall.ts";
