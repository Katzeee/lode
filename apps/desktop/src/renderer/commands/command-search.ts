// Purpose: Indexes command labels across all loaded locales and centralized synonyms, scoring queries with finite tiers and Frecency.

import {
  expandTextForSearch,
  frecencyBoost,
  scoreExpandedText,
  type ExpandedMatchResult,
} from "@lode/core/text-search";
import { commandSynonymsForKey } from "../../i18n/command-synonyms.ts";
import { createTranslator, supportedLocales, type Locale, type MessageKey, type Translator } from "../../i18n/index.ts";
import { readCommandFrecencyScore } from "../command-frecency.ts";
import type { LabelSpec } from "./types.ts";

export type MatchedCommandAlias = Readonly<{
  text: string;
  positions: readonly number[];
}>;

export type CommandSearchMatch = Readonly<{
  tier: number;
  score: number;
  highlightPositions: readonly number[];
  matchedAlias?: MatchedCommandAlias;
}>;

type CandidateOrigin = "primary" | "secondary" | "synonym";
type CommandCandidate = Readonly<{ origin: CandidateOrigin; text: string }>;

const LOCALE_TRANSLATORS: Readonly<Record<Locale, Translator>> = Object.fromEntries(
  supportedLocales.map((locale) => [locale, createTranslator(locale)]),
) as Readonly<Record<Locale, Translator>>;

export function renderLabelSpec(spec: LabelSpec, t: Translator): string {
  return typeof spec === "string" ? (t as (key: MessageKey) => string)(spec) : spec.render(t);
}

export function specMessageKey(spec: LabelSpec): MessageKey {
  return typeof spec === "string" ? spec : spec.key;
}

export function formatSubcommandLabel(parentSpec: LabelSpec, itemSpec: LabelSpec, t: Translator): string {
  const parentLabel = renderLabelSpec(parentSpec, t);
  const itemLabel = renderLabelSpec(itemSpec, t);
  return itemLabel.includes(":") || itemLabel.startsWith(parentLabel) ? itemLabel : `${parentLabel}: ${itemLabel}`;
}

function commandEffectiveTier(origin: CandidateOrigin, hit: ExpandedMatchResult): number {
  if (hit.tier === 1) {
    return 1;
  }
  if (origin === "primary") {
    switch (hit.tier) {
      case 6:
        return 10;
      case 5:
        return 9;
      case 4:
        return 8;
      case 3:
        return 6;
      default:
        return 5;
    }
  }
  if (origin === "secondary") {
    switch (hit.tier) {
      case 6:
        return 8;
      case 5:
        return 7;
      case 4:
        return 6;
      case 3:
        return 5;
      default:
        return 3;
    }
  }
  return hit.tier >= 5 ? 4 : 2;
}

function originWeight(origin: CandidateOrigin): number {
  return origin === "primary" ? 1.0 : origin === "secondary" ? 0.75 : 0.5;
}

function buildCommandCandidates(
  activeLocale: Locale,
  primaryText: string,
  renderForLocale: (t: Translator) => string,
  synonymKeys: readonly MessageKey[],
): readonly CommandCandidate[] {
  const candidates: CommandCandidate[] = [{ origin: "primary", text: primaryText }];
  const seen = new Set<string>([primaryText]);

  for (const locale of supportedLocales) {
    if (locale === activeLocale) {
      continue;
    }
    const text = renderForLocale(LOCALE_TRANSLATORS[locale]);
    if (text !== "" && !seen.has(text)) {
      seen.add(text);
      candidates.push({ origin: "secondary", text });
    }
  }

  for (const key of synonymKeys) {
    for (const synonym of commandSynonymsForKey(key)) {
      if (!seen.has(synonym)) {
        seen.add(synonym);
        candidates.push({ origin: "synonym", text: synonym });
      }
    }
  }

  return candidates;
}

/** Scores one command across its active-locale label, all secondary locales, and centralized synonyms plus Frecency. */
export function scoreCommandCandidates(
  query: string,
  activeLocale: Locale,
  primaryText: string,
  renderForLocale: (t: Translator) => string,
  synonymKeys: readonly MessageKey[],
  frecencyKey: string,
  now: number,
): CommandSearchMatch | undefined {
  const candidates = buildCommandCandidates(activeLocale, primaryText, renderForLocale, synonymKeys);
  const boost = frecencyBoost(readCommandFrecencyScore(frecencyKey, now));
  let best: CommandSearchMatch | undefined;

  for (const candidate of candidates) {
    const hit = scoreExpandedText(query, expandTextForSearch(candidate.text));
    if (hit === undefined) {
      continue;
    }
    const tier = commandEffectiveTier(candidate.origin, hit);
    const score = hit.score * originWeight(candidate.origin) + boost;
    if (best === undefined || tier > best.tier || (tier === best.tier && score > best.score)) {
      best = {
        tier,
        score,
        highlightPositions: candidate.origin === "primary" ? hit.positions : [],
        matchedAlias: candidate.origin === "primary" ? undefined : { text: candidate.text, positions: hit.positions },
      };
    }
  }

  return best;
}
