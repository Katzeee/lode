// Purpose: Formats structured journal dates into localized display labels while respecting user-renamed journal nodes.

import { sameAddress, type JournalDate, type JournalGranularity, type NodeAddress, type Workspace } from "@lode/core";
import type { Locale, Translator } from "../i18n/types.ts";
import { plainText } from "./workspace-helpers.ts";

const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

export function todayIsoDate(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function isoWeekInfo(date: string): { year: number; week: number } {
  const day = new Date(`${date}T00:00:00Z`);
  const thursday = new Date(day);
  thursday.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % DAYS_PER_WEEK));
  const year = thursday.getUTCFullYear();
  const januaryFourth = new Date(0);
  januaryFourth.setUTCFullYear(year, 0, 4);
  const yearStart = new Date(januaryFourth);
  yearStart.setUTCDate(januaryFourth.getUTCDate() - ((januaryFourth.getUTCDay() + 6) % DAYS_PER_WEEK));
  const week = Math.floor((thursday.getTime() - yearStart.getTime()) / (DAYS_PER_WEEK * MS_PER_DAY)) + 1;
  return { year, week };
}

export function canonicalJournalName(journal: JournalDate): string {
  const day = new Date(`${journal.date}T00:00:00Z`);
  switch (journal.granularity) {
    case "year":
      return String(isoWeekInfo(journal.date).year).padStart(4, "0");
    case "month":
      return journal.date.slice(0, 7);
    case "week":
      return `Week ${String(isoWeekInfo(journal.date).week).padStart(2, "0")}`;
    case "day": {
      const weekday = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(day);
      return `${journal.date} - ${weekday}`;
    }
  }
}

export function formatJournalDate(
  journal: JournalDate,
  locale: Locale,
  t: Translator,
  style: "full" | "compact" = "full",
): string {
  const day = new Date(`${journal.date}T00:00:00Z`);
  switch (journal.granularity) {
    case "year":
      return String(isoWeekInfo(journal.date).year);
    case "month":
      return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(day);
    case "week": {
      const { year, week } = isoWeekInfo(journal.date);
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

export function isCustomJournalName(journal: JournalDate, rawName: string): boolean {
  const trimmed = rawName.trim();
  return trimmed !== "" && trimmed !== canonicalJournalName(journal);
}

export function isUntitledNode(replica: Workspace, address: NodeAddress): boolean {
  if (
    sameAddress(address, replica.system.trash) ||
    sameAddress(address, replica.system.home) ||
    sameAddress(address, replica.system.schema) ||
    sameAddress(address, replica.system.library)
  ) {
    return false;
  }
  const raw = plainText(replica.readNodeHeader(address).name);
  return replica.readJournalDate(address) === undefined && raw.trim() === "";
}

export function nodeDisplayLabel(
  replica: Workspace,
  address: NodeAddress,
  locale: Locale,
  t: Translator,
  style: "full" | "compact" = "full",
): string {
  if (sameAddress(address, replica.system.trash)) {
    return t("nav.trash");
  }
  if (sameAddress(address, replica.system.library)) {
    return t("nav.library");
  }
  const raw = plainText(replica.readNodeHeader(address).name);
  const journal = replica.readJournalDate(address);
  if (journal !== undefined && !isCustomJournalName(journal, raw)) {
    return formatJournalDate(journal, locale, t, style);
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
