// Purpose: Guards outline keyboard dispatch through the unified Command Registry for reordering (including filtered columns), path-keyed duplicate-reference focus/expansion, multi-select batch commands, and zoom actions.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import {
  addTag,
  becomeTuple,
  convertToSearch,
  create,
  createOptionalField,
  createSupertag,
  editText,
  insertOptionalField,
  insertReference,
  move,
  promote,
  setViewSort,
  Workspace,
  type NodeAddress,
} from "@lode/core";
import { executeEditorQuery } from "@lode/daemon/editor-runtime";
import { createTranslator } from "../i18n/index.ts";
import { createPinFor } from "./commands/pin.ts";
import { executeRegistryCommand } from "./commands/registry.ts";
import { buildCommandTargetMetaQuery, type CommandContext, type RegistryCommandId } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { lineDocument, lineSchema } from "./line-document.ts";
import type { CompositionState, LineEditorProps } from "./line-editor-events.ts";
import { FocusScopeRegistry, KeymapDispatcher } from "@cairn/input";
import { dispatchDesktopKeyDown, type KeyDispatchScopeData } from "./desktop-key-dispatcher.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "./keybindings.ts";
import { createLineEditorFocusTarget } from "./line-shortcuts.ts";
import { DesktopVimHost } from "./vim-host.ts";
import { runDraftAction, runOutlineAction, runWorkspaceHistory, type ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import {
  buildTestOutlineTree,
  createTestEditorWorkspace,
  type TestOutlineTreeOptions,
} from "./test-editor-transport.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

function createContext(
  workspace: Workspace,
  editor: EditorWorkspace,
  root: NodeAddress,
  selectedTopLevel: readonly TreeRow[] = [],
  expandedOverrides: ReadonlyMap<string, boolean> = new Map(),
  options: Omit<TestOutlineTreeOptions, "expanded"> = {},
) {
  const { visible } = buildTestOutlineTree(workspace, root, { ...options, expanded: expandedOverrides });
  const visibleIndex = new Map(visible.map((row, index) => [row.pathKey, index]));
  const focused: { node: NodeAddress; offset: number; pathKey?: string }[] = [];
  const opened: NodeAddress[] = [];
  const expandedWrites: { key: string; open: boolean }[] = [];
  let wentBack = 0;
  let cleared = 0;
  const context: ActionContext = {
    replica: editor,
    visible,
    visibleIndex,
    selectedTopLevel,
    directFocus: (node, offset, _end, pathKey) => focused.push({ node, offset, pathKey }),
    moveFocusVertical: (node, _direction, range, pathKey) => focused.push({ node, offset: range.start, pathKey }),
    resetGoal: () => {},
    setExpanded: (key, open) => expandedWrites.push({ key, open }),
    onClearSelection: () => {
      cleared += 1;
    },
    executeCommand: (id: RegistryCommandId, row: TreeRow, range) => {
      const activeRows = selectedTopLevel.length > 0 ? selectedTopLevel : [row];
      const deletable = activeRows.filter((entry) => entry.line.canDelete);
      const singleRow = activeRows.length === 1 ? activeRows[0] : undefined;
      const baseCtx: CommandContext = {
        replica: editor,
        closing: false,
        target: {
          nodes: { addresses: activeRows.map((entry) => entry.line.node), editable: true },
          openable:
            singleRow === undefined ? undefined : { open: () => opened.push(singleRow.line.node), zoomable: true },
          deletable:
            deletable.length === 0
              ? undefined
              : { count: deletable.length, delete: () => void runBatchDelete(deletable, context) },
          selection: {
            selectedCount: selectedTopLevel.length,
            selectAll: () => {},
            clearSelection: () => void context.onClearSelection?.(),
          },
          treeEdit: {
            canIndent: activeRows.some((entry) => entry.previousSibling !== undefined),
            canOutdent: activeRows.some((entry) => entry.grandparent !== undefined),
            canMoveUp: activeRows.some((entry) => entry.siblingIndex > 0),
            canMoveDown: activeRows.some((entry) => entry.siblingIndex < entry.siblingCount - 1),
            indent: () => void runBatchIndent(activeRows, context, range),
            outdent: () => void runBatchOutdent(activeRows, context, range),
            moveUp: () => void runBatchMove(activeRows, "up", context, range),
            moveDown: () => void runBatchMove(activeRows, "down", context, range),
          },
          expandable:
            singleRow === undefined
              ? undefined
              : {
                  canExpand: singleRow.canExpand,
                  expanded: singleRow.expanded,
                  setExpanded: (open) => expandedWrites.push({ key: singleRow.pathKey, open }),
                },
          rowContext: {
            rows: activeRows,
            singleRow,
            root,
            isTrashRoot: false,
            caretRange: range,
            restoreCaret: (node, r, pathKey) => focused.push({ node, offset: r.start, pathKey }),
            zoomOut: () => {
              wentBack += 1;
            },
          },
        },
        pinFor: createPinFor(editor, workspace.readNavigation("pinned")),
        toolbar: {
          isVisible: () => false,
          openPanelFor: () => null,
          showToolbar: () => {},
          hideToolbar: () => {},
          openPanel: () => {},
          setPanelOpen: () => {},
        },
        ui: {
          openNode: (node) => opened.push(node),
          openConfigure: () => {},
          openDebugInspector: () => {},
          openJournalPeriod: () => {},
          openSearch: () => {},
          openCommandLine: () => {},
          goBack: () => {
            wentBack += 1;
          },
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
          history: (action) => void (action === "undo" ? editor.undo() : editor.redo()),
        },
        t: createTranslator("en"),
      };
      const metaQuery = buildCommandTargetMetaQuery(baseCtx);
      const ctx = metaQuery === undefined ? baseCtx : { ...baseCtx, meta: executeEditorQuery(workspace, metaQuery) };
      return executeRegistryCommand(id, ctx);
    },
  };
  return { visible, context, focused, opened, expandedWrites, getWentBack: () => wentBack, getCleared: () => cleared };
}

test("reorders nodes up and down within a 100+ node bilingual outline and keeps focus", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("LargeOutline");
  try {
    for (let i = 1; i <= 105; i++) {
      const node = workspace.execute(create, workspace.system.home)!;
      workspace.execute(editText, node, [{ insert: `节点 ${String(i).padStart(3, "0")} Item` }]);
    }
    const before = createContext(workspace, editor, workspace.system.home);
    strictEqual(before.visible.length, 105);

    const target = before.visible[50]!;
    runOutlineAction("outline.moveRowUp", target, { start: 2, end: 2 }, before.context);
    await flush();
    const afterUp = workspace.readOutline(workspace.system.home).rows;
    strictEqual(plainText(afterUp[49]!.name), "节点 051 Item");
    strictEqual(plainText(afterUp[50]!.name), "节点 050 Item");
    strictEqual(before.focused.at(-1)?.pathKey, target.pathKey);

    const mid = createContext(workspace, editor, workspace.system.home);
    runOutlineAction("outline.moveRowDown", mid.visible[49]!, { start: 2, end: 2 }, mid.context);
    await flush();
    const afterDown = workspace.readOutline(workspace.system.home).rows;
    strictEqual(plainText(afterDown[50]!.name), "节点 051 Item");
    strictEqual(plainText(afterDown[49]!.name), "节点 050 Item");
  } finally {
    close();
  }
});

test("delete-node sends an original with children to Trash, while batch delete removes all selected rows in one undo step", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("DeleteSemantics");
  try {
    const original = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, original, [{ insert: "原始节点" }]);
    const child = workspace.execute(create, original)!;
    workspace.execute(editText, child, [{ insert: "子节点" }]);

    const ctx1 = createContext(workspace, editor, workspace.system.home);
    runOutlineAction("outline.deleteNode", ctx1.visible[0]!, { start: 0, end: 0 }, ctx1.context);
    await flush();
    strictEqual(workspace.readOutline(workspace.system.home).rows.length, 0);
    const trashed = workspace.readOutline(workspace.system.trash).rows;
    deepStrictEqual(
      trashed.map((row) => plainText(row.name)),
      ["原始节点"],
    );
    deepStrictEqual(
      workspace.readOutline(trashed[0]!.node).rows.map((row) => plainText(row.name)),
      ["子节点"],
    );

    workspace.undo();
    const sibling = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, sibling, [{ insert: "兄弟节点" }]);

    const ctx2 = createContext(workspace, editor, workspace.system.home);
    runOutlineAction("nav.zoomIn", ctx2.visible[0]!, { start: 0, end: 0 }, ctx2.context);
    strictEqual(ctx2.opened[0], original);
    runOutlineAction("nav.zoomOut", ctx2.visible[0]!, { start: 0, end: 0 }, ctx2.context);
    strictEqual(ctx2.getWentBack(), 1);
    strictEqual(typeof promote, "function");

    // Batch cycleDone & batch delete on top-level rows [original, sibling] undo in single steps.
    const topRows = ctx2.visible.filter((row) => row.depth === 0);
    const batchCtx = createContext(workspace, editor, workspace.system.home, topRows);
    runOutlineAction("outline.cycleDone", topRows[0]!, { start: 0, end: 0 }, batchCtx.context);
    await flush();
    deepStrictEqual(
      [original, sibling].map((n) => workspace.readDoneState(n).showCheckbox),
      [true, true],
    );
    runOutlineAction("outline.deleteNode", topRows[0]!, { start: 0, end: 0 }, batchCtx.context);
    await flush();
    strictEqual(workspace.readOutline(workspace.system.home).rows.length, 0);
    strictEqual(batchCtx.getCleared(), 1);
    workspace.undo();
    strictEqual(workspace.readOutline(workspace.system.home).rows.length, 2);
  } finally {
    close();
  }
});

test("caret-only outdent from a live search inserts a reference in grandparent while preserving exact pathKey focus on the original search row", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("SearchOutdentCaretFocus");
  try {
    const search = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, search, [{ insert: "MySearch" }]);
    workspace.execute(convertToSearch, { parent: workspace.system.home, node: search }, [], "MySearch");
    const ownChild = workspace.execute(create, search)!;
    workspace.execute(editText, ownChild, [{ insert: "SearchItem" }]);

    const searchPathKey = `${workspace.system.home}/${search}`;
    const ctx = createContext(workspace, editor, workspace.system.home, [], new Map([[searchPathKey, true]]));
    const childRow = ctx.visible.find((row) => row.line.node === ownChild)!;
    strictEqual(childRow.pathKey, `${workspace.system.home}/${search}/${ownChild}`);

    runOutlineAction("outline.outdent", childRow, { start: 3, end: 3 }, ctx.context);
    await flush();
    // Reference was added under Home right after search, while focus stays strictly on the original search pathKey!
    deepStrictEqual(
      workspace.readOutline(workspace.system.home).rows.map((r) => r.node),
      [search, ownChild],
    );
    deepStrictEqual(ctx.focused.at(-1), { node: ownChild, offset: 3, pathKey: childRow.pathKey });
  } finally {
    close();
  }
});

test("duplicate references to the same node have distinct occurrence paths for independent collapse and vertical focus", () => {
  const { workspace, editor, close } = createTestEditorWorkspace("PathIdentity");
  try {
    const { home } = workspace.system;
    const shared = workspace.execute(create, home)!;
    workspace.execute(editText, shared, [{ insert: "共享节点" }]);
    const sharedChild = workspace.execute(create, shared)!;
    workspace.execute(editText, sharedChild, [{ insert: "共享子项" }]);

    const rowA = workspace.execute(create, home)!;
    workspace.execute(editText, rowA, [{ insert: "Row A" }]);
    workspace.execute(insertReference, { workspace: workspace.id, node: shared }, { kind: "insert", parent: rowA });
    const afterA = workspace.execute(create, rowA)!;
    workspace.execute(editText, afterA, [{ insert: "After A" }]);

    const rowB = workspace.execute(create, home)!;
    workspace.execute(editText, rowB, [{ insert: "Row B" }]);
    workspace.execute(insertReference, { workspace: workspace.id, node: shared }, { kind: "insert", parent: rowB });
    const afterB = workspace.execute(create, rowB)!;
    workspace.execute(editText, afterB, [{ insert: "After B" }]);

    const expanded = new Map([
      [`${home}/${rowA}`, true],
      [`${home}/${rowB}`, true],
      [`${home}/${rowA}/${shared}`, true],
      [`${home}/${rowB}/${shared}`, true],
    ]);
    const initial = createContext(workspace, editor, home, [], expanded);
    const sharedRows = initial.visible.filter((row) => plainText(row.line.name) === "共享节点");
    strictEqual(sharedRows.length, 3);
    const refInA = sharedRows[1]!;
    const refInB = sharedRows[2]!;
    strictEqual(refInA.pathKey === refInB.pathKey, false);

    // Collapsing only refInB leaves refInA expanded, and moving down from refInB focuses After B (not After A).
    const collapsed = new Map(expanded).set(refInB.pathKey, false);
    const afterCollapse = createContext(workspace, editor, home, [], collapsed);
    const refInAAfter = afterCollapse.visible.find((row) => row.pathKey === refInA.pathKey)!;
    const refInBAfter = afterCollapse.visible.find((row) => row.pathKey === refInB.pathKey)!;
    strictEqual(refInAAfter.expanded, true);
    strictEqual(refInBAfter.expanded, false);

    runOutlineAction("outline.moveDown", refInBAfter, { start: 0, end: 0 }, afterCollapse.context);
    const focusedRow = afterCollapse.visible.find((row) => row.pathKey === afterCollapse.focused.at(-1)?.pathKey);
    strictEqual(plainText(focusedRow!.line.name), "After B");
  } finally {
    close();
  }
});

test("reordering under hidden table columns resolves the real unfiltered target index by neighbor identity", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("FilteredReorder");
  try {
    const { home } = workspace.system;
    const person = workspace.execute(createSupertag, "人物");
    const roleField = workspace.execute(createOptionalField, person, "角色")!;
    const teamField = workspace.execute(createOptionalField, person, "团队")!;
    const emailField = workspace.execute(createOptionalField, person, "邮箱")!;

    const alice = workspace.execute(create, home)!;
    workspace.execute(editText, alice, [{ insert: "Alice" }]);
    workspace.execute(addTag, [alice], person);
    workspace.execute(insertOptionalField, alice, roleField.field);
    workspace.execute(insertOptionalField, alice, teamField.field);
    workspace.execute(insertOptionalField, alice, emailField.field);
    const modules = workspace.execute(create, alice)!;
    workspace.execute(editText, modules, [{ insert: "负责模块" }]);

    // Unfiltered Alice order: [角色, 团队, 邮箱, 负责模块].
    // With 角色 & 团队 hidden as table columns, visible children are [邮箱, 负责模块].
    const expanded = new Map<string, boolean>([[`${home}/${alice}`, true]]);
    const aliceOpts = {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: [roleField.field, teamField.field],
    };
    const ctx = createContext(workspace, editor, home, [], expanded, aliceOpts);
    const emailRow = ctx.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("outline.moveRowDown", emailRow, { start: 0, end: 0 }, ctx.context);
    await flush();

    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "负责模块", "邮箱"],
    );

    const ctxAfter = createContext(workspace, editor, home, [], expanded, aliceOpts);
    const emailRowAfter = ctxAfter.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("outline.moveRowUp", emailRowAfter, { start: 0, end: 0 }, ctxAfter.context);
    await flush();
    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "邮箱", "负责模块"],
    );

    // Pressing Tab on the first visible child (邮箱) must NOT indent into the hidden 团队 column tuple.
    const ctxIndent = createContext(workspace, editor, home, [], expanded, aliceOpts);
    const firstVisible = ctxIndent.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("outline.indent", firstVisible, { start: 0, end: 0 }, ctxIndent.context);
    await flush();
    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "邮箱", "负责模块"],
    );

    // Pressing Tab on a later visible sibling skips hidden column tuples and indents into the visible predecessor.
    const noteBefore = workspace.execute(create, alice)!;
    workspace.execute(editText, noteBefore, [{ insert: "前备注" }]);
    const teamTuple = workspace.readOutline(alice).rows.find((row) => plainText(row.name) === "团队")!;
    const noteAfter = workspace.execute(create, alice)!;
    workspace.execute(editText, noteAfter, [{ insert: "后备注" }]);
    // Ensure a hidden column tuple sits between 前备注 and 后备注 by moving 团队 before 后备注.
    const noteBeforeIndex = workspace.readOutline(alice).rows.findIndex((row) => row.node === noteBefore);
    workspace.execute(move, { parent: alice, node: teamTuple.node }, alice, noteBeforeIndex + 1);
    const ctxSkipHidden = createContext(workspace, editor, home, [], expanded, aliceOpts);
    const afterRow = ctxSkipHidden.visible.find((row) => plainText(row.line.name) === "后备注")!;
    runOutlineAction("outline.indent", afterRow, { start: 0, end: 0 }, ctxSkipHidden.context);
    await flush();
    deepStrictEqual(
      workspace.readOutline(noteBefore).rows.map((row) => plainText(row.name)),
      ["后备注"],
    );
    deepStrictEqual(
      workspace.readOutline(teamTuple.node).rows.map((row) => plainText(row.name)),
      [""],
    );

    // Multi-select batch move up on [B, C] skips a hidden column tuple sitting between A and B.
    const hiddenHost = workspace.execute(create, home)!;
    workspace.execute(editText, hiddenHost, [{ insert: "Host" }]);
    workspace.execute(addTag, [hiddenHost], person);
    const itemA = workspace.execute(create, hiddenHost)!;
    workspace.execute(editText, itemA, [{ insert: "ItemA" }]);
    workspace.execute(insertOptionalField, hiddenHost, roleField.field);
    const itemB = workspace.execute(create, hiddenHost)!;
    workspace.execute(editText, itemB, [{ insert: "ItemB" }]);
    const itemC = workspace.execute(create, hiddenHost)!;
    workspace.execute(editText, itemC, [{ insert: "ItemC" }]);
    // Place the hidden 角色 field tuple strictly between ItemA and ItemB -> [ItemA, 角色, ItemB, ItemC].
    const roleTuple = workspace.readOutline(hiddenHost).rows.find((row) => plainText(row.name) === "角色")!;
    workspace.execute(move, { parent: hiddenHost, node: roleTuple.node }, hiddenHost, 1);
    deepStrictEqual(
      workspace.readOutline(hiddenHost).rows.map((row) => plainText(row.name)),
      ["ItemA", "角色", "ItemB", "ItemC"],
    );

    const hostExpanded = new Map<string, boolean>([[`${home}/${hiddenHost}`, true]]);
    const hostOptions = {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: [roleField.field],
    };
    const beforeBatch = createContext(workspace, editor, home, [], hostExpanded, hostOptions);
    const rowB = beforeBatch.visible.find((row) => plainText(row.line.name) === "ItemB")!;
    const rowC = beforeBatch.visible.find((row) => plainText(row.line.name) === "ItemC")!;
    const batchMoveCtx = createContext(workspace, editor, home, [rowB, rowC], hostExpanded, hostOptions);
    runOutlineAction("outline.moveRowUp", rowB, { start: 0, end: 0 }, batchMoveCtx.context);
    await flush();
    deepStrictEqual(
      workspace.readOutline(hiddenHost).rows.map((row) => plainText(row.name)),
      ["ItemB", "ItemC", "ItemA", "角色"],
    );

    // Enabling name sort on hiddenHost still keeps displayed table column tuples (角色) excluded from its expanded outline.
    workspace.execute(setViewSort, hiddenHost, [{ field: { type: "name" }, direction: "asc" }]);
    const sortedHost = createContext(workspace, editor, home, [], hostExpanded, hostOptions);
    const hostRow = sortedHost.visible.find((row) => row.line.node === hiddenHost)!;
    deepStrictEqual(
      hostRow.children.map((child) => plainText(child.line.name)),
      ["ItemA", "ItemB", "ItemC"],
    );
  } finally {
    close();
  }
});

test("focused draft blocks undo/redo once window enters closing, while an open read-only label still supports undo", async () => {
  const raw = Workspace.create(1n);
  const home = raw.system.home;
  const item = raw.execute(create, home)!;
  raw.execute(editText, item, [{ insert: "Created" }]);
  const { workspace, editor, flush, close } = createTestEditorWorkspace(raw);
  try {
    const versionBeforeClose = workspace.version();

    const doc = lineDocument([]);
    const view = {
      composing: false,
      state: EditorState.create({ schema: lineSchema, doc, selection: TextSelection.create(doc, 1) }),
      endOfTextblock: () => true,
    } as unknown as EditorView;
    const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
    const undoKey = {
      key: "z",
      code: "KeyZ",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      isComposing: false,
      keyCode: 0,
      preventDefault: () => {},
      ...mod,
    } as KeyboardEvent;
    const redoKey = { ...undoKey, shiftKey: true } as KeyboardEvent;
    const ime: CompositionState = { phase: "idle", baseline: null, timer: undefined };
    const callbacks = { editorId: Symbol("test"), flushComposition: () => {}, dismissSelectionToolbar: () => {} };
    const dispatcher = new KeymapDispatcher(DEFAULT_DESKTOP_KEYMAP);
    const scopeRegistry = new FocusScopeRegistry<KeyDispatchScopeData>();
    const vimHost = new DesktopVimHost({ enabled: false, onFocusRegion: () => false });
    const platform = process.platform === "darwin" ? "mac" : "other";
    const runLineKey = (event: KeyboardEvent, props: LineEditorProps): boolean =>
      dispatchDesktopKeyDown(event, {
        dispatcher,
        platform,
        vimHost,
        scopeRegistry,
        overlayOpen: false,
        inNativeInput: false,
        closing,
        hasActiveWorkspace: true,
        regionScope: { id: "pane", data: { getKeyContext: () => ({ focusRegion: "main" }) } },
        activeTarget: createLineEditorFocusTarget(view, ime, callbacks, () => ({ props })),
        dispatchGlobalCommand: () => false,
      }) === "handled";

    let closing = true;
    const draftProps = (): LineEditorProps => ({
      runs: [],
      writable: !closing,
      act: (action) =>
        runDraftAction(home, [home], action, {
          replica: editor,
          root: home,
          visible: [],
          closing,
          spawnDraft: (parent) => editor.dispatch({ kind: "create", parent }),
          history: (kind) => runWorkspaceHistory(editor, kind, closing),
          clearDraft: () => {},
          directFocus: () => {},
          onZoomOut: () => {},
        }),
    });

    // While closing, Undo/Redo on a focused draft are consumed without mutating the workspace.
    strictEqual(runLineKey(undoKey, draftProps()), true);
    strictEqual(runLineKey(redoKey, draftProps()), true);
    await flush();
    deepStrictEqual(workspace.version(), versionBeforeClose);
    deepStrictEqual(
      workspace.readOutline(home).rows.map((row) => plainText(row.name)),
      ["Created"],
    );

    // While open, a read-only label (writable: false) still routes Undo/Redo through the shared history guard.
    closing = false;
    const readOnlyLabelProps: LineEditorProps = {
      runs: [{ text: "Stage" }],
      writable: false,
      act: (action) => {
        if (action === "outline.undo" || action === "outline.redo") {
          runWorkspaceHistory(editor, action === "outline.undo" ? "undo" : "redo", closing);
          return true;
        }
        return false;
      },
    };
    strictEqual(runLineKey(undoKey, readOnlyLabelProps), true);
    await flush();
    deepStrictEqual(
      workspace.readOutline(home).rows.map((row) => plainText(row.name)),
      [""],
    );
    strictEqual(runLineKey(redoKey, readOnlyLabelProps), true);
    await flush();
    deepStrictEqual(
      workspace.readOutline(home).rows.map((row) => plainText(row.name)),
      ["Created"],
    );
  } finally {
    close();
    raw.close();
  }
});

test("Enter on expanded tagged node follows stored-child rule and nested draft navigates past fields to neighbors", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("TaggedEnterAndDraftNav");
  try {
    const { home } = workspace.system;

    const emptyTag = workspace.execute(createSupertag, "EmptyFieldTag");
    const emptyField = workspace.execute(create, emptyTag)!;
    workspace.execute(becomeTuple, { parent: emptyTag, node: emptyField }, { name: "Status" }, "");

    const defaultTag = workspace.execute(createSupertag, "DefaultFieldTag");
    const defaultField = workspace.execute(create, defaultTag)!;
    workspace.execute(becomeTuple, { parent: defaultTag, node: defaultField }, { name: "Stage" }, "Todo");

    const projectedHost = workspace.execute(create, home)!;
    workspace.execute(editText, projectedHost, [{ insert: "Alpha" }]);
    workspace.execute(addTag, [projectedHost], emptyTag);

    const materializedHost = workspace.execute(create, home)!;
    workspace.execute(editText, materializedHost, [{ insert: "Beta" }]);
    workspace.execute(addTag, [materializedHost], defaultTag);

    const trailingSibling = workspace.execute(create, home)!;
    workspace.execute(editText, trailingSibling, [{ insert: "Gamma" }]);

    const expanded = new Map([
      [`${home}/${projectedHost}`, true],
      [`${home}/${materializedHost}`, true],
    ]);

    // 1. Nested draft under projectedHost sits below Status: Up/Backspace focuses Status, Down focuses Beta.
    const beforeEnter = createContext(workspace, editor, home, [], expanded);
    const draftFocused: { node: NodeAddress; offset: number; pathKey?: string }[] = [];
    let draftCleared = 0;
    const draftCtx = {
      replica: editor,
      root: home,
      visible: beforeEnter.visible,
      closing: false,
      spawnDraft: (parent: NodeAddress) => editor.dispatch({ kind: "create", parent }),
      history: () => {},
      clearDraft: () => {
        draftCleared += 1;
      },
      directFocus: (node: NodeAddress, offset: number, _end?: number, pathKey?: string) =>
        draftFocused.push({ node, offset, pathKey }),
      onZoomOut: () => {},
    };
    const projectedPath = [home, projectedHost];
    const statusRow = beforeEnter.visible.find((row) => plainText(row.line.name) === "Status")!;
    const betaRow = beforeEnter.visible.find((row) => row.line.node === materializedHost)!;

    runDraftAction(projectedHost, projectedPath, "outline.moveUp", draftCtx);
    deepStrictEqual(draftFocused.at(-1), { node: statusRow.line.node, offset: 6, pathKey: statusRow.pathKey });

    runDraftAction(projectedHost, projectedPath, "outline.backspaceStart", draftCtx);
    deepStrictEqual(draftFocused.at(-1), { node: statusRow.line.node, offset: 6, pathKey: statusRow.pathKey });

    runDraftAction(projectedHost, projectedPath, "outline.moveDown", draftCtx);
    deepStrictEqual(draftFocused.at(-1), { node: betaRow.line.node, offset: 0, pathKey: betaRow.pathKey });
    strictEqual(draftCleared, 3);

    // 2. Enter at the end of materializedHost (whose default field materialized) creates a direct child under Beta.
    const homeCountBefore = workspace.readOutline(home).rows.length;
    runOutlineAction("outline.enter", betaRow, { start: 4, end: 4 }, beforeEnter.context);
    await flush();
    strictEqual(workspace.readOutline(home).rows.length, homeCountBefore);
    const betaChildren = workspace.readOutline(materializedHost).rows;
    strictEqual(betaChildren.length, 2);
    strictEqual(plainText(betaChildren[0]!.name), "Stage");
    const createdChild = betaChildren[1]!.node;
    deepStrictEqual(beforeEnter.focused.at(-1), {
      node: createdChild,
      offset: 0,
      pathKey: `${home}/${materializedHost}/${workspace.readStableId(createdChild)}`,
    });

    // 3. Enter at the end of projectedHost (only a projected empty field, no stored children) creates a sibling in Home.
    const ctxAfterBeta = createContext(workspace, editor, home, [], expanded);
    const alphaRow = ctxAfterBeta.visible.find((row) => row.line.node === projectedHost)!;
    runOutlineAction("outline.enter", alphaRow, { start: 5, end: 5 }, ctxAfterBeta.context);
    await flush();
    strictEqual(workspace.readOutline(home).rows.length, homeCountBefore + 1);
    const createdSibling = workspace.readOutline(home).rows[1]!.node;
    deepStrictEqual(ctxAfterBeta.focused.at(-1), {
      node: createdSibling,
      offset: 0,
      pathKey: `${home}/${workspace.readStableId(createdSibling)}`,
    });
  } finally {
    close();
  }
});

test("outline.moveLeft/moveRight delegate to navigateHorizontal and Tab/Shift+Tab prefer navigateTab over indent/outdent only when handled", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace(Workspace.create(9n));
  const home = workspace.system.home;
  try {
    const a = workspace.execute(create, home)!;
    workspace.execute(editText, a, [{ insert: "Alpha" }]);
    const b = workspace.execute(create, home)!;
    workspace.execute(editText, b, [{ insert: "Beta" }]);
    const { visible, context } = createContext(workspace, editor, home);
    const betaRow = visible.find((row) => row.line.node === b)!;
    const events: string[] = [];
    let handleTab = true;
    const wiredContext = {
      ...context,
      navigateHorizontal: (fromPathKey: string, direction: "left" | "right") => {
        events.push(`h:${direction}:${fromPathKey}`);
        return true;
      },
      navigateTab: (fromPathKey: string, direction: "next" | "prev") => {
        events.push(`tab:${direction}:${fromPathKey}`);
        return handleTab;
      },
    };

    strictEqual(runOutlineAction("outline.moveLeft", betaRow, { start: 0, end: 0 }, wiredContext), true);
    strictEqual(runOutlineAction("outline.moveRight", betaRow, { start: 4, end: 4 }, wiredContext), true);
    strictEqual(runOutlineAction("outline.indent", betaRow, { start: 0, end: 0 }, wiredContext), true);
    strictEqual(runOutlineAction("outline.outdent", betaRow, { start: 0, end: 0 }, wiredContext), true);
    await flush();
    // When navigateTab consumed Tab, Beta was NOT indented under Alpha.
    deepStrictEqual(
      workspace.readOutline(home).rows.map((r) => r.node),
      [a, b],
    );
    deepStrictEqual(events, [
      `h:left:${betaRow.pathKey}`,
      `h:right:${betaRow.pathKey}`,
      `tab:next:${betaRow.pathKey}`,
      `tab:prev:${betaRow.pathKey}`,
    ]);

    // When navigateTab returns false (ordinary outline row), Tab falls through to indent Beta under Alpha.
    handleTab = false;
    strictEqual(runOutlineAction("outline.indent", betaRow, { start: 0, end: 0 }, wiredContext), true);
    await flush();
    deepStrictEqual(
      workspace.readOutline(home).rows.map((r) => r.node),
      [a],
    );
    deepStrictEqual(
      workspace.readOutline(a).rows.map((r) => r.node),
      [b],
    );
  } finally {
    close();
    workspace.close();
  }
});

test("outline.enter pins newly created sibling before or after anchor according to actual CRDT insertion order", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("EnterPinSide");
  try {
    const { home } = workspace.system;
    const found = workspace.execute(create, home)!;
    workspace.execute(editText, found, [{ insert: "Found" }]);

    const pinned: { anchorRowKey?: string; anchorSide?: "before" | "after" }[] = [];
    const snap1 = createContext(workspace, editor, home);
    const foundRow1 = snap1.visible.find((r) => r.line.node === found)!;
    runOutlineAction(
      "outline.enter",
      foundRow1,
      { start: 0, end: 0 },
      {
        ...snap1.context,
        pinEditRow: (p) => void pinned.push({ anchorRowKey: p.anchorRowKey, anchorSide: p.anchorSide }),
      },
    );
    await flush();
    deepStrictEqual(pinned[0], { anchorRowKey: foundRow1.pathKey, anchorSide: "before" });

    const snap2 = createContext(workspace, editor, home);
    const foundRow2 = snap2.visible.find((r) => r.line.node === found)!;
    runOutlineAction(
      "outline.enter",
      foundRow2,
      { start: 5, end: 5 },
      {
        ...snap2.context,
        pinEditRow: (p) => void pinned.push({ anchorRowKey: p.anchorRowKey, anchorSide: p.anchorSide }),
      },
    );
    await flush();
    deepStrictEqual(pinned[1], { anchorRowKey: foundRow2.pathKey, anchorSide: "after" });
  } finally {
    close();
  }
});
