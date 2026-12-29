// Purpose: Guards ordered journal tag defaults, template initialization, and concurrent undo.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { configureField } from "../commands/fields.ts";
import { createOptionalField } from "../commands/optional-fields.ts";
import { nameString } from "../graph/content.ts";
import { id } from "../graph/graph.test-support.ts";
import { journalDateRead } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { history, run } from "../history/history.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { field, template } from "../projection/projection.test-support.ts";
import { isProjected } from "../projection/address.ts";
import { send, sync } from "../store/replicas.test-support.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import { findJournalPart, findOrCreateJournalPart } from "./journal.ts";
import { findOrCreateJournalPart as findOrCreateJournalPartCmd } from "./editor-commands.ts";
import {
  addJournalDefaultTag,
  createDefaultJournalTag,
  readJournalDefaultTags,
  removeDefaultJournalTag,
  removeJournalDefaultTag,
} from "./journal-defaults.ts";
import { readOutline } from "./outline.ts";
import { Workspace } from "./workspace.ts";

test("a new journal period applies every configured tag before initializing, in one undo step", () => {
  const [r] = workspace([{ name: "F", parent: "schema" }], [1n]);
  template(r!, "Morning");
  template(r!, "Evening");
  template(r!, "Week");
  field(r!, "Morning", "MF", "F", "morning");
  field(r!, "Evening", "EF", "F", "evening");

  const previous = run(r!, (writer) => findOrCreateJournalPart(writer, "2026-12-04"));
  deepStrictEqual(tagBadgesAt(r!, previous), []);
  deepStrictEqual(readJournalDefaultTags(r!, "day"), []);
  ok(run(r!, (writer) => addJournalDefaultTag(writer, "day", id("Morning"))));
  ok(run(r!, (writer) => addJournalDefaultTag(writer, "day", id("Evening"))));
  ok(run(r!, (writer) => addJournalDefaultTag(writer, "week", id("Week"))));
  strictEqual(
    run(r!, (writer) => addJournalDefaultTag(writer, "day", id("Morning"))),
    false,
  );
  strictEqual(
    run(r!, (writer) => addJournalDefaultTag(writer, "day", id("F"))),
    false,
  );
  deepStrictEqual(readJournalDefaultTags(r!, "day"), [id("Morning"), id("Evening")]);

  const date = "2026-12-14";
  const day = run(r!, (writer) => findOrCreateJournalPart(writer, date));
  const week = findJournalPart(r!, date, "week")!;
  const tuple = readOutline(r!, day).rows[0]!.node;
  ok(!isProjected(tuple));
  strictEqual(nameString(r!, tupleValues(r!, tuple)[0]!.node), "evening");
  deepStrictEqual(tagBadgesAt(r!, day), [id("Morning"), id("Evening")]);
  deepStrictEqual(tagBadgesAt(r!, week), [id("Week")]);
  deepStrictEqual(tagBadgesAt(r!, previous), []);

  ok(history(r!).undo());
  strictEqual(findJournalPart(r!, date), undefined);
  strictEqual(journalDateRead(r!, day), undefined);
  ok(history(r!).redo());
  strictEqual(findJournalPart(r!, date), day);
  deepStrictEqual(tagBadgesAt(r!, day), [id("Morning"), id("Evening")]);
  strictEqual(nameString(r!, tupleValues(r!, tuple)[0]!.node), "evening");

  ok(run(r!, (writer) => removeJournalDefaultTag(writer, "day", id("Evening"))));
  deepStrictEqual(readJournalDefaultTags(r!, "day"), [id("Morning")]);
  deepStrictEqual(tagBadgesAt(r!, day), [id("Morning"), id("Evening")]);
  ok(history(r!).undo());
  deepStrictEqual(readJournalDefaultTags(r!, "day"), [id("Morning"), id("Evening")]);
});

test("concurrent default bindings and creations converge; a local undo keeps the other peer's tag and date", () => {
  const [a, b] = workspace([]);
  template(a!, "Morning");
  template(a!, "Evening");
  send(a!, b!);
  ok(run(a!, (writer) => addJournalDefaultTag(writer, "day", id("Morning"))));
  ok(run(b!, (writer) => addJournalDefaultTag(writer, "day", id("Evening"))));
  const date = "2026-12-05";
  const day = run(a!, (writer) => findOrCreateJournalPart(writer, date));
  strictEqual(
    run(b!, (writer) => findOrCreateJournalPart(writer, date)),
    day,
  );
  sync(a!, b!);

  const configured = readJournalDefaultTags(a!, "day");
  deepStrictEqual(readJournalDefaultTags(b!, "day"), configured);
  deepStrictEqual([...configured].sort(), [id("Evening"), id("Morning")]);
  deepStrictEqual(tagBadgesAt(a!, day), tagBadgesAt(b!, day));
  deepStrictEqual([...tagBadgesAt(a!, day)].sort(), [id("Evening"), id("Morning")]);

  ok(history(a!).undo());
  ok(history(a!).undo());
  sync(a!, b!);
  for (const r of [a!, b!]) {
    deepStrictEqual(readJournalDefaultTags(r, "day"), [id("Evening")]);
    deepStrictEqual(tagBadgesAt(r, day), [id("Evening")]);
    deepStrictEqual(journalDateRead(r, day), { date, granularity: "day" });
  }
});

test("createDefaultJournalTag and removeDefaultJournalTag tag current and originating period atomically and refuse duplicates", () => {
  const [r] = workspace([], [1n]);
  const pastDay = run(r!, (writer) => findOrCreateJournalPart(writer, "2026-12-01", "day"));
  const today = run(r!, (writer) => findOrCreateJournalPart(writer, "2026-12-28", "day"));

  const created = run(r!, (writer) => createDefaultJournalTag(writer, pastDay, { todayIso: "2026-12-28" }));
  ok(created !== undefined);
  strictEqual(nameString(r!, created), "day");
  deepStrictEqual(readJournalDefaultTags(r!, "day"), [created]);
  deepStrictEqual(tagBadgesAt(r!, pastDay), [created]);
  deepStrictEqual(tagBadgesAt(r!, today), [created]);

  // Refuses when the granularity already has a default tag.
  strictEqual(
    run(r!, (writer) => createDefaultJournalTag(writer, pastDay, { todayIso: "2026-12-28" })),
    undefined,
  );

  // Single Undo reverts default registration, tag creation, and both immediate tag applications.
  ok(history(r!).undo());
  deepStrictEqual(readJournalDefaultTags(r!, "day"), []);
  deepStrictEqual(tagBadgesAt(r!, pastDay), []);
  deepStrictEqual(tagBadgesAt(r!, today), []);
  ok(history(r!).redo());

  // Removing clears the granularity default and removes the tag from the originating node (leaving other days intact).
  ok(run(r!, (writer) => removeDefaultJournalTag(writer, pastDay)));
  deepStrictEqual(readJournalDefaultTags(r!, "day"), []);
  deepStrictEqual(tagBadgesAt(r!, pastDay), []);
  deepStrictEqual(tagBadgesAt(r!, today), [created]);

  ok(history(r!).undo());
  deepStrictEqual(readJournalDefaultTags(r!, "day"), [created]);
  deepStrictEqual(tagBadgesAt(r!, pastDay), [created]);
});

test("createDefaultJournalTag propagates explicit todayIso when creating and initializing a brand-new current period", () => {
  const [r] = workspace([], [1n]);
  template(r!, "Daily");
  const opt = run(r!, (writer) => createOptionalField(writer, id("Daily"), "Logged"));
  ok(opt !== undefined);
  ok(run(r!, (writer) => configureField(writer, opt.field, { dataType: "date", autoInit: "current-date" })));

  const pastDay = run(r!, (writer) => findOrCreateJournalPart(writer, "2026-12-01", "day"));
  const applied = run(r!, (writer) =>
    createDefaultJournalTag(writer, pastDay, { todayIso: "2030-05-02", tag: id("Daily") }),
  );
  strictEqual(applied, id("Daily"));

  const newCurrentDay = findJournalPart(r!, "2030-05-02", "day");
  ok(newCurrentDay !== undefined);
  const loggedRow = readOutline(r!, newCurrentDay).rows.find((row) => row.definition === opt.field);
  ok(loggedRow !== undefined);
  strictEqual(
    readOutline(r!, loggedRow.node).rows[0]?.name.find((runItem) => runItem.date !== undefined)?.date,
    "2030-05-02",
  );
});

test("Workspace.createDefault seeds only #day as default day tag outside Undo, while Workspace.create stays blank", (t) => {
  const blank = Workspace.create(1n, { name: "Blank" });
  t.after(() => blank.close());
  deepStrictEqual(blank.readPublishedSupertags(), []);
  deepStrictEqual(blank.readJournalDefaultTags("day"), []);

  const starter = Workspace.createDefault(2n, { name: "Starter" });
  t.after(() => starter.close());
  strictEqual(starter.canUndo(), false);
  const dayTags = starter.readJournalDefaultTags("day");
  strictEqual(dayTags.length, 1);
  strictEqual(starter.readNodeHeader(dayTags[0]!).name[0]?.text, "day");
  strictEqual(starter.readNodeHeader(dayTags[0]!).isSupertag, true);
  deepStrictEqual(starter.readJournalDefaultTags("week"), []);
  deepStrictEqual(starter.readJournalDefaultTags("month"), []);
  deepStrictEqual(starter.readJournalDefaultTags("year"), []);

  const today = starter.execute(findOrCreateJournalPartCmd, "2026-12-29", "day");
  deepStrictEqual(
    starter.readNodeHeader(today).tags.map((entry) => entry.node),
    dayTags,
  );
});
