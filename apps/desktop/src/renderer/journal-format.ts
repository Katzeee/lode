// Purpose: Formats structured journal dates into localized display labels purely from node headers and journal dates.

import {
  isCustomJournalName,
  isoWeek,
  localIsoDate,
  parseJournalDate,
  sameAddress,
  type JournalDate,
  type JournalGranularity,
  type NodeAddress,
  type OutlineNameRun,
  type SystemNodes,
} from "@lode/core/client";
import type { Locale, Translator } from "../i18n/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { plainText } from "./workspace-helpers.ts";

export function formatJournalDate(
  journal: JournalDate,
  locale: Locale,
  t: Translator,
  style: "full" | "compact" = "full",
): string {
  const day = parseJournalDate(journal.date);
  switch (journal.granularity) {
    case "year":
      return String(isoWeek(day).year);
    case "month":
      return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(day);
    case "week": {
      const { year, number: week } = isoWeek(day);
      return style === "compact" ? t("journal.weekShort", week) : t("journal.weekLabel", week, year);
    }
    case "day":
      return new Intl.DateTimeFormat(
        locale,
        locale === "zh-CN"
          ? { year: "numeric", month: "long", day: "numeric", weekday: "long", timeZone: "UTC" }
          : { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" },
      ).format(day);
  }
}

export function isUntitledNode(
  system: SystemNodes,
  address: NodeAddress,
  name: readonly OutlineNameRun[],
  journalDate?: JournalDate,
): boolean {
  return sameAddress(address, system.trash) ||
    sameAddress(address, system.home) ||
    sameAddress(address, system.schema) ||
    sameAddress(address, system.library)
    ? false
    : journalDate === undefined && plainText(name).trim() === "";
}

export function nodeDisplayLabel(
  system: SystemNodes,
  address: NodeAddress,
  name: readonly OutlineNameRun[],
  journalDate: JournalDate | undefined,
  locale: Locale,
  t: Translator,
  style: "full" | "compact" = "full",
): string {
  if (sameAddress(address, system.trash)) {
    return t("nav.trash");
  }
  if (sameAddress(address, system.library)) {
    return t("nav.library");
  }
  const raw = plainText(name);
  if (journalDate !== undefined && !isCustomJournalName(journalDate, raw)) {
    return formatJournalDate(journalDate, locale, t, style);
  }
  return raw.trim() === "" ? t("nav.untitled") : raw;
}

export function journalNavigationLabels(
  granularity: JournalGranularity,
  t: Translator,
): Readonly<{ previous: string; next: string }> {
  switch (granularity) {
    case "day":
      return { previous: t("journal.previousDay"), next: t("journal.nextDay") };
    case "week":
      return { previous: t("journal.previousWeek"), next: t("journal.nextWeek") };
    case "month":
      return { previous: t("journal.previousMonth"), next: t("journal.nextMonth") };
    case "year":
      return { previous: t("journal.previousYear"), next: t("journal.nextYear") };
  }
}

/** Dispatches `findOrCreateJournalPart` with the local clock and opens the resolved journal node. */
export function openJournalPart(
  replica: EditorWorkspace,
  options: Readonly<{ date: string; granularity?: JournalGranularity; todayIso?: string }>,
  onOpenNode: (node: NodeAddress) => void,
): void {
  const todayIso = options.todayIso ?? localIsoDate();
  void replica
    .dispatch({ kind: "findOrCreateJournalPart", date: options.date, granularity: options.granularity, todayIso })
    .then((node) => {
      if (node !== undefined) {
        onOpenNode(node);
      }
    });
}
