// Purpose: Provides pane-scoped node UI state (materialization-invariant path-keyed expansion, focus, drafts, reference paste, and vertical navigation) shared across Outline, Table, and nested views.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isProjected, type NodeAddress, type NodeReference, type Workspace } from "@lode/core";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { readReferenceClipboard } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import type { CopyReferencePayload, Focus, LineRange } from "./line-editor.tsx";
import { pasteReference } from "./reference-dialogs.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { usePaneEphemeralState } from "./use-pane-ephemeral-state.ts";
import {
  extendPath,
  pathKeyOf,
  plainText,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

export type NodeTreePane = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  closing: boolean;
  isTrashRoot: boolean;
  isSchemaRoot: boolean;
  expandedByPath: ReadonlyMap<string, boolean>;
  revealedHiddenFields: ReadonlySet<string>;
  openQueryEditors: ReadonlySet<string>;
  focus: Focus | undefined;
  draftPathKey: string | undefined;
  setExpanded: (pathKey: string, open: boolean) => void;
  revealHiddenField: (fieldKey: string) => void;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  focusPath: (pathKey: string, offset: number, end?: number) => void;
  moveFocusVertical: (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => void;
  moveFocusVerticalPath: (pathKey: string, direction: "up" | "down", range: LineRange) => void;
  resolveVerticalTarget: (pathKey: string, direction: "up" | "down") => string | undefined;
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

export const draftFocusKey = (parentPathKey: string): string => `__lode_draft__:${parentPathKey}`;

const leafKeyOf = (pathKey: string): string => {
  const slash = pathKey.lastIndexOf("/");
  return slash >= 0 ? pathKey.slice(slash + 1) : pathKey;
};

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
  const [focus, setFocus] = useState<Focus>();
  const [draftPathKey, setDraftPathKey] = useState<string>();
  const ephemeral = usePaneEphemeralState(replica, paneRoot, initialExpanded);
  const paneRef = useRef<HTMLDivElement>(null);
  const goalColumn = useRef<{ x: number | undefined; column: number } | undefined>(undefined);
  const { clearInlineTag } = host;

  useEffect(() => {
    setDraftPathKey(undefined);
    goalColumn.current = undefined;
    clearInlineTag();
  }, [clearInlineTag, replica, paneRoot]);

  const resetGoal = useCallback(() => {
    goalColumn.current = undefined;
  }, []);

  const directFocus = useCallback(
    (node: NodeAddress, offset: number, end?: number, pathKey?: string) => {
      goalColumn.current = undefined;
      const key = stableAddressKey(replica, node);
      setFocus((previous) => ({ key, pathKey, offset, end, sequence: (previous?.sequence ?? 0) + 1 }));
    },
    [replica],
  );

  const focusPath = useCallback((pathKey: string, offset: number, end?: number) => {
    goalColumn.current = undefined;
    setFocus((previous) => ({
      key: leafKeyOf(pathKey),
      pathKey,
      offset,
      end,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  }, []);

  const moveFocusVertical = useCallback(
    (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => {
      const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
      const key = stableAddressKey(replica, node);
      setFocus((previous) => ({
        key,
        pathKey,
        offset: goal.column,
        targetX: goal.x,
        fromDirection: direction,
        sequence: (previous?.sequence ?? 0) + 1,
      }));
    },
    [replica],
  );

  const moveFocusVerticalPath = useCallback((pathKey: string, direction: "up" | "down", range: LineRange) => {
    const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
    setFocus((previous) => ({
      key: leafKeyOf(pathKey),
      pathKey,
      offset: goal.column,
      targetX: goal.x,
      fromDirection: direction,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  }, []);

  const resolveVerticalTarget = useCallback((pathKey: string, direction: "up" | "down"): string | undefined => {
    const container = paneRef.current;
    if (container === null) {
      return undefined;
    }
    const items = [...container.querySelectorAll<HTMLElement>("[data-nav-key]")];
    const index = items.findIndex((element) => element.dataset.navKey === pathKey);
    if (index < 0) {
      return undefined;
    }
    const next = direction === "up" ? items[index - 1] : items[index + 1];
    return next?.dataset.navKey;
  }, []);

  const activateDraft = useCallback((parentPathKey: string) => {
    goalColumn.current = undefined;
    setDraftPathKey(parentPathKey);
    setFocus((previous) => ({
      key: draftFocusKey(parentPathKey),
      offset: 0,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  }, []);

  const clearDraft = useCallback(() => setDraftPathKey(undefined), []);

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
        directFocus(inserted.node, plainText(replica.readNodeHeader(inserted.node).name).length, undefined, targetPath);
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
        directFocus(inserted.node, plainText(replica.readNodeHeader(inserted.node).name).length, undefined, targetPath);
      }
    },
    [directFocus, replica, t],
  );

  const handleTagTrigger = useCallback(
    (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => {
      host.handleTagTrigger(replica, row.line.node, trigger, anchor, (acceptedHost, caret) => {
        const updated = isProjected(acceptedHost)
          ? replica.readOutline(row.line.parent).rows[row.siblingIndex]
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
      focus,
      draftPathKey,
      directFocus,
      focusPath,
      moveFocusVertical,
      moveFocusVerticalPath,
      resolveVerticalTarget,
      resetGoal,
      activateDraft,
      clearDraft,
      copyReference,
      pasteInParent,
      pasteAtRow,
      handleTagTrigger,
      onOpenNode,
      onOpenConfigure,
      onZoomOut,
      onRestoreFromTrash,
      history,
    }),
    [
      activateDraft,
      clearDraft,
      closing,
      copyReference,
      directFocus,
      draftPathKey,
      ephemeral,
      focus,
      focusPath,
      handleTagTrigger,
      history,
      isSchemaRoot,
      isTrashRoot,
      moveFocusVertical,
      moveFocusVerticalPath,
      onOpenConfigure,
      onOpenNode,
      onRestoreFromTrash,
      onZoomOut,
      paneRoot,
      pasteAtRow,
      pasteInParent,
      replica,
      resetGoal,
      resolveVerticalTarget,
    ],
  );

  return (
    <NodeTreePaneContext.Provider value={value}>
      <div className="lode-pane-root" ref={paneRef}>
        {children}
      </div>
    </NodeTreePaneContext.Provider>
  );
}
