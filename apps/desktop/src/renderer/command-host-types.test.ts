// Purpose: Guards cross-workspace CommandHost UI routing, sidebar subtree-safe delete focus handoff, and innermost focused row resolution.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Workspace, create, editText, type NodeAddress } from "@lode/core";
import { executeEditorQuery } from "@lode/daemon/editor-runtime";
import { FocusScopeRegistry } from "@cairn/input";
import { createTranslator } from "../i18n/index.ts";
import { createScopedCommandUi, type HostEnv, type SurfaceScopeData } from "./command-host-types.ts";
import { executeRegistryCommand } from "./commands/registry.ts";
import {
  buildCommandTargetMetaQuery,
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
} from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { resolveInnermostFocusedRowPathKey } from "./pane-focus-scope.ts";
import { findAdjacentSidebarItem } from "./sidebar-navigation.ts";
import { createTestEditorWorkspace } from "./test-editor-transport.ts";

describe("createScopedCommandUi cross-workspace isolation", () => {
  it("routes navigation, overlays, Command Line, and history to the target workspace rather than activeWorkspace", async () => {
    const rawA = Workspace.create(1n, { name: "WorkspaceA" });
    const rawB = Workspace.create(2n, { name: "WorkspaceB" });
    const targetNode = rawB.execute(create, rawB.system.home)!;
    rawB.execute(editText, targetNode, [{ insert: "OtherNote" }]);
    const harnessA = createTestEditorWorkspace(rawA);
    const harnessB = createTestEditorWorkspace(rawB);
    const workspaceA = harnessA.editor;
    const workspaceB = harnessB.editor;
    try {
      const openedNodes: Readonly<{ workspace: EditorWorkspace; node: NodeAddress }>[] = [];
      const openedConfigures: Readonly<{ workspace: EditorWorkspace; node: NodeAddress }>[] = [];
      const openedTodays: (EditorWorkspace | undefined)[] = [];
      const debugged: Readonly<{ workspace: EditorWorkspace; node: NodeAddress }>[] = [];
      const commandLines: Readonly<{ target?: CommandTarget; replica?: EditorWorkspace }>[] = [];
      const addedTags: Readonly<{ workspace: EditorWorkspace; hosts: readonly NodeAddress[] }>[] = [];
      const createdSupertags: EditorWorkspace[] = [];
      const histories: Readonly<{ workspace: EditorWorkspace; action: "undo" | "redo" }>[] = [];

      const scopeRegistry = new FocusScopeRegistry<SurfaceScopeData>();
      const env: HostEnv = {
        sessions: undefined,
        activeWorkspace: workspaceA,
        closing: false,
        pinFor: () => undefined,
        recentNodesFor: () => [],
        canGoBack: false,
        canGoForward: false,
        onGoBack: () => {},
        onGoForward: () => {},
        onOpenNode: (workspace, node) => openedNodes.push({ workspace, node }),
        onOpenConfigure: (workspace, node) => openedConfigures.push({ workspace, node }),
        onOpenPreferences: () => {},
        onOpenJournalPeriod: (workspace) => openedTodays.push(workspace),
        onOpenSearch: () => {},
        toolbar: {
          subscribe: () => () => {},
          getSnapshot: () => undefined,
          register: () => () => {},
        } as unknown as HostEnv["toolbar"],
        t: createTranslator("en"),
      };

      const ui = createScopedCommandUi(() => workspaceB, {
        getEnv: () => env,
        scopeRegistry,
        openCommandLine: (target, replica) => commandLines.push({ target, replica }),
        openDebugInspector: (workspace, node) => debugged.push({ workspace, node }),
        openMoveTo: () => {},
        openAddTag: (workspace, hosts) => addedTags.push({ workspace, hosts }),
        openAlias: () => {},
        openCreateSupertag: (workspace) => createdSupertags.push(workspace),
        copyReference: () => {},
        runHistory: (workspace, action) => {
          histories.push({ workspace, action });
          if (action === "undo") {
            void workspace.undo();
          } else {
            void workspace.redo();
          }
        },
      });

      const nodeTarget: CommandTarget = {
        describe: { kind: "single", label: "OtherNote" },
        nodes: { addresses: [targetNode], editable: true },
      };
      const buildCtx = (target: CommandTarget): CommandContext => {
        const base: CommandContext = {
          sessions: undefined,
          replica: workspaceB,
          closing: false,
          target,
          pinFor: env.pinFor,
          toolbar: env.toolbar,
          ui,
          t: env.t,
        };
        const q = buildCommandTargetMetaQuery(base);
        return q === undefined ? base : { ...base, meta: executeEditorQuery(harnessB.workspace, q) };
      };

      assert.equal(executeRegistryCommand("nav.openTrash", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("nav.openSupertags", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("nav.today", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("debug.inspectNode", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("command.openLine", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("tag.add", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("tag.createSupertag", buildCtx(nodeTarget)), true);
      assert.equal(executeRegistryCommand("outline.undo", buildCtx(GLOBAL_COMMAND_TARGET)), true);
      await harnessB.flush();
      assert.equal(executeRegistryCommand("outline.redo", buildCtx(GLOBAL_COMMAND_TARGET)), true);
      await harnessB.flush();
      ui.openConfigure(workspaceB.system.schema);

      assert.deepEqual(openedNodes, [
        { workspace: workspaceB, node: workspaceB.system.trash },
        { workspace: workspaceB, node: workspaceB.system.schema },
      ]);
      assert.deepEqual(openedConfigures, [{ workspace: workspaceB, node: workspaceB.system.schema }]);
      assert.deepEqual(openedTodays, [workspaceB]);
      assert.deepEqual(debugged, [{ workspace: workspaceB, node: targetNode }]);
      assert.equal(commandLines.length, 1);
      assert.equal(commandLines[0]!.replica, workspaceB);
      assert.deepEqual(addedTags, [{ workspace: workspaceB, hosts: [targetNode] }]);
      assert.deepEqual(createdSupertags, [workspaceB]);
      assert.deepEqual(histories, [
        { workspace: workspaceB, action: "undo" },
        { workspace: workspaceB, action: "redo" },
      ]);
    } finally {
      harnessA.close();
      harnessB.close();
      harnessA.workspace.close();
      harnessB.workspace.close();
    }
  });
});

type FakeEl = {
  readonly label: string;
  readonly classes: ReadonlySet<string>;
  readonly dataset: Record<string, string | undefined>;
  parentElement: FakeEl | null;
  readonly children: FakeEl[];
  closest(selector: string): FakeEl | null;
  contains(other: FakeEl | null): boolean;
};

function makeFakeEl(
  label: string,
  classes: readonly string[],
  dataset: Record<string, string> = {},
  prototype: object = Object.prototype,
): FakeEl {
  const el = Object.create(prototype) as FakeEl;
  return Object.assign(el, {
    label,
    classes: new Set(classes),
    dataset,
    parentElement: null,
    children: [],
    closest(selector: string): FakeEl | null {
      let cur: FakeEl | null = el;
      while (cur !== null) {
        if (selector === ".cairn-AppShellNavNode" && cur.classes.has("cairn-AppShellNavNode")) {
          return cur;
        }
        if (selector === "[data-outline-row]" && cur.dataset.outlineRow !== undefined) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    },
    contains(other: FakeEl | null): boolean {
      let cur = other;
      while (cur !== null) {
        if (cur === el) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    },
  });
}

function append(parent: FakeEl, child: FakeEl): FakeEl {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

describe("findAdjacentSidebarItem subtree and workspace boundaries", () => {
  it("skips expanded descendants of a deleted node and never crosses into another workspace", () => {
    const rootA = makeFakeEl("rootA", ["cairn-AppShellNavNode"]);
    const btnA = append(rootA, makeFakeEl("btnA", ["cairn-AppShellNavRowMain"]));

    const rootB = makeFakeEl("rootB", ["cairn-AppShellNavNode"]);
    const btnRootB = append(rootB, makeFakeEl("btnRootB", ["cairn-AppShellNavRowMain"]));

    const otherNote = append(rootB, makeFakeEl("otherNote", ["cairn-AppShellNavNode"]));
    const btnOtherNote = append(otherNote, makeFakeEl("btnOtherNote", ["cairn-AppShellNavRowMain"]));

    const nestedB = append(otherNote, makeFakeEl("nestedB", ["cairn-AppShellNavNode"]));
    const btnNestedB = append(nestedB, makeFakeEl("btnNestedB", ["cairn-AppShellNavRowMain"]));

    const siblingB = append(rootB, makeFakeEl("siblingB", ["cairn-AppShellNavNode"]));
    const btnSiblingB = append(siblingB, makeFakeEl("btnSiblingB", ["cairn-AppShellNavRowMain"]));

    const items = [btnA, btnRootB, btnOtherNote, btnNestedB, btnSiblingB] as unknown as HTMLElement[];

    // Deleting expanded OtherNote skips NestedB and lands on surviving OtherSibling in Workspace B.
    assert.equal(findAdjacentSidebarItem(items, btnOtherNote as unknown as HTMLElement), btnSiblingB);

    // Deleting expanded OtherNote when it is the last child skips NestedB and lands on RootB (still Workspace B).
    const itemsWithoutSibling = [btnA, btnRootB, btnOtherNote, btnNestedB] as unknown as HTMLElement[];
    assert.equal(findAdjacentSidebarItem(itemsWithoutSibling, btnOtherNote as unknown as HTMLElement), btnRootB);

    // Deleting a standalone top-level branch (e.g. pinned node) never jumps into Workspace A.
    const pinnedB = makeFakeEl("pinnedB", ["cairn-AppShellNavNode"]);
    const btnPinnedB = append(pinnedB, makeFakeEl("btnPinnedB", ["cairn-AppShellNavRowMain"]));
    assert.equal(
      findAdjacentSidebarItem([btnA, btnPinnedB] as unknown as HTMLElement[], btnPinnedB as unknown as HTMLElement),
      null,
    );
  });
});

describe("resolveInnermostFocusedRowPathKey", () => {
  it("resolves the innermost nested [data-outline-row] owning DOM focus over an outer table row", () => {
    const prevDocument = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    class FakeHTMLElement {}
    const pane = makeFakeEl("pane", [], {}, FakeHTMLElement.prototype);
    const outerRow = append(pane, makeFakeEl("T2", [], { outlineRow: "root>T2" }, FakeHTMLElement.prototype));
    const cellRow = append(outerRow, makeFakeEl("Bob", [], { outlineRow: "root>T2>Bob" }, FakeHTMLElement.prototype));
    const bobTextbox = append(cellRow, makeFakeEl("bobTextbox", [], {}, FakeHTMLElement.prototype));

    try {
      globalThis.HTMLElement = FakeHTMLElement as unknown as typeof HTMLElement;
      globalThis.document = { activeElement: bobTextbox } as unknown as Document;
      assert.equal(resolveInnermostFocusedRowPathKey(pane as unknown as HTMLElement), "root>T2>Bob");
    } finally {
      globalThis.document = prevDocument;
      globalThis.HTMLElement = prevHTMLElement;
    }
  });
});
