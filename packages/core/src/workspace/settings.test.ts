// Purpose: Guards workspace timezone settings, saved move targets, journal default reordering, move-and-leave-reference, CRDT convergence, and intentional deviations.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addFieldValue,
  addJournalDefaultTag,
  addMoveTarget,
  addTag,
  configureField,
  convertToSearch,
  convertToSupertag,
  create,
  createSupertag,
  createTuple,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  deleteOccurrences,
  editText,
  findOrCreateJournalPart,
  insertReference,
  move,
  moveAndLeaveReference,
  moveOccurrencesTo,
  pasteOutlineRows,
  removeDefaultJournalTag,
  removeJournalDefaultTag,
  removeMoveTarget,
  setAlias,
  setDateValue,
  setDone,
  setShowCheckbox,
  setTupleVertical,
  setViewType,
  setWorkspaceTimezone,
} from "./editor-commands.ts";
import { Workspace } from "./workspace.ts";

test("intentional difference: Auto timezone stores { mode: 'auto' } without silent background writes, rejects offset strings, notifies subscribers, and undoes cleanly", (t) => {
  const ws = Workspace.create(1n, { name: "TZ" });
  t.after(() => ws.close());

  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "auto" });
  // Instant where UTC+14 is already 2026-06-02 while UTC-10 is still 2026-06-01.
  const boundaryInstant = new Date("2026-06-01T12:00:00Z");

  // Intentional difference: Auto stores `{ mode: "auto" }` without silent writes and follows the active system timezone.
  strictEqual(ws.workspaceTodayIso(boundaryInstant, "Pacific/Kiritimati"), "2026-06-02");
  strictEqual(ws.workspaceTodayIso(boundaryInstant, "Pacific/Honolulu"), "2026-06-01");

  const observed: string[] = [];
  const stop = ws.subscribeRead(
    () => ws.readWorkspaceTimezone(),
    (next) => observed.push(next.mode === "manual" ? next.timezone : "auto"),
  );
  t.after(stop);

  // Invalid IANA timezone and fixed-offset strings like "+08:00" are rejected as no-ops with zero undo step.
  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Mars/Olympus" }), false);
  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "+08:00" }), false);
  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "-05:00" }), false);
  strictEqual(ws.canUndo(), false);

  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Pacific/Kiritimati" }), true);
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "manual", timezone: "Pacific/Kiritimati" });
  strictEqual(ws.workspaceTodayIso(boundaryInstant, "Pacific/Honolulu"), "2026-06-02");
  deepStrictEqual(observed, ["Pacific/Kiritimati"]);

  // Semantic no-op does not record a redundant Undo step.
  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Pacific/Kiritimati" }), false);

  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Pacific/Honolulu" }), true);
  strictEqual(ws.workspaceTodayIso(boundaryInstant, "Pacific/Kiritimati"), "2026-06-01");

  strictEqual(ws.execute(setWorkspaceTimezone, { mode: "auto" }), true);
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "auto" });

  ok(ws.undo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "manual", timezone: "Pacific/Honolulu" });
  ok(ws.undo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "manual", timezone: "Pacific/Kiritimati" });
  ok(ws.undo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "auto" });
  ok(ws.redo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "manual", timezone: "Pacific/Kiritimati" });
});

test("concurrent workspace timezone edits converge deterministically across replicas", (t) => {
  const a = Workspace.create(1n, { name: "SyncTZ" });
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => {
    a.close();
    b.close();
  });

  const vA = a.version();
  const vB = b.version();
  strictEqual(a.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }), true);
  strictEqual(b.execute(setWorkspaceTimezone, { mode: "manual", timezone: "America/New_York" }), true);

  a.importUpdates(b.exportUpdates(vB));
  b.importUpdates(a.exportUpdates(vA));

  deepStrictEqual(a.readWorkspaceTimezone(), b.readWorkspaceTimezone());
  strictEqual(a.readWorkspaceTimezone().mode, "manual");

  // Later causal edit after observing both supersedes the concurrent frontier cleanly.
  const vA2 = a.version();
  strictEqual(a.execute(setWorkspaceTimezone, { mode: "auto" }), true);
  b.importUpdates(a.exportUpdates(vA2));
  deepStrictEqual(a.readWorkspaceTimezone(), { mode: "auto" });
  deepStrictEqual(b.readWorkspaceTimezone(), { mode: "auto" });
});

test("intentional deviation: journaling defaults bind existing supertags, reorder, and reject plain/cron non-supertag nodes", (t) => {
  const ws = Workspace.create(1n, { name: "Journal" });
  t.after(() => ws.close());

  const tagA = ws.execute(createSupertag, "Daily");
  const tagB = ws.execute(createSupertag, "Review");
  const plainCronNode = ws.execute(createWithText, ws.system.home, [{ insert: "* * 1" }]);
  ok(plainCronNode !== undefined);

  // Plain / cron-named non-supertag nodes are intentionally rejected (reference untyped-outline edge effect omitted).
  strictEqual(ws.execute(addJournalDefaultTag, "day", plainCronNode), false);
  deepStrictEqual(ws.readJournalDefaultTags("day"), []);

  strictEqual(ws.execute(addJournalDefaultTag, "day", tagA), true);
  strictEqual(ws.execute(addJournalDefaultTag, "day", tagB), true);
  deepStrictEqual(ws.readJournalDefaultTags("day"), [tagA, tagB]);

  const dayTuple = ws.readOutline(ws.system.settingsJournaling).rows[0]?.node;
  ok(dayTuple !== undefined);
  strictEqual(ws.execute(move, { parent: dayTuple, node: tagB }, dayTuple, 0), true);
  deepStrictEqual(ws.readJournalDefaultTags("day"), [tagB, tagA]);
  ok(ws.undo());
  deepStrictEqual(ws.readJournalDefaultTags("day"), [tagA, tagB]);

  strictEqual(ws.execute(removeJournalDefaultTag, "day", tagA), true);
  deepStrictEqual(ws.readAllJournalDefaultTags().day, [tagB]);
});

test("move targets add references without changing ownership, reject live searches, reorder, relocate owned targets on remove, and converge", (t) => {
  const a = Workspace.create(1n, { name: "MoveTargets" });
  const inbox = a.execute(createWithText, a.system.home, [{ insert: "Inbox" }])!;
  const projects = a.execute(createWithText, a.system.home, [{ insert: "Projects" }])!;
  const searchNode = a.execute(createWithText, a.system.home, [{ insert: "My Search" }])!;
  ok(a.execute(convertToSearch, { parent: a.system.home, node: searchNode }));
  const tagNode = a.execute(createSupertag, "Project");

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => {
    a.close();
    b.close();
  });

  // Settings root and its three sections are navigable real nodes, excluded from move targets, search, and mentions.
  strictEqual(a.canNavigateTo(a.system.settings), true);
  strictEqual(a.canNavigateTo(a.system.settingsJournaling), true);
  strictEqual(a.canNavigateTo(a.system.settingsDateTime), true);
  strictEqual(a.canNavigateTo(a.system.settingsMoveTargets), true);
  strictEqual(a.canNavigateTo(a.system.timezoneField), false);
  strictEqual(a.canNavigateTo(a.system.journalDayField), false);
  strictEqual(a.canBeMoveTarget(a.system.settings), false);
  strictEqual(a.canBeMoveTarget(a.system.settingsMoveTargets), false);
  strictEqual(a.canBeMoveTarget(a.system.home), false);
  strictEqual(a.canBeMoveTarget(a.system.library), false);
  strictEqual(a.canBeMoveTarget(tagNode), false);
  strictEqual(a.canBeMoveTarget(searchNode), false);
  strictEqual(a.execute(addMoveTarget, searchNode), false);

  strictEqual(a.canBeMoveTarget(inbox), true);
  const vA = a.version();
  const vB = b.version();
  strictEqual(a.execute(addMoveTarget, inbox), true);
  strictEqual(b.execute(addMoveTarget, projects), true);

  // Adding a move target never alters the target node's physical owner (stays under Home).
  deepStrictEqual(a.readAncestors(inbox), [a.system.home]);
  strictEqual(a.isMoveTarget(inbox), true);

  a.importUpdates(b.exportUpdates(vB));
  b.importUpdates(a.exportUpdates(vA));
  deepStrictEqual(a.readMoveTargets(), b.readMoveTargets());
  deepStrictEqual([...a.readMoveTargets()].sort(), [inbox, projects].sort());

  // Reorder via standard outline move and single-step Undo.
  const first = a.readMoveTargets()[0]!;
  const second = a.readMoveTargets()[1]!;
  strictEqual(
    a.execute(move, { parent: a.system.settingsMoveTargets, node: second }, a.system.settingsMoveTargets, 0),
    true,
  );
  deepStrictEqual(a.readMoveTargets(), [second, first]);
  ok(a.undo());
  deepStrictEqual(a.readMoveTargets(), [first, second]);

  // Removing a move target leaves the original node untouched under Home (never relocated to Library).
  strictEqual(a.execute(removeMoveTarget, inbox), true);
  strictEqual(a.isMoveTarget(inbox), false);
  deepStrictEqual(a.readAncestors(inbox), [a.system.home]);

  // Trashing a saved move target hides it from active move targets.
  ok(a.execute(deleteFromOwner, projects));
  deepStrictEqual(a.readMoveTargets(), []);
});

test("moveAndLeaveReference transfers ownership to destination while keeping a reference at original position in one Undo step", (t) => {
  const ws = Workspace.create(1n, { name: "MoveLeaveRef" });
  t.after(() => ws.close());

  const src = ws.execute(createWithText, ws.system.home, [{ insert: "Source" }])!;
  const dest = ws.execute(createWithText, ws.system.home, [{ insert: "Dest" }])!;
  const first = ws.execute(createWithText, src, [{ insert: "First" }])!;
  const item = ws.execute(createWithText, src, [{ insert: "Item" }])!;
  const third = ws.execute(createWithText, src, [{ insert: "Third" }])!;
  const emptyOther = ws.execute(create, dest)!;
  ok(emptyOther !== undefined);

  strictEqual(ws.execute(moveAndLeaveReference, { parent: src, node: item }, dest), true);

  // Ownership moved to dest; source retains item at index 1 as a reference.
  deepStrictEqual(ws.readAncestors(item), [dest, ws.system.home]);
  const srcRows = ws.readOutline(src).rows;
  deepStrictEqual(
    srcRows.map((row) => row.node),
    [first, item, third],
  );
  strictEqual(srcRows[1]?.link, "reference");
  const destRows = ws.readOutline(dest).rows;
  strictEqual(destRows.at(-1)?.node, item);
  strictEqual(destRows.at(-1)?.link, "original");

  // Single Undo restores ownership to src and removes dest listing.
  ok(ws.undo());
  deepStrictEqual(ws.readAncestors(item), [src, ws.system.home]);
  strictEqual(ws.readOutline(src).rows[1]?.link, "original");
  strictEqual(
    ws.readOutline(dest).rows.some((row) => row.node === item),
    false,
  );
});

test("autoInit current-date and findOrCreateJournalPart('today') default to the workspace's configured timezone", (t) => {
  const east = Workspace.create(1n, { name: "East" });
  const west = Workspace.create(2n, { name: "West" });
  t.after(() => {
    east.close();
    west.close();
  });

  // Pacific/Kiritimati (UTC+14) and Pacific/Honolulu (UTC-10) are always 24h apart at any wall-clock instant.
  ok(east.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Pacific/Kiritimati" }));
  ok(west.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Pacific/Honolulu" }));
  const eastToday = east.workspaceTodayIso();
  const westToday = west.workspaceTodayIso();
  ok(eastToday !== westToday);

  for (const [ws, expectedToday] of [
    [east, eastToday],
    [west, westToday],
  ] as const) {
    const tag = ws.execute(createSupertag, "Log");
    const tuple = ws.execute(createTuple, tag, { name: "Logged" })!;
    const fieldDef = ws.readNodeHeader(tuple).definition!;
    ok(ws.execute(configureField, fieldDef, { dataType: "date", autoInit: "current-date" }));
    const note = ws.execute(createWithText, ws.system.home, [{ insert: "Entry" }])!;
    ok(ws.execute(addTag, [note], tag));

    const dateTuple = ws.readOutline(note).rows[0]!.node;
    const valueNode = ws.readOutline(dateTuple).rows[0]!.node;
    const runs = ws.readNodeHeader(valueNode).name;
    strictEqual(
      runs.some((run) => run.date === expectedToday),
      true,
    );

    const todayNode = ws.execute(findOrCreateJournalPart, "today", "day");
    strictEqual(ws.readJournalDate(todayNode)?.date, expectedToday);

    // setDateValue("today") also resolves in the workspace timezone inside Core.
    const dateNode = ws.execute(create, ws.system.home)!;
    ok(ws.execute(setDateValue, dateNode, "today") !== undefined);
    strictEqual(
      ws.readNodeHeader(dateNode).name.some((run) => run.date === expectedToday),
      true,
    );
  }
});

test("move guards protect calendar originals, allow calendar references, refuse trash/search destinations, and avoid empty Today writes", (t) => {
  const ws = Workspace.create(1n, { name: "MoveGuards" });
  t.after(() => ws.close());

  const dest = ws.execute(createWithText, ws.system.home, [{ insert: "Dest" }])!;
  const searchDest = ws.execute(createWithText, ws.system.home, [{ insert: "SearchDest" }])!;
  ok(ws.execute(convertToSearch, { parent: ws.system.home, node: searchDest }));
  const trashedDest = ws.execute(createWithText, ws.system.home, [{ insert: "TrashedDest" }])!;
  ok(ws.execute(deleteFromOwner, trashedDest));

  const note = ws.execute(createWithText, ws.system.home, [{ insert: "Note" }])!;
  strictEqual(ws.execute(move, { parent: ws.system.home, node: note }, searchDest), false);
  strictEqual(ws.execute(move, { parent: ws.system.home, node: note }, trashedDest), false);
  strictEqual(ws.execute(move, { parent: ws.system.home, node: note }, ws.system.trash), false);

  // Calendar day original cannot be moved out of Calendar, nor does moveOccurrencesTo create Today when 0 lines move.
  const pastDay = ws.execute(findOrCreateJournalPart, "2026-06-01", "day");
  const pastWeek = ws.readAncestors(pastDay)[0]!;
  strictEqual(ws.canMove(pastWeek, pastDay, dest), false);
  strictEqual(ws.execute(move, { parent: pastWeek, node: pastDay }, dest), false);
  strictEqual(ws.execute(moveAndLeaveReference, { parent: pastWeek, node: pastDay }, dest), false);

  const todayBefore = ws.workspaceTodayIso();
  strictEqual(ws.findJournalPart(todayBefore, "day"), undefined);
  strictEqual(ws.execute(moveOccurrencesTo, [{ parent: pastWeek, node: pastDay }], { kind: "today" }), 0);
  strictEqual(ws.findJournalPart(todayBefore, "day"), undefined);

  // A reference to a calendar day IS movable.
  const refOcc = ws.execute(
    insertReference,
    { workspace: ws.id, node: pastDay },
    { kind: "insert", parent: ws.system.home },
  );
  ok(refOcc !== undefined);
  strictEqual(ws.canMove(ws.system.home, pastDay, dest), true);
  strictEqual(ws.execute(move, { parent: ws.system.home, node: pastDay }, dest), true);
  deepStrictEqual(ws.readAncestors(pastDay)[0], pastWeek);

  // moveAndLeaveReference onto a destination that ALREADY lists a reference transfers ownership without duplicating.
  ok(ws.execute(insertReference, { workspace: ws.id, node: note }, { kind: "insert", parent: dest }) !== undefined);
  strictEqual(ws.canMove(ws.system.home, note, dest, { leaveReference: true }), true);
  strictEqual(ws.execute(moveAndLeaveReference, { parent: ws.system.home, node: note }, dest), true);
  deepStrictEqual(ws.readAncestors(note), [dest, ws.system.home]);
  strictEqual(ws.readOutline(dest).rows.filter((r) => r.node === note).length, 1);

  // Moving Today's child A to { kind: "today" } without explicit position skips same-parent reorder.
  const todayNode = ws.execute(findOrCreateJournalPart, "today", "day");
  const first = ws.execute(createWithText, todayNode, [{ insert: "First" }])!;
  const second = ws.execute(createWithText, todayNode, [{ insert: "Second" }])!;
  strictEqual(ws.execute(moveOccurrencesTo, [{ parent: todayNode, node: first }], { kind: "today" }), 0);
  deepStrictEqual(
    ws.readOutline(todayNode).rows.map((r) => r.node),
    [first, second],
  );

  // Source-occurrence validation: once `first` is moved out of `todayNode`, `canMove(todayNode, first, dest)` is false.
  strictEqual(ws.execute(move, { parent: todayNode, node: first }, dest), true);
  strictEqual(ws.canMove(todayNode, first, ws.system.library), false);
  strictEqual(ws.canMove(todayNode, first, ws.system.library, { leaveReference: true }), false);

  // Home original under root is protected: neither Today nor Library moves Home, creates Today, or bumps version/Undo.
  const fresh = Workspace.create(9n, { name: "HomeGuard" });
  t.after(() => fresh.close());
  const beforeVersion = fresh.version();
  strictEqual(fresh.canMove(fresh.system.root, fresh.system.home, fresh.system.library), false);
  strictEqual(
    fresh.canMove(fresh.system.root, fresh.system.home, fresh.system.library, { leaveReference: true }),
    false,
  );
  strictEqual(
    fresh.execute(moveOccurrencesTo, [{ parent: fresh.system.root, node: fresh.system.home }], { kind: "today" }),
    0,
  );
  strictEqual(
    fresh.execute(moveOccurrencesTo, [{ parent: fresh.system.root, node: fresh.system.home }], fresh.system.library),
    0,
  );
  strictEqual(
    fresh.execute(moveOccurrencesTo, [{ parent: fresh.system.root, node: fresh.system.home }], fresh.system.library, {
      leaveReference: true,
    }),
    0,
  );
  deepStrictEqual(fresh.version(), beforeVersion);
  strictEqual(fresh.findJournalPart(fresh.workspaceTodayIso(), "day"), undefined);
  deepStrictEqual(fresh.readAncestors(fresh.system.home), []);
  strictEqual(fresh.canUndo(), false);
});

test("settings bindings distinguish active vs stored membership and converge on concurrent reorder/remove", (t) => {
  const a = Workspace.create(1n, { name: "BindingState" });
  const tag = a.execute(createSupertag, "Daily");
  const itemA = a.execute(createWithText, a.system.home, [{ insert: "A" }])!;
  const itemB = a.execute(createWithText, a.system.home, [{ insert: "B" }])!;
  ok(a.execute(addJournalDefaultTag, "day", tag));
  ok(a.execute(addMoveTarget, itemA));
  ok(a.execute(addMoveTarget, itemB));
  t.after(() => a.close());

  // Trashing a bound default tag hides it from active reads and new journals, while stored binding remains removable.
  ok(a.execute(deleteFromOwner, tag));
  deepStrictEqual(a.readJournalDefaultTags("day"), []);
  strictEqual(a.isJournalDefaultTagBound("day", tag), true);
  const newDay = a.execute(findOrCreateJournalPart, "2026-06-05", "day");
  deepStrictEqual(a.readNodeHeader(newDay).tags, []);
  strictEqual(a.execute(removeJournalDefaultTag, "day", tag), true);
  strictEqual(a.isJournalDefaultTagBound("day", tag), false);

  // Converting a saved move target to Live Search hides it from active list while keeping stored binding removable.
  ok(a.execute(convertToSearch, { parent: a.system.home, node: itemA }));
  strictEqual(a.isMoveTarget(itemA), false);
  strictEqual(a.isMoveTargetBound(itemA), true);
  strictEqual(a.execute(removeMoveTarget, itemA), true);
  strictEqual(a.isMoveTargetBound(itemA), false);

  // Concurrent delete + reorder on the same move target converges identically across replicas (move wins over concurrent delete in Loro MovableList; sequential delete after reorder removes it).
  const itemC = a.execute(createWithText, a.system.home, [{ insert: "C" }])!;
  ok(a.execute(addMoveTarget, itemC));
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());
  const vA = a.version();
  const vB = b.version();
  ok(a.execute(removeMoveTarget, itemC));
  ok(b.execute(move, { parent: b.system.settingsMoveTargets, node: itemC }, b.system.settingsMoveTargets, 0));
  a.importUpdates(b.exportUpdates(vB));
  b.importUpdates(a.exportUpdates(vA));
  deepStrictEqual(a.readMoveTargets(), b.readMoveTargets());
  deepStrictEqual(a.readMoveTargets(), [itemC, itemB]);
});

test("workspace Settings is a real navigable node tree with Journaling tuples, Date/Time timezone tuple, and Move targets references", (t) => {
  const ws = Workspace.createDefault(1n, { name: "NodeSettings" });
  t.after(() => ws.close());

  const settingsHeader = ws.readNodeHeader(ws.system.settings);
  strictEqual(settingsHeader.kind, "settings");
  strictEqual(settingsHeader.canEditName, false);
  strictEqual(settingsHeader.offersChildInput, false);
  deepStrictEqual(ws.readAncestors(ws.system.settings), []);

  const sections = ws.readOutline(ws.system.settings).rows;
  deepStrictEqual(
    sections.map((row) => [row.node, row.kind, row.name[0]?.text]),
    [
      [ws.system.settingsJournaling, "settingsSection", "Journaling"],
      [ws.system.settingsDateTime, "settingsSection", "Date/Time settings"],
      [ws.system.settingsMoveTargets, "settingsSection", "Move targets"],
    ],
  );
  deepStrictEqual(ws.readAncestors(ws.system.settingsJournaling), [ws.system.settings]);

  // Starter workspace seeds #day inside Settings > Journaling as one Day tuple (no empty week/month/year tuples).
  const journalingRows = ws.readOutline(ws.system.settingsJournaling).rows;
  strictEqual(journalingRows.length, 1);
  strictEqual(journalingRows[0]?.kind, "tuple");
  strictEqual(journalingRows[0]?.definition, ws.system.journalDayField);
  const dayTuple = journalingRows[0].node;
  const dayTag = ws.readJournalDefaultTags("day")[0];
  ok(dayTag !== undefined);
  deepStrictEqual(
    ws.readOutline(dayTuple).rows.map((row) => row.node),
    [dayTag],
  );

  // journal*Field options resolve all live non-system supertags via sourceSupertag === system.supertag.
  const projectTag = ws.execute(createSupertag, "Project");
  deepStrictEqual(ws.readFieldOptions(ws.system.journalDayField), [dayTag, projectTag].sort());

  // Settings > Date/Time settings holds the fixed Time Zone tuple whose value node mirrors workspace timezone.
  const dateTimeOutline = ws.readOutline(ws.system.settingsDateTime);
  strictEqual(dateTimeOutline.offersChildInput, true);
  strictEqual(ws.readOutline(ws.system.settingsTimezoneTuple).offersChildInput, false);
  strictEqual(dateTimeOutline.rows.length, 1);
  strictEqual(dateTimeOutline.rows[0]?.node, ws.system.settingsTimezoneTuple);
  strictEqual(dateTimeOutline.rows[0]?.definition, ws.system.timezoneField);
  deepStrictEqual(ws.readOutline(ws.system.settingsTimezoneTuple).rows, []);
  ok(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }));
  strictEqual(ws.readOutline(ws.system.settingsTimezoneTuple).rows[0]?.name[0]?.text, "Asia/Tokyo");
  // Changing timezone does not pollute Trash.
  ok(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "America/New_York" }));
  deepStrictEqual(ws.readOutline(ws.system.trash).rows, []);

  // Settings nodes and their owned tuples/values never leak into search index or inline mentions.
  strictEqual(ws.readSearchIndexRecord(ws.system.settings).entry, undefined);
  strictEqual(ws.readSearchIndexRecord(ws.system.settingsJournaling).entry, undefined);
  strictEqual(ws.readSearchIndexRecord(ws.system.settingsTimezoneTuple).entry, undefined);
  const tzValue = ws.readOutline(ws.system.settingsTimezoneTuple).rows[0]?.node;
  strictEqual(typeof tzValue, "string");
  if (typeof tzValue === "string") {
    strictEqual(ws.readSearchIndexRecord(tzValue).entry, undefined);
  }
  strictEqual(ws.canMentionFromText(ws.system.home, ws.system.settings), false);
  strictEqual(ws.canMentionFromText(ws.system.home, ws.system.settingsMoveTargets), false);

  // Structural settings nodes reject checkboxes, done state, view edits, aliases, and search conversion.
  for (const structural of [
    ws.system.settings,
    ws.system.settingsJournaling,
    ws.system.settingsDateTime,
    ws.system.settingsMoveTargets,
    ws.system.settingsTimezoneTuple,
  ]) {
    strictEqual(ws.execute(setShowCheckbox, structural, true), false);
    strictEqual(ws.execute(setDone, structural, true), false);
    strictEqual(ws.execute(setViewType, structural, "table"), false);
    strictEqual(ws.execute(setAlias, structural, dayTag, "Alias"), false);
    strictEqual(ws.execute(convertToSearch, { parent: ws.system.settings, node: structural }), undefined);
  }
});

test("cross-origin and multi-replica Undo never overwrites a later causal timezone write or Auto reset", (t) => {
  const ws = Workspace.create(1n, { name: "CrossOriginTZ" });
  t.after(() => ws.close());

  const instant = new Date("2026-06-02T01:00:00Z"); // 2026-06-02 in UTC, 2026-06-01 in America/New_York
  ok(ws.executeAutomation(setWorkspaceTimezone, { mode: "manual", timezone: "UTC" }));
  ok(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }));
  ok(ws.executeAutomation(setWorkspaceTimezone, { mode: "manual", timezone: "America/New_York" }));

  // Undoing Desktop's Tokyo edit must NOT resurrect CLI's superseded UTC value.
  ok(ws.undo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "manual", timezone: "America/New_York" });
  deepStrictEqual(
    ws.readOutline(ws.system.settingsTimezoneTuple).rows.map((row) => row.name[0]?.text),
    ["America/New_York"],
  );
  strictEqual(ws.workspaceTodayIso(instant), "2026-06-01");

  // Same invariant when the later automation write resets to Auto.
  ok(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }));
  ok(ws.executeAutomation(setWorkspaceTimezone, { mode: "auto" }));
  ok(ws.undo());
  deepStrictEqual(ws.readWorkspaceTimezone(), { mode: "auto" });
  deepStrictEqual(ws.readOutline(ws.system.settingsTimezoneTuple).rows, []);

  // Multi-replica: A writes UTC -> B writes Tokyo -> A writes NY -> B undoes -> both stay on NY.
  const a = Workspace.create(10n, { name: "MultiTZ" });
  const b = Workspace.open(a.snapshot(), 20n);
  t.after(() => {
    a.close();
    b.close();
  });
  let vA = a.version();
  ok(a.execute(setWorkspaceTimezone, { mode: "manual", timezone: "UTC" }));
  b.importUpdates(a.exportUpdates(vA));
  const vB = b.version();
  ok(b.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }));
  a.importUpdates(b.exportUpdates(vB));
  vA = a.version();
  ok(a.execute(setWorkspaceTimezone, { mode: "manual", timezone: "America/New_York" }));
  b.importUpdates(a.exportUpdates(vA));
  const vB2 = b.version();
  ok(b.undo());
  a.importUpdates(b.exportUpdates(vB2));
  deepStrictEqual(a.readWorkspaceTimezone(), { mode: "manual", timezone: "America/New_York" });
  deepStrictEqual(b.readWorkspaceTimezone(), { mode: "manual", timezone: "America/New_York" });
  strictEqual(b.readOutline(b.system.settingsTimezoneTuple).rows.length, 1);
});

test("Settings locks Time Zone tuple/values and blocks owned plain-node creation inside Move targets and Journaling", (t) => {
  const ws = Workspace.createDefault(1n, { name: "SettingsLocks" });
  t.after(() => ws.close());

  ok(ws.execute(setWorkspaceTimezone, { mode: "manual", timezone: "Asia/Tokyo" }));
  const tzValue = ws.readOutline(ws.system.settingsTimezoneTuple).rows[0]?.node;
  ok(typeof tzValue === "string");
  const userNote = ws.execute(createWithText, ws.system.home, [{ insert: "Important note" }])!;

  // Time Zone tuple and its value node reject vertical toggle, text edit, tags, role conversion, done, child creation, moves, and direct deletion.
  const meetingTag = ws.execute(createSupertag, "Meeting");
  const versionBefore = ws.version();
  strictEqual(ws.readNodeHeader(tzValue).canTag, false);
  strictEqual(ws.readNodeHeader(tzValue).canConvertToSupertag, false);
  strictEqual(ws.canTagFromText(tzValue), false);
  strictEqual(ws.execute(addTag, [tzValue], meetingTag), false);
  strictEqual(ws.execute(convertToSupertag, [tzValue]), false);
  strictEqual(ws.execute(setShowCheckbox, tzValue, true), false);
  strictEqual(ws.execute(setDone, tzValue, true), false);
  strictEqual(ws.execute(setViewType, tzValue, "table"), false);
  strictEqual(ws.execute(setTupleVertical, ws.system.settingsTimezoneTuple, true), false);
  strictEqual(ws.execute(editText, tzValue, [{ retain: 10 }, { insert: "x" }]), undefined);
  strictEqual(ws.readNodeHeader(tzValue).name[0]?.text, "Asia/Tokyo");
  strictEqual(ws.execute(create, tzValue), undefined);
  strictEqual(ws.execute(move, { parent: ws.system.home, node: userNote }, tzValue), false);
  strictEqual(ws.execute(deleteOccurrence, { parent: ws.system.settingsTimezoneTuple, node: tzValue }), false);
  // Deleting the protected Time Zone tuple original from Date/Time settings is refused across all delete paths (both Auto and Manual), leaving version and Undo unchanged.
  strictEqual(ws.canDeleteOccurrence(ws.system.settingsTimezoneTuple, ws.system.settingsDateTime), false);
  strictEqual(ws.canDeleteFromOwner(ws.system.settingsTimezoneTuple), false);
  strictEqual(
    ws.execute(deleteOccurrence, { parent: ws.system.settingsDateTime, node: ws.system.settingsTimezoneTuple }),
    false,
  );
  strictEqual(
    ws.execute(deleteOccurrences, [{ parent: ws.system.settingsDateTime, node: ws.system.settingsTimezoneTuple }]),
    false,
  );
  strictEqual(ws.execute(deleteFromOwner, ws.system.settingsTimezoneTuple), false);
  // Copying Time Zone row into a regular node (or Home) refuses creating an independent timezone tuple.
  deepStrictEqual(
    ws.execute(
      pasteOutlineRows,
      { workspace: ws.id, nodes: [ws.system.settingsTimezoneTuple] },
      { kind: "insert", parent: userNote },
    ),
    [],
  );
  deepStrictEqual(ws.version(), versionBefore);

  // Date/Time settings itself remains editable for ordinary user rows, and a reference to Time Zone placed elsewhere remains removable.
  const dateTimeNote = ws.execute(createWithText, ws.system.settingsDateTime, [{ insert: "Note" }])!;
  ok(ws.execute(deleteOccurrence, { parent: ws.system.settingsDateTime, node: dateTimeNote }));
  ok(
    ws.execute(
      insertReference,
      { workspace: ws.id, node: ws.system.settingsTimezoneTuple },
      { kind: "insert", parent: ws.system.home },
    ) !== undefined,
  );
  strictEqual(ws.canDeleteOccurrence(ws.system.settingsTimezoneTuple, ws.system.home), true);
  ok(ws.execute(deleteOccurrence, { parent: ws.system.home, node: ws.system.settingsTimezoneTuple }));
  // Same Time Zone original protection holds in Auto mode too.
  ok(ws.execute(setWorkspaceTimezone, { mode: "auto" }));
  const autoClean = Workspace.open(ws.snapshot(), 2n);
  t.after(() => autoClean.close());
  const autoVer = autoClean.version();
  strictEqual(
    autoClean.execute(deleteOccurrence, {
      parent: autoClean.system.settingsDateTime,
      node: autoClean.system.settingsTimezoneTuple,
    }),
    false,
  );
  deepStrictEqual(autoClean.version(), autoVer);
  strictEqual(autoClean.canUndo(), false);

  // Move targets is an editable outline container: creating a node directly inside it makes it a live
  // move target, and removeMoveTarget relocates owned items to Library (matching reference `tbe`).
  const inbox = ws.execute(createWithText, ws.system.home, [{ insert: "Inbox" }])!;
  ok(ws.execute(addMoveTarget, inbox));
  const someday = ws.execute(createWithText, ws.system.settingsMoveTargets, [{ insert: "Someday" }]);
  ok(someday !== undefined);
  deepStrictEqual(ws.readMoveTargets(), [inbox, someday]);
  const childOfSomeday = ws.execute(createWithText, someday, [{ insert: "Idea" }])!;
  ok(ws.execute(removeMoveTarget, someday));
  deepStrictEqual(ws.readMoveTargets(), [inbox]);
  deepStrictEqual(ws.readAncestors(someday), [ws.system.library]);
  deepStrictEqual(ws.readAncestors(childOfSomeday), [someday, ws.system.library]);
  ok(ws.undo());
  deepStrictEqual(ws.readMoveTargets(), [inbox, someday]);
  deepStrictEqual(ws.readAncestors(someday), [ws.system.settingsMoveTargets, ws.system.settings]);

  // Removing a referenced move target only removes the listing without moving its owner.
  ok(ws.execute(removeMoveTarget, inbox));
  deepStrictEqual(ws.readAncestors(inbox), [ws.system.home]);

  // Copying built-in system tuples (such as Day) is refused, while ordinary outline notes/fields in
  // Journaling or Day do not interfere with tolerant default-tag reads.
  const dayTuple = ws.readOutline(ws.system.settingsJournaling).rows[0]?.node;
  ok(dayTuple !== undefined);
  deepStrictEqual(
    ws.execute(
      pasteOutlineRows,
      { workspace: ws.id, nodes: [dayTuple] },
      { kind: "insert", parent: ws.system.settingsJournaling },
    ),
    [],
  );
  const customWeek = ws.execute(createTuple, ws.system.settingsJournaling, { name: "Week" }, "Note");
  ok(customWeek !== undefined);
  deepStrictEqual(ws.readJournalDefaultTags("week"), []);

  // Unbinding the last supertag from Day uses the virtual input slot (zero blank placeholder nodes)
  // so re-binding leaves only the tag; outline deleteOccurrence still follows standard tuple blank-slot behavior.
  const dayTag = ws.readJournalDefaultTags("day")[0];
  ok(dayTag !== undefined);
  ok(ws.execute(removeJournalDefaultTag, "day", dayTag));
  deepStrictEqual(ws.readJournalDefaultTags("day"), []);
  const emptyDayOutline = ws.readOutline(dayTuple);
  deepStrictEqual(emptyDayOutline.rows, []);
  deepStrictEqual(emptyDayOutline.input, { tuple: dayTuple });
  ok(ws.execute(addJournalDefaultTag, "day", dayTag));
  deepStrictEqual(ws.readJournalDefaultTags("day"), [dayTag]);
  deepStrictEqual(
    ws.readOutline(dayTuple).rows.map((r) => r.node),
    [dayTag],
  );
});

test("Settings Move targets and Journaling perform tolerant reads over ordinary outline content while guarding command entry points", (t) => {
  const ws = Workspace.createDefault(1n, { name: "SettingsTolerantReads" });
  t.after(() => ws.close());

  const inbox = ws.execute(createWithText, ws.system.home, [{ insert: "Inbox" }])!;
  const liveSearch = ws.execute(createWithText, ws.system.home, [{ insert: "Open tasks" }])!;
  ok(ws.execute(convertToSearch, { parent: ws.system.home, node: liveSearch }) !== undefined);
  const plainNote = ws.execute(createWithText, ws.system.home, [{ insert: "Plain note" }])!;
  const reviewTag = ws.execute(createSupertag, "Review");
  ok(ws.execute(addMoveTarget, inbox));

  // Dedicated addMoveTarget command refuses Live Search, Schema, Settings, and Trash.
  const trashedNote = ws.execute(createWithText, ws.system.home, [{ insert: "Trashed" }])!;
  ok(ws.execute(deleteFromOwner, trashedNote));
  for (const invalidTarget of [liveSearch, ws.system.schema, ws.system.settings, trashedNote]) {
    strictEqual(ws.execute(addMoveTarget, invalidTarget), false);
  }

  // Ordinary outline references pasted into Move targets are tolerated in the outline but filtered out by readMoveTargets.
  ok(
    ws.execute(
      pasteOutlineRows,
      { workspace: ws.id, nodes: [liveSearch] },
      { kind: "insert", parent: ws.system.settingsMoveTargets },
    ).length === 1,
  );
  deepStrictEqual(ws.readMoveTargets(), [inbox]);

  // Plain notes or references placed inside Day tuple are ignored by readJournalDefaultTags and never deleted by removeJournalDefaultTag.
  const dayTuple = ws.readOutline(ws.system.settingsJournaling).rows[0]?.node;
  ok(dayTuple !== undefined);
  const dayTag = ws.readJournalDefaultTags("day")[0];
  ok(dayTag !== undefined);
  const ownedNoteInDay = ws.execute(createWithText, dayTuple, [{ insert: "Cron note" }])!;
  ok(ws.execute(addFieldValue, dayTuple, plainNote));
  deepStrictEqual(ws.readJournalDefaultTags("day"), [dayTag]);
  strictEqual(ws.execute(removeJournalDefaultTag, "day", ownedNoteInDay), false);
  strictEqual(ws.execute(removeJournalDefaultTag, "day", plainNote), false);
  ok(ws.readOutline(dayTuple).rows.some((r) => r.node === ownedNoteInDay));

  // Valid live supertag still writes cleanly into Day tuple, and stale target removal still works.
  ok(ws.execute(addFieldValue, dayTuple, reviewTag));
  deepStrictEqual(ws.readJournalDefaultTags("day"), [dayTag, reviewTag]);
  ok(ws.execute(deleteFromOwner, inbox));
  deepStrictEqual(ws.readMoveTargets(), []);
  ok(ws.execute(deleteOccurrence, { parent: ws.system.settingsMoveTargets, node: inbox }));
  strictEqual(
    ws.readOutline(ws.system.settingsMoveTargets).rows.some((r) => r.node === inbox),
    false,
  );

  // Moving a supertag original physically into Day tuple binds it and unbinding relocates it back to Schema intact.
  const ownedTag = ws.execute(createSupertag, "WeeklyReview");
  const ownedTagChild = ws.execute(createWithText, ownedTag, [{ insert: "Checklist" }])!;
  ok(ws.execute(move, { parent: ws.system.schema, node: ownedTag }, dayTuple));
  ok(ws.readJournalDefaultTags("day").includes(ownedTag));
  strictEqual(ws.isJournalDefaultTagBound("day", ownedTag), true);
  ok(ws.execute(removeJournalDefaultTag, "day", ownedTag));
  strictEqual(ws.readJournalDefaultTags("day").includes(ownedTag), false);
  deepStrictEqual(ws.readAncestors(ownedTag), [ws.system.schema]);
  deepStrictEqual(ws.readAncestors(ownedTagChild), [ownedTag, ws.system.schema]);
  const nextDay = ws.execute(findOrCreateJournalPart, "2026-07-02", "day", "2026-07-02");
  strictEqual(
    ws.readNodeHeader(nextDay).tags.some((t) => t.node === ownedTag),
    false,
  );
  // Single Undo puts the owned supertag back inside Day tuple.
  ok(ws.undo()); // undo findOrCreateJournalPart
  ok(ws.undo()); // undo removeJournalDefaultTag
  ok(ws.readJournalDefaultTags("day").includes(ownedTag));
  // Calendar's removeDefaultJournalTag also cleanly unbinds owned supertags and relocates them to Schema.
  const dayForCal = ws.execute(findOrCreateJournalPart, "2026-07-03", "day", "2026-07-03");
  ok(ws.readNodeHeader(dayForCal).tags.some((t) => t.node === ownedTag));
  ok(ws.execute(removeDefaultJournalTag, dayForCal));
  deepStrictEqual(ws.readJournalDefaultTags("day"), []);
  deepStrictEqual(ws.readAncestors(ownedTag), [ws.system.schema]);
  const dayAfterCal = ws.execute(findOrCreateJournalPart, "2026-07-04", "day", "2026-07-04");
  strictEqual(
    ws.readNodeHeader(dayAfterCal).tags.some((t) => t.node === ownedTag),
    false,
  );

  // Concurrent unbinds of the sole default tag leave 0 stored blank placeholders and expose the virtual
  // input slot so re-binding via either Desktop picker (`addFieldValue`) or `addJournalDefaultTag` stays clean.
  const c1 = Workspace.createDefault(30n, { name: "ConcurrentUnbind" });
  const c2 = Workspace.open(c1.snapshot(), 31n);
  t.after(() => {
    c1.close();
    c2.close();
  });
  const soleDayTag = c1.readJournalDefaultTags("day")[0]!;
  const c1DayTuple = c1.readOutline(c1.system.settingsJournaling).rows[0]!.node;
  const v1 = c1.version();
  const v2 = c2.version();
  ok(c1.execute(removeJournalDefaultTag, "day", soleDayTag));
  ok(c2.execute(removeJournalDefaultTag, "day", soleDayTag));
  c1.importUpdates(c2.exportUpdates(v2));
  c2.importUpdates(c1.exportUpdates(v1));
  deepStrictEqual(c1.readOutline(c1DayTuple).rows, []);
  deepStrictEqual(c1.readOutline(c1DayTuple).input, { tuple: c1DayTuple });
  // Desktop picker (`addFieldValue`) re-binds cleanly with zero blank rows and undoes cleanly.
  ok(c1.execute(addFieldValue, c1DayTuple, soleDayTag));
  deepStrictEqual(
    c1.readOutline(c1DayTuple).rows.map((r) => r.node),
    [soleDayTag],
  );
  ok(c1.undo());
  deepStrictEqual(c1.readOutline(c1DayTuple).rows, []);
  // CLI/service `addJournalDefaultTag` also re-binds cleanly with zero blank rows.
  ok(c1.execute(addJournalDefaultTag, "day", soleDayTag));
  deepStrictEqual(
    c1.readOutline(c1DayTuple).rows.map((r) => r.node),
    [soleDayTag],
  );

  // Cross-origin Undo and concurrent edits on a cleared user note inside Day never lose the note from the outline.
  const u1 = Workspace.createDefault(40n, { name: "DayUserNote" });
  t.after(() => u1.close());
  const uDayTuple = u1.readOutline(u1.system.settingsJournaling).rows[0]!.node;
  const uDayTag = u1.readJournalDefaultTags("day")[0]!;
  const userNoteInDay = u1.execute(createWithText, uDayTuple, [{ insert: "UserNote" }])!;
  const u2 = Workspace.open(u1.snapshot(), 41n);
  t.after(() => u2.close());
  const vU1Start = u1.version();
  // User clears UserNote text on u1, CLI adds a new default tag under automation origin.
  ok(u1.execute(editText, userNoteInDay, [{ delete: 8 }]) !== undefined);
  const weeklyTag = u1.executeAutomation(createSupertag, "WeeklyReview");
  ok(u1.executeAutomation(addJournalDefaultTag, "day", weeklyTag));
  const u1BeforeUndo = u1.exportUpdates(vU1Start);

  // Dual-replica: u2 edits and adds a child to UserNote concurrently with u1 clearing + binding WeeklyReview.
  const vU2 = u2.version();
  ok(u2.execute(editText, userNoteInDay, [{ retain: 8 }, { insert: "!" }]) !== undefined);
  const childOfUserNote = u2.execute(createWithText, userNoteInDay, [{ insert: "Sub" }])!;
  u2.importUpdates(u1BeforeUndo);
  ok(u2.readOutline(uDayTuple).rows.some((r) => r.node === userNoteInDay));
  deepStrictEqual(u2.readAncestors(childOfUserNote), [
    userNoteInDay,
    uDayTuple,
    u2.system.settingsJournaling,
    u2.system.settings,
  ]);
  const u2Reopened = Workspace.open(u2.snapshot(), 42n);
  t.after(() => u2Reopened.close());
  ok(u2Reopened.readOutline(uDayTuple).rows.some((r) => r.node === userNoteInDay));

  // On u1, pressing Undo restores UserNote's text in the outline while keeping WeeklyReview bound.
  ok(u1.undo());
  deepStrictEqual(
    u1.readOutline(uDayTuple).rows.map((r) => r.node),
    [uDayTag, userNoteInDay, weeklyTag],
  );
  strictEqual(u1.readNodeHeader(userNoteInDay).name[0]?.text, "UserNote");
  u1.importUpdates(u2.exportUpdates(vU2));
  ok(u1.readOutline(uDayTuple).rows.some((r) => r.node === userNoteInDay));
});
