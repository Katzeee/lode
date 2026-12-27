// Purpose: Verifies cross-view desktop Vim integration (Outline, Table, Sidebar, TextEditable, CRDT single-step Undo, Visual repeat, `#/@` popup Escape ladder, read-only guards, and Ctrl+W region focus) without DOM.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addTag,
  convertToSearch,
  convertToSupertag,
  create,
  createTuple,
  createWithText,
  cycleDoneState,
  editText,
  setSearchExpression,
  setViewFilters,
  setViewType,
  Workspace,
  type NodeAddress,
  type NodeId,
} from "@lode/core";
import { FocusScopeRegistry, type KeyEventLike } from "@cairn/input";
import { EditorState, TextSelection } from "prosemirror-state";
import { createTranslator } from "../i18n/index.ts";
import { focusScopeRegionByDirection, type SurfaceScopeData } from "./command-host-types.ts";
import { executeRegistryCommand, resolveCommandLineItems } from "./commands/registry.ts";
import { GLOBAL_COMMAND_TARGET, type CommandContext } from "./commands/types.ts";
import { draftFocusKey } from "./focus-controller.ts";
import { lineDocument } from "./line-document.ts";
import { EMPTY_SELECTION, toggleSelectedPath, type OutlineSelection } from "./outline-selection.ts";
import {
  buildPaneNavigationModel,
  nextSideSlotRowMemory,
  paneSlotSiteKey,
  type PaneAuxSite,
  type PaneNavigationModel,
  type PaneViewSlice,
} from "./pane-navigation.ts";
import { runPaneHorizontalNavigation, runPaneTabNavigation } from "./pane-navigation-actions.ts";
import { stepPaneSelection } from "./pane-selection-range.ts";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { buildTestOutlineTree, createTestEditorWorkspace } from "./test-editor-transport.ts";
import {
  readUiPreferences,
  resetUiPreferences,
  setVimCursorBlink,
  setVimMode,
  toggleVimCursorBlink,
  toggleVimMode,
} from "./ui-preferences.ts";
import type { ViewToolbarController } from "./view-toolbar-controller.ts";
import { DesktopVimHost } from "./vim-host.ts";
import { createPaneVimSurface } from "./vim-pane-ops.ts";
import { createSidebarVimSurface } from "./vim-sidebar-ops.ts";
import { stepProseMirrorWrappedVertical } from "./vim-prosemirror.ts";
import type { VimTextSurface, VimVerticalTarget } from "./vim-surface.ts";
import { extendPath, pathKeyOf, plainText, type TreeRow } from "./workspace-helpers.ts";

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
  const harness = createTestEditorWorkspace(replica);
  const { editor } = harness;

  const expanded = new Map<string, boolean>();
  const optimisticText = new Map<string, string>();
  let selection: OutlineSelection = EMPTY_SELECTION;
  let focusedPathKey: string | undefined;
  let caretAnchor = 0;
  let caretHead = 0;
  let popupOpen = false;

  const flush = async () => {
    await harness.flush();
    optimisticText.clear();
  };

  const getModel = () => {
    const built = buildTestOutlineTree(replica, root, {
      expanded,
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

  const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });

  const outer = createPaneVimSurface({
    replica: editor,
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
    rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
    history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
  });

  const textSurface: VimTextSurface = {
    get id() {
      return currentRow()?.pathKey ?? "pane-empty";
    },
    get writable() {
      const row = currentRow();
      return options.isTrashRoot !== true && (row?.line.canEditName ?? false);
    },
    read: () => {
      const row = currentRow();
      const text = row === undefined ? "" : (optimisticText.get(row.pathKey) ?? plainText(row.line.name));
      return {
        text,
        anchor: Math.min(caretAnchor, text.length),
        head: Math.min(caretHead, text.length),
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
      const cur = optimisticText.get(row.pathKey) ?? plainText(row.line.name);
      optimisticText.set(row.pathKey, cur.slice(0, from) + insertText + cur.slice(to));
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
        void editor.dispatch({ kind: "editLineText", line: row.line, delta });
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

  const press = async (seq: string | readonly KeyEventLike[]) => {
    const events = typeof seq === "string" ? [...seq].map((ch) => key(ch)) : seq;
    let lastHandled = false;
    for (const ev of events) {
      lastHandled = host.handleKeyDown(ev, { text: textSurface, outer });
      if (editor.hasPendingWrites()) {
        await flush();
      }
    }
    return lastHandled;
  };

  const typeInInsert = async (inserted: string) => {
    strictEqual(host.getMode(), "insert");
    const snap = textSurface.read();
    textSurface.replaceRange(snap.head, snap.head, inserted, snap.head + inserted.length);
    await flush();
  };

  const rootTexts = () => replica.readOutline(root).rows.map((row) => plainText(row.name));

  return {
    replica,
    editor,
    flush,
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
    cleanup: () => {
      harness.close();
      replica.close();
    },
  };
}

test("Vim mode defaults to off with zero key interception and toggles cleanly via Command Registry and UI preferences", () => {
  resetUiPreferences();
  strictEqual(readUiPreferences().vimMode, false);
  strictEqual(readUiPreferences().vimCursorBlink, true);

  const disabledHost = new DesktopVimHost({ enabled: false, onFocusRegion: () => false });
  for (const ch of ["j", "d", "i", "v", "Escape"]) {
    strictEqual(disabledHost.handleKeyDown(key(ch), {}), false);
  }
  strictEqual(disabledHost.blocksTextInput(), false);

  const harness = createTestEditorWorkspace("VimToggle");
  try {
    const ctx: CommandContext = {
      replica: harness.editor,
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
    strictEqual(
      beforeItems.some((item) => item.id === "view.toggleVimCursorBlink"),
      false,
    );
    strictEqual(executeRegistryCommand("view.toggleVimMode", ctx), true);
    strictEqual(readUiPreferences().vimMode, true);
    const afterItems = resolveCommandLineItems(ctx, "vim");
    strictEqual(
      afterItems.some((item) => item.id === "view.toggleVimMode" && item.label === "Disable Vim mode"),
      true,
    );
    strictEqual(
      afterItems.some((item) => item.id === "view.toggleVimCursorBlink" && item.label === "Disable Vim cursor blink"),
      true,
    );
    strictEqual(executeRegistryCommand("view.toggleVimCursorBlink", ctx), true);
    strictEqual(readUiPreferences().vimCursorBlink, false);
    const blinkOffItems = resolveCommandLineItems(ctx, "vim");
    strictEqual(
      blinkOffItems.some((item) => item.id === "view.toggleVimCursorBlink" && item.label === "Enable Vim cursor blink"),
      true,
    );
  } finally {
    harness.close();
  }

  toggleVimCursorBlink();
  setVimCursorBlink(false);
  strictEqual(readUiPreferences().vimCursorBlink, false);
  toggleVimMode();
  strictEqual(readUiPreferences().vimMode, false);
  setVimMode(true);
  strictEqual(readUiPreferences().vimMode, true);
  resetUiPreferences();
  strictEqual(readUiPreferences().vimCursorBlink, true);
});

for (const viewKind of ["outline", "table"] as const) {
  test(`[${viewKind}] row navigation, dd/p Trash restore, yy/p duplicate, dG vs d1G, and single-step CRDT Undo`, async () => {
    const h = createPaneHarness(viewKind, ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    try {
      // Navigate `2j` -> Gamma, `gg` -> Alpha, `G` -> Epsilon, `2G` -> Beta.
      await h.press("2j");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Gamma");
      await h.press("gg");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Alpha");
      await h.press("G");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Epsilon");
      await h.press("2G");
      strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Beta");

      // `dd` deletes Beta (moves to Trash), `j` moves to Delta, `p` restores Beta below Delta in 1 CRDT Undo step.
      await h.press("dd");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Epsilon"]);
      await h.press("j");
      await h.press("p");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Beta", "Epsilon"]);
      // Single-step Undo reverts paste, second Undo reverts delete.
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Gamma", "Delta", "Epsilon"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);

      // `yy` + `p` duplicates line in same parent; single Undo reverts it.
      await h.press("gg");
      await h.press("yy");
      await h.press("p");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);

      // `dG` from row 3 deletes rows 3..5; Undo restores; `d1G` from row 3 deletes rows 1..3.
      await h.press("3G");
      await h.press("dG");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      await h.press("3G");
      await h.press("d1G");
      deepStrictEqual(h.rootTexts(), ["Delta", "Epsilon"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    } finally {
      h.cleanup();
    }
  });

  test(`[${viewKind}] Visual-Line selection, anchor swap o, Vjjd + 5. (:help visual-repeat), Vjj2> single-step Undo, and Vjj"a2P`, async () => {
    const h = createPaneHarness(viewKind, ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);
    try {
      // `Vjj` selects 3 rows; `d` deletes all 3 in one CRDT Undo step; `5.` STILL deletes 3 rows (ignores count per :help visual-repeat).
      await h.press("Vjj");
      const visualSel = h.getSelection().selection;
      strictEqual(visualSel.kind, "items");
      strictEqual(visualSel.keys.size, 3);
      await h.press("d");
      deepStrictEqual(h.rootTexts(), ["R4", "R5", "R6", "R7", "R8", "R9"]);
      await h.press("5.");
      deepStrictEqual(h.rootTexts(), ["R7", "R8", "R9"]);
      // Single Undo restores R4..R6, second Undo restores R1..R3.
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["R4", "R5", "R6", "R7", "R8", "R9"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // Anchor swap `o` inside Visual-Line: `Vjj` (R1..R3), `o` (anchor=R3, focus=R1), `j` (R2..R3 = 2 rows).
      await h.press("gg");
      await h.press("Vjjojd");
      deepStrictEqual(h.rootTexts(), ["R1", "R4", "R5", "R6", "R7", "R8", "R9"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // `Vjj"a2P`: yank R1 into register `a`, select R2..R4 (3 rows), replace with 2 copies in ONE Undo step.
      await h.press('gg"ayy');
      await h.press('jVjj"a2P');
      deepStrictEqual(h.rootTexts(), ["R1", "R1", "R1", "R5", "R6", "R7", "R8", "R9"]);
      await h.press("u");
      deepStrictEqual(h.rootTexts(), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"]);

      // `>>` / `<<` and `Vjj2>`: indent 2 levels in ONE atomic CRDT Undo step!
      await h.press("2G");
      await h.press(">>");
      // R2 is now nested under R1 -> root rows no longer list R2.
      strictEqual(h.rootTexts().includes("R2"), false);
      await h.press("u");
      strictEqual(h.rootTexts().includes("R2"), true);

      // Build nested structure R1 > R2 > R3 via `3G` then `V2>` (indent R3 twice into R1 -> R2 -> R3? First indent R2 under R1, then R3 twice under R2!).
      await h.press("2G>>");
      await h.press("3GV2>");
      const r1Id = h.createdIds[0]!;
      const r2Id = h.createdIds[1]!;
      deepStrictEqual(
        h.replica.readOutline(r2Id).rows.map((r) => plainText(r.name)),
        ["R3"],
      );
      // Single Undo reverts BOTH levels of `V2>` in one step!
      await h.press("u");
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

  test(`[${viewKind}] single-layer hybrid Normal text edits (Unicode x, ciw + ., vllold + ., o + ., fold za/zc/zo, #/@ popup Escape)`, async () => {
    const h = createPaneHarness(viewKind, ["A\u{1f600}B", "one two three", "abcdefgh"]);
    try {
      // Unicode grapheme-safe `x`: deletes entire emoji without leaving broken surrogates.
      await h.press("lx");
      strictEqual(h.rootTexts()[0], "AB");
      await h.press("u");
      strictEqual(h.rootTexts()[0], "A\u{1f600}B");

      // `ciw` + type `"NEW"` + Esc + `w` + `.` replays cleanly across words with 1-step Undo.
      await h.press("j");
      await h.press("ciw");
      strictEqual(h.host.getMode(), "insert");
      await h.typeInInsert("NEW");
      await h.press([key("Escape")]);
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[1], "NEW two three");
      await h.press("w.");
      strictEqual(h.rootTexts()[1], "NEW NEW three");

      // Unmatched `ci(` aborts cleanly without entering Insert or clobbering `.`.
      await h.press("ci(");
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[1], "NEW NEW three");

      // Visual-char `vllold` on `"abcdefgh"` deletes `bc` (2 chars) and `.` deletes `de` (2 chars) -> `"afgh"`.
      await h.press("j0vllold");
      strictEqual(h.rootTexts()[2], "adefgh");
      await h.press(".");
      strictEqual(h.rootTexts()[2], "afgh");

      // Open row `o` + Insert + `#/@` popup Escape ladder (1st Esc dismisses popup staying Insert, 2nd Esc exits to Normal) + `.` replay.
      await h.press("o");
      strictEqual(h.host.getMode(), "insert");
      await h.typeInInsert("Added");
      h.setPopupOpen(true);
      await h.press([key("Escape")]);
      strictEqual(h.isPopupOpen(), false);
      strictEqual(h.host.getMode(), "insert");
      // IME composing Escape is ignored untouched.
      strictEqual(await h.press([key("Escape", { isComposing: true })]), false);
      strictEqual(h.host.getMode(), "insert");
      await h.press([key("Escape")]);
      strictEqual(h.host.getMode(), "normal");
      strictEqual(h.rootTexts()[3], "Added");
      await h.press(".");
      deepStrictEqual(h.rootTexts().slice(3), ["Added", "Added"]);

      // `J` joins adjacent sibling rows with a space separator in 1 CRDT Undo step.
      await h.press("4GJ");
      strictEqual(h.rootTexts()[3], "Added Added");
      await h.press("u");
      deepStrictEqual(h.rootTexts().slice(3), ["Added", "Added"]);

      // `cc` clears row into Insert, replays with `.` on next row, and reverts in 1 Undo step.
      await h.press("4Gcc");
      strictEqual(h.host.getMode(), "insert");
      await h.typeInInsert("Changed");
      await h.press([key("Escape")]);
      strictEqual(h.rootTexts()[3], "Changed");
      await h.press("j.");
      strictEqual(h.rootTexts()[4], "Changed");
      await h.press("u");
      strictEqual(h.rootTexts()[4], "Added");

      // Uppercase register append `"ayy` + `j` + `"Ayy` merges both rows and pastes both in 1 CRDT Undo step.
      await h.press('gg"ayyj"AyyG"ap');
      deepStrictEqual(h.rootTexts().slice(-2), ["A\u{1f600}B", "NEW NEW three"]);
      await h.press("u");
      strictEqual(h.rootTexts().at(-1), "Added");

      // Fold `>>` then `zc` / `zo` / `za` / `zM` / `zR` toggles expansion cleanly.
      await h.press("2G>>");
      const firstRowKey = h.getModel().spine[0]!.pathKey;
      await h.press("gg");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
      await h.press("zc");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, false);
      await h.press("zo");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
      await h.press("zM");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, false);
      await h.press("zR");
      strictEqual(h.getModel().byPathKey.get(firstRowKey)!.row.expanded, true);
    } finally {
      h.cleanup();
    }
  });
}

test("read-only Trash surface allows Vim navigation and yank while blocking all mutations, Insert, and undo/redo", async () => {
  const h = createPaneHarness("outline", ["Trashed 1", "Trashed 2"], { isTrashRoot: true });
  try {
    await h.press("j");
    strictEqual(plainText(h.getModel().byPathKey.get(h.getFocusedPathKey()!)!.row.line.name), "Trashed 2");
    await h.press("yy");
    strictEqual(h.host.controller.readRegister()?.kind, "items");
    await h.press("dd");
    await h.press("i");
    await h.press("x");
    await h.press("u");
    await h.press([key("r", { ctrlKey: true })]);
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
  const activated: string[] = [];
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
    activateCurrent: () => {
      const cur = items[focusedIdx];
      if (cur === undefined) {
        return false;
      }
      activated.push(cur.id);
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

  // `Enter` activates the focused Sidebar item; `Space` stays a clean Vim no-op (reserving Space for leader).
  pressSidebar([key(" "), key("Enter")]);
  deepStrictEqual(activated, ["today"]);

  // `Ctrl+W l` focuses Main pane and resets pending state; `Ctrl+W h` returns to Sidebar.
  pressSidebar([key("w", { ctrlKey: true }), key("l")]);
  strictEqual(activeRegion, "main");
  strictEqual(host.getMode(), "normal");
  host.handleKeyDown(key("w", { ctrlKey: true }), {});
  host.handleKeyDown(key("h"), {});
  strictEqual(activeRegion, "sidebar");
});

test("real Table cell column and horizontal tuple value slices keep Vjd, post-delete focus, and `.` repeat inside the value track", async () => {
  const replica = Workspace.create(2n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    let fieldId: NodeId | undefined;
    const rowNodes: NodeAddress[] = [];
    for (const [name, handler] of [
      ["T1", "Ann"],
      ["T2", "Bob"],
      ["T3", "Chris"],
      ["T4", "Diana"],
      ["T5", "Eli"],
    ] as const) {
      const parent = replica.execute(createWithText, home, [{ insert: name }])!;
      rowNodes.push(parent);
      const tuple = replica.execute(
        createTuple,
        parent,
        fieldId === undefined ? { name: "Handler" } : { id: fieldId },
        handler,
      )!;
      fieldId = replica.readOutline(parent).rows.find((row) => row.node === tuple)!.definition as NodeId;
    }
    replica.execute(setViewType, home, "table");
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;

    const expanded = new Map<string, boolean>();
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedPathKey: string | undefined;

    const getModel = () => {
      const rootBuilt = buildTestOutlineTree(replica, home, { expanded, rootPath: [String(home)] });
      const slices: PaneViewSlice[] = [
        { viewId: "table:root", slot: "root", inTable: true, visible: rootBuilt.visible, order: 0 },
      ];
      let order = 1;
      for (const hostRow of rootBuilt.visible) {
        const cellTuple = replica.readTableCellTuple(hostRow.line.node, fieldId!);
        if (cellTuple === undefined) {
          continue;
        }
        const tuplePath = extendPath(
          extendPath(hostRow.path, `cell:${fieldId!}`),
          replica.readStableId(cellTuple.tuple),
        );
        const cellBuilt = buildTestOutlineTree(replica, cellTuple.tuple, { expanded, rootPath: tuplePath });
        slices.push({
          viewId: `cell:${hostRow.pathKey}:${fieldId!}`,
          hostRowPathKey: hostRow.pathKey,
          slot: `cell:${fieldId!}`,
          inTable: true,
          visible: cellBuilt.visible,
          order: order++,
        });
      }
      return buildPaneNavigationModel(slices);
    };

    const readHandlers = () =>
      rowNodes.map((node) => {
        const cellTuple = replica.readTableCellTuple(node, fieldId!);
        return cellTuple === undefined
          ? []
          : replica.readOutline(cellTuple.tuple).rows.map((row) => plainText(row.name));
      });
    const readHostNames = () => replica.readOutline(home).rows.map((row) => plainText(row.name));

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });

    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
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
      directFocus: (_node, _offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedPathKey = pathKey;
        }
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedPathKey = pathKey;
        return true;
      },
      focusPath: (pathKey) => {
        focusedPathKey = pathKey;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const sendKeys = async (keys: readonly string[]) => {
      for (const k of keys) {
        host.handleKeyDown(key(k), { outer });
        if (editor.hasPendingWrites()) {
          await flush();
        }
      }
    };

    const chrisEntry = getModel().all.find((entry) => plainText(entry.row.line.name) === "Chris")!;
    const annEntry = getModel().all.find((entry) => plainText(entry.row.line.name) === "Ann")!;

    // Single PaneTrack parity: `gg` === `1G` === Ann, `V1G` === `Vgg`, and `V1Gd` === `d1G` (never deletes T1).
    focusedPathKey = chrisEntry.pathKey;
    await sendKeys(["g", "g"]);
    const afterGg = focusedPathKey;
    strictEqual(plainText(getModel().byPathKey.get(afterGg)!.row.line.name), "Ann");

    focusedPathKey = chrisEntry.pathKey;
    await sendKeys(["1", "G"]);
    strictEqual(focusedPathKey, afterGg);

    focusedPathKey = chrisEntry.pathKey;
    await sendKeys(["d", "1", "G"]);
    const afterD1G = readHandlers();
    deepStrictEqual(readHostNames(), ["T1", "T2", "T3", "T4", "T5"]);
    deepStrictEqual(afterD1G, [[""], [""], [""], ["Diana"], ["Eli"]]);
    await sendKeys(["u"]);

    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Chris")!.pathKey;
    await sendKeys(["V", "g", "g"]);
    const vggKeys = selection.selection.kind === "items" ? [...selection.selection.keys] : [];
    await sendKeys(["Escape"]);

    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Chris")!.pathKey;
    await sendKeys(["V", "1", "G"]);
    const v1gKeys = selection.selection.kind === "items" ? [...selection.selection.keys] : [];
    deepStrictEqual(v1gKeys, vggKeys);
    await sendKeys(["d"]);
    deepStrictEqual(readHostNames(), ["T1", "T2", "T3", "T4", "T5"]);
    deepStrictEqual(readHandlers(), afterD1G);
    await sendKeys(["u"]);

    // `Vjd` clears Ann and Bob (leaving empty field input slots), keeps T1..T5 intact, and lands focus on Chris in the same column!
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Ann")!.pathKey;
    await sendKeys(["V", "j", "d"]);
    deepStrictEqual(readHostNames(), ["T1", "T2", "T3", "T4", "T5"]);
    deepStrictEqual(readHandlers(), [[""], [""], ["Chris"], ["Diana"], ["Eli"]]);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey)!.row.line.name), "Chris");

    // `.` on Chris clears Chris and Diana while keeping T3/T4 intact, and lands focus on Eli!
    await sendKeys(["."]);
    deepStrictEqual(readHostNames(), ["T1", "T2", "T3", "T4", "T5"]);
    deepStrictEqual(readHandlers(), [[""], [""], [""], [""], ["Eli"]]);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey)!.row.line.name), "Eli");

    // `dd` on the last remaining value Eli keeps T5 and preserves focus on a valid cell/row (never undefined).
    await sendKeys(["d", "d"]);
    deepStrictEqual(readHostNames(), ["T1", "T2", "T3", "T4", "T5"]);
    strictEqual(getModel().byPathKey.has(focusedPathKey), true);
    await sendKeys(["u"]);

    // One `u` restores only Chris and Diana.
    await sendKeys(["u"]);
    deepStrictEqual(readHandlers(), [[""], [""], ["Chris"], ["Diana"], ["Eli"]]);
    strictEqual(annEntry.pathKey.length > 0, true);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("horizontal tuple value slice keeps Vd, `.` repeat, Vjjk contraction, and anchor-swap o on the value track without deleting field tuples", async () => {
  const replica = Workspace.create(3n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const ownerTuple = replica.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const roleTuple = replica.execute(createTuple, home, { name: "Role" }, "Manager")!;
    const parentNote = replica.execute(createWithText, home, [{ insert: "ParentNote" }])!;
    replica.execute(createWithText, parentNote, [{ insert: "ChildNote" }]);
    replica.execute(createWithText, home, [{ insert: "LastNote" }]);
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;
    const expanded = new Map<string, boolean>();
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedPathKey: string | undefined;

    const getModel = () => {
      const rootBuilt = buildTestOutlineTree(replica, home, { expanded, rootPath: [String(home)] });
      const slices: PaneViewSlice[] = [
        { viewId: "outline:root", slot: "root", inTable: false, visible: rootBuilt.visible, order: 0 },
      ];
      let order = 1;
      for (const row of rootBuilt.visible) {
        if (!row.isHorizontalTuple) {
          continue;
        }
        const valBuilt = buildTestOutlineTree(replica, row.line.node, { expanded, rootPath: row.path });
        slices.push({
          viewId: `value:${row.pathKey}`,
          hostRowPathKey: row.pathKey,
          slot: "value",
          inTable: false,
          visible: valBuilt.visible,
          order: order++,
        });
      }
      return buildPaneNavigationModel(slices);
    };

    const selectedNames = () => {
      if (selection.selection.kind !== "items") {
        return [];
      }
      const model = getModel();
      return [...selection.selection.keys].map((pathKey) => plainText(model.byPathKey.get(pathKey)!.row.line.name));
    };
    const rootNames = () => replica.readOutline(home).rows.map((row) => plainText(row.name));
    const tupleValues = (tuple: NodeAddress) => replica.readOutline(tuple).rows.map((row) => plainText(row.name));

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });

    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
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
      directFocus: (_node, _offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedPathKey = pathKey;
        }
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedPathKey = pathKey;
        return true;
      },
      focusPath: (pathKey) => {
        focusedPathKey = pathKey;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const pressOuter = async (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { outer });
        if (editor.hasPendingWrites()) {
          await flush();
        }
      }
    };

    // 1. `Vj` vs `Vjjk`: expanding into ParentNote and contracting back stays on Alice's value track (`Alice|Manager`, never `Role`).
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Alice")!.pathKey;
    await pressOuter("Vj");
    const vjPaths = selection.selection.kind === "items" ? [...selection.selection.keys] : [];
    deepStrictEqual(selectedNames(), ["Alice", "Manager"]);
    await pressOuter("jk");
    const vjjkPaths = selection.selection.kind === "items" ? [...selection.selection.keys] : [];
    deepStrictEqual(vjjkPaths, vjPaths);
    deepStrictEqual(selectedNames(), ["Alice", "Manager"]);

    // `Vjjkd` clears only the two values, keeps both Owner/Role field rows and ParentNote, and matches `Vjd` identically.
    await pressOuter("d");
    deepStrictEqual(rootNames(), ["Owner", "Role", "ParentNote", "LastNote"]);
    deepStrictEqual(tupleValues(ownerTuple), [""]);
    deepStrictEqual(tupleValues(roleTuple), [""]);
    const afterVjjkdValues = [tupleValues(ownerTuple), tupleValues(roleTuple), rootNames()];
    await pressOuter("u");
    deepStrictEqual(tupleValues(ownerTuple), ["Alice"]);
    deepStrictEqual(tupleValues(roleTuple), ["Manager"]);

    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Alice")!.pathKey;
    await pressOuter("Vjd");
    deepStrictEqual([tupleValues(ownerTuple), tupleValues(roleTuple), rootNames()], afterVjjkdValues);
    await pressOuter("u");

    // 2. Anchor swap `o` after `Vjj` (`Alice|Manager|ParentNote`) still shrinks along the value track (`Manager|ParentNote`).
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Alice")!.pathKey;
    await pressOuter("Vjjoj");
    deepStrictEqual(selectedNames(), ["Manager", "ParentNote"]);
    host.handleKeyDown(key("Escape"), { outer });

    // 3. `Vd` on Alice followed by `.` on Manager clears both values without deleting either field tuple.
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Alice")!.pathKey;
    await pressOuter("Vd");
    deepStrictEqual(tupleValues(ownerTuple), [""]);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey)!.row.line.name), "Manager");

    await pressOuter(".");
    deepStrictEqual(tupleValues(roleTuple), [""]);
    deepStrictEqual(rootNames(), ["Owner", "Role", "ParentNote", "LastNote"]);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("characterwise text `.` repeat never deletes a Sidebar node, Trash container dominates writable text, cc+keystrokes undoes in 1 step, 2J joins 2 total lines, and vj never activates row selection", async () => {
  const h = createPaneHarness("outline", ["Charlie", "Delta", "Echo", "Foxtrot", "Golf"]);
  try {
    // 1. Characterwise `0vld` in Outline, then `.` in Sidebar (no text surface) must return applied: false without deleting Echo.
    await h.press("0vld");
    strictEqual(h.rootTexts()[0], "arlie");
    const sidebarDeleted: string[] = [];
    const sidebar = createSidebarVimSurface({
      readCurrent: () => ({
        index: 0,
        count: 1,
        expandable: false,
        expanded: false,
        hasParent: false,
        canDelete: true,
      }),
      focusIndex: () => true,
      focusParent: () => false,
      setExpanded: () => false,
      deleteCurrent: () => {
        sidebarDeleted.push("Echo");
        return true;
      },
      history: () => false,
    });
    h.host.onRegionChange();
    h.host.handleKeyDown(key("."), { outer: sidebar });
    deepStrictEqual(sidebarDeleted, []);

    // 2. Vim 9.1 `2J` joins 2 total lines (Echo + Foxtrot), leaving Golf intact; `3J` joins all 3!
    h.host.onRegionChange();
    await h.press("3G02J");
    strictEqual(h.rootTexts()[2], "Echo Foxtrot");
    strictEqual(h.rootTexts()[3], "Golf");
    await h.press("u");
    deepStrictEqual(h.rootTexts().slice(2), ["Echo", "Foxtrot", "Golf"]);
    await h.press("3J");
    strictEqual(h.rootTexts()[2], "Echo Foxtrot Golf");
    await h.press("u");

    // 3. `cc` + sequential per-keystroke commits (`N`, `E`, `W`) + `Esc` + single `u` restores `Delta` whole, and `Ctrl+R` restores `NEW`.
    await h.press("2G0cc");
    strictEqual(h.host.getMode(), "insert");
    for (const ch of ["N", "E", "W"]) {
      await h.typeInInsert(ch);
    }
    await h.press([key("Escape")]);
    strictEqual(h.rootTexts()[1], "NEW");
    await h.press("u");
    strictEqual(h.rootTexts()[1], "Delta");
    await h.press([key("r", { ctrlKey: true })]);
    strictEqual(h.rootTexts()[1], "NEW");

    // 4. Lowercase `vj` stays in characterwise Visual without activating row selection, so `d` deletes 1 char and leaves zero row highlight.
    await h.press("1G0vj");
    strictEqual(h.host.getMode(), "visual");
    strictEqual(h.getSelection().selection.kind, "none");
    await h.press("d");
    strictEqual(h.rootTexts()[0], "rlie");
    strictEqual(h.getSelection().selection.kind, "none");

    // 5. Read-only outer container dominates even if a text surface claims `writable: true`.
    let textMutated = false;
    const leakyText: VimTextSurface = {
      id: "trash-note",
      writable: true,
      read: () => ({ text: "TrashNote", anchor: 0, head: 0 }),
      setSelection: () => undefined,
      replaceRange: () => {
        textMutated = true;
        return true;
      },
    };
    const readOnlyOuter = createSidebarVimSurface({
      readCurrent: () => undefined,
      focusIndex: () => false,
      focusParent: () => false,
      setExpanded: () => false,
      deleteCurrent: () => false,
      history: () => false,
    });
    const trashOuter = { ...readOnlyOuter, readOnly: true };
    h.host.onRegionChange();
    h.host.handleKeyDown(key("x"), { text: leakyText, outer: trashOuter });
    h.host.handleKeyDown(key("i"), { text: leakyText, outer: trashOuter });
    strictEqual(textMutated, false);
    strictEqual(h.host.getMode(), "normal");
  } finally {
    h.cleanup();
  }
});

test("mode-transition gate and editor-bound InsertSession invariants (Vjv -> Esc -> dd, vG, cross-editor Insert click + Esc + dot, and cross-editor Insert undo grouping)", async () => {
  const h = createPaneHarness("outline", ["Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet"]);
  try {
    const clickRow = async (name: string) => {
      const targetEntry = h.getModel().all.find((entry) => plainText(entry.row.line.name) === name)!;
      const prevId = h.getFocusedPathKey()!;
      h.host.onPointerFocus(targetEntry.pathKey, h.outer);
      h.host.onEditorBlur(prevId);
      h.outer.moveSpatial("first", 1, false);
      // Focus the clicked row directly without going through Vim navigation.
      const idx = h.getModel().spine.findIndex((entry) => entry.pathKey === targetEntry.pathKey);
      h.outer.gotoLine(idx + 1, false);
      h.host.onEditorFocus(h.textSurface, h.outer);
      if (h.editor.hasPendingWrites()) {
        await h.flush();
      }
    };

    // 1. `cc` + `NEW` on Delta -> click Echo -> `Esc` without editing -> `.` on Foxtrot replays `NEW`, never `Echo`.
    await h.press("2G0cc");
    for (const ch of ["N", "E", "W"]) {
      await h.typeInInsert(ch);
    }
    await clickRow("Echo");
    await h.press([key("Escape")]);
    strictEqual(h.host.getMode(), "normal");
    await h.press("4G0.");
    strictEqual(h.rootTexts().filter((text) => text === "Echo").length, 1);
    strictEqual(h.rootTexts()[3], "NEW");
    await h.press("u");
    strictEqual(h.rootTexts()[3], "Foxtrot");

    // 2. `vG` and `v1G` never activate outer row selection alongside characterwise Visual.
    await h.press("6G0vG");
    strictEqual(h.host.getMode(), "visual");
    strictEqual(h.getSelection().selection.kind, "none");
    await h.press("1G");
    strictEqual(h.getSelection().selection.kind, "none");
    await h.press([key("Escape")]);

    // 3. `Vjv` on India immediately clears Visual-Line selection; `Esc` leaves zero selection; `dd` deletes India (not Juliet).
    await h.press("7G0Vjv");
    strictEqual(h.host.getMode(), "visual");
    strictEqual(h.getSelection().selection.kind, "none");
    await h.press([key("Escape")]);
    strictEqual(h.host.getMode(), "normal");
    strictEqual(h.getSelection().selection.kind, "none");
    await h.press("dd");
    strictEqual(h.rootTexts().includes("India"), false);
    strictEqual(h.rootTexts().includes("Juliet"), true);
    await h.press("u");

    // 4. `0iZ` on Charlie -> click Golf -> type `X`, `Y`, `Z` -> `Esc` -> single `u` reverts only Golf, keeping `ZCharlie`.
    await h.press("1G0i");
    await h.typeInInsert("Z");
    await clickRow("Golf");
    h.textSurface.setSelection(4, 4);
    for (const ch of ["X", "Y", "Z"]) {
      await h.typeInInsert(ch);
    }
    await h.press([key("Escape")]);
    strictEqual(h.rootTexts()[0], "ZCharlie");
    strictEqual(h.rootTexts()[4], "GolfXYZ");
    await h.press("u");
    strictEqual(h.rootTexts()[4], "Golf");
    strictEqual(h.rootTexts()[0], "ZCharlie");
    await h.press("u");
    strictEqual(h.rootTexts()[0], "Charlie");
  } finally {
    h.cleanup();
  }
});

test("Normal commands and `.` replay ignore native Shift+Arrow row selections and always act on the real caret row", async () => {
  const replica = Workspace.create(4n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    for (const name of ["Charlie", "Delta", "Echo", "Foxtrot", "Hotel"]) {
      replica.execute(createWithText, home, [{ insert: name }]);
    }
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;
    const expanded = new Map<string, boolean>();
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedPathKey: string | undefined;

    const getModel = () => {
      const built = buildTestOutlineTree(replica, home, { expanded, rootPath: [String(home)] });
      return buildPaneNavigationModel([
        { viewId: "outline:root", slot: "root", inTable: false, visible: built.visible, order: 0 },
      ]);
    };
    focusedPathKey = getModel().spine[0]!.pathKey;

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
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
      directFocus: (_node, _offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedPathKey = pathKey;
        }
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedPathKey = pathKey;
        return true;
      },
      focusPath: (pathKey) => {
        focusedPathKey = pathKey;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });
    const press = async (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { outer });
        if (editor.hasPendingWrites()) {
          await flush();
        }
      }
    };
    const rootNames = () => replica.readOutline(home).rows.map((row) => plainText(row.name));
    const shiftDownTwice = () => {
      selection = stepPaneSelection(selection, getModel(), focusedPathKey!, "down");
      selection = stepPaneSelection(selection, getModel(), focusedPathKey!, "down");
      strictEqual(selection.selection.kind, "items");
      strictEqual(selection.selection.keys.size, 2);
      strictEqual(host.getMode(), "normal");
    };

    // 1. Native Shift+Down x2 on Charlie selects [Charlie, Delta] in Normal mode; `dd` deletes Charlie (real caret), keeping Delta.
    shiftDownTwice();
    await press("dd");
    deepStrictEqual(rootNames(), ["Delta", "Echo", "Foxtrot", "Hotel"]);
    strictEqual(selection.selection.kind, "none");
    await press("u");
    deepStrictEqual(rootNames(), ["Charlie", "Delta", "Echo", "Foxtrot", "Hotel"]);

    // 2. Record 1-line `Vd` on Hotel, return to Charlie, native Shift+Down x2, press `.`: deletes ONLY Charlie (1-line span), keeping Delta.
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Hotel")!.pathKey;
    await press("Vd");
    deepStrictEqual(rootNames(), ["Charlie", "Delta", "Echo", "Foxtrot"]);
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Charlie")!.pathKey;
    shiftDownTwice();
    await press(".");
    deepStrictEqual(rootNames(), ["Delta", "Echo", "Foxtrot"]);
    strictEqual(selection.selection.kind, "none");
    await press("u");

    // 3. Native Shift+Down x2 on Charlie followed by `V` starts Visual-Line on Charlie (not Delta); `J` joins Charlie+Delta and clears selection.
    focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === "Charlie")!.pathKey;
    shiftDownTwice();
    await press("V");
    const getSelection = (): OutlineSelection => selection;
    const afterVisual = getSelection().selection;
    strictEqual(afterVisual.kind, "items");
    deepStrictEqual(
      [...afterVisual.keys].map((k) => plainText(getModel().byPathKey.get(k)!.row.line.name)),
      ["Charlie"],
    );
    host.handleKeyDown(key("Escape"), { outer });
    shiftDownTwice();
    await press("J");
    deepStrictEqual(rootNames(), ["Charlie Delta", "Echo", "Foxtrot"]);
    strictEqual(selection.selection.kind, "none");
  } finally {
    harness?.close();
    replica.close();
  }
});

test("Undo recovers local focus when the focused row vanishes, and missing/stale carets refuse destructive writes without defaulting to row 1", async () => {
  const replica = Workspace.create(5n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const initial = ["A\u{1f600}B", "Delta", "Echo", "Hotel", "India", "Juliet"];
    for (const name of initial) {
      replica.execute(createWithText, home, [{ insert: name }]);
    }
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;
    const expanded = new Map<string, boolean>();
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedPathKey: string | undefined;

    const getModel = () => {
      const built = buildTestOutlineTree(replica, home, { expanded, rootPath: [String(home)] });
      return buildPaneNavigationModel([
        { viewId: "outline:root", slot: "root", inTable: false, visible: built.visible, order: 0 },
      ]);
    };
    const rootNames = () => replica.readOutline(home).rows.map((row) => plainText(row.name));
    const focusName = (name: string) => {
      focusedPathKey = getModel().all.find((entry) => plainText(entry.row.line.name) === name)!.pathKey;
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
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
      directFocus: (_node, _offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedPathKey = pathKey;
        }
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedPathKey = pathKey;
        return true;
      },
      focusPath: (pathKey) => {
        focusedPathKey = pathKey;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });
    const press = async (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { outer });
        if (editor.hasPendingWrites()) {
          await flush();
        }
      }
    };

    // 1. `yyp` on Hotel then `u` recovers focus to Hotel (never stale / never row 1); subsequent `dd` deletes Hotel, keeping A😀B.
    focusName("Hotel");
    await press("yyp");
    strictEqual(rootNames().filter((n) => n === "Hotel").length, 2);
    await press("u");
    deepStrictEqual(rootNames(), initial);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey!)!.row.line.name), "Hotel");
    await press("dd");
    strictEqual(rootNames()[0], initial[0]);
    strictEqual(rootNames().includes("Hotel"), false);
    await press("u");

    // 2. `o` on Delta then `u` recovers focus to Delta; subsequent `dd` deletes Delta, keeping A😀B.
    focusName("Delta");
    await press("o");
    host.handleKeyDown(key("Escape"), { outer });
    if (editor.hasPendingWrites()) {
      await flush();
    }
    await press("u");
    deepStrictEqual(rootNames(), initial);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey!)!.row.line.name), "Delta");
    await press("dd");
    strictEqual(rootNames()[0], initial[0]);
    strictEqual(rootNames().includes("Delta"), false);
    await press("u");

    // 3. `V"aP` replacing India with Hotel then `u` recovers focus to restored India; subsequent `dd` deletes India, keeping A😀B.
    focusName("Hotel");
    await press('"ayy');
    focusName("India");
    await press('V"aP');
    strictEqual(rootNames().includes("India"), false);
    await press("u");
    deepStrictEqual(rootNames(), initial);
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey!)!.row.line.name), "India");
    await press("dd");
    strictEqual(rootNames()[0], initial[0]);
    strictEqual(rootNames().includes("India"), false);
    await press("u");

    // 4. With no live caret (`undefined` or stale/vanished pathKey), target-dependent commands refuse to write and preserve registers/history.
    const savedReg = host.controller.readRegister();
    const savedLastChange = host.getState().lastChange;
    for (const missingKey of [undefined, `${String(home)}/vanished-node-key`]) {
      focusedPathKey = missingKey;
      for (const cmd of ["dd", "yy", "cc", ">>", ".", "o", "J", "p", "V", "za"]) {
        await press(cmd);
        host.handleKeyDown(key("Escape"), { outer });
      }
      deepStrictEqual(rootNames(), initial);
      deepStrictEqual(host.controller.readRegister(), savedReg);
      deepStrictEqual(host.getState().lastChange, savedLastChange);
      strictEqual(host.getMode(), "normal");
    }

    // 5. Non-extending navigation (`j` / `G` / `2G`) from an unfocused Pane still enters onto a visible row and restores a live caret.
    focusedPathKey = undefined;
    await press("j");
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey!)!.row.line.name), initial[0]);
    focusedPathKey = undefined;
    await press("G");
    strictEqual(plainText(getModel().byPathKey.get(focusedPathKey!)!.row.line.name), initial.at(-1));
  } finally {
    harness?.close();
    replica.close();
  }
});

test("rejected Visual entry and VisualLineSession ownership block native-selection hijacking across Pane, Table, Horizontal Field, and Sidebar", async () => {
  const replica = Workspace.create(6n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const initial = ["A\u{1f600}B", "Delta", "Golf", "Hotel", "India"];
    for (const name of initial) {
      replica.execute(createWithText, home, [{ insert: name }]);
    }
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;
    const expanded = new Map<string, boolean>();
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedPathKey: string | undefined;

    const getModel = () => {
      const built = buildTestOutlineTree(replica, home, { expanded, rootPath: [String(home)] });
      return buildPaneNavigationModel([
        { viewId: "outline:root", slot: "root", inTable: false, visible: built.visible, order: 0 },
      ]);
    };
    const rootNames = () => replica.readOutline(home).rows.map((row) => plainText(row.name));
    const pathOf = (name: string) => getModel().all.find((entry) => plainText(entry.row.line.name) === name)!.pathKey;

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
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
      directFocus: (_node, _offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedPathKey = pathKey;
        }
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedPathKey = pathKey;
        return true;
      },
      focusPath: (pathKey) => {
        focusedPathKey = pathKey;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });
    const press = async (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { outer });
        if (editor.hasPendingWrites()) {
          await flush();
        }
      }
    };

    // Seed register "a with Hotel and record a baseline lastChange (`Vd` then undo).
    focusedPathKey = pathOf("Hotel");
    await press('"ayy');
    focusedPathKey = pathOf("India");
    await press("Vd");
    await press("u");
    deepStrictEqual(rootNames(), initial);
    const savedUnnamed = host.controller.readRegister();
    const savedRegA = host.controller.readRegister("a");
    const savedLastChange = host.getState().lastChange;

    // 1. Matrix: {missing caret, stale caret} x {no selection, native Ctrl+Click selection on Delta}.
    const deltaKey = pathOf("Delta");
    for (const caretState of [undefined, `${String(home)}/vanished-caret`]) {
      for (const withNativeSelection of [false, true]) {
        selection = withNativeSelection ? toggleSelectedPath(EMPTY_SELECTION, deltaKey) : EMPTY_SELECTION;
        focusedPathKey = caretState;

        // `V` must be rejected and stay in Normal; follow-up `d` must NOT delete Delta or emit visual delete.
        await press("V");
        strictEqual(host.getMode(), "normal");
        await press("d");
        strictEqual(host.getMode(), "operator-pending");
        deepStrictEqual(rootNames(), initial);
        host.handleKeyDown(key("Escape"), { outer });
        strictEqual(host.getMode(), "normal");

        // `V"aP`, `vd`, `dd`, `.`, `o`, `cc` must all leave document, registers, and lastChange untouched.
        for (const seq of ['V"aP', "vd", "dd", ".", "o", "cc"]) {
          selection = withNativeSelection ? toggleSelectedPath(EMPTY_SELECTION, deltaKey) : EMPTY_SELECTION;
          focusedPathKey = caretState;
          await press(seq);
          host.handleKeyDown(key("Escape"), { outer });
          deepStrictEqual(rootNames(), initial);
          deepStrictEqual(host.controller.readRegister(), savedUnnamed);
          deepStrictEqual(host.controller.readRegister("a"), savedRegA);
          deepStrictEqual(host.getState().lastChange, savedLastChange);
          strictEqual(host.getMode(), "normal");
        }
      }
    }

    // 2. Defense-in-depth: VisualLineSession ownership rejects foreign OutlineSelection even if live caret exists and `fromVisualLine: true` is passed directly.
    focusedPathKey = pathOf("Golf");
    selection = toggleSelectedPath(EMPTY_SELECTION, deltaKey);
    const directReject = outer.runItemOperator(
      { type: "visual-operator", operator: "delete", linewise: true, count: 1, register: '"' },
      host.controller,
      { fromVisualLine: true },
    );
    strictEqual(directReject.applied, false);
    deepStrictEqual(rootNames(), initial);

    // Replacing an active Visual-Line selection externally (e.g. native Ctrl+Click) invalidates VisualLineSession ownership.
    await press("V");
    strictEqual(host.getMode(), "visual-line");
    selection = toggleSelectedPath(EMPTY_SELECTION, deltaKey);
    await press("d");
    deepStrictEqual(rootNames(), initial);
    strictEqual(host.getMode(), "normal");

    // 3. Sidebar (`enterVisualLine: () => false`) rejects `V` and `v`, keeping Normal so follow-up `d` never deletes a Sidebar item.
    const sidebarDeleted: string[] = [];
    const sidebar = createSidebarVimSurface({
      readCurrent: () => ({
        index: 0,
        count: 1,
        expandable: false,
        expanded: false,
        hasParent: false,
        canDelete: true,
      }),
      focusIndex: () => true,
      focusParent: () => false,
      setExpanded: () => false,
      deleteCurrent: () => {
        sidebarDeleted.push("Item");
        return true;
      },
      history: () => false,
    });
    host.onRegionChange(outer);
    for (const trigger of ["V", "v"]) {
      host.handleKeyDown(key(trigger), { outer: sidebar });
      strictEqual(host.getMode(), "normal");
      host.handleKeyDown(key("d"), { outer: sidebar });
      strictEqual(host.getMode(), "operator-pending");
      deepStrictEqual(sidebarDeleted, []);
      host.handleKeyDown(key("Escape"), { outer: sidebar });
      strictEqual(host.getMode(), "normal");
    }
    strictEqual(
      sidebar.runItemOperator(
        { type: "visual-operator", operator: "delete", linewise: true, count: 1, register: '"' },
        host.controller,
        { fromVisualLine: true },
      ).applied,
      false,
    );
    deepStrictEqual(sidebarDeleted, []);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("continuous Vim navigation: cross-node w/b/e with single-unit dw/vw guard, same-row h/l slot switch, sticky lane & curswant/$ round-trip, and {/}/gp with native za fold", async () => {
  const replica = Workspace.create(2n);
  const home = replica.system.home;
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const line1 = replica.execute(createWithText, home, [{ insert: "one two three" }])!;
    const emptyRow = replica.execute(create, home)!;
    const line2 = replica.execute(createWithText, home, [{ insert: "four five" }])!;
    const ownerTuple = replica.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const doneTuple = replica.execute(createTuple, home, { name: "Done" }, "")!;
    const roleTuple = replica.execute(createTuple, home, { name: "Role" }, "Manager")!;
    const parent = replica.execute(createWithText, home, [{ insert: "ParentNote" }])!;
    const child = replica.execute(createWithText, parent, [{ insert: "ChildNote" }])!;
    const last = replica.execute(createWithText, home, [{ insert: "LastNote" }])!;
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;

    const rootPath = [replica.readStableId(home)];
    const keyOf = (node: NodeAddress, base: readonly string[] = rootPath) =>
      pathKeyOf(extendPath(base, replica.readStableId(node)));
    const line1Key = keyOf(line1);
    const emptyKey = keyOf(emptyRow);
    const line2Key = keyOf(line2);
    const ownerPath = extendPath(rootPath, replica.readStableId(ownerTuple));
    const ownerKey = pathKeyOf(ownerPath);
    const ownerValNode = replica.readOutline(ownerTuple).rows[0]!.node;
    const aliceKey = keyOf(ownerValNode, ownerPath);
    const doneKey = keyOf(doneTuple);
    const doneControlKey = paneSlotSiteKey(doneKey, "value");
    const rolePath = extendPath(rootPath, replica.readStableId(roleTuple));
    const roleKey = pathKeyOf(rolePath);
    const roleValNode = replica.readOutline(roleTuple).rows[0]!.node;
    const managerKey = keyOf(roleValNode, rolePath);
    const parentPath = extendPath(rootPath, replica.readStableId(parent));
    const parentKey = pathKeyOf(parentPath);
    const childKey = keyOf(child, parentPath);
    const lastKey = keyOf(last);

    const expanded = new Map<string, boolean>([[parentKey, false]]);
    let selection: OutlineSelection = EMPTY_SELECTION;
    let focusedSiteKey: string | undefined = line1Key;
    let caretHead = 0;
    let caretAnchor = 0;

    const getModel = () => {
      const rootBuilt = buildTestOutlineTree(replica, home, { expanded, rootPath });
      const slices: PaneViewSlice[] = [
        { viewId: "outline:root", slot: "root", inTable: false, visible: rootBuilt.visible, order: 0 },
        {
          viewId: "val:owner",
          hostRowPathKey: ownerKey,
          slot: "value",
          inTable: false,
          visible: buildTestOutlineTree(replica, ownerTuple, { expanded, rootPath: ownerPath }).visible,
          order: 1,
        },
        {
          viewId: "val:role",
          hostRowPathKey: roleKey,
          slot: "value",
          inTable: false,
          visible: buildTestOutlineTree(replica, roleTuple, { expanded, rootPath: rolePath }).visible,
          order: 2,
        },
      ];
      const controls: PaneAuxSite[] = [
        {
          siteKey: doneControlKey,
          anchorPathKey: doneKey,
          placement: "side-slot",
          slot: "value",
          kind: "checkbox",
          order: 3,
        },
      ];
      return buildPaneNavigationModel(slices, controls);
    };

    const clampForRow = (siteKey: string, offset: number): number => {
      const entry = getModel().byPathKey.get(siteKey);
      if (entry === undefined) {
        return 0;
      }
      const text = plainText(entry.row.line.name);
      return text.length === 0 ? 0 : Math.min(offset, text.length - 1);
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: (pathKey) => {
        focusedSiteKey = pathKey;
      },
      directFocus: (_node, offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedSiteKey = pathKey;
        }
        caretHead = offset;
        caretAnchor = offset;
      },
      moveFocusVerticalPath: (pathKey, _dir, range, _fallback, options) => {
        focusedSiteKey = pathKey;
        const clamped = options?.clampNormal === true ? clampForRow(pathKey, range.start) : range.start;
        caretHead = clamped;
        caretAnchor = clamped;
        return true;
      },
      focusPath: (pathKey, offset, _end, options) => {
        focusedSiteKey = pathKey;
        const clamped = options?.clampNormal === true ? clampForRow(pathKey, offset) : offset;
        caretHead = clamped;
        caretAnchor = clamped;
      },
      setExpanded: (pathKey, open) => {
        expanded.set(pathKey, open);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      if (focusedSiteKey === undefined) {
        return undefined;
      }
      const entry = getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      return {
        id: focusedSiteKey,
        writable: true,
        read: () => ({
          text: plainText(entry.row.line.name),
          anchor: caretAnchor,
          head: caretHead,
        }),
        setSelection: (anchor, head) => {
          caretAnchor = anchor;
          caretHead = head;
        },
        replaceRange: (from, to, insertText, caret) => {
          const cur = plainText(entry.row.line.name);
          const delta = [
            ...(from > 0 ? [{ retain: from }] : []),
            ...(to > from ? [{ delete: to - from }] : []),
            ...(insertText.length > 0 ? [{ insert: insertText }] : []),
          ];
          if (delta.length > 0) {
            void editor.dispatch({ kind: "editText", address: entry.row.line.node, delta });
          }
          caretAnchor = Math.min(caret, cur.length - (to - from) + insertText.length);
          caretHead = caretAnchor;
          return true;
        },
      };
    };

    const press = async (k: string) => {
      const handled = host.handleKeyDown(key(k), { text: activeText(), outer });
      if (editor.hasPendingWrites()) {
        await flush();
      }
      return handled;
    };

    // 1. Cross-node `w`/`b`/`e`: crosses from `one two three` -> empty row -> `four five` -> `Owner` -> `Alice` -> skips checkbox control -> `Role`.
    await press("w");
    strictEqual(focusedSiteKey, line1Key);
    strictEqual(caretHead, 4);
    await press("w");
    strictEqual(caretHead, 8);
    await press("w");
    strictEqual(focusedSiteKey, emptyKey);
    strictEqual(caretHead, 0);
    await press("w");
    strictEqual(focusedSiteKey, line2Key);
    strictEqual(caretHead, 0);
    await press("b");
    strictEqual(focusedSiteKey, emptyKey);
    await press("b");
    strictEqual(focusedSiteKey, line1Key);
    strictEqual(caretHead, 8);

    // Jump into `Owner`, cross to `Alice`, cross across `Done` (skipping non-text checkbox) to `Role`, and skip collapsed `ChildNote`.
    focusedSiteKey = ownerKey;
    caretHead = 0;
    await press("w");
    strictEqual(focusedSiteKey, aliceKey);
    strictEqual(caretHead, 0);
    await press("b");
    strictEqual(focusedSiteKey, ownerKey);
    strictEqual(caretHead, 0);
    await press("w");
    await press("w");
    strictEqual(focusedSiteKey, doneKey);
    await press("w");
    strictEqual(focusedSiteKey, roleKey);
    focusedSiteKey = parentKey;
    caretHead = 0;
    await press("w");
    strictEqual(focusedSiteKey, lastKey);
    strictEqual(caretHead, 0);

    // 2. Single-unit operator & char-Visual safety: `dw` and `vw` at end of `one two three` never touch `emptyRow` or `four five`.
    focusedSiteKey = line1Key;
    caretHead = 8;
    await press("v");
    await press("w");
    await press("w");
    strictEqual(focusedSiteKey, line1Key);
    await press("Escape");
    focusedSiteKey = line1Key;
    caretHead = 8;
    await press("d");
    await press("w");
    strictEqual(plainText(replica.readNodeHeader(line1).name), "one two ");
    strictEqual(plainText(replica.readNodeHeader(line2).name), "four five");
    await press("u");
    strictEqual(plainText(replica.readNodeHeader(line1).name), "one two three");

    // 3. Same-row `h`/`l` switches `Owner <-> Alice` and `Done <-> Checkbox`, without wrapping to adjacent rows.
    focusedSiteKey = ownerKey;
    caretHead = 4; // 'r' (last char of Owner)
    await press("l");
    strictEqual(focusedSiteKey, aliceKey);
    strictEqual(caretHead, 0);
    await press("h");
    strictEqual(focusedSiteKey, ownerKey);
    strictEqual(caretHead, 4);
    // At start of `Owner`, `h` stays inside `Owner` (does not wrap up to `four five`).
    caretHead = 0;
    await press("h");
    strictEqual(focusedSiteKey, ownerKey);
    strictEqual(caretHead, 0);

    // 4. Sticky lane + goal column + `$` sticky-end: Alice(col 3) -> j(Done checkbox) -> j(Manager col 3) -> j(ParentNote col 3) -> k(Manager col 3) -> k(Done checkbox) -> k(Alice col 3).
    focusedSiteKey = ownerKey;
    caretHead = 4;
    await press("l"); // Alice at 0, sets lane = field-value
    await press("l");
    await press("l");
    await press("l"); // Alice at 3 ('c')
    strictEqual(caretHead, 3);
    await press("j");
    strictEqual(focusedSiteKey, doneControlKey);
    await press("j");
    strictEqual(focusedSiteKey, managerKey);
    strictEqual(caretHead, 3);
    await press("j");
    strictEqual(focusedSiteKey, parentKey);
    strictEqual(caretHead, 3);
    await press("k");
    strictEqual(focusedSiteKey, managerKey);
    strictEqual(caretHead, 3);
    await press("k");
    strictEqual(focusedSiteKey, doneControlKey);
    await press("k");
    strictEqual(focusedSiteKey, aliceKey);
    strictEqual(caretHead, 3);

    // `$` sticky-end sticks to each row's last grapheme across short/long lines.
    await press("$");
    strictEqual(caretHead, 4); // 'e' in Alice
    await press("j");
    await press("j");
    strictEqual(focusedSiteKey, managerKey);
    strictEqual(caretHead, 6); // 'r' in Manager
    await press("j");
    strictEqual(focusedSiteKey, parentKey);
    strictEqual(caretHead, 9); // 'e' in ParentNote
    // Horizontal `h` inside ParentNote resets lane to `spine` so `k` lands on field label `Role`.
    await press("h");
    strictEqual(caretHead, 8);
    await press("k");
    strictEqual(focusedSiteKey, roleKey);

    // 5. Native `za` expands `ParentNote`, `{`/`}` jump siblings skipping children, and `gp` climbs Child -> Parent and Alice -> Owner.
    focusedSiteKey = parentKey;
    caretHead = 0;
    await press("z");
    await press("a");
    strictEqual(expanded.get(parentKey), true);
    await press("j");
    strictEqual(focusedSiteKey, childKey);
    await press("g");
    await press("p");
    strictEqual(focusedSiteKey, parentKey);
    await press("}");
    strictEqual(focusedSiteKey, lastKey);
    await press("{");
    strictEqual(focusedSiteKey, parentKey);
    focusedSiteKey = aliceKey;
    await press("g");
    await press("p");
    strictEqual(focusedSiteKey, ownerKey);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("Vim j/k move strictly by logical node while gj/gk step soft-wrapped display lines, Space stays reserved, and Enter activates aux controls", () => {
  const replica = Workspace.create(1n);
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const home = replica.system.home;
    const taskRow = replica.execute(createWithText, home, [{ insert: "A long wrapped task line" }])!;
    replica.execute(cycleDoneState, taskRow); // none -> unchecked (showCheckbox = true)
    const plainRow = replica.execute(createWithText, home, [{ insert: "Plain bullet" }])!;
    harness = createTestEditorWorkspace(replica);
    const { editor } = harness;

    const rootPath = [replica.readStableId(home)];
    const rootKey = pathKeyOf(rootPath);
    const taskKey = pathKeyOf(extendPath(rootPath, replica.readStableId(taskRow)));
    const plainKey = pathKeyOf(extendPath(rootPath, replica.readStableId(plainRow)));
    const draftKey = `__lode_draft__:${rootKey}`;
    const tagKey = paneSlotSiteKey(plainKey, "tag:t1");

    let focusedSiteKey: string | undefined = taskKey;
    let caretHead = 0;
    let selection: OutlineSelection = EMPTY_SELECTION;
    let wrapCalls = 0;
    let wrapLineIndex = 0;
    const activatedSites: string[] = [];

    const getModel = () =>
      buildPaneNavigationModel(
        [
          {
            viewId: "root",
            rootPathKey: rootKey,
            slot: "root",
            inTable: false,
            visible: buildTestOutlineTree(replica, home, { rootPath }).visible,
            order: 0,
          },
        ],
        [
          {
            siteKey: tagKey,
            anchorPathKey: plainKey,
            placement: "side-slot",
            slot: "tag:t1",
            kind: "tag",
            order: 0,
          },
          {
            siteKey: draftKey,
            anchorPathKey: rootKey,
            placement: "after-children",
            kind: "draft",
            order: 1,
          },
        ],
      );

    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: (pathKey) => {
        focusedSiteKey = pathKey;
      },
      directFocus: (_node, offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedSiteKey = pathKey;
        }
        caretHead = offset;
      },
      moveFocusVerticalPath: (pathKey, _dir, range) => {
        focusedSiteKey = pathKey;
        caretHead = range.start;
        wrapLineIndex = 0;
        return true;
      },
      focusPath: (pathKey, offset) => {
        focusedSiteKey = pathKey;
        caretHead = offset;
        wrapLineIndex = 0;
      },
      setExpanded: () => undefined,
      activateSite: (siteKey) => {
        activatedSites.push(siteKey);
        return true;
      },
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      const entry = focusedSiteKey === undefined ? undefined : getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      return {
        id: focusedSiteKey!,
        writable: true,
        read: () => ({ text: plainText(entry.row.line.name), anchor: caretHead, head: caretHead }),
        setSelection: (_a, head) => {
          caretHead = head;
        },
        replaceRange: () => false,
        moveWrappedVertical: (dir) => {
          wrapCalls++;
          if (focusedSiteKey !== taskKey) {
            return false;
          }
          if (dir === "down" && wrapLineIndex === 0) {
            wrapLineIndex = 1;
            caretHead = 12;
            return true;
          }
          if (dir === "up" && wrapLineIndex === 1) {
            wrapLineIndex = 0;
            caretHead = 0;
            return true;
          }
          return false;
        },
      };
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const press = (k: string) => host.handleKeyDown(key(k), { text: activeText(), outer });

    // `j` moves directly to the next logical node (`plainKey`), never calling `moveWrappedVertical`.
    press("j");
    strictEqual(focusedSiteKey, plainKey);
    strictEqual(wrapCalls, 0);

    // `k` returns to `taskKey`; `gj` steps inside soft-wrapped display line first, then a second `gj` crosses to `plainKey`.
    press("k");
    strictEqual(focusedSiteKey, taskKey);
    press("g");
    press("j");
    strictEqual(focusedSiteKey, taskKey);
    strictEqual(caretHead, 12);
    strictEqual(wrapCalls, 1);
    press("g");
    press("k");
    strictEqual(focusedSiteKey, taskKey);
    strictEqual(caretHead, 0);
    press("g");
    press("j");
    press("g");
    press("j");
    strictEqual(focusedSiteKey, plainKey);

    // `Space` stays a clean no-op on task and plain rows (reserving Space for leader); `Ctrl+Enter` passes through for `outline.cycleDone`; bare `Enter` on text rows moves down like Vim `<CR>`.
    focusedSiteKey = taskKey;
    strictEqual(replica.readDoneState(taskRow).isDone, false);
    press(" ");
    strictEqual(replica.readDoneState(taskRow).isDone, false);
    strictEqual(host.handleKeyDown(key("Enter", { ctrlKey: true }), { text: activeText(), outer }), false);
    press("Enter");
    strictEqual(focusedSiteKey, plainKey);

    focusedSiteKey = plainKey;
    press(" ");
    strictEqual(replica.readDoneState(plainRow).showCheckbox, false);

    // `l` at end of `plainKey` steps onto `#tag`: `Space` is a no-op while `Enter` activates `#tag`; `h` returns, `j` lands on virtual `draft` where `Space` is a no-op and `Enter` activates it.
    caretHead = "Plain bullet".length - 1;
    press("l");
    strictEqual(focusedSiteKey, tagKey);
    press(" ");
    deepStrictEqual(activatedSites, []);
    press("Enter");
    deepStrictEqual(activatedSites, [tagKey]);
    press("h");
    strictEqual(focusedSiteKey, plainKey);
    press("j");
    strictEqual(focusedSiteKey, draftKey);
    press(" ");
    deepStrictEqual(activatedSites, [tagKey]);
    press("Enter");
    deepStrictEqual(activatedSites, [tagKey, draftKey]);

    // `gg` and `G` from a standalone spine `draft` aux site jump cleanly to the first and last data rows.
    press("g");
    press("g");
    strictEqual(focusedSiteKey, taskKey);
    focusedSiteKey = draftKey;
    press("G");
    strictEqual(focusedSiteKey, plainKey);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("Vertical goal column survives crossing non-text controls on jj/↓↓, and counted gj/gk step display lines with reverse bottom-line entry", () => {
  const replica = Workspace.create(1n);
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const home = replica.system.home;
    const ownerTuple = replica.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const alice = replica.readOutline(ownerTuple).rows[0]!.node;
    const doneTuple = replica.execute(createTuple, home, { name: "Done" }, "")!;
    const roleTuple = replica.execute(createTuple, home, { name: "Role" }, "Manager")!;
    const manager = replica.readOutline(roleTuple).rows[0]!.node;
    const wrapped = replica.execute(createWithText, home, [{ insert: "Line1_____Line2_____Line3_____" }])!;
    const after = replica.execute(createWithText, home, [{ insert: "After" }])!;
    harness = createTestEditorWorkspace(replica);
    const { editor } = harness;

    const rootPath = [replica.readStableId(home)];
    const rootKey = pathKeyOf(rootPath);
    const ownerPath = extendPath(rootPath, replica.readStableId(ownerTuple));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, replica.readStableId(alice)));
    const doneKey = pathKeyOf(extendPath(rootPath, replica.readStableId(doneTuple)));
    const doneControlKey = paneSlotSiteKey(doneKey, "value");
    const rolePath = extendPath(rootPath, replica.readStableId(roleTuple));
    const roleKey = pathKeyOf(rolePath);
    const managerKey = pathKeyOf(extendPath(rolePath, replica.readStableId(manager)));
    const wrappedKey = pathKeyOf(extendPath(rootPath, replica.readStableId(wrapped)));
    const afterKey = pathKeyOf(extendPath(rootPath, replica.readStableId(after)));

    let focusedSiteKey: string | undefined = aliceKey;
    let caretHead = 2; // 'i' in Alice
    let selection: OutlineSelection = EMPTY_SELECTION;
    let sharedGoal: { column: number; stickyEnd?: boolean } | undefined;
    let wrapLine = 0; // 0, 1, 2 for the 3-line `wrapped` node

    const getModel = () =>
      buildPaneNavigationModel(
        [
          {
            viewId: "root",
            rootPathKey: rootKey,
            slot: "root",
            inTable: false,
            visible: buildTestOutlineTree(replica, home, { rootPath }).visible,
            order: 0,
          },
          {
            viewId: "val:owner",
            hostRowPathKey: ownerKey,
            slot: "value",
            inTable: false,
            visible: buildTestOutlineTree(replica, ownerTuple, { rootPath: ownerPath }).visible,
            order: 1,
          },
          {
            viewId: "val:role",
            hostRowPathKey: roleKey,
            slot: "value",
            inTable: false,
            visible: buildTestOutlineTree(replica, roleTuple, { rootPath: rolePath }).visible,
            order: 2,
          },
        ],
        [
          {
            siteKey: doneControlKey,
            anchorPathKey: doneKey,
            placement: "side-slot",
            slot: "value",
            kind: "checkbox",
            order: 3,
          },
        ],
      );

    const stepWrappedOnKey = (siteKey: string, dir: "up" | "down", target?: VimVerticalTarget): boolean => {
      if (siteKey !== wrappedKey) {
        return false;
      }
      const nextCol = target?.kind === "end" ? 9 : target?.kind === "x" ? Math.round(target.x / 10) : caretHead % 10;
      if (dir === "down" && wrapLine < 2) {
        wrapLine++;
        caretHead = wrapLine * 10 + Math.min(9, nextCol);
        return true;
      }
      if (dir === "up" && wrapLine > 0) {
        wrapLine--;
        caretHead = wrapLine * 10 + Math.min(9, nextCol);
        return true;
      }
      return false;
    };

    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: (pathKey) => {
        focusedSiteKey = pathKey;
      },
      captureVerticalGoal: (range) => {
        sharedGoal ??= { column: range.start };
      },
      getVerticalGoalTarget: (): VimVerticalTarget | undefined =>
        sharedGoal === undefined
          ? undefined
          : sharedGoal.stickyEnd
            ? { kind: "end" }
            : { kind: "x", x: sharedGoal.column * 10 },
      resetGoal: () => {
        sharedGoal = undefined;
      },
      setGoalStickyEnd: () => {
        sharedGoal = { column: Number.MAX_SAFE_INTEGER, stickyEnd: true };
      },
      directFocus: (_node, offset, _end, pathKey) => {
        sharedGoal = undefined;
        if (pathKey !== undefined) {
          focusedSiteKey = pathKey;
        }
        caretHead = offset;
      },
      moveFocusVerticalPath: (pathKey, dir, range, _fallback, options) => {
        const goal = (sharedGoal ??= { column: range.start });
        focusedSiteKey = pathKey;
        if (pathKey === wrappedKey && options?.verticalMode === "display" && dir === "up") {
          wrapLine = 2;
          caretHead = 20 + Math.min(9, goal.column);
        } else {
          wrapLine = 0;
          caretHead = goal.column;
        }
        return true;
      },
      stepWrappedVertical: stepWrappedOnKey,
      focusPath: (pathKey, offset, _end, options) => {
        if (options?.preserveGoal !== true) {
          sharedGoal = undefined;
        }
        focusedSiteKey = pathKey;
        caretHead = offset;
      },
      setExpanded: () => undefined,
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      const entry = focusedSiteKey === undefined ? undefined : getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      return {
        id: focusedSiteKey!,
        writable: true,
        read: () => ({ text: plainText(entry.row.line.name), anchor: caretHead, head: caretHead }),
        setSelection: (_a, head) => {
          caretHead = head;
        },
        replaceRange: () => false,
        readDisplayGoal: () => {
          const col = focusedSiteKey === wrappedKey ? caretHead % 10 : caretHead;
          return { column: col, caretX: col * 10 };
        },
        moveWrappedVertical: (dir, _extend, target) => stepWrappedOnKey(focusedSiteKey!, dir, target),
      };
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const press = (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { text: activeText(), outer });
      }
    };

    // 1. `jj` across Checkbox control preserves goal column 2 (matching `2j`).
    press("j");
    strictEqual(focusedSiteKey, doneControlKey);
    press("j");
    strictEqual(focusedSiteKey, managerKey);
    strictEqual(caretHead, 2);

    // 2. `0 l gk` from `After` enters the 3-line wrapped node on visual line 3 col 1 (NOT line 1), and `2gk` reaches line 2.
    focusedSiteKey = afterKey;
    caretHead = 0;
    sharedGoal = undefined;
    press("0lgk");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 2);
    strictEqual(caretHead, 21);

    focusedSiteKey = afterKey;
    caretHead = 0;
    sharedGoal = undefined;
    press("0l2gk");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 1);
    strictEqual(caretHead, 11);

    // 3. `2gj` from line 1 of the 3-line wrapped node moves to line 3 (same node), identical to pressing `gj` twice.
    focusedSiteKey = wrappedKey;
    wrapLine = 0;
    caretHead = 1;
    sharedGoal = undefined;
    press("2gj");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 2);
    strictEqual(caretHead, 21);

    // 4. Crossing out of a wrapped node via chained `gj gj gj` vs counted `3gj` lands on the exact same column of `After`,
    //    and reversing from line 2 via `gk gk` vs `2gk` lands on the exact same column of the row above.
    focusedSiteKey = wrappedKey;
    wrapLine = 0;
    caretHead = 0;
    sharedGoal = undefined;
    press("0lgjgjgj");
    strictEqual(focusedSiteKey, afterKey);
    strictEqual(caretHead, 1);

    focusedSiteKey = wrappedKey;
    wrapLine = 0;
    caretHead = 0;
    sharedGoal = undefined;
    press("0l3gj");
    strictEqual(focusedSiteKey, afterKey);
    strictEqual(caretHead, 1);

    focusedSiteKey = wrappedKey;
    wrapLine = 0;
    caretHead = 0;
    sharedGoal = undefined;
    press("0lgjgkgk");
    strictEqual(focusedSiteKey, roleKey);
    strictEqual(caretHead, 1);

    focusedSiteKey = wrappedKey;
    wrapLine = 0;
    caretHead = 0;
    sharedGoal = undefined;
    press("0lgj2gk");
    strictEqual(focusedSiteKey, roleKey);
    strictEqual(caretHead, 1);

    // 5. Sticky end (`$`) with `gk` and `2gk` stays inside the 3-line wrapped node (line 3 -> line 2 -> line 1)
    //    and matches `$ h l gk` without skipping visible wrapped lines into the previous node.
    focusedSiteKey = wrappedKey;
    wrapLine = 2;
    caretHead = 29;
    sharedGoal = undefined;
    press("$gk");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 1);
    strictEqual(caretHead, 19);

    focusedSiteKey = wrappedKey;
    wrapLine = 2;
    caretHead = 29;
    sharedGoal = undefined;
    press("$2gk");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 0);
    strictEqual(caretHead, 9);

    focusedSiteKey = wrappedKey;
    wrapLine = 2;
    caretHead = 29;
    sharedGoal = undefined;
    press("$hlgk");
    strictEqual(focusedSiteKey, wrappedKey);
    strictEqual(wrapLine, 1);
    strictEqual(caretHead, 19);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("stepProseMirrorWrappedVertical resolves sticky end and clamped coordinates strictly within adjacent visual lines", () => {
  // Real ProseMirror EditorState with synthetic 3-line wrapped layout: 10 chars/line, total 30 chars (positions 1..31).
  const text = "0123456789abcdefghijABCDEFGHIJ";
  const doc = lineDocument([{ text }]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 30, 30) });
  const lineOfPos = (pos: number) => (pos <= 10 ? 0 : pos <= 20 ? 1 : 2);
  const colOfPos = (pos: number) => (pos <= 10 ? pos - 1 : pos <= 20 ? pos - 11 : pos - 21);
  const mockView = {
    get state() {
      return state;
    },
    dom: {
      getBoundingClientRect: () => ({ left: 100, right: 200, top: 0, bottom: 60, width: 100, height: 60 }),
    },
    coordsAtPos: (pos: number) => {
      const line = lineOfPos(Math.min(30, pos));
      const col = pos >= 31 ? 10 : colOfPos(pos);
      return { left: 100 + col * 10, right: 110 + col * 10, top: line * 20, bottom: (line + 1) * 20 };
    },
    // Intentionally returns null for any coordinate outside the editor rect [100, 200] (reproducing the 1e6 bug).
    posAtCoords: ({ left, top }: { left: number; top: number }) => {
      if (left < 100 || left > 200 || top < 0 || top > 60) {
        return null;
      }
      const line = Math.min(2, Math.max(0, Math.floor(top / 20)));
      const col = Math.min(9, Math.max(0, Math.floor((left - 100) / 10)));
      return { pos: line * 10 + col + 1 };
    },
    dispatch: (tr: Parameters<EditorState["apply"]>[0]) => {
      state = state.apply(tr);
    },
  } as unknown as Parameters<typeof stepProseMirrorWrappedVertical>[0];

  // `$ gk`: line 3 end (pos 30) -> line 2 end (pos 20) -> line 1 end (pos 10) -> boundary returns false.
  strictEqual(stepProseMirrorWrappedVertical(mockView, "up", true, { kind: "end" }), true);
  strictEqual(state.selection.head, 20);
  strictEqual(stepProseMirrorWrappedVertical(mockView, "up", true, { kind: "end" }), true);
  strictEqual(state.selection.head, 10);
  strictEqual(stepProseMirrorWrappedVertical(mockView, "up", true, { kind: "end" }), false);

  // `$ gj`: line 1 end (pos 10) -> line 2 end (pos 20) -> line 3 end (pos 30) -> boundary returns false.
  strictEqual(stepProseMirrorWrappedVertical(mockView, "down", true, { kind: "end" }), true);
  strictEqual(state.selection.head, 20);
  strictEqual(stepProseMirrorWrappedVertical(mockView, "down", true, { kind: "end" }), true);
  strictEqual(state.selection.head, 30);
  strictEqual(stepProseMirrorWrappedVertical(mockView, "down", true, { kind: "end" }), false);

  // Out-of-bounds `{ kind: "x", x: 9999 }` is clamped inside editor rect and still moves to line 2 (never returns false).
  strictEqual(stepProseMirrorWrappedVertical(mockView, "up", true, { kind: "x", x: 9999 }), true);
  strictEqual(state.selection.head, 20);
});

test("G from a table virtual New row jumps to outer TailNote regardless of entry column while j/k preserves sticky column", () => {
  const replica = Workspace.create(1n);
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const home = replica.system.home;
    const grid = replica.execute(createWithText, home, [{ insert: "Grid" }])!;
    const t3 = replica.execute(createWithText, grid, [{ insert: "T3" }])!;
    const statusTuple = replica.execute(createTuple, t3, { name: "Status" }, "Closed")!;
    const statusFieldId = replica.readOutline(t3).rows[0]!.definition as NodeId;
    const closed = replica.readOutline(statusTuple).rows[0]!.node;
    const tail = replica.execute(createWithText, home, [{ insert: "TailNote" }])!;
    replica.execute(setViewType, grid, "table");
    harness = createTestEditorWorkspace(replica);
    const { editor } = harness;

    const rootPath = [replica.readStableId(home)];
    const rootKey = pathKeyOf(rootPath);
    const gridPath = extendPath(rootPath, replica.readStableId(grid));
    const gridKey = pathKeyOf(gridPath);
    const tailKey = pathKeyOf(extendPath(rootPath, replica.readStableId(tail)));
    const expanded = new Map([[gridKey, true]]);
    const rootVisible = buildTestOutlineTree(replica, home, { expanded, rootPath }).visible.filter(
      (row) => !row.pathKey.startsWith(`${gridKey}/`),
    );
    const tableVisible = buildTestOutlineTree(replica, grid, { rootPath: gridPath }).visible;
    const t3Row = tableVisible[0]!;
    const statusSlot = `cell:${statusFieldId}` as const;
    const statusTuplePath = extendPath(extendPath(t3Row.path, statusSlot), replica.readStableId(statusTuple));
    const closedKey = pathKeyOf(extendPath(statusTuplePath, replica.readStableId(closed)));
    const newRowKey = `__lode_draft__:${gridKey}`;

    const getModel = () =>
      buildPaneNavigationModel(
        [
          { viewId: "root", rootPathKey: rootKey, slot: "root", inTable: false, visible: rootVisible, order: 0 },
          {
            viewId: "table",
            hostRowPathKey: gridKey,
            rootPathKey: gridKey,
            slot: "child-view",
            inTable: true,
            tableColumns: [statusFieldId],
            visible: tableVisible,
            order: 1,
          },
          {
            viewId: "cell-status",
            hostRowPathKey: t3Row.pathKey,
            slot: statusSlot,
            inTable: true,
            visible: buildTestOutlineTree(replica, statusTuple, { rootPath: statusTuplePath }).visible,
            order: 2,
          },
        ],
        [
          {
            siteKey: newRowKey,
            anchorPathKey: gridKey,
            placement: "after-children",
            kind: "draft",
            order: 3,
          },
        ],
      );

    let focusedSiteKey: string | undefined = closedKey;
    let caretHead = 0;
    let selection: OutlineSelection = EMPTY_SELECTION;

    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: (pathKey) => {
        focusedSiteKey = pathKey;
      },
      directFocus: (_node, offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          focusedSiteKey = pathKey;
        }
        caretHead = offset;
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedSiteKey = pathKey;
        return true;
      },
      focusPath: (pathKey, offset) => {
        focusedSiteKey = pathKey;
        caretHead = offset;
      },
      setExpanded: () => undefined,
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      const entry = focusedSiteKey === undefined ? undefined : getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      return {
        id: focusedSiteKey!,
        writable: true,
        read: () => ({ text: plainText(entry.row.line.name), anchor: caretHead, head: caretHead }),
        setSelection: (_a, head) => {
          caretHead = head;
        },
        replaceRange: () => false,
      };
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const press = (seq: string) => {
      for (const ch of seq) {
        host.handleKeyDown(key(ch), { text: activeText(), outer });
      }
    };

    // Entering `New row` from `Closed` keeps sticky column for `k`...
    press("j");
    strictEqual(focusedSiteKey, newRowKey);
    press("k");
    strictEqual(focusedSiteKey, closedKey);

    // ...while `j G` from `Closed` lands on `TailNote` (outer Pane end), NEVER back on `Closed`.
    press("jG");
    strictEqual(focusedSiteKey, tailKey);
  } finally {
    harness?.close();
    replica.close();
  }
});

test("multi-value field `$ l l h` returns to Bob's own tag, and materialized virtual draft shares one Undo and full `.` repeat without clobbering `.` on empty Esc", async () => {
  const replica = Workspace.create(1n);
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const home = replica.system.home;
    const ownerTuple = replica.execute(createTuple, home, { name: "Owner" }, "Alice");
    ok(ownerTuple);
    const aliceNode = replica.readOutline(ownerTuple).rows[0]!.node;
    const bobNode = replica.execute(create, ownerTuple);
    ok(bobNode);
    replica.execute(editText, bobNode, [{ insert: "Bob" }]);
    const siblingNode = replica.execute(create, home);
    ok(siblingNode);
    replica.execute(editText, siblingNode, [{ insert: "Note" }]);
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;

    const rootPath = [replica.readStableId(home)];
    const ownerPath = extendPath(rootPath, replica.readStableId(ownerTuple));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, replica.readStableId(aliceNode)));
    const bobKey = pathKeyOf(extendPath(ownerPath, replica.readStableId(bobNode)));
    const siblingKey = pathKeyOf(extendPath(rootPath, replica.readStableId(siblingNode)));
    const alicePersonTagKey = paneSlotSiteKey(aliceKey, "tag:person");
    const aliceTeamTagKey = paneSlotSiteKey(aliceKey, "tag:team");
    const bobTeamTagKey = paneSlotSiteKey(bobKey, "tag:team");
    const triggerKey = paneSlotSiteKey(ownerKey, "value:trigger");

    let focusedSiteKey: string = bobKey;
    let sideRowMemory: string | undefined = bobKey;
    let caretHead = 0;
    let selection: OutlineSelection = EMPTY_SELECTION;
    const recordFocus = (pathKey: string) => {
      focusedSiteKey = pathKey;
      sideRowMemory = nextSideSlotRowMemory(getModel(), pathKey, sideRowMemory);
    };

    const getModel = (): PaneNavigationModel =>
      buildPaneNavigationModel(
        [
          {
            viewId: "root",
            rootPathKey: pathKeyOf(rootPath),
            slot: "root",
            inTable: false,
            visible: buildTestOutlineTree(replica, home, { rootPath }).visible,
            order: 0,
          },
          {
            viewId: "owner-val",
            hostRowPathKey: ownerKey,
            slot: "value",
            inTable: false,
            visible: buildTestOutlineTree(replica, ownerTuple, { rootPath: ownerPath }).visible,
            order: 1,
          },
        ],
        [
          {
            siteKey: alicePersonTagKey,
            anchorPathKey: aliceKey,
            placement: "side-slot",
            slot: "tag:person",
            kind: "tag",
            order: 0,
          },
          {
            siteKey: aliceTeamTagKey,
            anchorPathKey: aliceKey,
            placement: "side-slot",
            slot: "tag:team",
            kind: "tag",
            order: 1,
          },
          {
            siteKey: bobTeamTagKey,
            anchorPathKey: bobKey,
            placement: "side-slot",
            slot: "tag:team",
            kind: "tag",
            order: 0,
          },
          {
            siteKey: triggerKey,
            anchorPathKey: ownerKey,
            placement: "side-slot",
            slot: "value:trigger",
            kind: "picker",
            order: 2,
          },
        ],
      );

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: recordFocus,
      getSideRow: () => sideRowMemory,
      setSideRow: (rowKey) => {
        sideRowMemory = rowKey;
      },
      directFocus: (_node, offset, _end, pathKey) => {
        if (pathKey !== undefined) {
          recordFocus(pathKey);
        }
        caretHead = offset;
      },
      moveFocusVerticalPath: (pathKey) => {
        recordFocus(pathKey);
        caretHead = 0;
        return true;
      },
      focusPath: (pathKey, offset) => {
        recordFocus(pathKey);
        caretHead = offset;
      },
      setExpanded: () => undefined,
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      const entry = getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      const row = entry.row;
      return {
        id: row.pathKey,
        writable: true,
        read: () => ({ text: plainText(row.line.name), anchor: caretHead, head: caretHead }),
        setSelection: (_a, head) => {
          caretHead = head;
        },
        replaceRange: (from, to, insertText, nextCaret) => {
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
          void editor.dispatch({ kind: "editText", address: row.line.node, delta });
          caretHead = nextCaret;
          return true;
        },
      };
    };

    const press = async (k: string) => {
      const handled = host.handleKeyDown(key(k), { text: activeText(), outer });
      if (editor.hasPendingWrites()) {
        await flush();
      }
      return handled;
    };
    const tab = (dir: "next" | "prev") =>
      runPaneTabNavigation(
        {
          replica: editor,
          closing: false,
          isTrashRoot: false,
          isVimNormal: true,
          model: getModel(),
          selection,
          getNavLane: () => undefined,
          setNavLane: () => undefined,
          getSideRow: () => sideRowMemory,
          setFocusedPathKey: recordFocus,
          clearSelection: () => {
            selection = EMPTY_SELECTION;
          },
          captureVerticalGoal: () => undefined,
          resetGoal: () => undefined,
          directFocus: (_n, offset, _e, pathKey) => {
            if (pathKey !== undefined) {
              recordFocus(pathKey);
            }
            caretHead = offset;
          },
          focusPath: (pathKey, offset) => {
            recordFocus(pathKey);
            caretHead = offset;
          },
          moveFocusVerticalPath: (pathKey) => {
            recordFocus(pathKey);
            caretHead = 0;
            return true;
          },
        },
        focusedSiteKey,
        dir,
      );

    // 1a. Pure Vim: on Bob, `$ l l h` crosses Bob -> Bob#Team -> shared trigger -> returns to Bob#Team (NOT Alice#Team).
    await press("$");
    await press("l");
    strictEqual(focusedSiteKey, bobTeamTagKey);
    await press("l");
    strictEqual(focusedSiteKey, triggerKey);
    await press("h");
    strictEqual(focusedSiteKey, bobTeamTagKey);
    await press("h");
    strictEqual(focusedSiteKey, bobKey);

    // 1b. Mixed Tab + j + Tab + h: from Owner -> Tab (Alice) -> j (Bob) -> Tab (trigger) -> h MUST land on Bob#Team (never Alice#Team).
    recordFocus(ownerKey);
    strictEqual(tab("next"), true);
    strictEqual(focusedSiteKey, aliceKey);
    await press("j");
    strictEqual(focusedSiteKey, bobKey);
    strictEqual(tab("next"), true);
    strictEqual(focusedSiteKey, triggerKey);
    await press("h");
    strictEqual(focusedSiteKey, bobTeamTagKey);
    strictEqual(getModel().auxByKey.get(focusedSiteKey)?.anchorPathKey, bobKey);

    // 1c. No stale Bob origin after moving back to Alice: Bob -> `$ l l` (trigger) -> focus Alice -> Tab (trigger) -> h MUST land on Alice#Team.
    recordFocus(bobKey);
    await press("$");
    await press("l");
    await press("l");
    strictEqual(focusedSiteKey, triggerKey);
    strictEqual(tab("prev"), true);
    strictEqual(focusedSiteKey, bobKey);
    await press("k");
    strictEqual(focusedSiteKey, aliceKey);
    strictEqual(tab("next"), true);
    strictEqual(focusedSiteKey, triggerKey);
    await press("h");
    strictEqual(focusedSiteKey, aliceTeamTagKey);
    strictEqual(getModel().auxByKey.get(focusedSiteKey)?.anchorPathKey, aliceKey);

    // 1c. Linear ArrowLeft (`←`) leaving shared option trigger ALSO honors Pane's remembered sideRowRef (Tab Tab ← and l l l ← both return to Alice's #Team, never Bob's).
    const moveHorizontal = (direction: "left" | "right") =>
      runPaneHorizontalNavigation(
        {
          replica: editor,
          closing: false,
          isTrashRoot: false,
          isVimNormal: true,
          model: getModel(),
          selection,
          getNavLane: () => undefined,
          setNavLane: () => undefined,
          getSideRow: () => sideRowMemory,
          setFocusedPathKey: recordFocus,
          clearSelection: () => {
            selection = EMPTY_SELECTION;
          },
          captureVerticalGoal: () => undefined,
          resetGoal: () => undefined,
          directFocus: (_node, offset, _end, pathKey) => {
            if (pathKey !== undefined) {
              recordFocus(pathKey);
            }
            caretHead = offset;
          },
          focusPath: (pathKey, offset) => {
            recordFocus(pathKey);
            caretHead = offset;
          },
          moveFocusVerticalPath: () => false,
        },
        focusedSiteKey,
        direction,
      );
    recordFocus(ownerKey);
    strictEqual(tab("next"), true);
    strictEqual(focusedSiteKey, aliceKey);
    strictEqual(tab("next"), true);
    strictEqual(focusedSiteKey, triggerKey);
    strictEqual(moveHorizontal("left"), true);
    strictEqual(focusedSiteKey, aliceTeamTagKey);
    strictEqual(getModel().auxByKey.get(focusedSiteKey)?.anchorPathKey, aliceKey);

    // 2. Empty virtual draft `enterDraftInsert` + `Esc` preserves prior `.` change (`x` on Note -> "ote").
    recordFocus(siblingKey);
    caretHead = 0;
    await press("x");
    strictEqual(plainText(replica.readNodeHeader(siblingNode).name), "ote");
    const draftKey = `${pathKeyOf(rootPath)}/__draft__`;
    host.enterDraftInsert(draftKey, outer);
    let draftText = "";
    const draftSurface: VimTextSurface = {
      id: draftKey,
      writable: true,
      read: () => ({ text: draftText, anchor: draftText.length, head: draftText.length }),
      setSelection: () => undefined,
      replaceRange: () => false,
    };
    host.onEditorFocus(draftSurface, outer);
    host.handleKeyDown(key("Escape"), { text: draftSurface, outer });
    await flush();
    strictEqual(host.getMode(), "normal");
    await press(".");
    strictEqual(plainText(replica.readNodeHeader(siblingNode).name), "te");

    // 3. Persistent non-unmounting virtual draft (`a`, then `b`, then `c`, `Esc` on the SAME draftKey editor):
    // `.` replays full `"abc"` and 1 Undo removes the entire row without any cross-editor handoff hack.
    host.enterDraftInsert(draftKey, outer);
    draftText = "";
    host.onEditorFocus(draftSurface, outer);
    const createdRes = await editor.dispatch({ kind: "createWithText", parent: home, delta: [{ insert: "a" }] });
    ok(createdRes);
    const createdNode = createdRes.node;
    draftText = "a";
    await editor.dispatch({ kind: "editText", address: createdNode, delta: [{ retain: 1 }, { insert: "b" }] });
    draftText = "ab";
    await editor.dispatch({ kind: "editText", address: createdNode, delta: [{ retain: 2 }, { insert: "c" }] });
    draftText = "abc";
    host.handleKeyDown(key("Escape"), { text: draftSurface, outer });
    await flush();
    strictEqual(host.getMode(), "normal");
    const createdKey = pathKeyOf(extendPath(rootPath, replica.readStableId(createdNode)));
    recordFocus(createdKey);
    caretHead = 2;
    deepStrictEqual(
      replica.readOutline(home).rows.map((r) => plainText(r.name)),
      ["Owner", "te", "abc"],
    );

    // `.` replays the complete `"abc"` row (never truncated to `"a"`).
    await press(".");
    deepStrictEqual(
      replica.readOutline(home).rows.map((r) => plainText(r.name)),
      ["Owner", "te", "abc", "abc"],
    );

    // Undo once removes the replayed row; second Undo removes the ENTIRE materialized `"abc"` row in 1 step (never leaving `"a"`).
    await press("u");
    deepStrictEqual(
      replica.readOutline(home).rows.map((r) => plainText(r.name)),
      ["Owner", "te", "abc"],
    );
    await press("u");
    deepStrictEqual(
      replica.readOutline(home).rows.map((r) => plainText(r.name)),
      ["Owner", "te"],
    );
  } finally {
    harness?.close();
    replica.close();
  }
});

test("Supertag/filtered search `o`/`O` activates persistent draft without mutating existing rows, deduplicates mid-typing, and rejects untagged & inline searches", async () => {
  const replica = Workspace.create(1n);
  let harness: ReturnType<typeof createTestEditorWorkspace> | undefined;
  try {
    const home = replica.system.home;
    const projectTag = replica.execute(create, home);
    ok(projectTag);
    replica.execute(editText, projectTag, [{ insert: "Project" }]);
    replica.execute(convertToSupertag, [projectTag]);

    const taggedExisting = replica.execute(createWithText, home, [{ insert: "Tagged" }]);
    ok(taggedExisting);
    replica.execute(addTag, [taggedExisting], projectTag);

    const searchNode = replica.execute(create, home);
    ok(searchNode);
    replica.execute(
      convertToSearch,
      { parent: home, node: searchNode },
      [{ type: "supertag", tag: projectTag }],
      "Projects",
    );
    replica.execute(setViewType, searchNode, "table");
    harness = createTestEditorWorkspace(replica);
    const { editor, flush } = harness;

    const searchRootPath = [replica.readStableId(searchNode)];
    const searchRootPathKey = pathKeyOf(searchRootPath);
    const searchDraftKey = draftFocusKey(searchRootPathKey);
    const taggedRowKey = pathKeyOf(extendPath(searchRootPath, replica.readStableId(taggedExisting)));
    let focusedSiteKey: string | undefined = taggedRowKey;
    let caretHead = 0;
    let selection: OutlineSelection = EMPTY_SELECTION;
    let activeDraftParent: string | undefined;
    let draftMaterialized: { node: NodeAddress; key: string } | undefined;

    const getModel = (): PaneNavigationModel => {
      const viewItems = replica.readViewItems(searchNode);
      const visible = buildTestOutlineTree(replica, searchNode, {
        rootPath: searchRootPath,
        useViewItems: true,
        defaultCollapseTopLevel: true,
        pinnedRow:
          draftMaterialized !== undefined
            ? {
                parentPathKey: searchRootPathKey,
                owner: home,
                node: draftMaterialized.node,
                nodeKey: draftMaterialized.key,
              }
            : undefined,
      }).visible;
      return buildPaneNavigationModel(
        [
          {
            viewId: "supertag-table",
            rootPathKey: searchRootPathKey,
            slot: "root",
            inTable: true,
            isSearch: viewItems.isSearch === true,
            primarySupertag: viewItems.primarySupertag,
            visible,
            order: 0,
          },
        ],
        [
          {
            siteKey: searchDraftKey,
            anchorPathKey: searchRootPathKey,
            placement: "after-children",
            kind: "draft",
            order: 0,
          },
        ],
      );
    };

    const host = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const outer = createPaneVimSurface({
      replica: editor,
      paneRoot: searchNode,
      isTrashRoot: false,
      closing: () => false,
      getModel,
      getSelection: () => selection,
      setSelection: (next) => {
        selection = next;
      },
      getFocusedPathKey: () => focusedSiteKey,
      setFocusedPathKey: (pathKey) => {
        focusedSiteKey = pathKey;
      },
      directFocus: (_node, offset, _end, pathKey) => {
        focusedSiteKey = pathKey;
        caretHead = offset;
      },
      moveFocusVerticalPath: (pathKey) => {
        focusedSiteKey = pathKey;
        caretHead = 0;
        return true;
      },
      focusPath: (pathKey, offset) => {
        focusedSiteKey = pathKey;
        caretHead = offset;
      },
      setExpanded: () => undefined,
      activateDraft: (parentKey) => {
        activeDraftParent = parentKey;
        draftMaterialized = undefined;
        focusedSiteKey = draftFocusKey(parentKey);
      },
      rebindInsertTarget: (from, to) => host.rebindInsertTarget(from, to),
      history: (action) => (action === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    const activeText = (): VimTextSurface | undefined => {
      if (focusedSiteKey === searchDraftKey && activeDraftParent !== undefined) {
        return {
          id: searchDraftKey,
          writable: true,
          read: () => {
            const text =
              draftMaterialized === undefined ? "" : plainText(replica.readNodeHeader(draftMaterialized.node).name);
            return { text, anchor: text.length, head: text.length };
          },
          setSelection: () => undefined,
          replaceRange: () => false,
        };
      }
      const entry = focusedSiteKey === undefined ? undefined : getModel().byPathKey.get(focusedSiteKey);
      if (entry === undefined) {
        return undefined;
      }
      const row = entry.row;
      return {
        id: row.pathKey,
        writable: true,
        read: () => ({ text: plainText(row.line.name), anchor: caretHead, head: caretHead }),
        setSelection: (_a, head) => {
          caretHead = head;
        },
        replaceRange: () => false,
      };
    };

    const press = async (k: string) => {
      const handled = host.handleKeyDown(key(k), { text: activeText(), outer });
      if (editor.hasPendingWrites()) {
        await flush();
      }
      return handled;
    };

    // 1. Pressing `o` on existing `#Project` search row `Tagged` activates the mounted `New row` persistent draft
    // (creating ZERO empty nodes and NEVER entering Insert on `Tagged`).
    await press("o");
    strictEqual(host.getMode(), "insert");
    strictEqual(focusedSiteKey, searchDraftKey);
    strictEqual(activeDraftParent, searchRootPathKey);
    strictEqual(plainText(replica.readNodeHeader(taggedExisting).name), "Tagged");
    host.onEditorFocus(activeText()!, outer);

    // Typing `a`, `b`, `c` materializes a new `#Project` node in Home, immediately rebinds InsertSession to the
    // real OutlineRow, and deduplicates cleanly inside the table.
    const materialized = await editor.dispatch({
      kind: "materializeDraft",
      parent: home,
      delta: [{ insert: "a" }],
      tag: projectTag,
    });
    ok(materialized);
    const createdAbc = materialized.node;
    const createdKey = materialized.key;
    const createdPathKey = pathKeyOf(extendPath(searchRootPath, createdKey));
    draftMaterialized = { node: createdAbc, key: createdKey };
    host.rebindInsertTarget(searchDraftKey, createdPathKey);
    activeDraftParent = undefined;
    focusedSiteKey = createdPathKey;
    host.onEditorBlur(searchDraftKey);
    host.onEditorFocus(activeText()!, outer);
    strictEqual(getModel().all.filter((e) => e.row.key === createdKey).length, 1);
    await editor.dispatch({ kind: "editText", address: createdAbc, delta: [{ retain: 1 }, { insert: "bc" }] });
    await press("Escape");
    strictEqual(host.getMode(), "normal");
    draftMaterialized = undefined;

    // Existing row `Tagged` is completely untouched and `"abc"` is now visible in the table!
    strictEqual(plainText(replica.readNodeHeader(taggedExisting).name), "Tagged");
    strictEqual(getModel().byPathKey.has(focusedSiteKey), true);

    // 2. Press `.` on the Supertag table row: creates a second `#Project`-tagged `"abc"` under Home (never under `searchNode`).
    await press(".");
    strictEqual(
      replica
        .readOutline(searchNode)
        .rows.map((r) => plainText(r.name))
        .includes("abc"),
      false,
    );
    const homeAbcRows = replica.readOutline(home).rows.filter((r) => plainText(r.name) === "abc");
    strictEqual(homeAbcRows.length, 2);
    for (const row of homeAbcRows) {
      strictEqual(
        row.tags.some((t) => t.node === projectTag),
        true,
      );
    }

    // 3. Single Undo removes repeated row; second Undo removes the entire first materialized row in 1 step.
    await press("u");
    strictEqual(replica.readOutline(home).rows.filter((r) => plainText(r.name) === "abc").length, 1);
    await press("u");
    strictEqual(replica.readOutline(home).rows.filter((r) => plainText(r.name) === "abc").length, 0);
    strictEqual(plainText(replica.readNodeHeader(taggedExisting).name), "Tagged");

    // 4. Untagged search with a REAL non-empty matching query asserts the row exists first, then rejects `o`/`O`.
    const untaggedSearch = replica.execute(create, home);
    ok(untaggedSearch);
    const seeded = replica.execute(createWithText, home, [{ insert: "Existing" }]);
    ok(seeded);
    replica.execute(
      convertToSearch,
      { parent: home, node: untaggedSearch },
      [{ type: "text", text: "Existing" }],
      "Matches Existing",
    );
    const untaggedRootPath = [replica.readStableId(untaggedSearch)];
    const untaggedRowKey = pathKeyOf(extendPath(untaggedRootPath, replica.readStableId(seeded)));
    const untaggedModel = buildPaneNavigationModel([
      {
        viewId: "untagged-search",
        rootPathKey: pathKeyOf(untaggedRootPath),
        slot: "root",
        inTable: true,
        isSearch: true,
        primarySupertag: undefined,
        visible: buildTestOutlineTree(replica, untaggedSearch, {
          rootPath: untaggedRootPath,
          useViewItems: true,
        }).visible,
        order: 0,
      },
    ]);
    strictEqual(untaggedModel.byPathKey.has(untaggedRowKey), true);
    const untaggedOuter = createPaneVimSurface({
      replica: editor,
      paneRoot: untaggedSearch,
      isTrashRoot: false,
      closing: () => false,
      getModel: () => untaggedModel,
      getSelection: () => EMPTY_SELECTION,
      setSelection: () => undefined,
      getFocusedPathKey: () => untaggedRowKey,
      setFocusedPathKey: () => undefined,
      directFocus: () => undefined,
      moveFocusVerticalPath: () => false,
      focusPath: () => undefined,
      setExpanded: () => undefined,
      history: () => false,
    });
    const beforeHomeCount = replica.readOutline(home).rows.length;
    strictEqual(untaggedOuter.openRow?.("open-below", 1).applied, false);
    strictEqual(untaggedOuter.openRow?.("open-above", 1).applied, false);
    strictEqual(replica.readOutline(home).rows.length, beforeHomeCount);
    strictEqual(replica.readOutline(untaggedSearch).rows.length, 0);

    // 5. Inline expanded outline search inside Home (`depth > 0`): per-TreeRow `searchList` rejects interactive `o`/`O`
    // (no mounted draft) instead of writing new children directly under the search node!
    const inlineOutlineSearch = replica.execute(create, home);
    ok(inlineOutlineSearch);
    replica.execute(
      convertToSearch,
      { parent: home, node: inlineOutlineSearch },
      [{ type: "supertag", tag: projectTag }],
      "Inline Projects",
    );
    const homeRootPath = [replica.readStableId(home)];
    const inlineSearchPathKey = pathKeyOf(extendPath(homeRootPath, replica.readStableId(inlineOutlineSearch)));
    const inlineTree = buildTestOutlineTree(replica, home, {
      expanded: new Map([[inlineSearchPathKey, true]]),
      rootPath: homeRootPath,
    });
    const inlineTaggedRow = inlineTree.visible.find(
      (r) => r.depth > 0 && r.pathKey.startsWith(`${inlineSearchPathKey}/`) && plainText(r.line.name) === "Tagged",
    );
    ok(inlineTaggedRow);
    strictEqual(inlineTaggedRow.searchList?.primarySupertag, projectTag);
    const inlineModel = buildPaneNavigationModel([
      {
        viewId: "home-outline",
        rootPathKey: pathKeyOf(homeRootPath),
        slot: "root",
        inTable: false,
        visible: inlineTree.visible,
        order: 0,
      },
    ]);
    const inlineOuter = createPaneVimSurface({
      replica: editor,
      paneRoot: home,
      isTrashRoot: false,
      closing: () => false,
      getModel: () => inlineModel,
      getSelection: () => EMPTY_SELECTION,
      setSelection: () => undefined,
      getFocusedPathKey: () => inlineTaggedRow.pathKey,
      setFocusedPathKey: () => undefined,
      directFocus: () => undefined,
      moveFocusVerticalPath: () => false,
      focusPath: () => undefined,
      setExpanded: () => undefined,
      history: () => false,
    });
    strictEqual(inlineOuter.openRow?.("open-below", 1).applied, false);
    strictEqual(replica.readOutline(inlineOutlineSearch).rows.length, 0);

    // 6. Pinned transient search row (`pinnedRow`): renders as a real TreeRow while filtered out,
    // deduplicates automatically once it matches, and disappears immediately on `replica.undo()`.
    const filteredSearch = replica.execute(create, home);
    ok(filteredSearch);
    replica.execute(
      convertToSearch,
      { parent: home, node: filteredSearch },
      [
        { type: "supertag", tag: projectTag },
        { type: "text", text: "Found" },
      ],
      "Filtered Projects",
    );
    const filteredRootPath = [replica.readStableId(filteredSearch)];
    const filteredRootKey = pathKeyOf(filteredRootPath);
    const draftCreated = replica.execute((scope) => {
      const node = createWithText(scope, home, [{ insert: "F" }]);
      if (node !== undefined) {
        addTag(scope, [node], projectTag);
      }
      return node;
    });
    ok(draftCreated);
    const draftNodeKey = replica.readStableId(draftCreated);
    const pinnedRow = {
      parentPathKey: filteredRootKey,
      owner: home,
      node: draftCreated,
      nodeKey: draftNodeKey,
    };
    const pinnedBeforeMatch = buildTestOutlineTree(replica, filteredSearch, {
      rootPath: filteredRootPath,
      useViewItems: true,
      pinnedRow,
    });
    strictEqual(
      pinnedBeforeMatch.visible.filter((r) => r.key === draftNodeKey).length,
      1,
      "filtered-out draft node must stay mounted as one real TreeRow via pinnedRow",
    );
    replica.execute(editText, draftCreated, [{ retain: 1 }, { insert: "oundTwo" }]);
    const pinnedAfterMatch = buildTestOutlineTree(replica, filteredSearch, {
      rootPath: filteredRootPath,
      useViewItems: true,
      pinnedRow,
    });
    strictEqual(
      pinnedAfterMatch.visible.filter((r) => r.key === draftNodeKey).length,
      1,
      "matching draft node must deduplicate automatically without unmounting",
    );
    // Undoing back past creation removes the node from `home`, so `pinnedRow` drops it immediately!
    ok(replica.undo());
    ok(replica.undo());
    const afterUndoPinned = buildTestOutlineTree(replica, filteredSearch, {
      rootPath: filteredRootPath,
      useViewItems: true,
      pinnedRow,
    });
    strictEqual(
      afterUndoPinned.visible.filter((r) => r.key === draftNodeKey).length,
      0,
      "undone draft node must disappear from pinnedRow immediately",
    );

    // 7. `reconcileTreeRows` invalidates cached TreeRow when search query primarySupertag changes (Alpha -> Beta)
    // on the exact same result row, so subsequent `o` / `.` writes Beta instead of stale Alpha.
    const alphaTag = replica.execute(createWithText, home, [{ insert: "AlphaTag" }]);
    const betaTag = replica.execute(createWithText, home, [{ insert: "BetaTag" }]);
    ok(alphaTag && betaTag);
    replica.execute(convertToSupertag, [alphaTag]);
    replica.execute(convertToSupertag, [betaTag]);
    const dualNode = replica.execute(createWithText, home, [{ insert: "DualItem" }]);
    ok(dualNode);
    replica.execute(addTag, [dualNode], alphaTag);
    replica.execute(addTag, [dualNode], betaTag);
    const mutableSearch = replica.execute(create, home);
    ok(mutableSearch);
    replica.execute(
      convertToSearch,
      { parent: home, node: mutableSearch },
      [{ type: "supertag", tag: alphaTag }],
      "Switchable Search",
    );
    const mutRootPath = [replica.readStableId(mutableSearch)];
    const cacheRef: { current: ReconcileCache | undefined } = { current: undefined };
    const firstSnap = applyTreeReconcile(
      cacheRef,
      editor,
      buildTestOutlineTree(replica, mutableSearch, {
        rootPath: mutRootPath,
        useViewItems: true,
      }),
    );
    strictEqual(firstSnap.visible[0]?.searchList?.primarySupertag, alphaTag);
    replica.execute(setSearchExpression, mutableSearch, [{ type: "supertag", tag: betaTag }]);
    const secondSnap = applyTreeReconcile(
      cacheRef,
      editor,
      buildTestOutlineTree(replica, mutableSearch, {
        rootPath: mutRootPath,
        useViewItems: true,
      }),
    );
    strictEqual(
      secondSnap.visible[0]?.searchList?.primarySupertag,
      betaTag,
      "TreeRow reconciliation must update searchList.primarySupertag when query changes",
    );

    // 8. `rebindInsertTarget` keeps a single Undo group and `.` capture across draft -> real OutlineRow handoff.
    const rebindHost = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    let closedGroups = 0;
    const stubOuter = {
      readOnly: false,
      hasSelection: () => false,
      clearSelection: () => undefined,
      moveSpatial: () => false,
      gotoLine: () => false,
      enterVisualLine: () => false,
      swapVisualAnchor: () => false,
      runItemOperator: () => ({ applied: false }),
      beginUndoGroup: () => () => {
        closedGroups++;
      },
    };
    rebindHost.enterDraftInsert("draft:root", stubOuter);
    rebindHost.rebindInsertTarget("draft:root", "root/real-1");
    // Unmounting the draft editor after rebind must NOT settle the InsertSession prematurely.
    rebindHost.onEditorBlur("draft:root");
    strictEqual(closedGroups, 0);
    const realText = "hello";
    const stubRealText: VimTextSurface = {
      id: "root/real-1",
      writable: true,
      read: () => ({ text: realText, anchor: realText.length, head: realText.length }),
      setSelection: () => undefined,
      replaceRange: () => false,
    };
    rebindHost.onEditorFocus(stubRealText, stubOuter);
    strictEqual(closedGroups, 0);
    rebindHost.handleKeyDown(key("Escape"), { text: stubRealText, outer: stubOuter });
    strictEqual(closedGroups, 1);
    strictEqual(rebindHost.getState().lastChange?.insertedText, "hello");

    // 9. Filtered NORMAL view (`setViewFilters` with text `"Found"`): BOTH `New row`/`New node` materialization
    // AND Vim `o`/`O` on `Found` pin the newly created child as a real TreeRow under the normal parent at its
    // anchor position, deduplicate once matched, and drop immediately on Undo.
    const normalFiltered = replica.execute(createWithText, home, [{ insert: "FilteredNormalTable" }]);
    ok(normalFiltered);
    const hiddenBefore = replica.execute(createWithText, normalFiltered, [{ insert: "HiddenBefore" }]);
    const foundChild = replica.execute(createWithText, normalFiltered, [{ insert: "Found" }]);
    ok(hiddenBefore && foundChild);
    replica.execute(setViewType, normalFiltered, "table");
    replica.execute(setViewFilters, normalFiltered, [{ type: "text", query: "Found" }]);

    const normRootPath = [replica.readStableId(normalFiltered)];
    const normRootKey = pathKeyOf(normRootPath);
    const foundRowKey = pathKeyOf(extendPath(normRootPath, replica.readStableId(foundChild)));
    let activePin:
      | {
          parentPathKey: string;
          owner: NodeAddress;
          node: NodeAddress;
          nodeKey: string;
          rowPathKey: string;
          recoveryKey?: string;
          anchorRowKey?: string;
          anchorSide?: "before" | "after";
        }
      | undefined;
    let normFocusedKey: string | undefined = foundRowKey;

    const getNormModel = (): PaneNavigationModel => {
      const visible = buildTestOutlineTree(replica, normalFiltered, {
        rootPath: normRootPath,
        useViewItems: true,
        defaultCollapseTopLevel: true,
        pinnedRow: activePin,
      }).visible;
      return buildPaneNavigationModel([
        {
          viewId: "normal-filtered-table",
          rootPathKey: normRootKey,
          slot: "root",
          inTable: true,
          visible,
          order: 0,
        },
      ]);
    };

    const normHost = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
    const normOuter = createPaneVimSurface({
      replica: editor,
      paneRoot: normalFiltered,
      isTrashRoot: false,
      closing: () => false,
      getModel: getNormModel,
      getSelection: () => EMPTY_SELECTION,
      setSelection: () => undefined,
      getFocusedPathKey: () => normFocusedKey,
      setFocusedPathKey: (k) => void (normFocusedKey = k),
      directFocus: (_n, _o, _e, p) => void (normFocusedKey = p),
      moveFocusVerticalPath: () => false,
      focusPath: (p) => void (normFocusedKey = p),
      setExpanded: () => undefined,
      pinEditRow: (pin) => void (activePin = pin),
      rebindInsertTarget: (from, to) => normHost.rebindInsertTarget(from, to),
      history: (a) => (a === "undo" ? editor.canUndo() : editor.canRedo()),
    });

    normHost.handleKeyDown(key("o"), { outer: normOuter });
    await flush();
    strictEqual(normHost.getMode(), "insert");
    ok(activePin, "o on a filtered normal view must pin the newly created child row");
    strictEqual(activePin.anchorRowKey, foundRowKey);
    strictEqual(activePin.anchorSide, "after");
    // The newly created empty child is immediately mounted as a real OutlineRow right after `Found`!
    const afterOpenRows = getNormModel().all.map((e) => e.row);
    strictEqual(afterOpenRows.length, 2);
    strictEqual(plainText(afterOpenRows[0]!.line.name), "Found");
    strictEqual(afterOpenRows[1]!.pathKey, activePin.rowPathKey);
    strictEqual(afterOpenRows[1]!.line.canDelete, true);
    // And in the real CRDT child list, it was inserted right after `Found` (index 2, after HiddenBefore & Found)!
    const realChildrenAfterO = replica.readOutline(normalFiltered).rows;
    strictEqual(realChildrenAfterO.length, 3);
    strictEqual(plainText(realChildrenAfterO[0]!.name), "HiddenBefore");
    strictEqual(plainText(realChildrenAfterO[1]!.name), "Found");
    strictEqual(realChildrenAfterO[2]!.node, activePin.node);
    // Typing `FoundTwo` edits the new node (leaving `Found` untouched) and deduplicates automatically!
    await editor.dispatch({ kind: "editText", address: activePin.node, delta: [{ insert: "FoundTwo" }] });
    strictEqual(getNormModel().all.length, 2);
    strictEqual(plainText(replica.readNodeHeader(foundChild).name), "Found");
    // Single Undo removes the new node completely and drops it from pinnedRow immediately.
    normHost.handleKeyDown(key("Escape"), { outer: normOuter });
    await flush();
    activePin = undefined;
    ok(await editor.undo());
    await flush();
    strictEqual(replica.readOutline(normalFiltered).rows.length, 2);
  } finally {
    harness?.close();
    replica.close();
  }
});
