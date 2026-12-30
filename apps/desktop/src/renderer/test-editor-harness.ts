// Purpose: Provides outline tree builder and EditorWorkspace harness helpers for DOM-free thin-client tests.

import { Workspace, type NodeAddress, type NodeId } from "@lode/core";
import type { EditorOutlineTreeData, EditorPinnedRowSpec } from "@lode/protocol";
import { evaluateOutlineTreeQuery } from "@lode/daemon/editor-runtime";
import type { CommandUiActions } from "./commands/types.ts";
import { EditorWorkspace } from "./editor-workspace.ts";
import type { HiddenFieldItem, HiddenFieldsController } from "./hidden-fields-state.ts";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { createInProcessEditorTransport, type InProcessEditorTransport } from "./test-editor-transport.ts";
import { buildTreeFromOutlineData, type NodePath, type TreeBuildCache, type TreeRow } from "./workspace-helpers.ts";

export type TestOutlineTreeOptions = Readonly<{
  rootPath?: NodePath;
  expanded?: ReadonlyMap<string, boolean>;
  useViewItems?: boolean;
  accountId?: string;
  isTrashRoot?: boolean;
  inSearchExpression?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: readonly NodeId[];
  pinnedRow?: EditorPinnedRowSpec;
  hiddenFields?: HiddenFieldsController;
  suppressHiddenFields?: boolean;
  workspace?: EditorWorkspace;
  cacheRef?: { current: TreeBuildCache | undefined };
}>;

export type TestOutlineTreeResult = Readonly<{
  roots: TreeRow[];
  hiddenRoots: readonly HiddenFieldItem[];
  visible: TreeRow[];
  showsChildInput: boolean;
  data: EditorOutlineTreeData;
}>;

export type TestEditorHarness = Readonly<{
  workspace: Workspace;
  editor: EditorWorkspace;
  transport: InProcessEditorTransport;
  flush: () => Promise<void>;
  buildTree: (root: NodeAddress, options?: TestOutlineTreeOptions) => TestOutlineTreeResult;
  close: () => void;
}>;

export function buildTestOutlineTree(
  workspace: Workspace,
  root: NodeAddress,
  options: TestOutlineTreeOptions = {},
): TestOutlineTreeResult {
  const rootPath = options.rootPath ?? [workspace.readStableId(root)];
  const data = evaluateOutlineTreeQuery(workspace, {
    kind: "outlineTree",
    root,
    rootPath,
    expandedPaths: options.expanded === undefined ? [] : [...options.expanded.entries()],
    useViewItems: options.useViewItems,
    accountId: options.accountId ?? LOCAL_VIEW_ACCOUNT,
    isTrashRoot: options.isTrashRoot,
    inSearchExpression: options.inSearchExpression,
    rootTupleMode: options.rootTupleMode,
    defaultCollapseTopLevel: options.defaultCollapseTopLevel,
    excludeFieldDefinitions: options.excludeFieldDefinitions,
    ...(options.pinnedRow !== undefined ? { pinnedRow: options.pinnedRow } : {}),
  });
  const built = buildTreeFromOutlineData(data, {
    rootPath,
    hiddenFields: options.hiddenFields,
    suppressHiddenFields: options.suppressHiddenFields,
    rootTupleMode: options.rootTupleMode,
    workspace: options.workspace,
    cacheRef: options.cacheRef,
  });
  return { ...built, data };
}

export function createTestEditorWorkspace(nameOrWorkspace: string | Workspace = "Test"): TestEditorHarness {
  const ownsWorkspace = typeof nameOrWorkspace === "string";
  const workspace = ownsWorkspace ? Workspace.create(1n, { name: nameOrWorkspace }) : nameOrWorkspace;
  const transport = createInProcessEditorTransport([workspace]);
  const editor = new EditorWorkspace({
    id: workspace.id,
    system: workspace.system,
    version: workspace.version(),
    undoState: { canUndo: workspace.canUndo(), canRedo: workspace.canRedo() },
    transport,
    sessionId: `test-${workspace.id}`,
    observeStatus: () => {},
  });
  transport.onUpdate((update) => {
    if (update.workspace === workspace.id) {
      editor.handleUpdate(update);
    }
  });
  return {
    workspace,
    editor,
    transport,
    flush: async () => {
      for (let i = 0; i < 32 && editor.hasPendingWrites(); i++) {
        await Promise.resolve();
      }
      if (editor.hasPendingWrites()) {
        await editor.flushForClose(Date.now() + 2_000, () => Promise.resolve(true));
      }
      // Let trailing microtask callbacks (.then handlers) settle deterministically.
      await Promise.resolve();
      await Promise.resolve();
    },
    buildTree: (root, opts) => buildTestOutlineTree(workspace, root, opts),
    close: () => {
      editor.finalizeClose();
      transport.disconnect();
      if (ownsWorkspace) {
        workspace.close();
      }
    },
  };
}

/** Builds a no-op `CommandUiActions` stub with optional per-test overrides so new actions break one file, not every test. */
export function createStubCommandUi(overrides: Partial<CommandUiActions> = {}): CommandUiActions {
  return {
    openNode: () => {},
    openConfigure: () => {},
    openPreferences: () => {},
    openMoveTo: () => {},
    openDebugInspector: () => {},
    openJournalPeriod: () => {},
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
    history: () => {},
    ...overrides,
  };
}
