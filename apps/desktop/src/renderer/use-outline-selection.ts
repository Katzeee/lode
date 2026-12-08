// Purpose: Manages outline selection state, Shift/Cmd click selection, Shift+Arrow stepping, and cross-row drag selection.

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
import {
  EMPTY_SELECTION,
  hasSelection,
  intersectingRowPathKeys,
  isRowEffectivelySelected,
  pruneSelection,
  resolveSelectedRows,
  resolveTopLevelRows,
  selectAllVisibleRows,
  selectPathRange,
  selectSinglePath,
  stepShiftSelection,
  toggleSelectedPath,
  type OutlineSelection,
  type RowVerticalBounds,
} from "./outline-selection.ts";
import type { TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  visible: readonly TreeRow[];
  rootRef: RefObject<HTMLDivElement | null>;
  onActivateSurface: () => void;
}>;

export function useOutlineSelection({ replica, root, visible, rootRef, onActivateSurface }: Options) {
  const [rawSelection, setRawSelection] = useState<OutlineSelection>(EMPTY_SELECTION);
  const [focusedPathKey, setFocusedPathKey] = useState<string>();
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const visibleKeysRef = useRef<ReadonlySet<string>>(new Set());
  visibleKeysRef.current = new Set(visible.map((row) => row.pathKey));

  useEffect(() => {
    setRawSelection(EMPTY_SELECTION);
    setFocusedPathKey(undefined);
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
      setRawSelection({
        paths: new Set(matched.map((row) => row.pathKey)),
        anchorKey: matched[0]!.pathKey,
        focusKey: matched.at(-1)!.pathKey,
        direction: "forward",
      });
      setFocusedPathKey(matched.at(-1)!.pathKey);
    }
  }, [visible]);

  const selection = useMemo(() => pruneSelection(rawSelection, visible), [rawSelection, visible]);
  const selectedRows = useMemo(() => resolveSelectedRows(selection, visible), [selection, visible]);
  const selectedTopLevel = useMemo(() => resolveTopLevelRows(selection, visible), [selection, visible]);

  const clearSelection = useCallback(() => setRawSelection(EMPTY_SELECTION), []);
  const clearFocus = useCallback(() => setFocusedPathKey(undefined), []);
  const selectSingle = useCallback((pathKey: string) => {
    setRawSelection(selectSinglePath(pathKey));
    setFocusedPathKey(pathKey);
  }, []);
  const retainSelectionPaths = useCallback((paths: readonly string[]) => {
    pendingRetainPaths.current = paths;
  }, []);

  const stepSelection = useCallback(
    (row: TreeRow, direction: "up" | "down") => {
      setRawSelection((current) => {
        const next = stepShiftSelection(pruneSelection(current, visible), visible, row.pathKey, direction);
        if (next.focusKey !== undefined) {
          setFocusedPathKey(next.focusKey);
        }
        return next;
      });
      window.getSelection()?.removeAllRanges();
    },
    [visible],
  );

  const stepSelectionFromActive = useCallback(
    (direction: "up" | "down"): boolean => {
      if (!hasSelection(selection) || selectedTopLevel.length === 0) {
        return false;
      }
      stepSelection(selectedTopLevel[0]!, direction);
      return true;
    },
    [selectedTopLevel, selection, stepSelection],
  );

  const selectAll = useCallback(
    (row?: TreeRow) => {
      setRawSelection((current) =>
        selectAllVisibleRows(pruneSelection(current, visible), visible, row?.pathKey ?? focusedPathKey),
      );
      window.getSelection()?.removeAllRanges();
    },
    [focusedPathKey, visible],
  );

  const onRowFocus = useCallback(
    (row: TreeRow) => {
      if (hasSelection(selection) && !isRowEffectivelySelected(selection, row.pathKey)) {
        setRawSelection(EMPTY_SELECTION);
      }
      setFocusedPathKey(row.pathKey);
      onActivateSurface();
    },
    [onActivateSurface, selection],
  );

  const blurActiveElement = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }
      onActivateSurface();
      if (event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        blurActiveElement();
        const anchor = selection.anchorKey ?? focusedPathKey ?? row.pathKey;
        setRawSelection(selectPathRange(visible, anchor, row.pathKey));
        setFocusedPathKey(row.pathKey);
        window.getSelection()?.removeAllRanges();
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        blurActiveElement();
        setRawSelection((current) => toggleSelectedPath(pruneSelection(current, visible), row.pathKey));
        setFocusedPathKey(row.pathKey);
        window.getSelection()?.removeAllRanges();
        return;
      }
      if (hasSelection(selection)) {
        setRawSelection(EMPTY_SELECTION);
      }
      setFocusedPathKey(row.pathKey);
    },
    [focusedPathKey, onActivateSurface, selection, visible],
  );

  const onRootMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      event.stopPropagation();
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("button, input, textarea, [role='checkbox']") !== null) {
        return;
      }
      const container = rootRef.current;
      if (container === null) {
        return;
      }
      const startedInTextbox = target?.closest('[role="textbox"]') !== null;
      const startRowKey = target?.closest<HTMLElement>("[data-outline-row]")?.dataset.outlineRow;
      const startY = event.clientY;
      let dragActive = false;

      const collectRowBounds = (): RowVerticalBounds[] => {
        const bounds: RowVerticalBounds[] = [];
        for (const el of container.querySelectorAll<HTMLElement>("[data-outline-row]")) {
          const pathKey = el.dataset.outlineRow;
          if (pathKey !== undefined && visibleKeysRef.current.has(pathKey)) {
            const rect = el.getBoundingClientRect();
            bounds.push({ pathKey, top: rect.top, bottom: rect.bottom });
          }
        }
        return bounds;
      };

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!dragActive && Math.abs(moveEvent.clientY - startY) < 4) {
          return;
        }
        const hits = intersectingRowPathKeys(
          collectRowBounds(),
          Math.min(startY, moveEvent.clientY),
          Math.max(startY, moveEvent.clientY),
        );
        if (!dragActive) {
          const crossedMultiple =
            hits.length > 1 || (hits.length === 1 && startRowKey !== undefined && hits[0] !== startRowKey);
          if ((startedInTextbox && !crossedMultiple) || hits.length === 0) {
            return;
          }
          dragActive = true;
          blurActiveElement();
          onActivateSurface();
          window.getSelection()?.removeAllRanges();
        }
        if (hits.length > 0) {
          const direction = moveEvent.clientY >= startY ? "forward" : "backward";
          setRawSelection({
            paths: new Set(hits),
            anchorKey: direction === "forward" ? hits[0] : hits.at(-1),
            focusKey: direction === "forward" ? hits.at(-1) : hits[0],
            direction,
          });
          window.getSelection()?.removeAllRanges();
        }
      };

      const cleanup = () => {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", cleanup);
        document.removeEventListener("keydown", onDragKeyDown, true);
      };
      const onDragKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          setRawSelection(EMPTY_SELECTION);
          cleanup();
        }
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", cleanup);
      document.addEventListener("keydown", onDragKeyDown, true);
    },
    [onActivateSurface, rootRef],
  );

  return {
    selection,
    selectedRows,
    selectedTopLevel,
    focusedPathKey,
    clearSelection,
    clearFocus,
    selectSingle,
    retainSelectionPaths,
    stepSelection,
    stepSelectionFromActive,
    selectAll,
    onRowFocus,
    onRowMouseDown,
    onRootMouseDown,
  };
}
