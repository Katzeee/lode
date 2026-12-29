// Purpose: Provides English messages for journal navigation, formatted labels, and default tag commands.

import type { JournalMessages } from "../journal-types.ts";

export const enJournalMessages: JournalMessages = {
  "journal.createDefaultDayTag": "Create default day tag",
  "journal.createDefaultWeekTag": "Create default week tag",
  "journal.createDefaultMonthTag": "Create default month tag",
  "journal.createDefaultYearTag": "Create default year tag",
  "journal.removeDefaultDayTag": "Remove default day tag",
  "journal.removeDefaultWeekTag": "Remove default week tag",
  "journal.removeDefaultMonthTag": "Remove default month tag",
  "journal.removeDefaultYearTag": "Remove default year tag",
  "journal.today": "Today",
  "journal.goToToday": "Go to Today",
  "journal.goToThisWeek": "Go to this week",
  "journal.goToThisMonth": "Go to this month",
  "journal.goToThisYear": "Go to this year",
  "journal.previousDay": "Previous day",
  "journal.nextDay": "Next day",
  "journal.previousWeek": "Previous week",
  "journal.nextWeek": "Next week",
  "journal.previousMonth": "Previous month",
  "journal.nextMonth": "Next month",
  "journal.previousYear": "Previous year",
  "journal.nextYear": "Next year",
  "journal.weekLabel": (week, year) => `Week ${week}, ${year}`,
  "journal.weekShort": (week) => `Week ${week}`,
};
