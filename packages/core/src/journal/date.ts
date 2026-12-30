// Purpose: Defines journal dates and computes canonical civil dates for their periods.

export type JournalGranularity = "year" | "month" | "week" | "day";

export const JOURNAL_GRANULARITIES: readonly JournalGranularity[] = ["day", "week", "month", "year"];

/** Workspace-scoped timezone setting driving "Today" and relative civil dates in one workspace. */
export type WorkspaceTimezoneSetting = Readonly<{ mode: "auto" }> | Readonly<{ mode: "manual"; timezone: string }>;

/** Whether two workspace timezone settings represent the same Auto or canonical Manual selection. */
export function sameTimezoneSetting(a: WorkspaceTimezoneSetting, b: WorkspaceTimezoneSetting): boolean {
  return a.mode === b.mode && (a.mode === "auto" || (b.mode === "manual" && a.timezone === b.timezone));
}

/** The period's first civil day: ISO week-year and week start on Monday. */
export type JournalDate = Readonly<{ date: string; granularity: JournalGranularity }>;

const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

/** Canonicalizes a valid IANA timezone identifier (for example `"Asia/Shanghai"` or `"UTC"`), or returns `undefined`. */
export function normalizeIanaTimezone(input: string): string | undefined {
  const trimmed = input.trim();
  if (trimmed === "" || /^[+-]/u.test(trimmed)) {
    return undefined;
  }
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions().timeZone;
    return resolved && !/^[+-]/u.test(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

/** Returns the host environment's current IANA timezone identifier (falling back to `"UTC"`). */
export function systemIanaTimezone(): string {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Returns the civil calendar date (`YYYY-MM-DD`) in `timeZone` (or host local timezone when omitted). */
export function isoDateInTimezone(timeZone?: string, now: Date = new Date()): string {
  const canonical = timeZone === undefined ? undefined : normalizeIanaTimezone(timeZone);
  if (canonical === undefined) {
    return localIsoDate(now);
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: canonical,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value ?? "0001";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year.padStart(4, "0")}-${month}-${day}`;
}

/** Resolves the effective IANA timezone for a workspace setting, falling back to `systemTimezone` or host timezone. */
export function effectiveWorkspaceTimezone(setting: WorkspaceTimezoneSetting, systemTimezone?: string): string {
  if (setting.mode === "manual") {
    return normalizeIanaTimezone(setting.timezone) ?? systemTimezone ?? systemIanaTimezone();
  }
  return (systemTimezone !== undefined ? normalizeIanaTimezone(systemTimezone) : undefined) ?? systemIanaTimezone();
}

/** Resolves "Today" (`YYYY-MM-DD`) for a workspace timezone setting at `now`. */
export function resolveWorkspaceTodayIso(
  setting: WorkspaceTimezoneSetting,
  now: Date = new Date(),
  systemTimezone?: string,
): string {
  return isoDateInTimezone(effectiveWorkspaceTimezone(setting, systemTimezone), now);
}

/** Returns the local civil calendar date (`YYYY-MM-DD`) for `now` (defaults to current wall clock). */
export function localIsoDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseJournalDate(date: string): Date {
  const day = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
    !Number.isFinite(day.getTime()) ||
    day.getUTCFullYear() < 1 ||
    day.toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError("A journal date must be a valid YYYY-MM-DD calendar date in years 0001–9999");
  }
  return day;
}

export function journalDate(day: Date, granularity: JournalGranularity): JournalDate {
  const year = day.getUTCFullYear();
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new RangeError("The journal date is outside years 0001–9999");
  }
  return { date: day.toISOString().slice(0, 10), granularity };
}

function mondayOf(day: Date): Date {
  const monday = new Date(day);
  monday.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % DAYS_PER_WEEK));
  return monday;
}

export function isoYearStart(year: number): Date {
  const januaryFourth = new Date(0);
  januaryFourth.setUTCFullYear(year, 0, 4);
  return mondayOf(januaryFourth);
}

export function isoWeek(day: Date): { year: number; number: number; monday: Date } {
  const monday = mondayOf(day);
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const year = thursday.getUTCFullYear();
  const number = Math.floor((monday.getTime() - isoYearStart(year).getTime()) / (DAYS_PER_WEEK * MS_PER_DAY)) + 1;
  return { year, number, monday };
}

/** Canonical stored name generated for a journal period node before any user rename. */
export function canonicalJournalName(journal: JournalDate): string {
  const day = parseJournalDate(journal.date);
  switch (journal.granularity) {
    case "year":
      return String(isoWeek(day).year).padStart(4, "0");
    case "month":
      return journal.date.slice(0, 7);
    case "week":
      return `Week ${String(isoWeek(day).number).padStart(2, "0")}`;
    case "day": {
      const weekday = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(day);
      return `${journal.date} - ${weekday}`;
    }
  }
}

/** Whether a journal period node's stored name was customized away from its canonical period label. */
export function isCustomJournalName(journal: JournalDate, rawName: string): boolean {
  const trimmed = rawName.trim();
  return trimmed !== "" && trimmed !== canonicalJournalName(journal);
}

/** Moves by whole periods, including across ISO week-years, leap days and short months. */
export function shiftJournalDate(date: string, granularity: JournalGranularity, offset: number): JournalDate {
  if (!Number.isSafeInteger(offset)) {
    throw new RangeError("A journal offset must be a safe integer");
  }
  const day = parseJournalDate(date);
  switch (granularity) {
    case "day":
      day.setUTCDate(day.getUTCDate() + offset);
      return journalDate(day, granularity);
    case "week": {
      const monday = mondayOf(day);
      monday.setUTCDate(monday.getUTCDate() + offset * DAYS_PER_WEEK);
      return journalDate(monday, granularity);
    }
    case "month":
      day.setUTCMonth(day.getUTCMonth() + offset, 1);
      return journalDate(day, granularity);
    case "year":
      return journalDate(isoYearStart(isoWeek(day).year + offset), granularity);
  }
}
