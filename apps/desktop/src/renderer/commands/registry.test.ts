// Purpose: Guards unified Command Registry visibility across menus and Command Line, dynamic subcommands, and multi-select batch execution.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, addTag, create, createSupertag, editText, setViewType, type NodeAddress } from "@lode/core";
import { createTranslator } from "../../i18n/index.ts";
import { createPinFor } from "./pin.ts";
import { executeRegistryCommand, resolveCommandLineItems, resolveMenuGroups } from "./registry.ts";
import type { CommandContext, CommandViewContext } from "./types.ts";
import { viewAccountFor } from "../node-view-helpers.ts";
import type { ViewToolbarController, ViewToolbarPanel } from "../view-toolbar-controller.ts";
import { buildOutlineTree } from "../workspace-helpers.ts";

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

function makeContext(replica: Workspace, overrides: Partial<CommandContext> = {}): CommandContext {
  const { controller } = fakeToolbarController();
  return {
    replica,
    closing: false,
    target: { kind: "global" },
    pinFor: createPinFor(replica),
    toolbar: controller,
    ui: {
      openNode: () => {},
      openConfigure: () => {},
      openDebugInspector: () => {},
      openToday: () => {},
      openSearch: () => {},
      openCommandLine: () => {},
      goBack: () => {},
      goForward: () => {},
      canGoBack: false,
      canGoForward: false,
      openAddTag: () => {},
      openAlias: () => {},
      openCreateSupertag: () => {},
      copyReference: () => {},
      history: (action) => (action === "undo" ? replica.undo() : replica.redo()),
    },
    t: createTranslator("en"),
    ...overrides,
  };
}

test("single command registration drives row-menu, header-menu, and Cmd+K Command Line consistently", () => {
  const replica = Workspace.create(1n, { name: "RegistryTest" });
  try {
    const a = replica.execute(create, replica.system.home)!;
    replica.execute(editText, a, [{ insert: "Alpha" }]);
    const b = replica.execute(create, replica.system.home)!;
    replica.execute(editText, b, [{ insert: "Beta" }]);
    const tagId = replica.execute(createSupertag, "Task");
    replica.execute(addTag, [a, b], tagId);

    const { visible } = buildOutlineTree(replica, replica.system.home, new Map());
    const addedTagHosts: NodeAddress[][] = [];

    const multiCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: visible[0],
        selectedRows: visible,
        isTrashRoot: false,
        onIndentRows: () => {},
        onDeleteRows: () => {},
        onClearSelection: () => {},
      },
      ui: {
        openNode: () => {},
        openConfigure: () => {},
        openDebugInspector: () => {},
        openToday: () => {},
        openSearch: () => {},
        openCommandLine: () => {},
        goBack: () => {},
        goForward: () => {},
        canGoBack: false,
        canGoForward: false,
        openAddTag: (hosts) => addedTagHosts.push([...hosts]),
        openAlias: () => {},
        openCreateSupertag: () => {},
        copyReference: () => {},
        history: () => {},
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
    const singleCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: visible[0],
        selectedRows: [],
        isTrashRoot: false,
        onPasteAtRow: () => {},
        onDeleteRows: () => {},
      },
    });
    const singleRowMenuIds = resolveMenuGroups("row-menu", singleCtx)
      .flat()
      .map((item) => item.id);
    deepStrictEqual(singleRowMenuIds, [
      "nav.togglePin",
      "reference.copy",
      "reference.paste",
      "view.viewAs",
      "view.toggleToolbar",
      "outline.deleteNode",
    ]);

    // Debug commands follow the reference system ("Debug node"/"Debug supertag"/"Debug tuple") in Command Line only.
    const inspected: NodeAddress[] = [];
    const debugCtx = makeContext(replica, {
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
    replica.close();
  }
});

test("view commands drive ViewToolbarController and switch Outline/Table from both header-menu and Command Line", () => {
  const replica = Workspace.create(1n, { name: "ViewCommandsTest" });
  try {
    const folder = replica.execute(create, replica.system.home)!;
    replica.execute(editText, folder, [{ insert: "Projects" }]);
    const tb = fakeToolbarController();
    const buildView = (): CommandViewContext => ({
      address: folder,
      viewKey: `page:${folder}`,
      view: replica.readNodeView(folder, viewAccountFor(replica)),
      candidateFields: [],
    });

    const ctx = makeContext(replica, {
      target: {
        kind: "page-header",
        node: folder,
        title: "Projects",
        offersChildInput: true,
        isSchemaRoot: false,
      },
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

    // Filter by opens the controlled filter popover via ViewToolbarController.
    strictEqual(executeRegistryCommand("view.filterBy", ctx), true);
    strictEqual(tb.openedPanels.length, 1);
    strictEqual(tb.openedPanels[0]!.panel, "filter");

    // Switching to Table via Command Line updates the node view directly.
    const tableCmd = resolveCommandLineItems(ctx, "view as table")[0];
    ok(tableCmd !== undefined);
    tableCmd.run();
    strictEqual(replica.readNodeView(folder, viewAccountFor(replica)).config.viewType, "table");

    // In Table mode, Columns command becomes available.
    const tableCtx = makeContext(replica, {
      target: ctx.target,
      view: buildView(),
      toolbar: tb.controller,
    });
    strictEqual(executeRegistryCommand("view.columns", tableCtx), true);
    strictEqual(tb.openedPanels.at(-1)?.panel, "columns");
    strictEqual(typeof setViewType, "function");
  } finally {
    replica.close();
  }
});

test("homepage-tab-menu, table-row-menu, outline.escape, and Trash-root guards execute consistently through the registry", () => {
  const replica = Workspace.create(1n, { name: "RegistryCoverageTest" });
  try {
    const tag = replica.execute(createSupertag, "Project");
    const tabA = replica.execute(create, replica.system.home)!;
    const item = replica.execute(create, replica.system.home)!;
    const item2 = replica.execute(create, replica.system.home)!;
    const { visible } = buildOutlineTree(replica, replica.system.home, new Map());

    const homepageCtx = makeContext(replica, {
      target: { kind: "page-header", node: tag, title: "Project", offersChildInput: false, isSchemaRoot: false },
      view: {
        address: tabA,
        viewKey: `tab:${tabA}`,
        view: replica.readNodeView(tabA, viewAccountFor(replica)),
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

    const tableCtx = makeContext(replica, {
      target: { kind: "table-row", root: replica.system.home, node: item, canDelete: true, onDelete: () => {} },
    });
    const tableIds = resolveMenuGroups("table-row-menu", tableCtx)
      .flat()
      .map((entry) => entry.id);
    ok(tableIds.includes("nav.openNode"));
    ok(tableIds.includes("done.toggleShowCheckbox"));
    ok(tableIds.includes("tag.add"));
    ok(tableIds.includes("outline.deleteNode"));

    // outline.escape selects the focused row when nothing is selected, and clears selection when active.
    const selected: string[] = [];
    let cleared = 0;
    const focusedCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: visible[0],
        selectedRows: [],
        isTrashRoot: false,
        onSelectSingle: (pathKey) => selected.push(pathKey),
        onClearSelection: () => {
          cleared += 1;
        },
      },
    });
    strictEqual(executeRegistryCommand("outline.escape", focusedCtx), true);
    deepStrictEqual(selected, [visible[0]!.pathKey]);

    const activeSelCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: visible[0],
        selectedRows: [visible[0]!],
        isTrashRoot: false,
        onClearSelection: () => {
          cleared += 1;
        },
      },
    });
    strictEqual(executeRegistryCommand("outline.escape", activeSelCtx), true);
    strictEqual(cleared, 1);

    // Structural commands refuse inside Trash root.
    let indented = false;
    const trashCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.trash,
        focusedRow: visible[1],
        selectedRows: [],
        isTrashRoot: true,
        onIndentRows: () => {
          indented = true;
        },
      },
    });
    strictEqual(executeRegistryCommand("outline.indent", trashCtx), false);
    strictEqual(indented, false);
    strictEqual(typeof item2, "string");
  } finally {
    replica.close();
  }
});

test("done commands include explicitly selected child rows, openLine forwards triggering context, and child-row view commands target the child path instead of the outer page", () => {
  const replica = Workspace.create(1n, { name: "PathScopedCommandsTest" });
  try {
    const parent = replica.execute(create, replica.system.home)!;
    replica.execute(editText, parent, [{ insert: "Parent" }]);
    const child = replica.execute(create, parent)!;
    replica.execute(editText, child, [{ insert: "Child" }]);

    const expandedPaths = new Map([[`${replica.system.home}/${parent}`, true]]);
    const { visible } = buildOutlineTree(replica, replica.system.home, expandedPaths);
    const [rowParent, rowChild] = visible;
    ok(rowParent !== undefined && rowChild !== undefined);

    // #8: Explicitly selecting parent + child applies cycleDoneState to BOTH nodes while top-level stays [parent].
    const parentChildCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: rowParent,
        selectedRows: [rowParent, rowChild],
        selectedTopLevelRows: [rowParent],
        isTrashRoot: false,
      },
    });
    strictEqual(executeRegistryCommand("outline.cycleDone", parentChildCtx), true);
    deepStrictEqual(
      [parent, child].map((n) => replica.readDoneState(n).showCheckbox),
      [true, true],
    );

    // #9: Clicking "More commands" from header-menu passes the header target + view explicitly into openCommandLine.
    const openedArgs: unknown[][] = [];
    const headerTarget = {
      kind: "page-header" as const,
      node: replica.system.home,
      title: "Home",
      offersChildInput: true,
      isSchemaRoot: false,
    };
    const pageView: CommandViewContext = {
      address: replica.system.home,
      viewKey: `page:${replica.system.home}`,
      view: replica.readNodeView(replica.system.home, viewAccountFor(replica)),
      candidateFields: [],
    };
    const headerCtx = makeContext(replica, {
      target: headerTarget,
      view: pageView,
      ui: {
        ...makeContext(replica).ui,
        openCommandLine: (t, v) => openedArgs.push([t, v]),
      },
    });
    strictEqual(executeRegistryCommand("command.openLine", headerCtx), true);
    deepStrictEqual(openedArgs, [[headerTarget, pageView]]);

    // #10: Running view.sortBy on a focused child outline row opens that row's pathKey toolbar and expands it,
    // without touching the outer page's toolbar.
    const tb = fakeToolbarController();
    const expanded: { pathKey: string; open: boolean }[] = [];
    const childRowCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: rowParent,
        selectedRows: [],
        selectedTopLevelRows: [],
        isTrashRoot: false,
        onToggleExpand: (pathKey, open) => expanded.push({ pathKey, open }),
      },
      toolbar: tb.controller,
    });
    strictEqual(executeRegistryCommand("view.sortBy", childRowCtx), true);
    deepStrictEqual(expanded, [{ pathKey: rowParent.pathKey, open: true }]);
    deepStrictEqual(tb.openedPanels, [{ key: `${replica.id}:${rowParent.pathKey}`, panel: "sort" }]);

    // #11: A non-page header target (e.g. a blank table column header) with no explicit view exposes no view commands.
    const fieldHeaderCtx = makeContext(replica, {
      target: {
        kind: "page-header",
        node: child,
        title: "Untitled",
        offersChildInput: false,
        isSchemaRoot: false,
      },
      view: undefined,
    });
    const fieldCommandIds = resolveCommandLineItems(fieldHeaderCtx, "").map((item) => item.id);
    strictEqual(fieldCommandIds.includes("view.asTable"), false);
    strictEqual(fieldCommandIds.includes("view.asOutline"), false);
    strictEqual(fieldCommandIds.includes("view.toggleToolbar"), false);
  } finally {
    replica.close();
  }
});
