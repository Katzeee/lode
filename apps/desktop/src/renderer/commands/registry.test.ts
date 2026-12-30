// Purpose: Guards capability-driven Command Registry visibility across menus and Command Line, dynamic subcommands, sidebar/page targets, and multi-select execution.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addTag,
  completeInlineMention,
  create,
  createSupertag,
  editText,
  findOrCreateJournalPart,
  insertReference,
  setViewType,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { executeEditorQuery } from "@lode/daemon/editor-runtime";
import { createTranslator } from "../../i18n/index.ts";
import { recordCommandUse, resetCommandFrecency } from "../command-frecency.ts";
import type { EditorWorkspace } from "../editor-workspace.ts";
import { LOCAL_VIEW_ACCOUNT } from "../node-view-helpers.ts";
import { distinctRowNodes } from "../outline-selection.ts";
import { createStubCommandUi, createTestEditorWorkspace } from "../test-editor-transport.ts";
import type { ViewToolbarController, ViewToolbarPanel } from "../view-toolbar-controller.ts";
import { plainText, type TreeRow } from "../workspace-helpers.ts";
import { createPinFor } from "./pin.ts";
import { executeRegistryCommand, resolveCommandLineItems, resolveMenuGroups } from "./registry.ts";
import { buildPageHeaderTarget, buildSidebarNodeTarget } from "./targets.ts";
import {
  buildCommandTargetMetaQuery,
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
  type CommandViewContext,
} from "./types.ts";

function fakeToolbarController(): {
  controller: ViewToolbarController;
  shown: string[];
  hidden: string[];
  openedPanels: { key: string; panel: ViewToolbarPanel }[];
} {
  const shown: string[] = [];
  const hidden: string[] = [];
  const openedPanels: { key: string; panel: ViewToolbarPanel }[] = [];
  const visibleMap = new Map<string, boolean>();
  const panelMap = new Map<string, ViewToolbarPanel | null>();
  return {
    shown,
    hidden,
    openedPanels,
    controller: {
      isVisible: (key, fallback) => (panelMap.get(key) ?? null) !== null || (visibleMap.get(key) ?? fallback),
      openPanelFor: (key) => panelMap.get(key) ?? null,
      showToolbar: (key) => {
        visibleMap.set(key, true);
        shown.push(key);
      },
      hideToolbar: (key) => {
        visibleMap.set(key, false);
        panelMap.set(key, null);
        hidden.push(key);
      },
      openPanel: (key, panel) => {
        visibleMap.set(key, true);
        panelMap.set(key, panel);
        openedPanels.push({ key, panel });
      },
      setPanelOpen: (key, panel, open) => {
        panelMap.set(key, open ? panel : null);
      },
    },
  };
}

function makeContext(
  workspace: Workspace,
  editor: EditorWorkspace,
  overrides: Partial<CommandContext> = {},
): CommandContext {
  const { controller } = fakeToolbarController();
  const base: CommandContext = {
    replica: editor,
    closing: false,
    target: GLOBAL_COMMAND_TARGET,
    pinFor: createPinFor(editor, workspace.readNavigation("pinned")),
    toolbar: controller,
    ui: createStubCommandUi({
      history: (action) => void (action === "undo" ? editor.undo() : editor.redo()),
    }),
    t: createTranslator("en"),
    ...overrides,
  };
  if (base.meta !== undefined) {
    return base;
  }
  const q = buildCommandTargetMetaQuery(base);
  return q === undefined ? base : { ...base, meta: executeEditorQuery(workspace, q) };
}

function makeRowTarget(
  root: NodeAddress,
  rows: readonly TreeRow[],
  extra: Partial<CommandTarget> & Readonly<{ isTrashRoot?: boolean; selectedCount?: number }> = {},
): CommandTarget {
  const singleRow = rows.length === 1 ? rows[0] : undefined;
  const isTrashRoot = extra.isTrashRoot ?? false;
  return {
    describe:
      rows.length > 1
        ? { kind: "selected", count: rows.length }
        : singleRow === undefined
          ? undefined
          : { kind: "single", label: plainText(singleRow.line.name) },
    nodes: rows.length === 0 ? undefined : { addresses: distinctRowNodes(rows), editable: !isTrashRoot },
    rowContext:
      rows.length === 0
        ? undefined
        : {
            rows,
            singleRow,
            root,
            isTrashRoot,
            restoreCaret: () => {},
          },
    ...extra,
  };
}

test("single command registration drives row-menu, header-menu, and Cmd+K Command Line consistently", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("RegistryTest");
  try {
    const a = replica.execute(create, replica.system.home)!;
    replica.execute(editText, a, [{ insert: "Alpha" }]);
    const b = replica.execute(create, replica.system.home)!;
    replica.execute(editText, b, [{ insert: "Beta" }]);
    const tagId = replica.execute(createSupertag, "Task");
    replica.execute(addTag, [a, b], tagId);

    const { visible } = buildTree(replica.system.home);
    const addedTagHosts: NodeAddress[][] = [];

    const multiCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, visible, {
        deletable: { count: visible.length, delete: () => {} },
        selection: { selectedCount: visible.length, selectAll: () => {}, clearSelection: () => {} },
      }),
      ui: {
        ...makeContext(replica, editor).ui,
        openAddTag: (hosts) => addedTagHosts.push([...hosts]),
      },
    });

    // Trimmed row-menu keeps only core actions (batch delete on multi-selection); richer commands stay in Command Line.
    const rowMenuIds = resolveMenuGroups("row-menu", multiCtx)
      .flat()
      .map((item) => item.id);
    ok(rowMenuIds.includes("outline.deleteNode"));
    strictEqual(rowMenuIds.includes("tag.add"), false);
    strictEqual(rowMenuIds.includes("done.toggleShowCheckbox"), false);
    strictEqual(rowMenuIds.includes("nav.openNode"), false);
    strictEqual(rowMenuIds.includes("nav.togglePin"), false);

    // Single-row context menu keeps the focused core set (View as, Show/Hide view toolbar, Copy/Paste reference, Pin, Delete).
    const singleCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [visible[0]!], {
        pasteable: { paste: () => {} },
        deletable: { count: 1, delete: () => {} },
      }),
    });
    const singleRowMenuIds = resolveMenuGroups("row-menu", singleCtx)
      .flat()
      .map((item) => item.id);
    deepStrictEqual(singleRowMenuIds, [
      "nav.togglePin",
      "move.toggleTarget",
      "move.to",
      "move.toAndLeaveReference",
      "reference.copy",
      "reference.paste",
      "view.viewAs",
      "view.toggleToolbar",
      "outline.deleteNode",
    ]);

    // Debug commands follow the reference system ("Debug node"/"Debug supertag"/"Debug tuple") in Command Line only.
    const inspected: NodeAddress[] = [];
    const debugCtx = makeContext(replica, editor, {
      target: singleCtx.target,
      ui: {
        ...singleCtx.ui,
        openDebugInspector: (node) => inspected.push(node),
      },
    });
    const debugHits = resolveCommandLineItems(debugCtx, "debug");
    ok(debugHits.some((item) => item.id === "debug.inspectNode" && item.label === "Debug node"));
    ok(debugHits.some((item) => item.id === "debug.copyNodeId"));
    strictEqual(singleRowMenuIds.includes("debug.inspectNode"), false);
    strictEqual(executeRegistryCommand("debug.inspectNode", debugCtx), true);
    deepStrictEqual(inspected, [a]);

    // Executing tag.add via registry passes both selected hosts.
    strictEqual(executeRegistryCommand("tag.add", multiCtx), true);
    deepStrictEqual(addedTagHosts, [[a, b]]);

    // Command Line expands dynamic subcommands like Remove #Task and executes across both selected nodes in one step.
    const removeHits = resolveCommandLineItems(multiCtx, "remove #task");
    ok(removeHits.length >= 1);
    removeHits[0]!.run();
    await flush();
    deepStrictEqual(
      [a, b].map((n) => replica.readNodeHeader(n).tags.length),
      [0, 0],
    );
    ok(replica.undo());
    deepStrictEqual(
      [a, b].map((n) => replica.readNodeHeader(n).tags.length),
      [1, 1],
    );
  } finally {
    close();
  }
});

test("view commands drive ViewToolbarController and switch Outline/Table from both header-menu and Command Line", async () => {
  const { workspace: replica, editor, flush, close } = createTestEditorWorkspace("ViewCommandsTest");
  try {
    const folder = replica.execute(create, replica.system.home)!;
    replica.execute(editText, folder, [{ insert: "Projects" }]);
    const tb = fakeToolbarController();
    const buildView = (): CommandViewContext => ({
      address: folder,
      viewKey: `page:${folder}`,
      view: replica.readNodeView(folder, LOCAL_VIEW_ACCOUNT),
      candidateFields: [],
    });

    const ctx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: folder, title: "Projects", offersChildInput: true }),
      view: buildView(),
      toolbar: tb.controller,
    });

    const headerIds = resolveMenuGroups("header-menu", ctx)
      .flat()
      .map((i) => i.id);
    ok(headerIds.includes("view.viewAs"));
    ok(headerIds.includes("view.toggleToolbar"));
    ok(headerIds.includes("view.filterBy"));
    ok(headerIds.includes("view.sortBy"));

    strictEqual(executeRegistryCommand("view.filterBy", ctx), true);
    strictEqual(tb.openedPanels.length, 1);
    strictEqual(tb.openedPanels[0]!.panel, "filter");

    const tableCmd = resolveCommandLineItems(ctx, "view as table")[0];
    ok(tableCmd !== undefined);
    tableCmd.run();
    await flush();
    strictEqual(replica.readNodeView(folder, LOCAL_VIEW_ACCOUNT).config.viewType, "table");

    const tableCtx = makeContext(replica, editor, {
      target: ctx.target,
      view: buildView(),
      toolbar: tb.controller,
    });
    strictEqual(executeRegistryCommand("view.columns", tableCtx), true);
    strictEqual(tb.openedPanels.at(-1)?.panel, "columns");
    strictEqual(typeof setViewType, "function");
  } finally {
    close();
  }
});

test("homepage-tab-menu, sidebar capability targets, outline.escape, and missing-capability guards stay strictly aligned", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("RegistryCoverageTest");
  try {
    const tag = replica.execute(createSupertag, "Project");
    const tabA = replica.execute(create, replica.system.home)!;
    const item = replica.execute(create, replica.system.home)!;
    replica.execute(editText, item, [{ insert: "Alpha" }]);
    const item2 = replica.execute(create, replica.system.home)!;
    const { visible } = buildTree(replica.system.home);

    const homepageCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: tag, title: "Project" }),
      view: {
        address: tabA,
        viewKey: `tab:${tabA}`,
        view: replica.readNodeView(tabA, LOCAL_VIEW_ACCOUNT),
        candidateFields: [],
        homepage: {
          supertag: tag,
          activeTab: tabA,
          tabIndex: 0,
          tabCount: 2,
          onTabRemoved: () => {},
        },
      },
    });
    const tabItems = resolveMenuGroups("homepage-tab-menu", homepageCtx).flat();
    deepStrictEqual(
      tabItems.map((entry) => [entry.id, entry.disabled]),
      [
        ["homepage.openTabNode", false],
        ["homepage.moveTabLeft", true],
        ["homepage.moveTabRight", false],
        ["homepage.removeTab", false],
      ],
    );

    // Sidebar capability target exposes sidebar-menu actions, executes delete cleanly, and hides outline-only commands.
    let openedSidebar = 0;
    const sidebarRow = replica.readSidebarRows(replica.system.home).find((r) => r.node === item)!;
    const sidebarCtx = makeContext(replica, editor, {
      target: buildSidebarNodeTarget({
        replica: editor,
        node: item,
        label: "Alpha",
        row: sidebarRow,
        onSelect: () => {
          openedSidebar += 1;
        },
      }),
    });
    const sidebarMenuIds = resolveMenuGroups("sidebar-menu", sidebarCtx)
      .flat()
      .map((entry) => entry.id);
    deepStrictEqual(sidebarMenuIds, [
      "nav.openNode",
      "nav.togglePin",
      "move.toggleTarget",
      "reference.copy",
      "outline.deleteNode",
    ]);
    strictEqual(executeRegistryCommand("nav.openNode", sidebarCtx), true);
    strictEqual(openedSidebar, 1);
    strictEqual(executeRegistryCommand("done.toggleShowCheckbox", sidebarCtx), false);
    strictEqual(executeRegistryCommand("outline.indent", sidebarCtx), false);
    strictEqual(executeRegistryCommand("outline.deleteNode", sidebarCtx), true);
    await flush();
    strictEqual(
      replica.readOutline(replica.system.home).rows.some((r) => r.node === item),
      false,
    );
    ok(replica.undo());

    // outline.escape selects the focused row when nothing is selected, and clears selection when active.
    const selected: string[] = [];
    let cleared = 0;
    const focusedCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [visible[0]!], {
        selection: {
          selectedCount: 0,
          selectAll: () => {},
          clearSelection: () => {
            cleared += 1;
          },
          selectFocused: () => selected.push(visible[0]!.pathKey),
        },
      }),
    });
    strictEqual(executeRegistryCommand("outline.escape", focusedCtx), true);
    deepStrictEqual(selected, [visible[0]!.pathKey]);

    const activeSelCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [visible[0]!], {
        selection: {
          selectedCount: 1,
          selectAll: () => {},
          clearSelection: () => {
            cleared += 1;
          },
        },
      }),
    });
    strictEqual(executeRegistryCommand("outline.escape", activeSelCtx), true);
    strictEqual(cleared, 1);

    // Without treeEdit / deletable / pasteable / queryEditor capabilities, commands neither appear nor execute silently.
    const readOnlyCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.trash, [visible[1]!], { isTrashRoot: true }),
    });
    strictEqual(executeRegistryCommand("outline.indent", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("outline.deleteNode", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("reference.paste", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("search.toggleQueryEditor", readOnlyCtx), false);
    strictEqual(typeof item2, "string");
  } finally {
    close();
  }
});

test("done commands include explicitly selected child rows, openLine forwards triggering context, and child-row view commands target the child path instead of the outer page", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("PathScopedCommandsTest");
  try {
    const parent = replica.execute(create, replica.system.home)!;
    replica.execute(editText, parent, [{ insert: "Parent" }]);
    const child = replica.execute(create, parent)!;
    replica.execute(editText, child, [{ insert: "Child" }]);

    const expandedPaths = new Map([[`${replica.system.home}/${parent}`, true]]);
    const { visible } = buildTree(replica.system.home, { expanded: expandedPaths });
    const [rowParent, rowChild] = visible;
    ok(rowParent !== undefined && rowChild !== undefined);

    const parentChildCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [rowParent, rowChild]),
    });
    strictEqual(executeRegistryCommand("outline.cycleDone", parentChildCtx), true);
    await flush();
    deepStrictEqual(
      [parent, child].map((n) => replica.readDoneState(n).showCheckbox),
      [true, true],
    );

    const openedArgs: unknown[][] = [];
    const headerTarget = buildPageHeaderTarget({ node: replica.system.home, title: "Home", offersChildInput: true });
    const pageView: CommandViewContext = {
      address: replica.system.home,
      viewKey: `page:${replica.system.home}`,
      view: replica.readNodeView(replica.system.home, LOCAL_VIEW_ACCOUNT),
      candidateFields: [],
    };
    const headerCtx = makeContext(replica, editor, {
      target: headerTarget,
      view: pageView,
      ui: {
        ...makeContext(replica, editor).ui,
        openCommandLine: (t, v) => openedArgs.push([t, v]),
      },
    });
    strictEqual(executeRegistryCommand("command.openLine", headerCtx), true);
    deepStrictEqual(openedArgs, [[headerTarget, pageView]]);

    const tb = fakeToolbarController();
    const expanded: { pathKey: string; open: boolean }[] = [];
    const childRowCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [rowParent], {
        expandable: {
          canExpand: rowParent.canExpand,
          expanded: rowParent.expanded,
          setExpanded: (open) => expanded.push({ pathKey: rowParent.pathKey, open }),
        },
      }),
      toolbar: tb.controller,
    });
    strictEqual(executeRegistryCommand("view.sortBy", childRowCtx), true);
    deepStrictEqual(expanded, [{ pathKey: rowParent.pathKey, open: true }]);
    deepStrictEqual(tb.openedPanels, [{ key: `${replica.id}:${rowParent.pathKey}`, panel: "sort" }]);

    const fieldHeaderCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: child, title: "Untitled" }),
      view: undefined,
    });
    const fieldCommandIds = resolveCommandLineItems(fieldHeaderCtx, "").map((item) => item.id);
    strictEqual(fieldCommandIds.includes("view.asTable"), false);
    strictEqual(fieldCommandIds.includes("view.asOutline"), false);
    strictEqual(fieldCommandIds.includes("view.toggleToolbar"), false);

    // Region focus commands execute cleanly from Command Line.
    const regionCalls: string[] = [];
    const navCtx = makeContext(replica, editor, {
      ui: {
        ...makeContext(replica, editor).ui,
        focusSidebar: () => {
          regionCalls.push("sidebar");
          return true;
        },
        focusMain: () => {
          regionCalls.push("main");
          return true;
        },
        focusNextRegion: () => {
          regionCalls.push("next");
          return true;
        },
      },
    });
    ok(executeRegistryCommand("nav.focusSidebar", navCtx));
    ok(executeRegistryCommand("nav.focusMain", navCtx));
    ok(executeRegistryCommand("nav.focusNextRegion", navCtx));
    deepStrictEqual(regionCalls, ["sidebar", "main", "next"]);
  } finally {
    close();
  }
});

test("Command Line indexes all locales automatically, highlights matches, renders secondary/synonym aliases, and keeps unlink strictly on inline mention unlinking", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("CrossLocaleCmdTest");
  resetCommandFrecency();
  try {
    const { home } = replica.system;
    const alice = replica.execute(create, home)!;
    replica.execute(editText, alice, [{ insert: "Alice" }]);

    // Build a row containing an inline `@Alice` mention, plus a block reference to the same row.
    const host = replica.execute(create, home)!;
    replica.execute(editText, host, [{ insert: "Meet @Alice tomorrow" }]);
    ok(
      replica.execute(
        completeInlineMention,
        { host, start: 5, end: 11 },
        { kind: "existing", node: alice },
        { forceInline: true },
      ),
    );
    const refParent = replica.execute(create, home)!;
    replica.execute(insertReference, { workspace: replica.id, node: host }, { kind: "insert", parent: refParent });

    const { visible } = buildTree(home);
    const hostRow = visible.find((row) => row.line.node === host)!;
    const { visible: refVisible } = buildTree(refParent);
    const refRow = refVisible[0]!;

    // 1. Cross-locale search: zh-CN UI searching English `delete` shows `删除节点 (Delete node)` with highlighted alias.
    const zhCtx = makeContext(replica, editor, {
      t: createTranslator("zh-CN"),
      target: makeRowTarget(home, [hostRow], { deletable: { count: 1, delete: () => {} } }),
    });
    const zhDeleteHits = resolveCommandLineItems(zhCtx, "delete");
    const zhDelete = zhDeleteHits.find((item) => item.id === "outline.deleteNode");
    ok(zhDelete !== undefined);
    strictEqual(zhDelete.label, "删除节点");
    strictEqual(zhDelete.matchedAlias?.text, "Delete node");
    deepStrictEqual(zhDelete.matchedAlias?.positions, [0, 1, 2, 3, 4, 5]);

    // 2. Centralized synonym search: `trash` hits `outline.deleteNode` via synonym alias without polluting delete with `unlink`.
    const zhTrash = resolveCommandLineItems(zhCtx, "trash").find((item) => item.id === "outline.deleteNode");
    ok(zhTrash !== undefined);
    strictEqual(zhTrash.matchedAlias?.text, "trash");

    // 3. Chinese pinyin initials (`scjd` -> `删除节点`) work even when active UI is English!
    const enCtx = makeContext(replica, editor, {
      t: createTranslator("en"),
      target: makeRowTarget(home, [hostRow], { deletable: { count: 1, delete: () => {} } }),
    });
    const enByPinyin = resolveCommandLineItems(enCtx, "scjd");
    ok(enByPinyin.some((item) => item.id === "outline.deleteNode"));

    // 4. `unlink` on a row with `@Alice` (both plain row AND block-reference row) ALWAYS ranks `reference.unlinkMention`
    // first in BOTH English and Chinese, never matches `outline.deleteNode` / `outline.removeReference`, and keeps the row alive.
    for (const locale of ["en", "zh-CN"] as const) {
      for (const [row, isReference] of [
        [hostRow, false],
        [refRow, true],
      ] as const) {
        let deleted = false;
        const ctx = makeContext(replica, editor, {
          t: createTranslator(locale),
          target: makeRowTarget(isReference ? refParent : home, [row], {
            deletable: {
              count: 1,
              isReference,
              delete: () => {
                deleted = true;
              },
            },
          }),
        });
        const hits = resolveCommandLineItems(ctx, "unlink");
        ok(hits.length >= 1, `expected unlink match in ${locale}`);
        ok(
          hits[0]!.id.startsWith("reference.unlinkMention:"),
          `first hit in ${locale} must be unlinkMention, got ${hits[0]!.id}`,
        );
        strictEqual(hits[0]!.frecencyKey, "reference.unlinkMention");
        strictEqual(
          hits.some((item) => item.id === "outline.deleteNode"),
          false,
          `outline.deleteNode must never match unlink in ${locale} (isReference=${String(isReference)})`,
        );
        if (locale === "zh-CN" && !isReference) {
          hits[0]!.run();
          await flush();
          strictEqual(deleted, false);
          strictEqual(plainText(replica.readNodeHeader(host).name), "Meet Alice tomorrow");
          ok(replica.undo());
        }
      }
    }

    // 5. Frecency promotes habitual commands within the same match tier using stable keys without overriding exact hits.
    const now = 1_700_000_000_000;
    const baseCtx = makeContext(replica, editor, { t: createTranslator("en") });
    const before = resolveCommandLineItems(baseCtx, "focus", now);
    ok(before.length >= 2);
    const second = before[1]!;
    recordCommandUse(second.frecencyKey, now);
    recordCommandUse(second.frecencyKey, now);
    const after = resolveCommandLineItems(baseCtx, "focus", now);
    strictEqual(after[0]!.id, second.id);
  } finally {
    resetCommandFrecency();
    close();
  }
});

test("journal default tag commands appear on journal period nodes, toggle create/remove, and stay hidden on plain nodes", async () => {
  const { workspace: replica, editor, flush, close } = createTestEditorWorkspace("JournalCommandRegistryTest");
  try {
    const plain = replica.execute(create, replica.system.home)!;
    const dayNode = replica.execute(findOrCreateJournalPart, "2026-12-28", "day");

    // Plain node never exposes journal default tag commands.
    const plainCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: plain, title: "Plain" }),
    });
    const plainIds = resolveMenuGroups("header-menu", plainCtx)
      .flat()
      .map((item) => item.id);
    strictEqual(plainIds.includes("journal.createDefaultTag"), false);
    strictEqual(plainIds.includes("journal.removeDefaultTag"), false);

    // Day node without default tag exposes Create default day tag.
    const dayCreateCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: dayNode, title: "2026-12-28" }),
    });
    const createItem = resolveMenuGroups("header-menu", dayCreateCtx)
      .flat()
      .find((item) => item.id === "journal.createDefaultTag");
    ok(createItem !== undefined && createItem.kind === "item");
    strictEqual(createItem.label, "Create default day tag");
    strictEqual(
      resolveMenuGroups("header-menu", dayCreateCtx)
        .flat()
        .some((item) => item.id === "journal.removeDefaultTag"),
      false,
    );

    createItem.run();
    await flush();
    strictEqual(replica.readJournalDefaultTags("day").length, 1);
    strictEqual(replica.readNodeHeader(dayNode).tags.length, 1);

    // Once configured, flips to Remove default day tag and hides Create.
    const dayRemoveCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: dayNode, title: "2026-12-28" }),
    });
    const removeItem = resolveMenuGroups("header-menu", dayRemoveCtx)
      .flat()
      .find((item) => item.id === "journal.removeDefaultTag");
    ok(removeItem !== undefined && removeItem.kind === "item");
    strictEqual(removeItem.label, "Remove default day tag");
    strictEqual(
      resolveMenuGroups("header-menu", dayRemoveCtx)
        .flat()
        .some((item) => item.id === "journal.createDefaultTag"),
      false,
    );

    removeItem.run();
    await flush();
    strictEqual(replica.readJournalDefaultTags("day").length, 0);
    strictEqual(replica.readNodeHeader(dayNode).tags.length, 0);

    // Command Line and journal-menu share one owner for Today / This week / This month / This year.
    const opened: (string | undefined)[] = [];
    const navCtx = makeContext(replica, editor, {
      ui: {
        ...makeContext(replica, editor).ui,
        openJournalPeriod: (granularity) => {
          opened.push(granularity);
        },
      },
    });
    const lineItems = resolveCommandLineItems(navCtx, "");
    for (const id of ["nav.today", "nav.thisWeek", "nav.thisMonth", "nav.thisYear"] as const) {
      const cmd = lineItems.find((item) => item.id === id);
      ok(cmd !== undefined, `Expected Command Line item ${id}`);
      cmd.run();
    }
    deepStrictEqual(opened, ["day", "week", "month", "year"]);
    ok(resolveCommandLineItems(navCtx, "本月").some((item) => item.id === "nav.thisMonth"));

    const journalMenu = resolveMenuGroups("journal-menu", navCtx).flat();
    deepStrictEqual(
      journalMenu.map((item) => item.id),
      ["nav.today", "nav.thisWeek", "nav.thisMonth", "nav.thisYear"],
    );
    ok(journalMenu[0]?.kind === "item" && journalMenu[0].shortcut !== undefined);
  } finally {
    close();
  }
});

test("Settings and Move target / Move to commands route cleanly across menus and Command Line", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("SettingsCmds");
  try {
    const inbox = replica.execute(create, replica.system.home)!;
    replica.execute(editText, inbox, [{ insert: "Inbox" }]);
    const task = replica.execute(create, replica.system.home)!;
    replica.execute(editText, task, [{ insert: "Task A" }]);

    // Open settings appears in Home header-menu & sidebar-menu, and opens the workspace Settings node.
    const openedNodes: NodeAddress[] = [];
    let openedPreferencesCount = 0;
    const openedMoveTos: { count: number; leaveReference: boolean }[] = [];
    const uiOverrides = {
      ...makeContext(replica, editor).ui,
      openNode: (node: NodeAddress) => {
        openedNodes.push(node);
      },
      openPreferences: () => {
        openedPreferencesCount += 1;
      },
      openMoveTo: (lines: readonly { parent: NodeAddress; node: NodeAddress }[], leaveReference: boolean) => {
        openedMoveTos.push({ count: lines.length, leaveReference });
      },
    };

    const homeCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: replica.system.home, title: "SettingsCmds" }),
      ui: uiOverrides,
    });
    const homeSettingsItem = resolveMenuGroups("header-menu", homeCtx)
      .flat()
      .find((item) => item.id === "nav.openHomeSettings");
    ok(homeSettingsItem !== undefined && homeSettingsItem.kind === "item");
    homeSettingsItem.run();

    const homeSidebarCtx = makeContext(replica, editor, {
      target: buildSidebarNodeTarget({
        replica: editor,
        node: replica.system.home,
        label: "SettingsCmds",
        onSelect: () => {},
      }),
      ui: uiOverrides,
    });
    ok(
      resolveMenuGroups("sidebar-menu", homeSidebarCtx)
        .flat()
        .some((item) => item.id === "nav.openHomeSettings"),
    );

    const cmdItems = resolveCommandLineItems(makeContext(replica, editor, { ui: uiOverrides }), "");
    const openWsCmd = cmdItems.find((item) => item.id === "nav.openWorkspaceSettings");
    const openAppCmd = cmdItems.find((item) => item.id === "nav.openAppPreferences");
    ok(openWsCmd !== undefined && openAppCmd !== undefined);
    openWsCmd.run();
    openAppCmd.run();
    deepStrictEqual(openedNodes, [replica.system.settings, replica.system.settings]);
    strictEqual(openedPreferencesCount, 1);

    // Non-home header hides nav.openHomeSettings and exposes Set/Unset move target.
    const inboxCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({ node: inbox, title: "Inbox" }),
      ui: uiOverrides,
    });
    strictEqual(
      resolveMenuGroups("header-menu", inboxCtx)
        .flat()
        .some((item) => item.id === "nav.openHomeSettings"),
      false,
    );
    const setTargetItem = resolveMenuGroups("header-menu", inboxCtx)
      .flat()
      .find((item) => item.id === "move.toggleTarget");
    ok(setTargetItem !== undefined && setTargetItem.kind === "item");
    strictEqual(setTargetItem.label, "Set move target");
    setTargetItem.run();
    await flush();
    strictEqual(replica.isMoveTarget(inbox), true);

    const unsetTargetItem = resolveMenuGroups(
      "header-menu",
      makeContext(replica, editor, {
        target: buildPageHeaderTarget({ node: inbox, title: "Inbox" }),
        ui: uiOverrides,
      }),
    )
      .flat()
      .find((item) => item.id === "move.toggleTarget");
    ok(unsetTargetItem !== undefined && unsetTargetItem.kind === "item");
    strictEqual(unsetTargetItem.label, "Unset move target");
    unsetTargetItem.run();
    await flush();
    strictEqual(replica.isMoveTarget(inbox), false);

    // Move to and Move and leave reference to appear on movable outline rows.
    const { visible } = buildTree(replica.system.home);
    const taskRow = visible.find((row) => row.line.node === task)!;
    const rowCtx = makeContext(replica, editor, {
      target: makeRowTarget(replica.system.home, [taskRow]),
      ui: uiOverrides,
    });
    const rowMenu = resolveMenuGroups("row-menu", rowCtx).flat();
    const moveToItem = rowMenu.find((item) => item.id === "move.to");
    const moveLeaveRefItem = rowMenu.find((item) => item.id === "move.toAndLeaveReference");
    ok(moveToItem !== undefined && moveToItem.kind === "item");
    ok(moveLeaveRefItem !== undefined && moveLeaveRefItem.kind === "item");
    moveToItem.run();
    moveLeaveRefItem.run();
    deepStrictEqual(openedMoveTos, [
      { count: 1, leaveReference: false },
      { count: 1, leaveReference: true },
    ]);

    // Parent + expanded child selection only moves the top-level parent, never detaching the child.
    const child = replica.execute(create, task)!;
    replica.execute(editText, child, [{ insert: "Subtask" }]);
    const expanded = buildTree(replica.system.home, { expanded: new Map([[taskRow.pathKey, true]]) }).visible;
    const parentTreeRow = expanded.find((row) => row.line.node === task)!;
    const childTreeRow = expanded.find((row) => row.line.node === child)!;
    const nestedCtx = makeContext(replica, editor, {
      target: {
        ...makeRowTarget(replica.system.home, [parentTreeRow, childTreeRow]),
        rowContext: {
          rows: [parentTreeRow, childTreeRow],
          topLevelRows: [parentTreeRow],
          root: replica.system.home,
          isTrashRoot: false,
          restoreCaret: () => {},
        },
      },
      ui: uiOverrides,
    });
    const nestedMove = resolveMenuGroups("row-menu", nestedCtx)
      .flat()
      .find((item) => item.id === "move.to");
    ok(nestedMove !== undefined && nestedMove.kind === "item");
    openedMoveTos.length = 0;
    nestedMove.run();
    deepStrictEqual(openedMoveTos, [{ count: 1, leaveReference: false }]);

    // Calendar period original and derived Months folder hide Move to.
    const calDay = replica.execute(findOrCreateJournalPart, "2026-06-01", "day");
    const calWeek = replica.readAncestors(calDay)[0]!;
    const calDayRow = buildTree(calWeek).visible.find((row) => row.line.node === calDay)!;
    const calOrigMenu = resolveMenuGroups(
      "row-menu",
      makeContext(replica, editor, { target: makeRowTarget(calWeek, [calDayRow]), ui: uiOverrides }),
    ).flat();
    strictEqual(
      calOrigMenu.some((item) => item.id === "move.to" || item.id === "move.toAndLeaveReference"),
      false,
    );
    const calMonth = replica.execute(findOrCreateJournalPart, "2026-06-01", "month");
    const calMonthsFolder = replica.readAncestors(calMonth)[0]!;
    const calYear = replica.readAncestors(calMonthsFolder)[0]!;
    const monthsRow = buildTree(calYear).visible.find((row) => row.line.node === calMonthsFolder)!;
    const monthsMenu = resolveMenuGroups(
      "row-menu",
      makeContext(replica, editor, { target: makeRowTarget(calYear, [monthsRow]), ui: uiOverrides }),
    ).flat();
    strictEqual(
      monthsMenu.some((item) => item.id === "move.to" || item.id === "move.toAndLeaveReference"),
      false,
    );
  } finally {
    close();
  }
});
