// Purpose: Guards the reference calendar paths, undo and deletion, and concurrent date creation.

import { deepStrictEqual, notStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, deleteOccurrence, editText, findOrCreateJournalPart, type NodeId } from "../index.ts";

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
  strictEqual(workspace.execute(deleteOccurrence, calendar), false);
  strictEqual(workspace.undo(), true);
  strictEqual(workspace.findJournalPart(date), undefined);
  strictEqual(workspace.readOutline(home).rows.length, 1);
  strictEqual(workspace.redo(), true);
  strictEqual(workspace.findJournalPart(date), day);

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
