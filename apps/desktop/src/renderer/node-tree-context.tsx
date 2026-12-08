// Purpose: Provides pane-scoped node UI state (path-keyed expansion, focus, selection seam, drafts, and a single overlay host) shared across Outline, Table, and nested views.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { addressKey, type NodeAddress, type Workspace } from "@lode/core";
import type { Focus, LineRange } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { OutlineOverlays } from "./outline-overlays.tsx";
import { useOutlineInteractions } from "./use-outline-interactions.ts";
import { extendPath, pathKeyOf } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type NodeTreePane = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  paneRoot: NodeAddress;
  closing: boolean;
  isTrashRoot: boolean;
  isSchemaRoot: boolean;
  pinFor: PinFor;
  expandedByPath: ReadonlyMap<string, boolean>;
  selectedPaths: ReadonlySet<string>;
  focus: Focus | undefined;
  draftPathKey: string | undefined;
  interactions: ReturnType<typeof useOutlineInteractions>;
  setExpanded: (pathKey: string, open: boolean) => void;
  setSelectedPaths: (next: ReadonlySet<string>) => void;
  directFocus: (pathKey: string, offset: number, end?: number) => void;
  moveFocusVertical: (pathKey: string, direction: "up" | "down", range: LineRange) => void;
  resolveVerticalTarget: (pathKey: string, direction: "up" | "down") => string | undefined;
  resetGoal: () => void;
  activateDraft: (parentPathKey: string) => void;
  clearDraft: () => void;
  onOpenNode: (node: NodeAddress) => void;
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

type NodeTreeProviderProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  paneRoot: NodeAddress;
  closing: boolean;
  isTrashRoot?: boolean;
  isSchemaRoot?: boolean;
  pinFor: PinFor;
  initialExpanded?: () => ReadonlyMap<string, boolean>;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onRestoreFromTrash?: (node: NodeAddress) => void;
  children: ReactNode;
}>;

export function NodeTreeProvider({
  sessions,
  replica,
  paneRoot,
  closing,
  isTrashRoot = false,
  isSchemaRoot = false,
  pinFor,
  initialExpanded,
  onOpenNode,
  onZoomOut,
  onRestoreFromTrash = () => undefined,
  children,
}: NodeTreeProviderProps) {
  const [focus, setFocus] = useState<Focus>();
  const [draftPathKey, setDraftPathKey] = useState<string>();
  const [expandedByPath, setExpandedByPath] = useState<ReadonlyMap<string, boolean>>(
    () => initialExpanded?.() ?? new Map<string, boolean>(),
  );
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(() => new Set<string>());
  const paneRef = useRef<HTMLDivElement>(null);
  const goalColumn = useRef<{ x: number | undefined; column: number } | undefined>(undefined);

  useEffect(() => {
    setDraftPathKey(undefined);
    setSelectedPaths(new Set<string>());
    goalColumn.current = undefined;
  }, [replica, paneRoot]);

  const resetGoal = () => {
    goalColumn.current = undefined;
  };
  const directFocus = (pathKey: string, offset: number, end?: number) => {
    goalColumn.current = undefined;
    setFocus((previous) => ({ key: pathKey, offset, end, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const moveFocusVertical = (pathKey: string, direction: "up" | "down", range: LineRange) => {
    goalColumn.current ??= { x: range.caretX, column: range.start };
    const goal = goalColumn.current;
    setFocus((previous) => ({
      key: pathKey,
      offset: goal.column,
      targetX: goal.x,
      fromDirection: direction,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  };
  const resolveVerticalTarget = (pathKey: string, direction: "up" | "down"): string | undefined => {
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
  };
  const activateDraft = (parentPathKey: string) => {
    goalColumn.current = undefined;
    setDraftPathKey(parentPathKey);
    setFocus((previous) => ({
      key: draftFocusKey(parentPathKey),
      offset: 0,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  };
  const clearDraft = () => setDraftPathKey(undefined);
  const setExpanded = (pathKey: string, open: boolean) => {
    setExpandedByPath((current) => (current.get(pathKey) === open ? current : new Map(current).set(pathKey, open)));
  };
  const history = (action: "undo" | "redo") => (action === "undo" ? replica.undo() : replica.redo());

  const interactions = useOutlineInteractions({
    replica,
    root: paneRoot,
    closing,
    directFocus,
    clearDraft,
  });

  const value: NodeTreePane = {
    sessions,
    replica,
    paneRoot,
    closing,
    isTrashRoot,
    isSchemaRoot,
    pinFor,
    expandedByPath,
    selectedPaths,
    focus,
    draftPathKey,
    interactions,
    setExpanded,
    setSelectedPaths,
    directFocus,
    moveFocusVertical,
    resolveVerticalTarget,
    resetGoal,
    activateDraft,
    clearDraft,
    onOpenNode,
    onZoomOut,
    onRestoreFromTrash,
    history,
  };

  return (
    <NodeTreePaneContext.Provider value={value}>
      <div className="lode-pane-root" ref={paneRef}>
        {children}
      </div>
      <OutlineOverlays
        interactions={interactions}
        isSchemaRoot={isSchemaRoot}
        onCreatedSupertag={(node, caret) => {
          const createdPath = pathKeyOf(extendPath([addressKey(paneRoot)], addressKey(node)));
          setExpanded(createdPath, true);
          directFocus(createdPath, caret);
        }}
        replica={replica}
        sessions={sessions}
      />
    </NodeTreePaneContext.Provider>
  );
}
