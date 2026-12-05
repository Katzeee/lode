// Purpose: Guards the reference calendar paths, undo and deletion, and concurrent date creation.

import { deepStrictEqual, notStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  create,
  deleteOccurrence,
  editLineText,
  editText,
  findOrCreateAdjacentJournalPart,
  findOrCreateJournalPart,
  mergeBackward,
  shiftJournalDate,
  type NodeId,
} from "../index.ts";

const date = "2021-01-01";

test("Today creates an ISO week-year → week → day outline and the sidebar leaves Calendar collapsed", () => {
  using workspace = replica();
  const home = workspace.system.home;
  const ordinary = workspace.execute(create, home)!;
  workspace.execute(editText, ordinary, [{ insert: date }]);
  strictEqual(workspace.findJournalPart(date), undefined);
  throws(() => workspace.execute(findOrCreateJournalPart, "2021-02-29"), /valid YYYY-MM-DD/);
  const day = workspace.execute(findOrCreateJournalPart, date);
  notStrictEqual(day, ordinary);
  strictEqual(workspace.findJournalPart(date), day);
  strictEqual(workspace.execute(findOrCreateJournalPart, date), day);

  const calendar = workspace.readSidebarRows(home).find((row) => row.kind === "journal");
  ok(calendar);
  strictEqual(calendar.hasChildren, false);
  deepStrictEqual(workspace.readSidebarRows(calendar.node), []);
  const year = workspace.readOutline(calendar.node).rows[0]!;
  const week = workspace.readOutline(year.node).rows[0]!;
  const daily = workspace.readOutline(week.node).rows[0]!;
  deepStrictEqual(
    [year, week, daily].map(({ name, kind }) => [name[0]?.text, kind]),
    [
      ["2020", "journalPart"],
      ["Week 53", "journalPart"],
      ["2021-01-01 - Friday", "journalPart"],
    ],
  );
  strictEqual(daily.node, day);
  deepStrictEqual(
    [calendar, year, week, daily].map(({ node }) => workspace.readJournalDate(node)),
    [
      undefined,
      { date: "2019-12-30", granularity: "year" },
      { date: "2020-12-28", granularity: "week" },
      { date, granularity: "day" },
    ],
  );
  strictEqual(workspace.execute(deleteOccurrence, calendar), false);
  strictEqual(workspace.undo(), true);
  strictEqual(workspace.findJournalPart(date), undefined);
  strictEqual(workspace.readJournalDate(day), undefined);
  strictEqual(workspace.readOutline(home).rows.length, 1);
  strictEqual(workspace.redo(), true);
  strictEqual(workspace.findJournalPart(date), day);
  deepStrictEqual(workspace.readJournalDate(day), { date, granularity: "day" });

  strictEqual(workspace.execute(deleteOccurrence, daily), true);
  strictEqual(workspace.findJournalPart(date), undefined);
  notStrictEqual(workspace.execute(findOrCreateJournalPart, date), day);
});

test("intentional deviation: the reference uses the day's ISO week-year for a month, but every day in a month opens one calendar-year note", () => {
  using workspace = replica();
  const first = workspace.execute(findOrCreateJournalPart, date, "month");
  strictEqual(workspace.findJournalPart("2021-01-28", "month"), first);
  const year = workspace.findJournalPart("2021-01-28", "year")!;
  const months = workspace.readOutline(year).rows[0]!;
  strictEqual(months.name[0]?.text, "Months");
  strictEqual(workspace.readOutline(months.node).rows[0]?.node, first);
  deepStrictEqual(workspace.readJournalDate(first), { date, granularity: "month" });
});

test("locked Calendar name and child input capabilities stay independent after snapshot reopen", (t) => {
  using workspace = replica();
  const week = workspace.execute(findOrCreateJournalPart, date, "week");
  const year = workspace.findJournalPart(date, "year")!;
  const reopened = Workspace.open(workspace.snapshot(), 2n);
  t.after(() => reopened.close());
  const row = reopened.readOutline(year).rows.find((entry) => entry.node === week)!;
  strictEqual(row.hasChildren, false);
  strictEqual(row.offersChildInput, true);
  strictEqual(row.canEditName, false);
  strictEqual(reopened.readNodeHeader(week).canEditName, false);
  deepStrictEqual(reopened.readOutline(week).rows, []);

  const before = reopened.version();
  strictEqual(reopened.execute(editText, week, [{ insert: "Changed " }]), undefined);
  strictEqual(reopened.execute(editLineText, row, [{ insert: "Changed " }]), undefined);
  deepStrictEqual(reopened.version(), before);

  const child = reopened.execute(create, week)!;
  reopened.execute(editText, child, [{ insert: "Weekly note" }]);
  strictEqual(reopened.execute(mergeBackward, { parent: week, node: child }, week), false);
  reopened.execute(deleteOccurrence, { parent: week, node: child });
  const trash = reopened.readOutline(reopened.system.trash);
  strictEqual(trash.offersChildInput, false);
  strictEqual(trash.rows.find((entry) => entry.node === child)?.canEditName, true);
  strictEqual(trash.rows.find((entry) => entry.node === child)?.offersChildInput, true);
  reopened.execute(editText, child, [{ insert: "Still editable: " }]);
  strictEqual(reopened.readNodeHeader(child).name[0]?.text, "Still editable: Weekly note");
});

test("intentional deviation: the reference matches period titles, but a renamed Lode period keeps its structured date and lookup", (t) => {
  using workspace = replica();
  const day = workspace.execute(findOrCreateJournalPart, date);
  const title = workspace.readNodeHeader(day).name[0]!.text;
  workspace.execute(editText, day, [{ delete: title.length }, { insert: "New year notes" }]);
  strictEqual(workspace.readNodeHeader(day).name[0]?.text, "New year notes");
  strictEqual(workspace.findJournalPart(date), day);
  strictEqual(workspace.findAdjacentJournalPart(day, 1), undefined);
  const before = workspace.version();
  const previous = { date: "2020-12-31", granularity: "day" };
  deepStrictEqual(workspace.adjacentJournalDate(day, -1), previous);
  deepStrictEqual(workspace.version(), before);
  const note = workspace.execute(findOrCreateAdjacentJournalPart, day, -1)!;
  strictEqual(workspace.findAdjacentJournalPart(day, -1), note);
  deepStrictEqual(workspace.readJournalDate(note), previous);
  strictEqual(workspace.execute(findOrCreateAdjacentJournalPart, workspace.system.home, 1), undefined);
  ok(workspace.undo());
  strictEqual(workspace.findAdjacentJournalPart(day, -1), undefined);
  ok(workspace.redo());

  const reopened = Workspace.open(workspace.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(reopened.readJournalDate(day), { date, granularity: "day" });
  strictEqual(reopened.findAdjacentJournalPart(day, -1), note);
});

test("period arithmetic handles leap days, short months, and ISO week-year rollovers", () => {
  deepStrictEqual(shiftJournalDate("2024-02-28", "day", 1), { date: "2024-02-29", granularity: "day" });
  deepStrictEqual(shiftJournalDate("2024-01-31", "month", 1), { date: "2024-02-01", granularity: "month" });
  deepStrictEqual(shiftJournalDate(date, "week", 1), { date: "2021-01-04", granularity: "week" });
  deepStrictEqual(shiftJournalDate(date, "year", 1), { date: "2021-01-04", granularity: "year" });
  deepStrictEqual(shiftJournalDate("2021-01-04", "year", -1), { date: "2019-12-30", granularity: "year" });
  throws(() => shiftJournalDate(date, "day", 0.5), /safe integer/);
  throws(() => shiftJournalDate("0001-01-01", "day", -1), /outside years/);
});

test("concurrent Today creation keeps one date label, both edits and the remaining replica's support after undo", () => {
  using a = replica();
  const other = Workspace.open(a.snapshot(), 2n);
  using b = Object.assign(other, { [Symbol.dispose]: () => other.close() });
  const base = a.version();
  const day = a.execute(findOrCreateJournalPart, date);
  strictEqual(b.execute(findOrCreateJournalPart, date), day);
  add(a, day, "A");
  add(b, day, "B");
  const aChanges = a.exportUpdates(base);
  a.importUpdates(b.exportUpdates(base));
  b.importUpdates(aChanges);
  strictEqual(a.readNodeHeader(day).name[0]?.text, "2021-01-01 - Friday");
  deepStrictEqual(a.readOutline(day), b.readOutline(day));
  deepStrictEqual(a.readJournalDate(day), b.readJournalDate(day));
  deepStrictEqual(
    a
      .readOutline(day)
      .rows.map((row) => row.name[0]?.text)
      .sort(),
    ["A", "B"],
  );
  a.undo();
  a.undo();
  a.undo();
  b.importUpdates(a.exportUpdates(b.version()));
  strictEqual(a.findJournalPart(date), day);
  strictEqual(b.findJournalPart(date), day);
  deepStrictEqual(b.readJournalDate(day), { date, granularity: "day" });
  deepStrictEqual(a.readOutline(day), b.readOutline(day));
});

function add(workspace: Workspace, parent: NodeId, text: string): void {
  const node = workspace.execute(create, parent)!;
  workspace.execute(editText, node, [{ insert: text }]);
}

function replica() {
  const workspace = Workspace.create(1n, { name: "Research" });
  return Object.assign(workspace, { [Symbol.dispose]: () => workspace.close() });
}
