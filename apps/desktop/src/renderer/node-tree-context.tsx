// Purpose: Provides pane-scoped node UI state (materialization-invariant path-keyed expansion, imperative FocusController, drafts, reference paste, and vertical navigation).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isProjected, type NodeAddress, type NodeReference, type Workspace } from "@lode/core";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { readReferenceClipboard } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import type { HiddenFieldCommands } from "./commands/types.ts";
import { draftFocusKey, FocusController, leafKeyOf, resolveVerticalNavTarget } from "./focus-controller.ts";
import type { HiddenFieldsController, HideFieldAction } from "./hidden-fields-state.ts";
import type { CopyReferencePayload, FocusFallback, LineRange } from "./line-editor.tsx";
import { pasteReference } from "./reference-dialogs.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { usePaneEphemeralState } from "./use-pane-ephemeral-state.ts";
import {
  extendPath,
  pathKeyOf,
  runsTextLength,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

export { draftFocusKey } from "./focus-controller.ts";

export type NodeTreePane = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  closing: boolean;
  isTrashRoot: boolean;
  isSchemaRoot: boolean;
  expandedByPath: ReadonlyMap<string, boolean>;
  hiddenFields: HiddenFieldsController;
  hiddenFieldsVersion: number;
  hiddenFieldCommands: HiddenFieldCommands;
  openQueryEditors: ReadonlySet<string>;
  focusController: FocusController;
  draftPathKey: string | undefined;
  setExpanded: (pathKey: string, open: boolean) => void;
  showHiddenField: (parentPathKey: string, fieldKey: string) => void;
  hideField: (parentPathKey: string, fieldKey: string) => void;
  setHideFieldState: (parent: NodeAddress, parentPathKey: string, action: HideFieldAction) => void;
  setHiddenSectionExpanded: (parentPathKey: string, open: boolean) => void;
  toggleHiddenSectionExpanded: (parentPathKey: string) => void;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string, fallback?: FocusFallback) => void;
  focusPath: (pathKey: string, offset: number, end?: number) => void;
  moveFocusVertical: (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => void;
  moveFocusVerticalPath: (pathKey: string, direction: "up" | "down", range: LineRange) => void;
  resolveVerticalTarget: (pathKey: string, direction: "up" | "down") => string | undefined;
  needsCaretX: () => boolean;
  resetGoal: () => void;
  activateDraft: (parentPathKey: string) => void;
  clearDraft: () => void;
  copyReference: (node: NodeAddress, label: string, writeOs: boolean) => CopyReferencePayload | undefined;
  pasteInParent: (parent: NodeAddress, parentPath: NodePath, explicit?: NodeReference) => void;
  pasteAtRow: (row: TreeRow, explicit?: NodeReference) => void;
  handleTagTrigger: (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  history: (action: "undo" | "redo") => void;
}>;

const NodeTreePaneContext = createContext<NodeTreePane | undefined>(undefined);

export function useNodeTreePane(): NodeTreePane {
  const value = useContext(NodeTreePaneContext);
  if (value === undefined) {
    throw new Error("NodeTreePane components must render inside <NodeTreeProvider>.");
  }
  return value;
}

type NodeTreeProviderProps = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  closing: boolean;
  isTrashRoot?: boolean;
  isSchemaRoot?: boolean;
  initialExpanded?: () => ReadonlyMap<string, boolean>;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure?: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onRestoreFromTrash?: (node: NodeAddress) => void;
  children: ReactNode;
}>;

export function NodeTreeProvider({
  replica,
  paneRoot,
  closing,
  isTrashRoot = false,
  isSchemaRoot = false,
  initialExpanded,
  onOpenNode,
  onOpenConfigure = () => undefined,
  onZoomOut,
  onRestoreFromTrash = () => undefined,
  children,
}: NodeTreeProviderProps) {
  const { t } = useI18n();
  const host = useCommandHost();
  const [draftPathKey, setDraftPathKey] = useState<string>();
  const [focusFlushTick, setFocusFlushTick] = useState(0);
  const pendingCommitRef = useRef(false);
  const ephemeral = usePaneEphemeralState(replica, paneRoot, initialExpanded, () => {
    pendingCommitRef.current = true;
  });
  const focusController = useMemo(() => new FocusController(), [replica, paneRoot]);
  const paneRef = useRef<HTMLDivElement>(null);
  const focusSequence = useRef(0);
  const draftPathKeyRef = useRef<string | undefined>(undefined);
  draftPathKeyRef.current = draftPathKey;
  const callbacksRef = useRef({ onOpenNode, onOpenConfigure, onZoomOut, onRestoreFromTrash });
  callbacksRef.current = { onOpenNode, onOpenConfigure, onZoomOut, onRestoreFromTrash };
  const goalColumn = useRef<{ x: number | undefined; column: number } | undefined>(undefined);
  const { clearInlineTag } = host;

  const stableOpenNode = useCallback((node: NodeAddress) => callbacksRef.current.onOpenNode(node), []);
  const stableOpenConfigure = useCallback((node: NodeAddress) => callbacksRef.current.onOpenConfigure(node), []);
  const stableZoomOut = useCallback(() => callbacksRef.current.onZoomOut(), []);
  const stableRestoreFromTrash = useCallback((node: NodeAddress) => callbacksRef.current.onRestoreFromTrash(node), []);

  useEffect(() => {
    setDraftPathKey(undefined);
    goalColumn.current = undefined;
    clearInlineTag();
  }, [clearInlineTag, replica, paneRoot]);

  useEffect(() => replica.subscribeChanges(() => void (pendingCommitRef.current = true)), [replica]);

  useLayoutEffect(() => {
    pendingCommitRef.current = false;
    focusController.flushPending();
  }, [focusFlushTick, draftPathKey, ephemeral.expandedByPath, ephemeral.hiddenFieldsVersion, focusController]);

  const needsCaretX = useCallback(() => goalColumn.current === undefined, []);
  const resetGoal = useCallback(() => void (goalColumn.current = undefined), []);

  const directFocus = useCallback(
    (node: NodeAddress, offset: number, end?: number, pathKey?: string, fallback?: FocusFallback) => {
      goalColumn.current = undefined;
      const wait = pendingCommitRef.current;
      focusController.focusAfterCommit(
        { key: stableAddressKey(replica, node), pathKey, offset, end, fallback, sequence: ++focusSequence.current },
        wait,
      );
      if (wait) {
        setFocusFlushTick((tick) => tick + 1);
      }
    },
    [focusController, replica],
  );
  const focusPath = useCallback(
    (pathKey: string, offset: number, end?: number) => {
      goalColumn.current = undefined;
      focusController.focusNow({ key: leafKeyOf(pathKey), pathKey, offset, end, sequence: ++focusSequence.current });
    },
    [focusController],
  );
  const moveFocusVertical = useCallback(
    (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => {
      const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
      focusController.focusNow({
        key: stableAddressKey(replica, node),
        pathKey,
        offset: goal.column,
        targetX: goal.x,
        fromDirection: direction,
        sequence: ++focusSequence.current,
      });
    },
    [focusController, replica],
  );
  const moveFocusVerticalPath = useCallback(
    (pathKey: string, direction: "up" | "down", range: LineRange) => {
      const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
      focusController.focusNow({
        key: leafKeyOf(pathKey),
        pathKey,
        offset: goal.column,
        targetX: goal.x,
        fromDirection: direction,
        sequence: ++focusSequence.current,
      });
    },
    [focusController],
  );
  const resolveVerticalTarget = useCallback(
    (pathKey: string, direction: "up" | "down") => resolveVerticalNavTarget(paneRef.current, pathKey, direction),
    [],
  );
  const activateDraft = useCallback(
    (parentPathKey: string) => {
      goalColumn.current = undefined;
      const key = draftFocusKey(parentPathKey);
      pendingCommitRef.current = true;
      setDraftPathKey(parentPathKey);
      focusController.focusAfterCommit({ key, pathKey: key, offset: 0, sequence: ++focusSequence.current }, true);
    },
    [focusController],
  );
  const clearDraft = useCallback(() => {
    if (draftPathKeyRef.current !== undefined) {
      pendingCommitRef.current = true;
    }
    setDraftPathKey(undefined);
  }, []);
  const history = useCallback(
    (action: "undo" | "redo") => (action === "undo" ? replica.undo() : replica.redo()),
    [replica],
  );
  const copyReference = useCallback(
    (node: NodeAddress, label: string, writeOs: boolean): CopyReferencePayload | undefined =>
      host.copyReference(replica, node, label, writeOs),
    [host, replica],
  );
  const pasteInParent = useCallback(
    (parent: NodeAddress, parentPath: NodePath, explicit?: NodeReference) => {
      const reference = explicit ?? readReferenceClipboard();
      if (reference === undefined) {
        toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
        return;
      }
      const inserted = pasteReference(replica, reference, { kind: "insert", parent }, t);
      if (inserted !== undefined) {
        clearDraft();
        const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, inserted.node)));
        directFocus(inserted.node, runsTextLength(replica.readNodeHeader(inserted.node).name), undefined, targetPath);
      }
    },
    [clearDraft, directFocus, replica, t],
  );
  const pasteAtRow = useCallback(
    (row: TreeRow, explicit?: NodeReference) => {
      const reference = explicit ?? readReferenceClipboard();
      if (reference === undefined) {
        toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
        return;
      }
      const inserted = pasteReference(replica, reference, { kind: "atRow", row: row.line }, t);
      if (inserted !== undefined) {
        const targetPath = pathKeyOf(extendPath(row.path.slice(0, -1), stableAddressKey(replica, inserted.node)));
        directFocus(inserted.node, runsTextLength(replica.readNodeHeader(inserted.node).name), undefined, targetPath);
      }
    },
    [directFocus, replica, t],
  );
  const handleTagTrigger = useCallback(
    (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => {
      host.handleTagTrigger(replica, row.line.node, trigger, anchor, (acceptedHost, caret) => {
        const updated = isProjected(acceptedHost)
          ? replica
              .readOutline(row.line.parent)
              .rows.find((candidate) => stableAddressKey(replica, candidate.node) === row.key)
          : undefined;
        directFocus(updated?.node ?? acceptedHost, caret, undefined, row.pathKey);
      });
    },
    [directFocus, host, replica],
  );

  const value: NodeTreePane = useMemo(
    () => ({
      replica,
      paneRoot,
      closing,
      isTrashRoot,
      isSchemaRoot,
      ...ephemeral,
      focusController,
      draftPathKey,
      directFocus,
      focusPath,
      moveFocusVertical,
      moveFocusVerticalPath,
      resolveVerticalTarget,
      needsCaretX,
      resetGoal,
      activateDraft,
      clearDraft,
      copyReference,
      pasteInParent,
      pasteAtRow,
      handleTagTrigger,
      onOpenNode: stableOpenNode,
      onOpenConfigure: stableOpenConfigure,
      onZoomOut: stableZoomOut,
      onRestoreFromTrash: stableRestoreFromTrash,
      history,
    }),
    // prettier-ignore
    [activateDraft, clearDraft, closing, copyReference, directFocus, draftPathKey, ephemeral, focusController, focusPath, handleTagTrigger, history, isSchemaRoot, isTrashRoot, moveFocusVertical, moveFocusVerticalPath, needsCaretX, paneRoot, pasteAtRow, pasteInParent, replica, resetGoal, resolveVerticalTarget, stableOpenConfigure, stableOpenNode, stableRestoreFromTrash, stableZoomOut],
  );

  return (
    <NodeTreePaneContext.Provider value={value}>
      <div className="lode-pane-root" ref={paneRef}>
        {children}
      </div>
    </NodeTreePaneContext.Provider>
  );
}
