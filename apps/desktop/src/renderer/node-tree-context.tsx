// Purpose: Provides pane-scoped node UI state (path-keyed expansion, FocusController, unified Pane selection & vertical navigation, drafts, and reference paste).

import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import { isProjected, type NodeAddress, type PasteOutlineOptions, type Workspace } from "@lode/core";
import { useI18n } from "../i18n/react.tsx";
import type { OutlineClipboard } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import type { FocusController } from "./focus-controller.ts";
import type { InlineSession, InlineTrigger } from "./inline-trigger.ts";
import type { FocusFallback, LineRange } from "./line-editor.tsx";
import { runWorkspaceHistory } from "./outline-actions.ts";
import { pasteClipboardRow } from "./reference-dialogs.tsx";
import type { InlineAnchorRect } from "./use-inline-completion-host.ts";
import { useNodeTreeFocus, type PaneDraftOrigin } from "./use-node-tree-focus.ts";
import { usePaneEphemeralState, type PaneEphemeralState } from "./use-pane-ephemeral-state.ts";
import { usePaneSelection, type PaneSelectionController } from "./use-pane-selection.ts";
import {
  extendPath,
  pathKeyOf,
  runsTextLength,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

export { draftFocusKey } from "./focus-controller.ts";

export type NodeTreePane = PaneEphemeralState &
  PaneSelectionController &
  Readonly<{
    replica: Workspace;
    paneRoot: NodeAddress;
    closing: boolean;
    isTrashRoot: boolean;
    isSchemaRoot: boolean;
    focusController: FocusController;
    draftPathKey: string | undefined;
    draftOrigin: PaneDraftOrigin | undefined;
    directFocus: (
      node: NodeAddress,
      offset: number,
      end?: number,
      pathKey?: string,
      fallback?: FocusFallback,
      openInlineTrigger?: InlineSession,
    ) => void;
    focusPath: (
      pathKey: string,
      offset: number,
      end?: number,
      options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
    ) => void;
    moveFocusVertical: (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => void;
    moveFocusVerticalPath: (
      pathKey: string,
      direction: "up" | "down",
      range: LineRange,
      fallbackPathKey?: string,
      options?: Readonly<{ clampNormal?: boolean; ignoreTargetX?: boolean; verticalMode?: "logical" | "display" }>,
    ) => boolean;
    needsCaretX: () => boolean;
    resetGoal: () => void;
    captureVerticalGoal: (range: LineRange) => void;
    activateDraft: (parentPathKey: string, options?: Readonly<{ preserveGoal?: boolean }>) => void;
    setDraftOrigin: (origin: PaneDraftOrigin) => void;
    clearDraftOrigin: (nextFocusedPathKey?: string) => void;
    clearDraft: (options?: Readonly<{ restoreFocus?: boolean }>) => void;
    pasteInParent: (parent: NodeAddress, parentPath: NodePath, item?: OutlineClipboard) => void;
    pasteAtRow: (row: TreeRow, item?: OutlineClipboard, options?: PasteOutlineOptions) => void;
    handleInlineTrigger: (
      editorId: symbol,
      row: TreeRow,
      trigger: InlineTrigger | undefined,
      anchor?: InlineAnchorRect,
      onDismissEditor?: () => void,
    ) => void;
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
  const paneRef = useRef<HTMLDivElement>(null);
  const markPendingRef = useRef<() => void>(() => undefined);
  const ephemeral = usePaneEphemeralState(replica, paneRoot, initialExpanded, () => markPendingRef.current());
  const focus = useNodeTreeFocus({
    replica,
    paneRoot,
    vimHost: host.vimHost,
    expandedByPath: ephemeral.expandedByPath,
    hiddenFieldsVersion: ephemeral.hiddenFieldsVersion,
    clearInlineCompletion: host.clearInlineCompletion,
  });
  markPendingRef.current = focus.markPendingCommit;
  const callbacksRef = useRef({ onOpenNode, onOpenConfigure, onZoomOut, onRestoreFromTrash });
  callbacksRef.current = { onOpenNode, onOpenConfigure, onZoomOut, onRestoreFromTrash };
  const closingRef = useRef(closing);
  closingRef.current = closing;

  const stableOpenNode = useCallback((node: NodeAddress) => callbacksRef.current.onOpenNode(node), []);
  const stableOpenConfigure = useCallback((node: NodeAddress) => callbacksRef.current.onOpenConfigure(node), []);
  const stableZoomOut = useCallback(() => callbacksRef.current.onZoomOut(), []);
  const stableRestoreFromTrash = useCallback((node: NodeAddress) => callbacksRef.current.onRestoreFromTrash(node), []);
  const history = useCallback(
    (action: "undo" | "redo") => runWorkspaceHistory(replica, action, closingRef.current),
    [replica],
  );
  const pasteInParent = useCallback(
    (parent: NodeAddress, parentPath: NodePath, item?: OutlineClipboard) => {
      if (closingRef.current) {
        return;
      }
      const inserted = pasteClipboardRow(replica, item, { kind: "insert", parent }, t);
      if (inserted !== undefined) {
        focus.clearDraft();
        const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, inserted.node)));
        focus.directFocus(
          inserted.node,
          runsTextLength(replica.readNodeHeader(inserted.node).name),
          undefined,
          targetPath,
        );
      }
    },
    [focus, replica, t],
  );
  const pasteAtRow = useCallback(
    (row: TreeRow, item?: OutlineClipboard, options?: PasteOutlineOptions) => {
      if (closingRef.current) {
        return;
      }
      const inserted = pasteClipboardRow(replica, item, { kind: "atRow", row: row.line }, t, options);
      if (inserted !== undefined) {
        const targetPath = pathKeyOf(extendPath(row.path.slice(0, -1), stableAddressKey(replica, inserted.node)));
        focus.directFocus(
          inserted.node,
          runsTextLength(replica.readNodeHeader(inserted.node).name),
          undefined,
          targetPath,
        );
      }
    },
    [focus, replica, t],
  );
  const handleInlineTrigger = useCallback(
    (
      editorId: symbol,
      row: TreeRow,
      trigger: InlineTrigger | undefined,
      anchor?: InlineAnchorRect,
      onDismissEditor?: () => void,
    ) => {
      const allowed =
        trigger === undefined
          ? true
          : trigger.kind === "mention"
            ? replica.canMentionFromText(row.line.node, undefined, row.line.parent)
            : replica.canTagFromText(row.line.node);
      if (!allowed) {
        onDismissEditor?.();
        host.handleInlineTrigger(
          editorId,
          replica,
          row.line.node,
          row.line.parent,
          undefined,
          undefined,
          () => undefined,
        );
        return;
      }
      host.handleInlineTrigger(
        editorId,
        replica,
        row.line.node,
        row.line.parent,
        trigger,
        anchor,
        ({ host: acceptedHost, caret, replacedWith }) => {
          if (replacedWith !== undefined) {
            const targetPath = pathKeyOf(extendPath(row.path.slice(0, -1), stableAddressKey(replica, replacedWith)));
            focus.directFocus(replacedWith, caret, undefined, targetPath);
            return;
          }
          const updated = isProjected(acceptedHost)
            ? replica
                .readOutline(row.line.parent)
                .rows.find((candidate) => stableAddressKey(replica, candidate.node) === row.key)
            : undefined;
          focus.directFocus(updated?.node ?? acceptedHost, caret, undefined, row.pathKey);
        },
        onDismissEditor,
      );
    },
    [focus, host, replica],
  );

  const paneSel = usePaneSelection({
    host,
    replica,
    paneRoot,
    paneRef,
    closing,
    isTrashRoot,
    focusController: focus.focusController,
    hiddenFieldCommands: ephemeral.hiddenFieldCommands,
    directFocus: focus.directFocus,
    focusPath: focus.focusPath,
    moveFocusVerticalPath: focus.moveFocusVerticalPath,
    captureVerticalGoal: focus.captureVerticalGoal,
    getVerticalGoalTarget: focus.getVerticalGoalTarget,
    resetGoal: focus.resetGoal,
    setGoalStickyEnd: focus.setGoalStickyEnd,
    setExpanded: ephemeral.setExpanded,
    activateDraft: focus.activateDraft,
    clearDraftOrigin: focus.clearDraftOrigin,
    resolveDraftRecoveryKey: focus.resolveDraftRecoveryKey,
    setQueryEditorOpen: ephemeral.setQueryEditorOpen,
    toggleQueryEditor: ephemeral.toggleQueryEditor,
    pasteAtRow,
    onOpenNode: stableOpenNode,
    onZoomOut: stableZoomOut,
    onRestoreFromTrash: stableRestoreFromTrash,
    history,
  });

  const value: NodeTreePane = useMemo(
    () => ({
      replica,
      paneRoot,
      closing,
      isTrashRoot,
      isSchemaRoot,
      ...ephemeral,
      ...paneSel,
      focusController: focus.focusController,
      draftPathKey: focus.draftPathKey,
      draftOrigin: focus.draftOrigin,
      directFocus: focus.directFocus,
      focusPath: focus.focusPath,
      moveFocusVertical: focus.moveFocusVertical,
      moveFocusVerticalPath: focus.moveFocusVerticalPath,
      needsCaretX: focus.needsCaretX,
      resetGoal: paneSel.resetNavMemory,
      captureVerticalGoal: focus.captureVerticalGoal,
      activateDraft: focus.activateDraft,
      setDraftOrigin: focus.setDraftOrigin,
      clearDraftOrigin: focus.clearDraftOrigin,
      clearDraft: focus.clearDraft,
      pasteInParent,
      pasteAtRow,
      handleInlineTrigger,
      onOpenNode: stableOpenNode,
      onOpenConfigure: stableOpenConfigure,
      onZoomOut: stableZoomOut,
      onRestoreFromTrash: stableRestoreFromTrash,
      history,
    }),
    // prettier-ignore
    [closing, ephemeral, focus, handleInlineTrigger, history, isSchemaRoot, isTrashRoot, paneRoot, paneSel, pasteAtRow, pasteInParent, replica, stableOpenConfigure, stableOpenNode, stableRestoreFromTrash, stableZoomOut],
  );

  return (
    <NodeTreePaneContext.Provider value={value}>
      <div className="lode-pane-root" ref={paneRef}>
        {children}
      </div>
    </NodeTreePaneContext.Provider>
  );
}
