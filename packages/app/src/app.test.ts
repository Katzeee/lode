// Purpose: Verifies transport-agnostic @lode/app use cases, symbolic/date addressing, error codes, and automation vs user origin semantics.

import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addFieldOption,
  configureField,
  convertToSearch,
  create,
  createSupertag,
  createTuple,
  editText,
  makeFieldDiscoverable,
  setSearchExpression,
  storedNode,
  type RankedSearchEntry,
} from "@lode/core";
import {
  APP_METHODS,
  APP_MUTATION_METHODS,
  APP_OPERATIONS,
  LodeAppError,
  dryRunAppMethod,
  executeAppMethod,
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

test("show, add, edit, done, move, remove, tag, field, journal, query, search, export, and import work end-to-end", async () => {
  const workspace = Workspace.create(1n, { name: "AppTest" });
  const queryPort = makeMemoryQueryPort(workspace);
  const fixedNow = new Date("2026-12-27T09:00:00Z");
  try {
    // 1. Add a node with tags, fields, and todo under `today` (creates journal day automatically).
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
    // Automation origin must not push onto device Undo stack.
    strictEqual(workspace.canUndo(), false);

    // 2. Journal read finds the created day and its child.
    const journal = await executeAppMethod(workspace, queryPort, "journal", { date: "2026-12-27" }, { now: fixedNow });
    strictEqual(journal.exists, true);
    strictEqual(journal.date, "2026-12-27");
    strictEqual(journal.children.length, 1);
    strictEqual(journal.children[0]?.id, added.node.id);

    // Non-existent journal day read does not mutate.
    const missingDay = await executeAppMethod(
      workspace,
      queryPort,
      "journal",
      { date: "2026-12-28" },
      { now: fixedNow },
    );
    strictEqual(missingDay.exists, false);
    strictEqual(missingDay.node, undefined);

    // 3. Edit, done, field.set, tag.add, tag.remove.
    const edited = await executeAppMethod(workspace, queryPort, "edit", {
      target: added.node.id,
      text: "Ship Thin CLI",
    });
    strictEqual(edited.node.name, "Ship Thin CLI");

    const markedDone = await executeAppMethod(workspace, queryPort, "done", { target: added.node.id, state: "done" });
    strictEqual(markedDone.node.done?.done, true);

    const updatedField = await executeAppMethod(workspace, queryPort, "field.set", {
      target: added.node.id,
      field: "Priority",
      value: "Urgent",
    });
    deepStrictEqual(updatedField.field.values, ["Urgent"]);

    const tagAdded = await executeAppMethod(workspace, queryPort, "tag.add", {
      target: added.node.id,
      tag: "Release",
    });
    strictEqual(tagAdded.changed, true);
    deepStrictEqual(
      tagAdded.node.tags.map((tag) => tag.name),
      ["Task", "Release"],
    );

    const tagRemoved = await executeAppMethod(workspace, queryPort, "tag.remove", {
      target: added.node.id,
      tag: "Release",
    });
    strictEqual(tagRemoved.changed, true);
    deepStrictEqual(
      tagRemoved.node.tags.map((tag) => tag.name),
      ["Task"],
    );

    // 4. Published supertag & field lists + typed checkbox/options field.set.
    const publishedTags = await executeAppMethod(workspace, queryPort, "tag.list", {});
    ok(publishedTags.tags.some((tag) => tag.name === "Task"));

    const statusTuple = workspace.executeAutomation(createTuple, workspace.system.home, { name: "Status" })!;
    const statusField = storedNode(workspace.readNodeHeader(statusTuple).definition!);
    const doneOpt = workspace.executeAutomation(create, workspace.system.home)!;
    workspace.executeAutomation(editText, doneOpt, [{ insert: "Done" }]);
    workspace.executeAutomation(configureField, statusField, { dataType: "options" });
    workspace.executeAutomation(addFieldOption, statusField, doneOpt);
    workspace.executeAutomation(makeFieldDiscoverable, statusField);
    const fieldsList = await executeAppMethod(workspace, queryPort, "field.list", {});
    ok(fieldsList.fields.some((field) => field.id === statusField && field.dataType === "options"));

    const setOpt = await executeAppMethod(workspace, queryPort, "field.set", {
      target: added.node.id,
      field: "Status",
      value: "Done",
    });
    deepStrictEqual(setOpt.field.values, ["Done"]);

    // 5. Move node to library and verify show pagination.
    const moved = await executeAppMethod(workspace, queryPort, "move", {
      target: added.node.id,
      to: "library",
    });
    strictEqual(moved.to, workspace.system.library);
    const libShow = await executeAppMethod(workspace, queryPort, "show", { target: "library", depth: 1, limit: 1 });
    strictEqual(libShow.children.length, 1);
    strictEqual(libShow.children[0]?.id, added.node.id);

    // 6. Search with tag filter.
    const searchRes = await executeAppMethod(workspace, queryPort, "search", { query: "Thin CLI", tag: "Task" });
    strictEqual(searchRes.entries.length, 1);
    strictEqual(searchRes.entries[0]?.node, added.node.id);
    const missTag = await executeAppMethod(workspace, queryPort, "search", { query: "Thin CLI", tag: "Other" });
    strictEqual(missTag.entries.length, 0);

    // 7. Live search query use case.
    const taskTag = publishedTags.tags.find((tag) => tag.name === "Task")!;
    const searchNode = workspace.executeAutomation(create, workspace.system.home)!;
    workspace.executeAutomation(editText, searchNode, [{ insert: "All Tasks" }]);
    workspace.executeAutomation(convertToSearch, { parent: workspace.system.home, node: searchNode });
    workspace.executeAutomation(setSearchExpression, searchNode, [{ type: "supertag", tag: taskTag.id }]);
    const queried = await executeAppMethod(workspace, queryPort, "query", { target: searchNode });
    ok(queried.matches.some((match) => match.id === added.node.id));

    // 8. Export & import round-trip.
    const exported = await executeAppMethod(workspace, queryPort, "export", { target: "library", depth: 2 });
    strictEqual(exported.root.children.length, 1);
    const imported = await executeAppMethod(workspace, queryPort, "import", {
      to: "home",
      nodes: [{ name: "Imported Parent", children: [{ name: "Imported Child", todo: true }] }],
    });
    strictEqual(imported.created.length, 2);

    // 9. Remove moves to Trash.
    const removed = await executeAppMethod(workspace, queryPort, "remove", { target: added.node.id });
    strictEqual(removed.trashed, true);
    const trash = await executeAppMethod(workspace, queryPort, "show", { target: "trash", depth: 1 });
    ok(trash.children.some((child) => child.id === added.node.id));

    // 10. Structured errors on invalid targets.
    await rejects(
      executeAppMethod(workspace, queryPort, "show", { target: "nonexistent-node-id" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "NOT_FOUND",
    );
    await rejects(
      executeAppMethod(workspace, queryPort, "journal", { date: "2026-02-30" }),
      (error: unknown) => error instanceof LodeAppError && error.code === "INVALID_INPUT",
    );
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

    // Automation origin is forbidden from invoking interactive device Undo/Redo.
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

    // Dry-run add previews without writing any ops.
    const preview = dryRunAppMethod(workspace, "add", { text: "Preview Item", to: "home" });
    strictEqual(preview.dryRun, true);
    strictEqual(preview.mutating, true);
    strictEqual(preview.wouldApply, true);
    deepStrictEqual(workspace.version(), versionBefore);

    // Ambiguous supertag name fails with CONFLICT + candidates + hint in both dry-run and execution.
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

    // Passing exact NodeId disambiguates cleanly.
    const added = await executeAppMethod(workspace, queryPort, "add", { text: "Exact Tag", tags: [tag2] });
    deepStrictEqual(
      added.node.tags.map((t) => t.id),
      [tag2],
    );

    // Operation registry stays aligned with mutation set and streaming keys.
    strictEqual(APP_METHODS.length, Object.keys(APP_OPERATIONS).length);
    for (const method of APP_METHODS) {
      strictEqual(APP_MUTATION_METHODS.has(method), APP_OPERATIONS[method].mutating);
    }
    strictEqual(APP_OPERATIONS.show.streamKey, "children");
    strictEqual(APP_OPERATIONS.search.streamKey, "entries");
    strictEqual(APP_OPERATIONS.query.streamKey, "matches");
  } finally {
    workspace.close();
  }
});
