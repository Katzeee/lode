// Purpose: Declares the strict message catalog shape for journal navigation, labels, and default tag commands.

export type JournalMessages = Readonly<{
  "journal.createDefaultDayTag": string;
  "journal.createDefaultWeekTag": string;
  "journal.createDefaultMonthTag": string;
  "journal.createDefaultYearTag": string;
  "journal.removeDefaultDayTag": string;
  "journal.removeDefaultWeekTag": string;
  "journal.removeDefaultMonthTag": string;
  "journal.removeDefaultYearTag": string;
  "journal.today": string;
  "journal.goToToday": string;
  "journal.goToThisWeek": string;
  "journal.goToThisMonth": string;
  "journal.goToThisYear": string;
  "journal.previousDay": string;
  "journal.nextDay": string;
  "journal.previousWeek": string;
  "journal.nextWeek": string;
  "journal.previousMonth": string;
  "journal.nextMonth": string;
  "journal.previousYear": string;
  "journal.nextYear": string;
  "journal.weekLabel": (week: number, year: number) => string;
  "journal.weekShort": (week: number) => string;
}>;
