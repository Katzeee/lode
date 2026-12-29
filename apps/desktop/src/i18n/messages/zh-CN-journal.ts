// Purpose: Provides Simplified Chinese messages for journal navigation, formatted labels, and default tag commands.

import type { JournalMessages } from "../journal-types.ts";

export const zhCNJournalMessages: JournalMessages = {
  "journal.createDefaultDayTag": "创建默认日期标签",
  "journal.createDefaultWeekTag": "创建默认周标签",
  "journal.createDefaultMonthTag": "创建默认月标签",
  "journal.createDefaultYearTag": "创建默认年标签",
  "journal.removeDefaultDayTag": "移除默认日期标签",
  "journal.removeDefaultWeekTag": "移除默认周标签",
  "journal.removeDefaultMonthTag": "移除默认月标签",
  "journal.removeDefaultYearTag": "移除默认年标签",
  "journal.today": "今天",
  "journal.goToToday": "回到今天",
  "journal.goToThisWeek": "前往本周",
  "journal.goToThisMonth": "前往本月",
  "journal.goToThisYear": "前往今年",
  "journal.previousDay": "上一天",
  "journal.nextDay": "下一天",
  "journal.previousWeek": "上一周",
  "journal.nextWeek": "下一周",
  "journal.previousMonth": "上个月",
  "journal.nextMonth": "下个月",
  "journal.previousYear": "上一年",
  "journal.nextYear": "下一年",
  "journal.weekLabel": (week, year) => `${year}年 第 ${week} 周`,
  "journal.weekShort": (week) => `第 ${week} 周`,
};
