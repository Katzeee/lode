// Purpose: Verifies transport-agnostic @lode/app use cases, schema authoring, template field reuse, queries, dry-run, and origins.

import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  convertToSearch,
  createOptionalField,
  createSupertag,
  createTupleWithField,
  insertReference,
  isProjected,
  type FieldDataType,
  type RankedSearchEntry,
  type ViewType,
} from "@lode/core";
import {
  APP_METHODS,
  APP_MUTATION_METHODS,
  APP_OPERATIONS,
  LodeAppError,
  dryRunAppMethod,
  executeAppMethod,
  type FieldConfigPatchInput,
  type QueryClauseInput,
  type QueryPort,
} from "./index.ts";

function makeMemoryQueryPort(workspace: Workspace): QueryPort {
  return {
    searchNodes({ query, limit = 30 }) {
      const lowered = query.trim().toLowerCase();
      const entries: RankedSearchEntry[] = [];
      for (const node of workspace.searchIndexNodes()) {
        const record = workspace.readSearchIndexRecord(node);
        if (record.entry === undefined) {
          continue;
        }
        if (
          record.entry.name.toLowerCase().includes(lowered) ||
          record.entry.tags.some((tag) => tag.toLowerCase().includes(lowered))
        ) {
          entries.push({ ...record.entry, rank: { tier: 1, score: 100 } });
        }
      }
      return Promise.resolve({
        status: "ready",
        version: workspace.version(),
        entries: entries.slice(0, limit),
      });
    },
  };
}

test("outline CRUD, journal read/add, multi-tag search, queries, export, and import work end-to-end", async () => {
  const workspace = Workspace.create(1n, { name: "AppTest" });
  const queryPort = makeMemoryQueryPort(workspace);
  const fixedNow = new Date("2026-12-27T09:00:00Z");
  try {
    // 1. Unknown tag/field rejected by default unless createTag/createField is explicit.
    await rejects(
      executeAppMethod(workspace, queryPort, "add", { text: "Typo", tags: ["NonExistent"] }),
      (error: unknown) => error instanceof LodeAppError && error.code === "NOT_FOUND",
    );

    // 2. Add node atomically under `today` with explicit createTag/createField.
    const added = await executeAppMethod(
      workspace,
      queryPort,
      "add",
      {
        text: "Ship All-Thin Kernel",
        to: "today",
        tags: ["Task"],
        fields: { Priority: "High" },
        todo: true,
        createTag: true,
        createField: true,
      },
      { origin: "automation", now: fixedNow },
    );
    strictEqual(added.node.name, "Ship All-Thin Kernel");
    deepStrictEqual(
      added.node.tags.map((tag) => tag.name),
      ["Task"],
    );
    strictEqual(added.node.done?.showCheckbox, true);
    strictEqual(added.node.done?.done, false);
    strictEqual(added.node.fields[0]?.fieldName, "Priority");
    deepStrictEqual(added.node.fields[0]?.values, ["High"]);
    strictEqual(workspace.canUndo(), false);

    // 3. Read-only journal.read vs mutating journal.add.
    const journal = await executeAppMethod(
      workspace,
      queryPort,
      "journal.read",
      { date: "2026-12-27" },
      { now: fixedNow },
    );
    strictEqual(journal.exists, true);
    strictEqual(journal.children.length, 1);

    const missingDay = await executeAppMethod(
      workspace,
      queryPort,
      "journal.read",
      { date: "2026-12-28" },
      { now: fixedNow },
    );
    strictEqual(missingDay.exists, false);
    strictEqual(missingDay.node, undefined);

    const journalAppended = await executeAppMethod(
      workspace,
      queryPort,
      "journal.add",
      { date: "2026-12-28", text: "Morning note" },
      { now: fixedNow },
    );
    strictEqual(journalAppended.exists, true);
    strictEqual(journalAppended.added?.name, "Morning note");

    // 4. Atomic edit with text, addTags, removeTags, field set, done.
    const edited = await executeAppMethod(workspace, queryPort, "edit", {
      target: added.node.id,
      text: "Ship Thin CLI",
      addTags: ["Release"],
      fields: { Priority: "Urgent" },
      done: "done",
      createTag: true,
    });
    strictEqual(edited.node.name, "Ship Thin CLI");
    deepStrictEqual(
      edited.node.tags.map((tag) => tag.name),
      ["Task", "Release"],
    );
    deepStrictEqual(edited.node.fields[0]?.values, ["Urgent"]);
    strictEqual(edited.node.done?.done, true);

    // 5. Multi-tag AND search filtering.
    const bothTags = await executeAppMethod(workspace, queryPort, "search", {
      query: "Thin CLI",
      tags: ["Task", "Release"],
    });
    strictEqual(bothTags.entries.length, 1);
    const missingSecondTag = await executeAppMethod(workspace, queryPort, "search", {
      query: "Thin CLI",
      tags: ["Task", "Other"],
    });
    strictEqual(missingSecondTag.entries.length, 0);

    // Remove second tag via edit.
    const untagged = await executeAppMethod(workspace, queryPort, "edit", {
      target: added.node.id,
      removeTags: ["Release"],
    });
    deepStrictEqual(
      untagged.node.tags.map((tag) => tag.name),
      ["Task"],
    );

    // 6. Field clear and field.set.
    const cleared = await executeAppMethod(workspace, queryPort, "field.clear", {
      target: added.node.id,
      field: "Priority",
    });
    strictEqual(cleared.cleared, true);
    deepStrictEqual(cleared.node.fields[0]?.values, []);

    const resetField = await executeAppMethod(workspace, queryPort, "field.set", {
      target: added.node.id,
      field: "Priority",
      values: ["P0"],
    });
    deepStrictEqual(resetField.field.values, ["P0"]);

    // 7. Move, export, import, remove.
    const moved = await executeAppMethod(workspace, queryPort, "move", {
      target: added.node.id,
      to: "library",
    });
    strictEqual(moved.to, workspace.system.library);

    const exported = await executeAppMethod(workspace, queryPort, "export", { target: "library", depth: 2 });
    strictEqual(exported.root.children.length, 1);
    const imported = await executeAppMethod(workspace, queryPort, "import", {
      to: "home",
      nodes: [{ name: "Imported Parent", children: [{ name: "Imported Child", todo: true }] }],
    });
    strictEqual(imported.created.length, 2);

    const removed = await executeAppMethod(workspace, queryPort, "remove", { target: added.node.id });
    strictEqual(removed.trashed, true);

    await rejects(
      executeAppMethod(workspace, queryPort, "show", { target: "nonexistent-node-id" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "NOT_FOUND",
    );
    await rejects(
      executeAppMethod(workspace, queryPort, "journal.read", { date: "2026-02-30" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "INVALID_INPUT",
    );
  } finally {
    workspace.close();
  }
});

test("schema authoring, template/optional field reuse (zero duplicates), done mapping, tabs, and live search work cleanly", async () => {
  const workspace = Workspace.create(1n, { name: "MediaSchema" });
  const queryPort = makeMemoryQueryPort(workspace);
  try {
    // 1. Create supertag hierarchy without leaving any trash nodes.
    const work = await executeAppMethod(workspace, queryPort, "tag.create", { name: "作品", showCheckbox: true });
    const anime = await executeAppMethod(workspace, queryPort, "tag.create", { name: "动漫", extends: ["作品"] });
    const person = await executeAppMethod(workspace, queryPort, "tag.create", { name: "人物" });
    strictEqual(anime.tag.extends[0]?.id, work.tag.id);

    // 2. Create published fields (options, multi-value list, instance, date).
    const statusField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "状态",
      config: { dataType: "options" },
      options: ["想看", "在看", "看过"],
    });
    strictEqual(statusField.field.scope, "published");
    strictEqual(statusField.field.options.length, 3);

    const genreField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "题材",
      config: { dataType: "options", cardinality: "list" },
      options: ["奇幻", "日常", "科幻"],
    });
    const directorField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "导演",
      config: { dataType: "instance", sourceSupertag: "人物" },
    });
    strictEqual(directorField.field.sourceSupertag?.id, person.tag.id);
    const finishDateField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "完结日期",
      config: { dataType: "date" },
    });

    // 3. Attach fields to #作品 (published template, optional, and one unpublished local template field).
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "作品", field: "状态" });
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "作品", field: "题材", optional: true });
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "作品", field: "导演", optional: true });
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "作品", field: "完结日期", optional: true });
    const localNote = await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "作品", field: "本地备注" });
    strictEqual(localNote.field.scope, "template");
    strictEqual(localNote.field.ownerTag?.id, work.tag.id);

    // Default field.list (`schema` scope) exposes both published and local template fields; `published` filters to Schema only.
    const schemaFields = await executeAppMethod(workspace, queryPort, "field.list", {});
    ok(schemaFields.fields.some((f) => f.id === localNote.field.id && f.scope === "template"));
    const publishedOnly = await executeAppMethod(workspace, queryPort, "field.list", { scope: "published" });
    ok(!publishedOnly.fields.some((f) => f.id === localNote.field.id));

    // Configure Done state mapping on #作品.
    const mapped = await executeAppMethod(workspace, queryPort, "tag.doneMapping.set", {
      tag: "作品",
      checked: [{ field: "状态", action: "setValues", values: ["看过"] }],
      unchecked: [{ field: "状态", action: "setValues", values: ["在看"] }],
    });
    strictEqual(mapped.changed, true);
    strictEqual(mapped.tag.doneMapping.checked.length, 1);

    // Add a template child using `#作品` addressing and a homepage search tab on `#动漫`.
    await executeAppMethod(workspace, queryPort, "add", { text: "观后感", to: "#作品" });
    const tabRes = await executeAppMethod(workspace, queryPort, "tag.tab.add", {
      tag: "动漫",
      kind: "search",
      name: "在看动漫",
      viewType: "table",
      clauses: [
        { type: "supertag", tag: "动漫" },
        { type: "field", field: "状态", match: { kind: "text", value: "在看" } },
      ],
    });
    strictEqual(tabRes.tab.kind, "search");
    strictEqual(tabRes.tab.viewType, "table");

    // Verify building the entire Supertag Schema left zero temporary nodes in Trash.
    const schemaTrash = await executeAppMethod(workspace, queryPort, "show", { target: "trash", depth: 1 });
    strictEqual(schemaTrash.children.length, 0);

    // 4. Add a person and an anime instance with template + local template + optional multi-value + instance + date fields.
    const director = await executeAppMethod(workspace, queryPort, "add", { text: "斋藤圭一郎", tags: ["人物"] });
    const frieren = await executeAppMethod(workspace, queryPort, "add", {
      text: "葬送的芙莉莲",
      tags: ["动漫"],
      fields: {
        状态: "在看",
        本地备注: "神作",
        题材: ["奇幻", "日常"],
        导演: "斋藤圭一郎",
        完结日期: "2026-12-27",
      },
    });

    // Must NOT produce duplicate tuples for `状态` or unpublished template field `本地备注`!
    const statusTuples = frieren.node.fields.filter((f) => f.fieldName === "状态");
    strictEqual(statusTuples.length, 1);
    strictEqual(statusTuples[0]?.fieldId, statusField.field.id);
    deepStrictEqual(statusTuples[0]?.values, ["在看"]);

    const localTuples = frieren.node.fields.filter((f) => f.fieldName === "本地备注");
    strictEqual(localTuples.length, 1);
    strictEqual(localTuples[0]?.fieldId, localNote.field.id);
    deepStrictEqual(localTuples[0]?.values, ["神作"]);

    const genreTuple = frieren.node.fields.find((f) => f.fieldId === genreField.field.id)!;
    deepStrictEqual(genreTuple.values, ["奇幻", "日常"]);

    const directorTuple = frieren.node.fields.find((f) => f.fieldId === directorField.field.id)!;
    deepStrictEqual(directorTuple.values, [director.node.name]);

    const dateTuple = frieren.node.fields.find((f) => f.fieldId === finishDateField.field.id)!;
    deepStrictEqual(dateTuple.values, ["2026-12-27"]);
    // Inline date mark passes Core validation with zero warnings/errors.
    strictEqual(workspace.validateFieldValue(dateTuple.tupleId), undefined);

    // 5. Saved search tab & ad-hoc query.eval match the instance.
    const tabRun = await executeAppMethod(workspace, queryPort, "query.run", { target: tabRes.tab.id });
    deepStrictEqual(
      tabRun.matches.map((m) => m.id),
      [frieren.node.id],
    );
    const adhoc = await executeAppMethod(workspace, queryPort, "query.eval", {
      clauses: [
        { type: "supertag", tag: "作品" },
        { type: "field", field: "状态", match: { kind: "text", value: "在看" } },
      ],
    });
    deepStrictEqual(
      adhoc.matches.map((m) => m.id),
      [frieren.node.id],
    );

    // 6. Marking done applies done-state mapping (`状态` -> `看过`).
    const completed = await executeAppMethod(workspace, queryPort, "done", { target: frieren.node.id, state: "done" });
    deepStrictEqual(completed.node.fields.find((f) => f.fieldId === statusField.field.id)?.values, ["看过"]);

    // 7. Create + edit a standalone LiveSearch node.
    const savedSearch = await executeAppMethod(workspace, queryPort, "query.create", {
      name: "已看作品",
      to: "home",
      viewType: "table",
      clauses: [{ type: "supertag", tag: "作品" }],
    });
    await executeAppMethod(workspace, queryPort, "query.edit", {
      target: savedSearch.searchNode.id,
      append: true,
      clauses: [{ type: "field", field: "状态", match: { kind: "text", value: "看过" } }],
    });
    const savedRun = await executeAppMethod(workspace, queryPort, "query.run", { target: savedSearch.searchNode.id });
    deepStrictEqual(
      savedRun.matches.map((m) => m.id),
      [frieren.node.id],
    );

    // 8. Publish local template field to Schema and verify no named/temporary nodes leaked into Trash.
    const published = await executeAppMethod(workspace, queryPort, "field.publish", { field: "本地备注", on: "作品" });
    strictEqual(published.changed, true);
    strictEqual(published.field.scope, "published");
    const trash = await executeAppMethod(workspace, queryPort, "show", { target: "trash", depth: 1 });
    strictEqual(trash.children.filter((c) => c.name !== "").length, 0);

    // 9. `show #动漫` returns full Supertag detail.
    const animeShow = await executeAppMethod(workspace, queryPort, "show", { target: "#动漫" });
    strictEqual(animeShow.supertag?.id, anime.tag.id);
    strictEqual(animeShow.supertag?.tabs.length, 2);
  } finally {
    workspace.close();
  }
});

test("interactive user origin records device Undo while automation origin does not", async () => {
  const workspace = Workspace.create(1n, { name: "OriginTest" });
  const queryPort = makeMemoryQueryPort(workspace);
  try {
    const tag = workspace.executeAutomation(createSupertag, "Note");
    ok(tag);
    const userAdded = await executeAppMethod(
      workspace,
      queryPort,
      "add",
      { text: "User Note", to: "home" },
      { origin: "user" },
    );
    const autoAdded = await executeAppMethod(
      workspace,
      queryPort,
      "add",
      { text: "Auto Note", to: "home" },
      { origin: "automation" },
    );
    const status = await executeAppMethod(workspace, queryPort, "history.status", {});
    deepStrictEqual(status, { canUndo: true, canRedo: false });

    await rejects(
      executeAppMethod(workspace, queryPort, "history.undo", {}, { origin: "automation" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "FORBIDDEN",
    );
    await rejects(
      executeAppMethod(workspace, queryPort, "history.redo", {}, { origin: "automation" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "FORBIDDEN",
    );

    const undone = await executeAppMethod(workspace, queryPort, "history.undo", {}, { origin: "user" });
    deepStrictEqual(undone, { changed: true, canUndo: false, canRedo: true });

    const home = await executeAppMethod(workspace, queryPort, "show", { target: "home", depth: 1 });
    deepStrictEqual(
      home.children.map((child) => child.id),
      [autoAdded.node.id],
    );
    ok(home.children.every((child) => child.id !== userAdded.node.id));
  } finally {
    workspace.close();
  }
});

test("dryRunAppMethod validates without mutating CRDT state and ambiguous names return CONFLICT candidates", async () => {
  const workspace = Workspace.create(1n, { name: "DryRunDisambig" });
  const queryPort = makeMemoryQueryPort(workspace);
  try {
    const tag1 = workspace.executeAutomation(createSupertag, "Project");
    const tag2 = workspace.executeAutomation(createSupertag, "Project");
    const versionBefore = workspace.version();

    const preview = dryRunAppMethod(workspace, "add", { text: "Preview Item", to: "home" });
    strictEqual(preview.dryRun, true);
    strictEqual(preview.mutating, true);
    strictEqual(preview.wouldApply, true);
    deepStrictEqual(workspace.version(), versionBefore);

    const readPreview = dryRunAppMethod(workspace, "journal.read", { date: "2026-12-27" });
    strictEqual(readPreview.mutating, false);
    strictEqual(readPreview.wouldApply, false);

    await rejects(
      executeAppMethod(workspace, queryPort, "add", { text: "Ambiguous", tags: ["Project"] }),
      (error: unknown) =>
        error instanceof LodeAppError &&
        error.code === "CONFLICT" &&
        error.hint !== undefined &&
        error.candidates?.length === 2 &&
        error.candidates.some((c) => c.id === tag1) &&
        error.candidates.some((c) => c.id === tag2),
    );
    deepStrictEqual(workspace.version(), versionBefore);

    const added = await executeAppMethod(workspace, queryPort, "add", { text: "Exact Tag", tags: [tag2] });
    deepStrictEqual(
      added.node.tags.map((t) => t.id),
      [tag2],
    );

    strictEqual(APP_METHODS.length, Object.keys(APP_OPERATIONS).length);
    for (const method of APP_METHODS) {
      strictEqual(APP_MUTATION_METHODS.has(method), APP_OPERATIONS[method].mutating);
    }
    strictEqual(APP_OPERATIONS.show.streamKey, "children");
    strictEqual(APP_OPERATIONS.search.streamKey, "entries");
    strictEqual(APP_OPERATIONS["query.run"].streamKey, "matches");
    strictEqual(APP_OPERATIONS["query.eval"].streamKey, "matches");

    // Second-pass regression: unified plan+commit ensures dry-run catches every validation failure.
    const demoTag = await executeAppMethod(workspace, queryPort, "tag.create", { name: "Demo" });
    const demoField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "Stage",
      config: { dataType: "options" },
      options: ["Alpha"],
    });
    const demoNode = await executeAppMethod(workspace, queryPort, "add", { text: "Item", tags: ["Demo"] });
    const expectDryRunError = (fn: () => unknown, code: string) => {
      let caught: unknown;
      try {
        fn();
      } catch (err) {
        caught = err;
      }
      ok(caught instanceof LodeAppError && caught.code === code, `Expected ${code}, got ${String(caught)}`);
    };
    expectDryRunError(
      () =>
        dryRunAppMethod(workspace, "tag.doneMapping.set", {
          tag: demoTag.tag.id,
          checked: [{ field: demoField.field.id, action: "setValues", values: ["MissingOption"] }],
        }),
      "NOT_FOUND",
    );
    expectDryRunError(
      () => dryRunAppMethod(workspace, "tag.tab.reorder", { tag: demoTag.tag.id, tab: "NoSuchTab", position: 0 }),
      "NOT_FOUND",
    );
    expectDryRunError(
      () => dryRunAppMethod(workspace, "field.option.remove", { field: demoField.field.id, option: "NoSuchOpt" }),
      "NOT_FOUND",
    );
    expectDryRunError(
      () => dryRunAppMethod(workspace, "edit", { target: demoNode.node.id, removeTags: ["NotApplied"] }),
      "NOT_FOUND",
    );
    expectDryRunError(
      () =>
        dryRunAppMethod(workspace, "tag.field.add", {
          tag: demoTag.tag.id,
          field: "Due",
          config: { dataType: "date" },
          defaultValue: "not-a-date",
        }),
      "INVALID_INPUT",
    );

    // Second-pass regression: single-transaction tag.field.add binds defaultValue to newly created option and undoes in 1 step.
    const atomicField = await executeAppMethod(
      workspace,
      queryPort,
      "tag.field.add",
      {
        tag: demoTag.tag.id,
        field: "PriorityOpt",
        config: { dataType: "options" },
        options: ["Low", "High"],
        defaultValue: "High",
        publish: true,
      },
      { origin: "user" },
    );
    const highOpt = atomicField.field.options.find((o) => o.name === "High")!;
    strictEqual(workspace.readChildStructure(atomicField.tupleId)[0]?.node, highOpt.id);
    strictEqual(atomicField.field.scope, "published");
    strictEqual(workspace.undo(), true);
    ok(!workspace.readPublishedFields().some((f) => f.node === atomicField.field.id));
  } finally {
    workspace.close();
  }
});

test("review regressions: ambiguity, duplicate local fields, multi-value replace, clearField, date parity, enum checks, and lazy catalog", async () => {
  const workspace = Workspace.create(1n, { name: "ReviewRegressions" });
  const queryPort = makeMemoryQueryPort(workspace);
  try {
    // 1. Runtime enum validation rejects invalid values directly through App/MCP calls with zero CRDT writes.
    const verBeforeEnum = workspace.version();
    await rejects(
      executeAppMethod(workspace, queryPort, "field.create", {
        name: "BadEnum",
        config: { dataType: "bogus" as FieldDataType },
      }),
      (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
    );
    await rejects(
      executeAppMethod(workspace, queryPort, "query.create", {
        name: "BadView",
        clauses: [],
        viewType: "list" as ViewType,
      }),
      (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
    );
    deepStrictEqual(workspace.version(), verBeforeEnum);

    // 2. tag.field.add rejects ambiguous published field names and duplicate local fields on the same supertag.
    const dupA = await executeAppMethod(workspace, queryPort, "field.create", { name: "SharedName" });
    const dupB = await executeAppMethod(workspace, queryPort, "field.create", { name: "SharedName" });
    const movieTag = await executeAppMethod(workspace, queryPort, "tag.create", { name: "Movies" });
    const verBeforeAmb = workspace.version();
    await rejects(
      executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "Movies", field: "SharedName" }),
      (err: unknown) =>
        err instanceof LodeAppError &&
        err.code === "CONFLICT" &&
        err.candidates?.length === 2 &&
        err.candidates.some((c) => c.id === dupA.field.id) &&
        err.candidates.some((c) => c.id === dupB.field.id),
    );
    deepStrictEqual(workspace.version(), verBeforeAmb);

    const localScore = await executeAppMethod(workspace, queryPort, "tag.field.add", {
      tag: "Movies",
      field: "LocalScore",
      defaultValue: "5",
    });
    await rejects(
      executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "Movies", field: "LocalScore" }),
      (err: unknown) => err instanceof LodeAppError && err.code === "CONFLICT",
    );

    // 3. tag.field.add rejects ambiguous newly added options + defaultValue in BOTH dryRun and execute.
    let dryErr: unknown;
    try {
      dryRunAppMethod(workspace, "tag.field.add", {
        tag: "Movies",
        field: "DupOptField",
        config: { dataType: "options" },
        options: ["A", "a"],
        defaultValue: "A",
      });
    } catch (err) {
      dryErr = err;
    }
    ok(dryErr instanceof LodeAppError && dryErr.code === "CONFLICT");
    await rejects(
      executeAppMethod(workspace, queryPort, "tag.field.add", {
        tag: "Movies",
        field: "DupOptField",
        config: { dataType: "options" },
        options: ["A", "a"],
        defaultValue: "A",
      }),
      (err: unknown) => err instanceof LodeAppError && err.code === "CONFLICT",
    );

    // 4. Multi-value field.set replaces the whole list atomically ([A, B] -> [C, D], not [C, B, D]).
    const labelsField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "Labels",
      config: { dataType: "options", cardinality: "list" },
      options: ["A", "B", "C", "D"],
    });
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "Movies", field: labelsField.field.id });
    const film = await executeAppMethod(workspace, queryPort, "add", {
      text: "Arrival",
      tags: ["Movies"],
      fields: { Labels: ["A", "B"] },
    });
    const replaced = await executeAppMethod(workspace, queryPort, "field.set", {
      target: film.node.id,
      field: "Labels",
      values: ["C", "D"],
    });
    deepStrictEqual(replaced.field.values, ["C", "D"]);

    // 5. edit --add-tag + --clear-field clears the newly applied tag's default value; clearing an empty projected tuple does not materialize it.
    const emptyField = await executeAppMethod(workspace, queryPort, "field.create", { name: "BlankTemplate" });
    await executeAppMethod(workspace, queryPort, "tag.field.add", { tag: "Movies", field: emptyField.field.id });
    const bare = await executeAppMethod(workspace, queryPort, "add", { text: "BareFilm" });
    const taggedAndCleared = await executeAppMethod(workspace, queryPort, "edit", {
      target: bare.node.id,
      addTags: ["Movies"],
      clearFields: ["LocalScore"],
    });
    deepStrictEqual(taggedAndCleared.node.fields.find((f) => f.fieldId === localScore.field.id)?.values, []);
    const emptyBefore = workspace.readChildStructure(bare.node.id).find((c) => c.definition === emptyField.field.id);
    ok(emptyBefore !== undefined && isProjected(emptyBefore.node));
    const clearEmpty = await executeAppMethod(workspace, queryPort, "field.clear", {
      target: bare.node.id,
      field: "BlankTemplate",
    });
    strictEqual(clearEmpty.cleared, false);
    const emptyAfter = workspace.readChildStructure(bare.node.id).find((c) => c.definition === emptyField.field.id);
    ok(emptyAfter !== undefined && isProjected(emptyAfter.node));

    // 6. tag.field.remove unlists referenced template tuples without trashing originals, and preserves in-use local definitions.
    const refOwner = await executeAppMethod(workspace, queryPort, "add", { text: "RefOwner" });
    const origTuple = workspace.executeAutomation(createTupleWithField, refOwner.node.id, { name: "RefField" }, "v")!;
    ok(
      workspace.executeAutomation(
        insertReference,
        { workspace: workspace.id, node: origTuple.tuple },
        { kind: "insert", parent: movieTag.tag.id },
      ),
    );
    const rmRef = await executeAppMethod(workspace, queryPort, "tag.field.remove", {
      tag: "Movies",
      field: origTuple.field,
    });
    strictEqual(rmRef.removed, true);
    strictEqual(workspace.canNavigateTo(origTuple.tuple), true);

    const rmLocal = await executeAppMethod(workspace, queryPort, "tag.field.remove", {
      tag: "Movies",
      field: localScore.field.id,
    });
    strictEqual(rmLocal.removed, true);
    const updatedInst = await executeAppMethod(workspace, queryPort, "field.set", {
      target: film.node.id,
      field: localScore.field.id,
      values: ["9"],
    });
    deepStrictEqual(updatedInst.field.values, ["9"]);

    // 7. Date literal field predicate parity between query.eval and saved query.run.
    const dayField = await executeAppMethod(workspace, queryPort, "field.create", {
      name: "WatchDate",
      config: { dataType: "date" },
    });
    await executeAppMethod(workspace, queryPort, "field.set", {
      target: film.node.id,
      field: dayField.field.id,
      values: ["2026-12-27"],
    });
    const clauses = [
      { type: "supertag" as const, tag: "Movies" },
      { type: "field" as const, field: "WatchDate", match: { kind: "text" as const, value: "2026-12-27" } },
    ];
    const evalDate = await executeAppMethod(workspace, queryPort, "query.eval", { clauses });
    const savedDate = await executeAppMethod(workspace, queryPort, "query.create", {
      name: "MoviesOnDay",
      clauses,
    });
    const runDate = await executeAppMethod(workspace, queryPort, "query.run", { target: savedDate.searchNode.id });
    deepStrictEqual(
      evalDate.matches.map((m) => m.id),
      [film.node.id],
    );
    deepStrictEqual(
      runDate.matches.map((m) => m.id),
      [film.node.id],
    );

    // 8. Plain text rename does not eagerly scan field options across the workspace.
    let optionReads = 0;
    const origReadOptions = workspace.readFieldOptions.bind(workspace);
    workspace.readFieldOptions = (fieldAddr) => {
      optionReads += 1;
      return origReadOptions(fieldAddr);
    };
    try {
      await executeAppMethod(workspace, queryPort, "edit", { target: bare.node.id, text: "RenamedBareFilm" });
      strictEqual(optionReads, 0);
    } finally {
      workspace.readFieldOptions = origReadOptions;
    }
  } finally {
    workspace.close();
  }
});

test("combined edits, tag swaps, field aliases, and unchanged writes preserve identities without extra Undo", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);

  // Combined replace + append on a newly created field resolves to one definition.
  const { node } = await executeAppMethod(w, port, "add", { text: "Film" });
  const combinedEdit = {
    target: node.id,
    fields: { Genre: "A" },
    appendFields: { " genre ": "B" },
    createField: true,
  };
  const before = w.version();
  dryRunAppMethod(w, "edit", combinedEdit);
  deepStrictEqual(w.version(), before);
  const combined = await executeAppMethod(w, port, "edit", combinedEdit);
  strictEqual(combined.node.fields.length, 1);
  deepStrictEqual(combined.node.fields[0]!.values, ["A", "B"]);

  // Unchanged rewrite and clear+append to the same value keep child notes and add no Undo step.
  const genreField = combined.node.fields[0]!;
  const firstValId = w.readStableId(w.readChildStructure(genreField.tupleId)[0]!.node);
  const note = await executeAppMethod(w, port, "add", { text: "Note", to: firstValId });
  const verBeforeNoop = w.version();
  await executeAppMethod(
    w,
    port,
    "field.set",
    { target: node.id, field: "Genre", values: ["A", "B"] },
    { origin: "user" },
  );
  await executeAppMethod(
    w,
    port,
    "edit",
    { target: node.id, clearFields: [genreField.fieldId], appendFields: { genre: ["A", "B"] } },
    { origin: "user" },
  );
  deepStrictEqual(w.version(), verBeforeNoop);
  strictEqual(w.canUndo(), false);
  ok(w.canNavigateTo(note.node.id));

  // Tag swap resolves against the final tag scope; removing a tag retains already-stored rows.
  for (const name of ["Old", "New"]) {
    await executeAppMethod(w, port, "tag.create", { name });
    await executeAppMethod(w, port, "tag.field.add", { tag: name, field: "S" });
    await executeAppMethod(w, port, "tag.field.add", { tag: name, field: "Extra", optional: true });
  }
  const old = await executeAppMethod(w, port, "add", { text: "Old film", tags: ["Old"] });
  const swapped = await executeAppMethod(w, port, "edit", {
    target: old.node.id,
    removeTags: ["Old"],
    addTags: ["New"],
    fields: { S: "v", Extra: "e" },
  });
  strictEqual(swapped.node.fields.length, 2);
  deepStrictEqual(
    w
      .readAllFieldDefinitions()
      .filter((f) => swapped.node.fields.some((row) => row.fieldId === f.node))
      .map((entry) => entry.ownerTagName),
    ["New", "New"],
  );
  const retained = await executeAppMethod(w, port, "edit", {
    target: old.node.id,
    removeTags: ["New"],
    appendFields: { S: "still here" },
  });
  deepStrictEqual(retained.node.fields.find((item) => item.fieldName === "S")?.values, ["v", "still here"]);
});

test("effective field defaults, in-batch import references, autoInit, and identical-name supertags resolve cleanly", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);
  for (const name of ["People", "Movies", "Other"]) {
    await executeAppMethod(w, port, "tag.create", { name });
  }
  await executeAppMethod(w, port, "tag.create", { name: "Directors", extends: ["People"] });
  const alice = await executeAppMethod(w, port, "add", { text: "Alice", tags: ["People"] });

  // New instance field default binds to real node ID so Core validation and query.eval both match.
  const director = await executeAppMethod(w, port, "tag.field.add", {
    tag: "Movies",
    field: "Director",
    config: { dataType: "instance", sourceSupertag: "People" },
    defaultValue: "Alice",
  });
  strictEqual(w.readChildStructure(director.tupleId)[0]?.node, alice.node.id);
  strictEqual(w.validateFieldValue(director.tupleId), undefined);
  const film = await executeAppMethod(w, port, "add", { text: "Film", tags: ["Movies"] });
  const query = await executeAppMethod(w, port, "query.eval", {
    clauses: [
      { type: "supertag", tag: "Movies" },
      { type: "field", field: "Director", match: { kind: "text", value: "Alice" } },
    ],
  });
  deepStrictEqual(
    query.matches.map((match) => match.id),
    [film.node.id],
  );

  // In-batch import binds earlier nodes (including inherited tags) and rejects ambiguity in dryRun & execute.
  const imported = await executeAppMethod(w, port, "import", {
    nodes: [
      { name: "Group", children: [{ name: "Bob", tags: ["Directors"] }] },
      { name: "Bob", tags: ["Other"] },
      { name: "Second", tags: ["Movies"], fields: { Director: "Bob" } },
    ],
  });
  const tuple = w.readChildStructure(imported.created[3]!).find((row) => row.definition === director.field.id)!;
  strictEqual(w.readChildStructure(tuple.node)[0]?.node, imported.created[1]);
  strictEqual(w.validateFieldValue(tuple.node), undefined);

  const conflict = {
    nodes: [
      { name: "Alice", tags: ["People"] },
      { name: "Third", tags: ["Movies"], fields: { Director: "Alice" } },
    ],
  };
  const verBeforeConflict = w.version();
  throws(() => dryRunAppMethod(w, "import", conflict), { code: "CONFLICT" });
  await rejects(executeAppMethod(w, port, "import", conflict), { code: "CONFLICT" });
  deepStrictEqual(w.version(), verBeforeConflict);

  // Identically named supertags resolve by ID for autoInit (local & published), move, and remove.
  const dupA = w.execute(createSupertag, "DupTag");
  const dupB = w.execute(createSupertag, "DupTag");
  const now = new Date(2026, 11, 27, 12);
  const publishedAuto = await executeAppMethod(
    w,
    port,
    "tag.field.add",
    { tag: dupB, field: "Released", publish: true, config: { dataType: "date", autoInit: "current-date" } },
    { now },
  );
  strictEqual(publishedAuto.field.scope, "published");
  // Supertag template tuple itself stays empty; autoInit runs when tagging an instance.
  strictEqual(w.isFieldValueEmpty(publishedAuto.tupleId), true);
  const dupInstance = await executeAppMethod(w, port, "add", { text: "Release 1", tags: [dupB] }, { now });
  const releasedRow = w.readOutline(dupInstance.node.id).rows.find((row) => row.definition === publishedAuto.field.id);
  ok(releasedRow !== undefined);
  strictEqual(w.formatFieldValue(releasedRow.node), "2026-12-27");
  const localOnA = await executeAppMethod(w, port, "tag.field.add", { tag: dupA, field: "LocalS" });
  ok((await executeAppMethod(w, port, "tag.field.move", { tag: dupA, field: "LocalS", mode: "to-optional" })).changed);
  const removed = await executeAppMethod(w, port, "tag.field.remove", { tag: dupA, field: "LocalS" });
  strictEqual(removed.fieldId, localOnA.field.id);
  ok(removed.removed);
});

test("malformed query trees and non-boolean config/flag inputs reject atomically without writing", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);
  await executeAppMethod(w, port, "tag.create", { name: "Movies" });
  await executeAppMethod(w, port, "field.create", { name: "F" });
  const search = await executeAppMethod(w, port, "query.create", {
    name: "Movies",
    clauses: [{ type: "text", text: "Film" }],
  });
  const target = search.searchNode.id;
  const version = w.version();
  const invalid = { code: "INVALID_INPUT" };

  for (const clause of [
    { type: "or", clauses: [] },
    { type: "not", clause: { type: "and", clauses: [] } },
    { type: "field", field: "F", match: { kind: "bogus" } },
    { type: "field", field: "F", match: { kind: "equals", value: 123 } },
    { type: "done", done: "false" },
    { type: "unknown" },
  ]) {
    const clauses = [{ type: "todo" }, clause] as unknown as QueryClauseInput[];
    throws(() => dryRunAppMethod(w, "query.edit", { target, append: true, clauses }), invalid);
    await rejects(executeAppMethod(w, port, "query.edit", { target, append: true, clauses }), invalid);
    await rejects(executeAppMethod(w, port, "query.create", { name: "Oops", clauses }), invalid);
    await rejects(executeAppMethod(w, port, "query.eval", { clauses }), invalid);
    await rejects(executeAppMethod(w, port, "tag.tab.add", { kind: "search", tag: "Movies", clauses }), invalid);
  }

  for (const config of [{ required: "false" }, { autocollect: "maybe" }, null] as unknown as FieldConfigPatchInput[]) {
    throws(() => dryRunAppMethod(w, "field.create", { name: "Bad", config }), invalid);
    await rejects(executeAppMethod(w, port, "field.create", { name: "Bad", config }), invalid);
    await rejects(executeAppMethod(w, port, "field.config", { field: "F", patch: config }), invalid);
  }
  await rejects(
    executeAppMethod(w, port, "tag.field.add", { tag: "Movies", field: "Bad", publish: "false" as unknown as boolean }),
    invalid,
  );
  await rejects(executeAppMethod(w, port, "add", { text: "Oops", todo: "false" as unknown as boolean }), invalid);
  await rejects(
    executeAppMethod(w, port, "import", { nodes: [{ name: "Oops", done: "false" as unknown as boolean }] }),
    invalid,
  );
  deepStrictEqual(w.version(), version);
  strictEqual(w.describeSearchExpression(target), search.expression);

  const appended = await executeAppMethod(
    w,
    port,
    "query.edit",
    { target, append: true, clauses: [{ type: "todo" }, { type: "or", clauses: [{ type: "hasField", field: "F" }] }] },
    { origin: "user" },
  );
  strictEqual(appended.changed, true);
  ok(w.undo());
  strictEqual(w.describeSearchExpression(target), search.expression);
});

test("App add/edit propagate injected now to tag autoInit and preserve explicit-ID parent optional defaults on appendFields", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);

  const parentTag = await executeAppMethod(w, port, "tag.create", { name: "Parent" });
  const childTag = await executeAppMethod(w, port, "tag.create", { name: "Child", extends: [parentTag.tag.id] });
  const parentDate = await executeAppMethod(w, port, "tag.field.add", {
    tag: parentTag.tag.id,
    field: "AutoDay",
    optional: true,
    config: { dataType: "date", autoInit: "current-date" },
  });
  const parentStatus = await executeAppMethod(w, port, "tag.field.add", {
    tag: parentTag.tag.id,
    field: "Status",
    optional: true,
    config: { cardinality: "list" },
    defaultValue: "P",
  });
  const childStatus = w.execute(createOptionalField, childTag.tag.id, "status");
  ok(childStatus !== undefined && childStatus.field !== parentStatus.field.id);

  const now = new Date(2030, 4, 2, 12);
  const added = await executeAppMethod(
    w,
    port,
    "add",
    {
      text: "Check clock",
      to: "today",
      tags: [childTag.tag.id],
    },
    { now },
  );
  await executeAppMethod(
    w,
    port,
    "edit",
    {
      target: added.node.id,
      appendFields: { [parentStatus.field.id]: "X" },
    },
    { now },
  );

  // Parent journal day and auto-initialized optional date field both use the injected `now` clock.
  strictEqual(w.readJournalDate(added.parent)?.date, "2030-05-02");
  const rows = w.readOutline(added.node.id).rows;
  const dateRow = rows.find((row) => row.definition === parentDate.field.id);
  ok(dateRow !== undefined);
  strictEqual(w.formatFieldValue(dateRow.node), "2030-05-02");

  // Explicit parentStatus ID preserved default "P" and appended "X" -> ["P", "X"].
  const statusRow = rows.find((row) => row.definition === parentStatus.field.id);
  ok(statusRow !== undefined);
  deepStrictEqual(
    w.readOutline(statusRow.node).rows.map((r) => r.name[0]?.text),
    ["P", "X"],
  );

  // Appending to an unmaterialized optional date-list field with default + autoInit preserves default
  // and appends only the requested date (no extra autoInit date injected by manual materialization).
  const lateDate = await executeAppMethod(w, port, "tag.field.add", {
    tag: parentTag.tag.id,
    field: "LogDates",
    optional: true,
    config: { dataType: "date", cardinality: "list", autoInit: "current-date" },
    defaultValue: "2029-02-03",
  });
  await executeAppMethod(
    w,
    port,
    "edit",
    {
      target: added.node.id,
      appendFields: { [lateDate.field.id]: "2030-07-02" },
    },
    { now },
  );
  const lateDateRow = w.readOutline(added.node.id).rows.find((row) => row.definition === lateDate.field.id);
  ok(lateDateRow !== undefined);
  deepStrictEqual(
    w.readOutline(lateDateRow.node).rows.map((r) => r.name.find((run) => run.date !== undefined)?.date),
    ["2029-02-03", "2030-07-02"],
  );
});

test("App field.create, field.config, and tag.field.add reject incompatible autoInit in dry-run and commit without mutating", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);

  const tag = await executeAppMethod(w, port, "tag.create", { name: "Task" });
  const plain = await executeAppMethod(w, port, "field.create", { name: "Plain", config: { dataType: "plain" } });
  const dateField = await executeAppMethod(w, port, "field.create", {
    name: "Due",
    config: { dataType: "date", autoInit: "current-date" },
  });

  const invalid = { dataType: "number", required: true, autoInit: "current-date" } as const;
  const verBefore = w.version();

  throws(
    () => dryRunAppMethod(w, "field.create", { name: "Bad", config: invalid }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  await rejects(
    () => executeAppMethod(w, port, "field.create", { name: "Bad", config: invalid }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  throws(
    () => dryRunAppMethod(w, "field.config", { field: plain.field.id, patch: { autoInit: "current-date" } }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  await rejects(
    () => executeAppMethod(w, port, "field.config", { field: plain.field.id, patch: invalid }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  await rejects(
    () => executeAppMethod(w, port, "tag.field.add", { tag: tag.tag.id, field: "BadTpl", config: invalid }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  await rejects(
    () =>
      executeAppMethod(w, port, "tag.field.add", {
        tag: tag.tag.id,
        field: "BadOpt",
        optional: true,
        config: invalid,
      }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );
  await rejects(
    () =>
      executeAppMethod(w, port, "tag.field.add", {
        tag: tag.tag.id,
        field: plain.field.id,
        optional: true,
        config: { autoInit: "current-date" },
      }),
    (err: unknown) => err instanceof LodeAppError && err.code === "INVALID_INPUT",
  );

  deepStrictEqual(w.version(), verBefore);

  // Valid transitions remain accepted: date -> number clears autoInit; date -> ancestor-day-date without dataType succeeds.
  const updatedDate = await executeAppMethod(w, port, "field.config", {
    field: dateField.field.id,
    patch: { autoInit: "ancestor-day-date" },
  });
  strictEqual(updatedDate.changed, true);
  strictEqual(updatedDate.field.autoInit, "ancestor-day-date");

  const cleared = await executeAppMethod(w, port, "field.config", {
    field: dateField.field.id,
    patch: { dataType: "number" },
  });
  strictEqual(cleared.changed, true);
  strictEqual(cleared.field.dataType, "number");
  strictEqual(cleared.field.autoInit, "none");
});

test("App settings.* manages workspace timezone, existing/multi journal defaults, move targets, and move --leave-ref", async (t) => {
  const w = Workspace.create(1n);
  t.after(() => w.close());
  const port = makeMemoryQueryPort(w);

  const initial = await executeAppMethod(w, port, "settings.get", {});
  deepStrictEqual(initial.timezone, { mode: "auto" });
  deepStrictEqual(initial.journalDefaults.day, []);
  deepStrictEqual(initial.moveTargets, []);

  // Workspace timezone drives "today" in journal.add / show.
  const tz = await executeAppMethod(w, port, "settings.timezone.set", {
    mode: "manual",
    timezone: "Pacific/Kiritimati",
  });
  deepStrictEqual(tz.timezone, { mode: "manual", timezone: "Pacific/Kiritimati" });
  strictEqual(tz.effectiveTimezone, "Pacific/Kiritimati");

  const boundary = new Date("2026-06-01T12:00:00Z");
  const journaled = await executeAppMethod(w, port, "journal.add", { date: "today", text: "Note" }, { now: boundary });
  strictEqual(journaled.date, "2026-06-02");

  // Bind existing supertag + create-on-demand multi-tag journal defaults.
  const daily = await executeAppMethod(w, port, "tag.create", { name: "Daily" });
  const added1 = await executeAppMethod(w, port, "settings.journal.add", { granularity: "day", tag: "#Daily" });
  deepStrictEqual(added1.tags, [{ id: daily.tag.id, name: "Daily" }]);
  const added2 = await executeAppMethod(w, port, "settings.journal.add", {
    granularity: "day",
    tag: "Review",
    createTag: true,
  });
  strictEqual(added2.tags.length, 2);
  const removed = await executeAppMethod(w, port, "settings.journal.remove", { granularity: "day", tag: "#Daily" });
  strictEqual(removed.tags.length, 1);
  strictEqual(removed.tags[0]?.name, "Review");

  // Move targets + move with leaveReference.
  const inbox = await executeAppMethod(w, port, "add", { text: "Inbox" });
  const item = await executeAppMethod(w, port, "add", { text: "Task 1" });
  const addedTarget = await executeAppMethod(w, port, "settings.moveTargets.add", { target: inbox.node.id });
  deepStrictEqual(
    addedTarget.moveTargets.map((n) => n.id),
    [inbox.node.id],
  );
  const moved = await executeAppMethod(w, port, "move", {
    target: item.node.id,
    to: inbox.node.id,
    leaveReference: true,
  });
  strictEqual(moved.leftReference, true);
  strictEqual(moved.to, inbox.node.id);
  deepStrictEqual(w.readAncestors(item.node.id), [inbox.node.id, w.system.home]);
  ok(w.readOutline(w.system.home).rows.some((r) => r.node === item.node.id && r.link === "reference"));

  const clearedTarget = await executeAppMethod(w, port, "settings.moveTargets.remove", { target: inbox.node.id });
  deepStrictEqual(clearedTarget.moveTargets, []);

  // Moving with a stale --from parent that no longer lists the node is rejected identically in dryRun and commit.
  const parentP = await executeAppMethod(w, port, "add", { text: "ParentP" });
  const parentQ = await executeAppMethod(w, port, "add", { text: "ParentQ" });
  const childX = await executeAppMethod(w, port, "add", { text: "ChildX", to: parentP.node.id });
  await executeAppMethod(w, port, "move", { target: childX.node.id, from: parentP.node.id, to: parentQ.node.id });
  throws(
    () => dryRunAppMethod(w, "move", { target: childX.node.id, from: parentP.node.id, to: "library" }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () =>
      dryRunAppMethod(w, "move", {
        target: childX.node.id,
        from: parentP.node.id,
        to: "library",
        leaveReference: true,
      }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );

  // Moving with leaveReference onto a destination that ALREADY lists a reference previews wouldApply:true and succeeds.
  const refNote = await executeAppMethod(w, port, "add", { text: "RefNote" });
  const refDest = await executeAppMethod(w, port, "add", { text: "RefDest" });
  ok(
    w.execute(
      insertReference,
      { workspace: w.id, node: refNote.node.id },
      { kind: "insert", parent: refDest.node.id },
    ) !== undefined,
  );
  const leaveRefPreview = dryRunAppMethod(w, "move", {
    target: refNote.node.id,
    to: refDest.node.id,
    leaveReference: true,
  });
  strictEqual(leaveRefPreview.wouldApply, true);
  await executeAppMethod(w, port, "move", {
    target: refNote.node.id,
    to: refDest.node.id,
    leaveReference: true,
  });
  deepStrictEqual(w.readAncestors(refNote.node.id), [refDest.node.id, w.system.home]);

  // Removing a bound move target that was converted to Live Search previews wouldApply:true and removes the binding.
  const liveSearchFolder = await executeAppMethod(w, port, "add", { text: "ToSearch" });
  await executeAppMethod(w, port, "settings.moveTargets.add", { target: liveSearchFolder.node.id });
  w.execute(convertToSearch, { parent: w.system.home, node: liveSearchFolder.node.id });
  const rmSearchPreview = dryRunAppMethod(w, "settings.moveTargets.remove", { target: liveSearchFolder.node.id });
  strictEqual(rmSearchPreview.wouldApply, true);
  await executeAppMethod(w, port, "settings.moveTargets.remove", { target: liveSearchFolder.node.id });
  strictEqual(w.isMoveTargetBound(liveSearchFolder.node.id), false);

  // Trashing a bound default journal tag hides it from settings.get while remaining removable by bound ID.
  const reviewTagId = removed.tags[0].id;
  await executeAppMethod(w, port, "remove", { target: reviewTagId });
  const afterTrash = await executeAppMethod(w, port, "settings.get", {});
  deepStrictEqual(afterTrash.journalDefaults.day, []);
  const rmTrashPreview = dryRunAppMethod(w, "settings.journal.remove", { granularity: "day", tag: reviewTagId });
  strictEqual(rmTrashPreview.wouldApply, true);
  await executeAppMethod(w, port, "settings.journal.remove", { granularity: "day", tag: reviewTagId });
  strictEqual(w.isJournalDefaultTagBound("day", reviewTagId), false);

  // Settings structural guards match in both dry-run previews and commit (add, remove, done, edit).
  throws(
    () => dryRunAppMethod(w, "add", { text: "Nope", to: "settings" }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () => dryRunAppMethod(w, "remove", { target: "settings" }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () => dryRunAppMethod(w, "done", { target: "settings" }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () => dryRunAppMethod(w, "edit", { target: "settings", done: "done" }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  // Creating a node directly inside Settings > Move targets makes it a live Move target; removing it relocates it to Library.
  const directTarget = await executeAppMethod(w, port, "add", {
    text: "Someday",
    to: w.system.settingsMoveTargets,
  });
  strictEqual(w.isMoveTarget(directTarget.node.id), true);
  await executeAppMethod(w, port, "settings.moveTargets.remove", { target: directTarget.node.id });
  strictEqual(w.isMoveTarget(directTarget.node.id), false);
  deepStrictEqual(w.readAncestors(directTarget.node.id), [w.system.library]);

  // Moving a supertag original into Day tuple is recognized by dry-run and relocated back to Schema on remove.
  const ownedJournalTag = await executeAppMethod(w, port, "tag.create", { name: "WeeklyReview" });
  const dayTupleRow = w.readOutline(w.system.settingsJournaling).rows[0]?.node;
  ok(typeof dayTupleRow === "string");
  await executeAppMethod(w, port, "move", { target: ownedJournalTag.tag.id, to: dayTupleRow });
  strictEqual(
    dryRunAppMethod(w, "settings.journal.remove", { granularity: "day", tag: ownedJournalTag.tag.id }).wouldApply,
    true,
  );
  await executeAppMethod(w, port, "settings.journal.remove", { granularity: "day", tag: ownedJournalTag.tag.id });
  deepStrictEqual(w.readJournalDefaultTags("day"), []);
  deepStrictEqual(w.readAncestors(ownedJournalTag.tag.id), [w.system.schema]);

  // Editing an existing unlocked system field (Day on Journaling) succeeds identically in dry-run and commit,
  // while editing or clearing the locked Time Zone field fails FORBIDDEN in both.
  strictEqual(
    dryRunAppMethod(w, "edit", { target: w.system.settingsJournaling, fields: { Day: "Note" } }).wouldApply,
    true,
  );
  await executeAppMethod(w, port, "edit", { target: w.system.settingsJournaling, fields: { Day: "Note" } });
  deepStrictEqual(w.readJournalDefaultTags("day"), []);

  await executeAppMethod(w, port, "settings.timezone.set", { mode: "manual", timezone: "Asia/Tokyo" });
  const tzValueId = w.readOutline(w.system.settingsTimezoneTuple).rows[0]?.node;
  ok(typeof tzValueId === "string");
  throws(
    () => dryRunAppMethod(w, "edit", { target: tzValueId, addTags: ["Meeting"], createTag: true }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () => dryRunAppMethod(w, "edit", { target: w.system.settingsDateTime, fields: { "Time Zone": "UTC" } }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () => dryRunAppMethod(w, "edit", { target: w.system.settingsDateTime, clearFields: ["Time Zone"] }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  throws(
    () =>
      dryRunAppMethod(w, "remove", {
        target: w.system.settingsTimezoneTuple,
        from: w.system.settingsDateTime,
      }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
  await rejects(
    () =>
      executeAppMethod(w, port, "remove", {
        target: w.system.settingsTimezoneTuple,
        from: w.system.settingsDateTime,
      }),
    (err: unknown) => err instanceof LodeAppError && err.code === "FORBIDDEN",
  );
});
