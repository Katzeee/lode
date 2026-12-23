// Purpose: Guards pure Sidebar keyboard tree actions and FocusScope region round-trip cycling (Sidebar <-> Main Pane(s) + overlay target resolution).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FocusScopeRegistry, type KeyContext, type KeyEventLike } from "@cairn/input";
import {
  focusNextScopeRegion,
  focusScopeRegion,
  resolveScopeCommandTarget,
  type SurfaceScopeData,
} from "./command-host-types.ts";
import { GLOBAL_COMMAND_TARGET, type CommandTarget } from "./commands/types.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "./keybindings.ts";
import { resolveSidebarAction, type SidebarKeyState } from "./sidebar-navigation.ts";

const SIDEBAR_STACK: readonly KeyContext[] = [
  { workspace: true, overlayOpen: false, vimEnabled: false, vimPending: false },
  { focusRegion: "sidebar" },
  { focusTarget: "sidebar-item" },
];

function resolveSidebarKey(event: KeyEventLike, state: SidebarKeyState) {
  const platform = process.platform === "darwin" ? "mac" : "other";
  const match = DEFAULT_DESKTOP_KEYMAP.resolve([event], SIDEBAR_STACK, platform);
  return match.status === "matched" ? resolveSidebarAction(match.action, state) : undefined;
}

const key = (k: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("Sidebar keyboard tree navigation", () => {
  it("moves vertically, jumps Home/End, expands/collapses or moves to parent/child on Left/Right, and returns to Main on Escape", () => {
    assert.deepEqual(
      resolveSidebarKey(key("ArrowDown"), {
        index: 0,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "focusIndex", index: 1 },
    );
    assert.equal(
      resolveSidebarKey(key("ArrowDown"), {
        index: 3,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      undefined,
    );
    assert.deepEqual(
      resolveSidebarKey(key("ArrowUp"), {
        index: 2,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "focusIndex", index: 1 },
    );
    assert.deepEqual(
      resolveSidebarKey(key("Home"), {
        index: 3,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "focusIndex", index: 0 },
    );
    assert.deepEqual(
      resolveSidebarKey(key("End"), { index: 0, count: 4, expandable: false, expanded: false, hasParent: false }),
      { kind: "focusIndex", index: 3 },
    );
    // ArrowRight expands a collapsed branch, then steps into its first child when already expanded.
    assert.deepEqual(
      resolveSidebarKey(key("ArrowRight"), {
        index: 1,
        count: 4,
        expandable: true,
        expanded: false,
        hasParent: false,
      }),
      { kind: "toggleExpand", expand: true },
    );
    assert.deepEqual(
      resolveSidebarKey(key("ArrowRight"), {
        index: 1,
        count: 4,
        expandable: true,
        expanded: true,
        hasParent: false,
      }),
      { kind: "focusIndex", index: 2 },
    );
    // ArrowLeft collapses an expanded branch, or jumps to the parent branch when collapsed/leaf.
    assert.deepEqual(
      resolveSidebarKey(key("ArrowLeft"), {
        index: 1,
        count: 4,
        expandable: true,
        expanded: true,
        hasParent: true,
      }),
      { kind: "toggleExpand", expand: false },
    );
    assert.deepEqual(
      resolveSidebarKey(key("ArrowLeft"), {
        index: 2,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: true,
      }),
      { kind: "focusParent" },
    );
    assert.deepEqual(
      resolveSidebarKey(key("Escape"), {
        index: 1,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "focusMain" },
    );
    // Mod+Shift+Backspace, Mod+Z, and Mod+Shift+Z route through the Command Registry on the sidebar workspace.
    const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
    assert.deepEqual(
      resolveSidebarKey(key("Backspace", { ...mod, shiftKey: true }), {
        index: 1,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "executeCommand", command: "outline.deleteNode" },
    );
    assert.deepEqual(
      resolveSidebarKey(key("z", mod), {
        index: 1,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "executeCommand", command: "outline.undo" },
    );
    assert.deepEqual(
      resolveSidebarKey(key("z", { ...mod, shiftKey: true }), {
        index: 1,
        count: 4,
        expandable: false,
        expanded: false,
        hasParent: false,
      }),
      { kind: "executeCommand", command: "outline.redo" },
    );
  });
});

describe("FocusScope region round-trip and split-pane readiness", () => {
  it("focuses Sidebar/Main directly and cycles cleanly across Sidebar and multiple Main panes while ignoring overlays", () => {
    const registry = new FocusScopeRegistry<SurfaceScopeData>();
    const focused: string[] = [];
    const sidebarTarget: CommandTarget = { describe: { kind: "single", label: "Sidebar Item" } };
    const pane1Target: CommandTarget = { describe: { kind: "single", label: "Pane 1 Row" } };
    const pageFallback: CommandTarget = { describe: { kind: "page", label: "Home" } };

    registry.register({
      id: "region:sidebar",
      data: {
        region: "sidebar",
        focus: () => {
          focused.push("sidebar");
          registry.activate("region:sidebar");
          return true;
        },
        getTarget: () => sidebarTarget,
      },
    });
    registry.register({
      id: "pane:1",
      data: {
        region: "main",
        paneId: "pane:1",
        focus: () => {
          focused.push("pane:1");
          registry.activate("pane:1");
          return true;
        },
        getTarget: () => pane1Target,
      },
    });
    registry.register({
      id: "pane:2",
      data: {
        region: "main",
        paneId: "pane:2",
        focus: () => {
          focused.push("pane:2");
          registry.activate("pane:2");
          return true;
        },
      },
    });
    // Overlay scopes never enter region cycling and never shadow the underlying surface target.
    registry.register({ id: "__overlay:search__", layer: "overlay", order: 90, data: { region: "search" } });

    assert.equal(focusScopeRegion(registry, "main"), true);
    assert.equal(resolveScopeCommandTarget(registry, pageFallback, undefined).target, pane1Target);

    // Cycle F6: pane:1 -> pane:2 -> sidebar -> pane:1.
    assert.equal(focusNextScopeRegion(registry), true);
    assert.equal(focusNextScopeRegion(registry), true);
    assert.equal(resolveScopeCommandTarget(registry, pageFallback, undefined).target, sidebarTarget);
    assert.equal(focusNextScopeRegion(registry), true);
    assert.deepEqual(focused, ["pane:1", "pane:2", "sidebar", "pane:1"]);

    // Direct jump to Sidebar works regardless of active pane.
    assert.equal(focusScopeRegion(registry, "sidebar"), true);
    assert.equal(registry.getActiveId(), "region:sidebar");

    // When active scope has no target, resolveScopeCommandTarget falls back cleanly to pageHeader or GLOBAL_COMMAND_TARGET.
    registry.activate("pane:2");
    assert.equal(resolveScopeCommandTarget(registry, pageFallback, undefined).target, pageFallback);
    assert.equal(resolveScopeCommandTarget(registry, undefined, undefined).target, GLOBAL_COMMAND_TARGET);
  });

  it("closes an overlay drawer via exitOverlay before focusing Main and never activates a region that refuses focus", () => {
    const registry = new FocusScopeRegistry<SurfaceScopeData>();
    let drawerOpen = true;
    let mainFocused = false;
    const sidebarTarget: CommandTarget = { describe: { kind: "single", label: "Branch" } };
    const mainTarget: CommandTarget = { describe: { kind: "single", label: "Charlie" } };

    registry.register({
      id: "region:sidebar",
      data: {
        region: "sidebar",
        focus: () => {
          if (!drawerOpen) {
            return false;
          }
          registry.activate("region:sidebar");
          return true;
        },
        exitOverlay: () => {
          if (!drawerOpen) {
            return false;
          }
          drawerOpen = false;
          return true;
        },
        getTarget: () => (drawerOpen ? sidebarTarget : undefined),
      },
    });
    registry.register({
      id: "pane:1",
      data: {
        region: "main",
        focus: () => {
          if (drawerOpen) {
            return false;
          }
          mainFocused = true;
          registry.activate("pane:1");
          return true;
        },
        getTarget: () => mainTarget,
      },
    });

    registry.activate("region:sidebar");
    assert.equal(focusScopeRegion(registry, "main"), true);
    assert.equal(drawerOpen, false);
    assert.equal(mainFocused, true);
    assert.equal(registry.getActiveId(), "pane:1");

    assert.equal(focusScopeRegion(registry, "sidebar"), false);
    assert.equal(registry.getActiveId(), "pane:1");
    assert.equal(resolveScopeCommandTarget(registry, undefined, undefined).target, mainTarget);
  });
});
