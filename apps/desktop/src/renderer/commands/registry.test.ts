// Purpose: Guards capability-driven Command Registry visibility across menus and Command Line, dynamic subcommands, sidebar/page targets, and multi-select execution.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, addTag, create, createSupertag, editText, setViewType, type NodeAddress } from "@lode/core";
import { createTranslator } from "../../i18n/index.ts";
import { viewAccountFor } from "../node-view-helpers.ts";
import { distinctRowNodes } from "../outline-selection.ts";
import type { ViewToolbarController, ViewToolbarPanel } from "../view-toolbar-controller.ts";
import { buildOutlineTree, plainText, type TreeRow } from "../workspace-helpers.ts";
import { createPinFor } from "./pin.ts";
import { executeRegistryCommand, resolveCommandLineItems, resolveMenuGroups } from "./registry.ts";
import { buildPageHeaderTarget, buildSidebarNodeTarget } from "./targets.ts";
import { GLOBAL_COMMAND_TARGET, type CommandContext, type CommandTarget, type CommandViewContext } from "./types.ts";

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
    target: GLOBAL_COMMAND_TARGET,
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
      focusSidebar: () => false,
      focusMain: () => false,
      focusNextRegion: () => false,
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
      target: makeRowTarget(replica.system.home, visible, {
        deletable: { count: visible.length, delete: () => {} },
        selection: { selectedCount: visible.length, selectAll: () => {}, clearSelection: () => {} },
      }),
      ui: {
        ...makeContext(replica).ui,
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
    const singleCtx = makeContext(replica, {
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
    strictEqual(replica.readNodeView(folder, viewAccountFor(replica)).config.viewType, "table");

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

test("homepage-tab-menu, sidebar capability targets, outline.escape, and missing-capability guards stay strictly aligned", () => {
  const replica = Workspace.create(1n, { name: "RegistryCoverageTest" });
  try {
    const tag = replica.execute(createSupertag, "Project");
    const tabA = replica.execute(create, replica.system.home)!;
    const item = replica.execute(create, replica.system.home)!;
    replica.execute(editText, item, [{ insert: "Alpha" }]);
    const item2 = replica.execute(create, replica.system.home)!;
    const { visible } = buildOutlineTree(replica, replica.system.home, new Map());

    const homepageCtx = makeContext(replica, {
      target: buildPageHeaderTarget({ node: tag, title: "Project" }),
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

    // Sidebar capability target exposes sidebar-menu actions, executes delete cleanly, and hides outline-only commands.
    let openedSidebar = 0;
    const sidebarRow = replica.readSidebarRows(replica.system.home).find((r) => r.node === item)!;
    const sidebarCtx = makeContext(replica, {
      target: buildSidebarNodeTarget({
        replica,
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
    deepStrictEqual(sidebarMenuIds, ["nav.openNode", "nav.togglePin", "reference.copy", "outline.deleteNode"]);
    strictEqual(executeRegistryCommand("nav.openNode", sidebarCtx), true);
    strictEqual(openedSidebar, 1);
    strictEqual(executeRegistryCommand("done.toggleShowCheckbox", sidebarCtx), false);
    strictEqual(executeRegistryCommand("outline.indent", sidebarCtx), false);
    strictEqual(executeRegistryCommand("outline.deleteNode", sidebarCtx), true);
    strictEqual(
      replica.readOutline(replica.system.home).rows.some((r) => r.node === item),
      false,
    );
    ok(replica.undo());

    // outline.escape selects the focused row when nothing is selected, and clears selection when active.
    const selected: string[] = [];
    let cleared = 0;
    const focusedCtx = makeContext(replica, {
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

    const activeSelCtx = makeContext(replica, {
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
    const readOnlyCtx = makeContext(replica, {
      target: makeRowTarget(replica.system.trash, [visible[1]!], { isTrashRoot: true }),
    });
    strictEqual(executeRegistryCommand("outline.indent", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("outline.deleteNode", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("reference.paste", readOnlyCtx), false);
    strictEqual(executeRegistryCommand("search.toggleQueryEditor", readOnlyCtx), false);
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

    const parentChildCtx = makeContext(replica, {
      target: makeRowTarget(replica.system.home, [rowParent, rowChild]),
    });
    strictEqual(executeRegistryCommand("outline.cycleDone", parentChildCtx), true);
    deepStrictEqual(
      [parent, child].map((n) => replica.readDoneState(n).showCheckbox),
      [true, true],
    );

    const openedArgs: unknown[][] = [];
    const headerTarget = buildPageHeaderTarget({ node: replica.system.home, title: "Home", offersChildInput: true });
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

    const tb = fakeToolbarController();
    const expanded: { pathKey: string; open: boolean }[] = [];
    const childRowCtx = makeContext(replica, {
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

    const fieldHeaderCtx = makeContext(replica, {
      target: buildPageHeaderTarget({ node: child, title: "Untitled" }),
      view: undefined,
    });
    const fieldCommandIds = resolveCommandLineItems(fieldHeaderCtx, "").map((item) => item.id);
    strictEqual(fieldCommandIds.includes("view.asTable"), false);
    strictEqual(fieldCommandIds.includes("view.asOutline"), false);
    strictEqual(fieldCommandIds.includes("view.toggleToolbar"), false);

    // Region focus commands execute cleanly from Command Line.
    const regionCalls: string[] = [];
    const navCtx = makeContext(replica, {
      ui: {
        ...makeContext(replica).ui,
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
    replica.close();
  }
});
