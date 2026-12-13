// Purpose: Verifies cross-view desktop Vim integration (Outline, Table, Sidebar, TextEditable, CRDT single-step Undo, Visual repeat, `#/@` popup Escape ladder, read-only guards, and Ctrl+W region focus) without DOM.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { createWithText, editLineText, Workspace, type NodeAddress } from "@lode/core";
import { FocusScopeRegistry, type KeyEventLike } from "@cairn/input";
import { createTranslator } from "../i18n/index.ts";
import { focusScopeRegionByDirection, type SurfaceScopeData } from "./command-host-types.ts";
import { executeRegistryCommand, resolveCommandLineItems } from "./commands/registry.ts";
import { GLOBAL_COMMAND_TARGET, type CommandContext } from "./commands/types.ts";
import { EMPTY_SELECTION, type OutlineSelection } from "./outline-selection.ts";
import { buildPaneNavigationModel } from "./pane-navigation.ts";
import { readUiPreferences, resetUiPreferences, setVimMode, toggleVimMode } from "./ui-preferences.ts";
import type { ViewToolbarController } from "./view-toolbar-controller.ts";
import { DesktopVimHost } from "./vim-host.ts";
import { createPaneVimSurface } from "./vim-pane-ops.ts";
import { createSidebarVimSurface } from "./vim-sidebar-ops.ts";
import type { VimTextSurface } from "./vim-surface.ts";
import { buildOutlineTree, plainText, type TreeRow } from "./workspace-helpers.ts";

const key = (k: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

function createPaneHarness(
  viewKind: "outline" | "table",
  initialLines: readonly string[],
  options: Readonly<{ isTrashRoot?: boolean }> = {},
) {
  const replica = Workspace.create(1n);
  const root = options.isTrashRoot === true ? replica.system.trash : replica.system.home;
  const createdIds: NodeAddress[] = [];
  for (const text of initialLines) {
    const id = replica.execute(createWithText, root, [{ insert: text }]);
    if (id !== undefined) {
      createdIds.push(id);
    }
  }

  const expanded = new Map<string, boolean>();
  let selection: OutlineSelection = EMPTY_SELECTION;
  let focusedPathKey: string | undefined;
  let caretAnchor = 0;
  let caretHead = 0;
  let popupOpen = false;

  const getModel = () => {
    const built = buildOutlineTree(replica, root, expanded, {
      rootPath: [String(root)],
      isTrashRoot: options.isTrashRoot === true,
    });
    return buildPaneNavigationModel([
      {
        viewId: `view:${viewKind}`,
        slot: "root",
        inTable: viewKind === "table",
        visible: built.visible,
        order: 0,
      },
    ]);
  };

  focusedPathKey = getModel().spine[0]?.pathKey;

  const currentRow = (): TreeRow | undefined => {
    const model = getModel();
    return (focusedPathKey === undefined ? undefined : model.byPathKey.get(focusedPathKey)?.row) ?? model.spine[0]?.row;
  };

  const outer = createPaneVimSurface({
    replica,
    paneRoot: root,
    isTrashRoot: options.isTrashRoot === true,
    closing: () => false,
    getModel,
    getSelection: () => selection,
    setSelection: (next) => {
      selection = next;
    },
    getFocusedPathKey: () => focusedPathKey,
    setFocusedPathKey: (pathKey) => {
      focusedPathKey = pathKey;
    },
    directFocus: (_node, offset, end, pathKey) => {
      if (pathKey !== undefined) {
        focusedPathKey = pathKey;
      }
      caretAnchor = offset;
      caretHead = end ?? offset;
    },
    moveFocusVerticalPath: (pathKey) => {
      focusedPathKey = pathKey;
      caretAnchor = 0;
      caretHead = 0;
      return true;
    },
    focusPath: (pathKey, offset, end) => {
      focusedPathKey = pathKey;
      caretAnchor = offset;
      caretHead = end ?? offset;
    },
    setExpanded: (pathKey, open) => {
      expanded.set(pathKey, open);
    },
    history: (action) => (action === "undo" ? replica.undo() : replica.redo()),
  });

  const textSurface: VimTextSurface = {
    get writable() {
      const row = currentRow();
      return options.isTrashRoot !== true && (row?.line.canEditName ?? false);
    },
    read: () => {
      const text = plainText(currentRow()?.line.name ?? []);
      return {
        text,
        anchor: Math.min(caretAnchor, text.length),
        head: Math.min(caretHead, text.length),
        atTopWrap: true,
        atBottomWrap: true,
      };
    },
    setSelection: (anchor, head) => {
      caretAnchor = anchor;
      caretHead = head;
    },
    replaceRange: (from, to, insertText, caretOffset) => {
      const row = currentRow();
      if (row === undefined || !row.line.canEditName || options.isTrashRoot === true) {
        return false;
      }
      const delta: ({ retain: number } | { delete: number } | { insert: string })[] = [];
      if (from > 0) {
        delta.push({ retain: from });
      }
      if (to > from) {
        delta.push({ delete: to - from });
      }
      if (insertText.length > 0) {
        delta.push({ insert: insertText });
      }
      if (delta.length > 0) {
        replica.execute(editLineText, row.line, delta);
      }
      caretAnchor = caretOffset;
      caretHead = caretOffset;
      return true;
    },
    hasActivePopup: () => popupOpen,
    dismissPopup: () => {
      if (!popupOpen) {
        return false;
      }
      popupOpen = false;
      return true;
    },
  };

  const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });

  const press = (seq: string | readonly KeyEventLike[]) => {
    const events = typeof seq === "string" ? [...seq].map((ch) => key(ch)) : seq;
    let lastHandled = false;
    for (const ev of events) {
      lastHandled = host.handleKeyDown(ev, { text: textSurface, outer });
    }
    return lastHandled;
  };

  const typeInInsert = (inserted: string) => {
    strictEqual(host.getMode(), "insert");
    const snap = textSurface.read();
    textSurface.replaceRange(snap.head, snap.head, inserted, snap.head + inserted.length);
  };

  const rootTexts = () => replica.readOutline(root).rows.map((row) => plainText(row.name));

  return {
    replica,
    root,
    createdIds,
    host,
    outer,
    textSurface,
    press,
    typeInInsert,
    getModel,
    getSelection: () => selection,
    getFocusedPathKey: () => focusedPathKey,
    getCaret: () => ({ anchor: caretAnchor, head: caretHead }),
    setPopupOpen: (open: boolean) => {
      popupOpen = open;
    },
    isPopupOpen: () => popupOpen,
    rootTexts,
    cleanup: () => replica.close(),
  };
}

test("Vim mode defaults to off with zero key interception and toggles cleanly via Command Registry and UI preferences", () => {
  resetUiPreferences();
  strictEqual(readUiPreferences().vimMode, false);

  const disabledHost = new DesktopVimHost({ enabled: false, onFocusRegion: () => false });
  for (const ch of ["j", "d", "i", "v", "Escape"]) {
    strictEqual(disabledHost.handleKeyDown(key(ch), {}), false);
  }
  strictEqual(disabledHost.blocksTextInput(), false);

  const replica = Workspace.create(1n);
  try {
    const ctx: CommandContext = {
      replica,
      closing: false,
      target: GLOBAL_COMMAND_TARGET,
      pinFor: () => undefined,
      toolbar: {} as ViewToolbarController,
      t: createTranslator("en"),
      ui: {
        openNode: () => undefined,
        openConfigure: () => undefined,
        openDebugInspector: () => undefined,
        openToday: () => undefined,
        openSearch: () => undefined,
        openCommandLine: () => undefined,
        goBack: () => undefined,
        goForward: () => undefined,
        canGoBack: false,
        canGoForward: false,
        focusSidebar: () => false,
        focusMain: () => false,
        focusNextRegion: () => false,
        openAddTag: () => undefined,
        openAlias: () => undefined,
        openCreateSupertag: () => undefined,
        copyReference: () => undefined,
        history: () => undefined,
      },
    };
    const beforeItems = resolveCommandLineItems(ctx, "vim");
    strictEqual(
      beforeItems.some((item) => item.id === "view.toggleVimMode" && item.label === "Enable Vim mode"),
      true,
    );
    strictEqual(executeRegistryCommand("view.toggleVimMode", ctx), true);
    strictEqual(readUiPreferences().vimMode, true);
    const afterItems = resolveCommandLineItems(ctx, "vim");
    strictEqual(
      afterItems.some((item) => item.id === "view.toggleVimMode" && item.label === "Disable Vim mode"),
      true,
    );
  } finally {
    replica.close();
  }

  toggleVimMode();
  strictEqual(readUiPreferences().vimMode, false);
  setVimMode(true);
  strictEqual(readUiPreferences().vimMode, true);
  resetUiPreferences();
});

for (const viewKind of ["outline", "table"] as const) {
  test(`[${viewKind}] row navigation, dd/p Trash restore, yy/p duplicate, dG vs d1G, and single-step CRDT Undo`, () => {
    const h = createPaneHarness(viewKind, ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    try {
      // Navigate `2j` -> Gamma, `gg` -> Alpha, `G` -> Epsilon, `2G` -> Beta.
      h.press("2j");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Gamma");
      h.press("gg");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Alpha");
      h.press("G");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Epsilon");
      h.press("2G");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Beta");

      // `dd` deletes Beta (moves to Trash), `j` moves to Delta, `p` restores Beta below Delta in 1 CRDT Undo step.
      h.press("dd");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Epsilon"]);
      h.press("j");
      h.press("p");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Beta", "Epsilon"]);
      // Single-step Undo reverts paste, second Undo reverts delete.
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Epsilon"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);

      // `yy` + `p` duplicates line in same parent; single Undo reverts it.
      h.press("gg");
      h.press("yy");
      h.press("p");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);

      // `dG` from row 3 deletes rows 3..5; Undo restores; `d1G` from row 3 deletes rows 1..3.
      h.press("3G");
      h.press("dG");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      h.press("3G");
      h.press("d1G");
      deepStrictEqual(h.rootTexts(), ["Delta", "Epsilon"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    } finally {
      h.cleanup();
    }
  });

  test(`[${viewKind}] Visual-Line selection, anchor swap o, Vjjd + 5. (:help visual-repeat), Vjj2> single-step Undo, and Vjj"a2P`, () => {
    const h = createPaneHarness(viewKind, ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);
    try {
      // `Vjj` selects 3 rows; `d` deletes all 3 in one CRDT Undo step; `5.` STILL deletes 3 rows (ignores count per :help visual-repeat).
      h.press("Vjj");
      const visualSel = h.getSelection().selection;
      strictEqual(visualSel.kind, "items");
      strictEqual(visualSel.keys.size, 3);
      h.press("d");
      deepStrictEqual(h.rootTexts(), ["R4", "R5", "R6", "R7", "R8", "R9"]);
      h.press("5.");
      deepStrictEqual(h.rootTexts(), ["R7", "R8", "R9"]);
      // Single Undo restores R4..R6, second Undo restores R1..R3.
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["R4", "R5", "R6", "R7", "R8", "R9"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // Anchor swap `o` inside Visual-Line: `Vjj` (R1..R3), `o` (anchor=R3, focus=R1), `j` (R2..R3 = 2 rows).
      h.press("gg");
      h.press("Vjjojd");
      deepStrictEqual(h.rootTexts(), ["R1", "R4", "R5", "R6", "R7", "R8", "R9"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // `Vjj"a2P`: yank R1 into register `a`, select R2..R4 (3 rows), replace with 2 copies in ONE Undo step.
      h.press('gg"ayy');
      h.press('jVjj"a2P');
      deepStrictEqual(h.rootTexts(), ["R1", "R1", "R1", "R5", "R6", "R7", "R8", "R9"]);
      h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // `>>` / `<<` and `Vjj2>`: indent 2 levels in ONE atomic CRDT Undo step!
      h.press("2G");
      h.press(">>");
      // R2 is now nested under R1 -> root rows no longer list R2.
      strictEqual(h.rootTexts().includes("R2"), false);
      h.press("u");
      strictEqual(h.rootTexts().includes("R2"), true);

      // Build nested structure R1 > R2 > R3 via `3G` then `V2>` (indent R3 twice into R1 -> R2 -> R3? First indent R2 under R1, then R3 twice under R2!).
      h.press("2G>>");
      h.press("3GV2>");
      const r1Id = h.createdIds[0]!;
      const r2Id = h.createdIds[1]!;
      deepStrictEqual(
        h.replica.readOutline(r2Id).rows.map((r) => plainText(r.name)),
        ["R3"],
      );
      // Single Undo reverts BOTH levels of `V2>` in one step!
      h.press("u");
      deepStrictEqual(
        h.replica.readOutline(r2Id).rows.map((r) => plainText(r.name)),
        [],
      );
      strictEqual(
        h.replica.readOutline(r1Id).rows.some((r) => plainText(r.name) === "R2"),
        true,
      );
    } finally {
      h.cleanup();
    }
  });

  test(`[${viewKind}] single-layer hybrid Normal text edits (Unicode x, ciw + ., vllold + ., o + ., fold za/zc/zo, #/@ popup Escape)`, () => {
    const h = createPaneHarness(viewKind, ["A\u{1f600}B", "one two three", "abcdefgh"]);
    try {
      // Unicode grapheme-safe `x`: deletes entire emoji without leaving broken surrogates.
      h.press("lx");
      strictEqual(h.rootTexts()[0], "AB");
      h.press("u");
      strictEqual(h.rootTexts()[0], "A\u{1f600}B");

      // `ciw` + type `"NEW"` + Esc + `w` + `.` replays cleanly across words with 1-step Undo.
      h.press("j");
      h.press("ciw");
      strictEqual(h.host.getMode(), "insert");
      h.typeInInsert("NEW");
      h.press([key("Escape")]);
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[1], "NEW two three");
      h.press("w.");
      strictEqual(h.rootTexts()[1], "NEW NEW three");

      // Unmatched `ci(` aborts cleanly without entering Insert or clobbering `.`.
      h.press("ci(");
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[1], "NEW NEW three");

      // Visual-char `vllold` on `"abcdefgh"` deletes `bc` (2 chars) and `.` deletes `de` (2 chars) -> `"afgh"`.
      h.press("j0vllold");
      strictEqual(h.rootTexts()[2], "adefgh");
      h.press(".");
      strictEqual(h.rootTexts()[2], "afgh");

      // Open row `o` + Insert + `#/@` popup Escape ladder (1st Esc dismisses popup staying Insert, 2nd Esc exits to Normal) + `.` replay.
      h.press("o");
      strictEqual(h.host.getMode(), "insert");
      h.typeInInsert("Added");
      h.setPopupOpen(true);
      h.press([key("Escape")]);
      strictEqual(h.isPopupOpen(), false);
      strictEqual(h.host.getMode(), "insert");
      // IME composing Escape is ignored untouched.
      strictEqual(h.press([key("Escape", { isComposing: true })]), false);
      strictEqual(h.host.getMode(), "insert");
      h.press([key("Escape")]);
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[3], "Added");
      h.press(".");
      deepStrictEqual(h.rootTexts().slice(3), ["Added", "Added"]);

      // `J` joins adjacent sibling rows with a space separator in 1 CRDT Undo step.
      h.press("4GJ");
      strictEqual(h.rootTexts()[3], "Added Added");
      h.press("u");
      deepStrictEqual(h.rootTexts().slice(3), ["Added", "Added"]);

      // `cc` clears row into Insert, replays with `.` on next row, and reverts in 1 Undo step.
      h.press("4Gcc");
      strictEqual(h.host.getMode(), "insert");
      h.typeInInsert("Changed");
      h.press([key("Escape")]);
      strictEqual(h.rootTexts()[3], "Changed");
      h.press("j.");
      strictEqual(h.rootTexts()[4], "Changed");
      h.press("u");
      strictEqual(h.rootTexts()[4], "Added");

      // Uppercase register append `"ayy` + `j` + `"Ayy` merges both rows and pastes both in 1 CRDT Undo step.
      h.press('gg"ayyj"AyyG"ap');
      deepStrictEqual(h.rootTexts().slice(-2), ["A\u{1f600}B", "NEW NEW three"]);
      h.press("u");
      strictEqual(h.rootTexts().at(-1), "Added");

      // Fold `>>` then `zc` / `zo` / `za` / `zM` / `zR` toggles expansion cleanly.
      h.press("2G>>");
      const firstRowKey = h.getModel().spine[0]!.pathKey;
      h.press("gg");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
      h.press("zc");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, false);
      h.press("zo");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
      h.press("zM");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, false);
      h.press("zR");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
    } finally {
      h.cleanup();
    }
  });
}

test("read-only Trash surface allows Vim navigation and yank while blocking all mutations, Insert, and undo/redo", () => {
  const h = createPaneHarness("outline", ["Trashed 1", "Trashed 2"], { isTrashRoot: true });
  try {
    h.press("j");
    strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Trashed 2");
    h.press("yy");
    strictEqual(h.host.controller.readRegister()?.kind, "items");
    h.press("dd");
    h.press("i");
    h.press("x");
    h.press("u");
    h.press([key("r", { ctrlKey: true })]);
    strictEqual(h.host.getMode(), "normal");
    deepStrictEqual(h.rootTexts(), ["Trashed 1", "Trashed 2"]);
  } finally {
    h.cleanup();
  }
});

test("Sidebar spatial Vim navigation (j/k/h/l/gg/G/za/zc/dd/u) and Ctrl+W cross-region focus switching", () => {
  const items = [
    { id: "today", expandable: false, expanded: false, parent: -1, deletable: false },
    { id: "ws-a", expandable: true, expanded: false, parent: -1, deletable: false },
    { id: "child-1", expandable: false, expanded: false, parent: 1, deletable: true },
    { id: "trash", expandable: false, expanded: false, parent: -1, deletable: false },
  ];
  let focusedIdx = 0;
  const deleted: string[] = [];
  let undoCount = 0;
  let activeRegion: "sidebar" | "main" = "sidebar";

  const scopeRegistry = new FocusScopeRegistry<SurfaceScopeData>();
  const sidebarVim = createSidebarVimSurface({
    readCurrent: () => {
      const cur = items[focusedIdx];
      return cur === undefined
        ? undefined
        : {
            index: focusedIdx,
            count: items.length,
            expandable: cur.expandable,
            expanded: cur.expanded,
            hasParent: cur.parent >= 0,
            canDelete: cur.deletable,
          };
    },
    focusIndex: (index) => {
      if (index < 0 || index >= items.length) {
        return false;
      }
      focusedIdx = index;
      return true;
    },
    focusParent: () => {
      const parent = items[focusedIdx]?.parent ?? -1;
      if (parent < 0) {
        return false;
      }
      focusedIdx = parent;
      return true;
    },
    setExpanded: (open) => {
      const cur = items[focusedIdx];
      if (cur === undefined || !cur.expandable || cur.expanded === open) {
        return false;
      }
      cur.expanded = open;
      return true;
    },
    deleteCurrent: () => {
      const cur = items[focusedIdx];
      if (cur === undefined || !cur.deletable) {
        return false;
      }
      deleted.push(cur.id);
      return true;
    },
    history: (action) => {
      if (action === "undo") {
        undoCount++;
        return true;
      }
      return false;
    },
  });

  scopeRegistry.register({
    id: "region:sidebar",
    data: {
      region: "sidebar",
      focus: () => {
        activeRegion = "sidebar";
        scopeRegistry.activate("region:sidebar");
        return true;
      },
      vimSurface: sidebarVim,
    },
  });
  scopeRegistry.register({
    id: "region:main",
    data: {
      region: "main",
      focus: () => {
        activeRegion = "main";
        scopeRegistry.activate("region:main");
        return true;
      },
    },
  });
  scopeRegistry.activate("region:sidebar");

  const host = new DesktopVimHost({
    enabled: true,
    onFocusRegion: (dir) => focusScopeRegionByDirection(scopeRegistry, dir),
  });

  const pressSidebar = (events: readonly KeyEventLike[]) => {
    for (const ev of events) {
      host.handleKeyDown(ev, { outer: sidebarVim });
    }
  };

  // Spatial navigation `j`, `l` expands ws-a, second `l` enters child-1, `dd` deletes child-1, `h` jumps back to parent, `za` collapses, `G`/`gg` jump ends, `u` runs undo.
  pressSidebar([key("j")]);
  strictEqual(focusedIdx, 1);
  pressSidebar([key("l")]);
  strictEqual(items[1]!.expanded, true);
  pressSidebar([key("l")]);
  strictEqual(focusedIdx, 2);
  pressSidebar([key("d"), key("d")]);
  deepStrictEqual(deleted, ["child-1"]);
  pressSidebar([key("h")]);
  strictEqual(focusedIdx, 1);
  pressSidebar([key("z"), key("a")]);
  strictEqual(items[1]!.expanded, false);
  pressSidebar([key("G")]);
  strictEqual(focusedIdx, 3);
  pressSidebar([key("g"), key("g")]);
  strictEqual(focusedIdx, 0);
  pressSidebar([key("u")]);
  strictEqual(undoCount, 1);

  // `Ctrl+W l` focuses Main pane and resets pending state; `Ctrl+W h` returns to Sidebar.
  pressSidebar([key("w", { ctrlKey: true }), key("l")]);
  strictEqual(activeRegion, "main");
  strictEqual(host.getMode(), "normal");
  host.handleKeyDown(key("w", { ctrlKey: true }), {});
  host.handleKeyDown(key("h"), {});
  strictEqual(activeRegion, "sidebar");
});
