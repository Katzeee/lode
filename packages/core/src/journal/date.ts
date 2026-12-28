// Purpose: Defines journal dates and computes canonical civil dates for their periods.

export type JournalGranularity = "year" | "month" | "week" | "day";

/** The period's first civil day: ISO week-year and week start on Monday. */
export type JournalDate = Readonly<{ date: string; granularity: JournalGranularity }>;

const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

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
