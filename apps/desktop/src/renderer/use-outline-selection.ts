// Purpose: Manages three-state outline selection (cursor, batch selection, transient context anchor), Shift/Cmd click, Shift+Arrow stepping, and delegates marquee drag.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { setItemSelection } from "@cairn/input";
import type { FocusController } from "./focus-controller.ts";
import {
  clearSelection,
  EMPTY_SELECTION,
  hasSelection,
  pruneSelection,
  resolveSelectedRows,
  resolveTopLevelRows,
  selectAllVisibleRows,
  selectionPaths,
  selectPathRange,
  selectSinglePath,
  setContextAnchor,
  setCursor,
  shouldClearSelectionOnFocusTarget,
  stepShiftSelection,
  toggleSelectedPath,
  type OutlineSelection,
} from "./outline-selection.ts";
import { useOutlineMarquee } from "./use-outline-marquee.ts";
import type { TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  rootRef: RefObject<HTMLDivElement | null>;
  focusController: FocusController;
  allowPageMarquee?: boolean;
  delegateMultiSelectToParent?: boolean;
  onActivateSurface: () => void;
}>;

const dismissTextCaret = () => {
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[role="textbox"]') !== null) {
    document.activeElement.blur();
  }
  window.getSelection()?.removeAllRanges();
};

export function useOutlineSelection({
  replica,
  root,
  visible,
  visibleIndex,
  rootRef,
  focusController,
  allowPageMarquee = false,
  delegateMultiSelectToParent = false,
  onActivateSurface,
}: Options) {
  const [rawSelection, setRawSelection] = useState<OutlineSelection>(EMPTY_SELECTION);
  const focusedPathKeyRef = useRef<string | undefined>(undefined);
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const visibleIndexRef = useRef(visibleIndex);
  visibleIndexRef.current = visibleIndex;

  useEffect(() => {
    setRawSelection(EMPTY_SELECTION);
    focusedPathKeyRef.current = undefined;
  }, [replica, root]);

  useEffect(() => {
    const retained = pendingRetainPaths.current;
    if (retained === undefined) {
      return;
    }
    pendingRetainPaths.current = undefined;
    const retainedSet = new Set(retained);
    const matched = visible.filter((row) => retainedSet.has(row.pathKey));
    if (matched.length > 0) {
      setRawSelection((current) =>
        setItemSelection(
          current,
          matched.map((row) => row.pathKey),
          "forward",
          matched[0]!.pathKey,
          matched.at(-1)!.pathKey,
        ),
      );
      focusedPathKeyRef.current = matched.at(-1)!.pathKey;
    }
  }, [visible]);

  const selection = useMemo(() => pruneSelection(rawSelection, visible), [rawSelection, visible]);
  const selectedRows = useMemo(() => resolveSelectedRows(selection, visible), [selection, visible]);
  const selectedTopLevel = useMemo(() => resolveTopLevelRows(selection, visible), [selection, visible]);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const selectionActive = hasSelection(selection);

  // Single selection-lifetime boundary: while rows are selected, focusing any non-overlay element
  // outside an explicitly selected row's own textbox exits row selection.
  useEffect(() => {
    if (!selectionActive) {
      return;
    }
    const onDocumentFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) {
        return;
      }
      const container = rootRef.current;
      const inOverlay = target.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
      const textbox = target.closest<HTMLElement>('[role="textbox"]');
      const rowEl =
        textbox !== null && container !== null && container.contains(textbox)
          ? textbox.closest<HTMLElement>("[data-outline-row]")
          : null;
      const isOwnRowTextbox = rowEl !== null && container !== null && container.contains(rowEl);
      if (
        shouldClearSelectionOnFocusTarget(selectionRef.current, {
          inOverlay,
          isOwnRowTextbox,
          rowPathKey: isOwnRowTextbox ? rowEl.dataset.outlineRow : undefined,
        })
      ) {
        setRawSelection((current) => clearSelection(current));
      }
    };
    document.addEventListener("focusin", onDocumentFocusIn);
    return () => document.removeEventListener("focusin", onDocumentFocusIn);
  }, [rootRef, selectionActive]);

  const getFocusedPathKey = useCallback(() => focusedPathKeyRef.current, []);
  const clearRowSelection = useCallback(() => setRawSelection((current) => clearSelection(current)), []);
  const clearFocus = useCallback(() => {
    focusedPathKeyRef.current = undefined;
  }, []);
  const selectSingle = useCallback((pathKey: string) => {
    setRawSelection((current) => selectSinglePath(pathKey, current));
    focusedPathKeyRef.current = pathKey;
  }, []);
  const retainSelectionPaths = useCallback((paths: readonly string[]) => {
    pendingRetainPaths.current = paths;
  }, []);
  const onContextMenuOpenChange = useCallback((row: TreeRow, open: boolean) => {
    setRawSelection((current) => {
      if (open) {
        return setContextAnchor(current, row.pathKey);
      }
      return current.contextAnchor === row.pathKey ? setContextAnchor(current, undefined) : current;
    });
  }, []);

  const stepSelection = useCallback((row: TreeRow, direction: "up" | "down"): boolean => {
    const rows = visibleRef.current;
    const before = pruneSelection(selectionRef.current, rows);
    const next = stepShiftSelection(before, rows, row.pathKey, direction);
    if (next === before) {
      return false;
    }
    setRawSelection(next);
    if (next.selection.kind === "items" && next.selection.focusKey !== undefined) {
      focusedPathKeyRef.current = next.selection.focusKey;
    }
    window.getSelection()?.removeAllRanges();
    return true;
  }, []);

  const expandSelectionFromRow = useCallback((row: TreeRow, direction: "up" | "down"): boolean => {
    const rows = visibleRef.current;
    const next = stepShiftSelection(selectSinglePath(row.pathKey, selectionRef.current), rows, row.pathKey, direction);
    setRawSelection(next);
    if (next.selection.kind === "items" && next.selection.focusKey !== undefined) {
      focusedPathKeyRef.current = next.selection.focusKey;
    }
    window.getSelection()?.removeAllRanges();
    return true;
  }, []);

  const stepSelectionFromActive = useCallback(
    (direction: "up" | "down"): boolean =>
      hasSelection(selectionRef.current) && selectedTopLevel.length > 0
        ? stepSelection(selectedTopLevel[0]!, direction)
        : false,
    [selectedTopLevel, stepSelection],
  );

  const selectAll = useCallback((row?: TreeRow) => {
    const rows = visibleRef.current;
    setRawSelection((current) =>
      selectAllVisibleRows(pruneSelection(current, rows), rows, row?.pathKey ?? focusedPathKeyRef.current),
    );
    window.getSelection()?.removeAllRanges();
  }, []);

  const onRowFocus = useCallback(
    (row: TreeRow) => {
      focusController.abortPending();
      const paths = selectionPaths(selectionRef.current);
      setRawSelection((current) =>
        setCursor(paths.size > 0 && !paths.has(row.pathKey) ? clearSelection(current) : current, {
          itemKey: row.pathKey,
        }),
      );
      focusedPathKeyRef.current = row.pathKey;
      onActivateSurface();
    },
    [delegateMultiSelectToParent, focusController, onActivateSurface],
  );

  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }
      if (delegateMultiSelectToParent && (event.shiftKey || event.metaKey || event.ctrlKey)) {
        return;
      }
      focusController.abortPending();
      onActivateSurface();
      const current = selectionRef.current;
      const rows = visibleRef.current;
      if (event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        dismissTextCaret();
        const existingAnchor = current.selection.kind === "items" ? current.selection.anchorKey : undefined;
        const anchor = existingAnchor ?? focusedPathKeyRef.current ?? row.pathKey;
        setRawSelection(selectPathRange(rows, anchor, row.pathKey, current));
        focusedPathKeyRef.current = row.pathKey;
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        dismissTextCaret();
        setRawSelection((existing) => toggleSelectedPath(pruneSelection(existing, rows), row.pathKey));
        focusedPathKeyRef.current = row.pathKey;
        return;
      }
      if (hasSelection(current)) {
        setRawSelection((existing) => clearSelection(existing));
      }
      focusedPathKeyRef.current = row.pathKey;
    },
    [delegateMultiSelectToParent, focusController, onActivateSurface],
  );

  const { onRootMouseDown } = useOutlineMarquee({
    rootRef,
    visibleIndexRef,
    selectionRef,
    allowPageMarquee,
    onActivateSurface,
    dismissTextCaret,
    setRawSelection,
  });

  return {
    selection,
    contextAnchor: selection.contextAnchor,
    selectedRows,
    selectedTopLevel,
    getFocusedPathKey,
    clearSelection: clearRowSelection,
    clearFocus,
    selectSingle,
    retainSelectionPaths,
    onContextMenuOpenChange,
    stepSelection,
    expandSelectionFromRow,
    stepSelectionFromActive,
    selectAll,
    onRowFocus,
    onRowMouseDown,
    onRootMouseDown,
  };
}
