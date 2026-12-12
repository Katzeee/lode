// Purpose: Runs unified Pane-wide marquee drag selection across spine rows, supporting inside-row and blank-page starts with strict text/item mutual exclusion.

import { useCallback, useEffect, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { setItemSelection } from "@cairn/input";
import {
  clearSelection,
  hasSelection,
  intersectingRowPathKeys,
  type OutlineSelection,
  type RowVerticalBounds,
} from "./outline-selection.ts";

const MARQUEE_BLOCKED_SELECTOR = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="button"]',
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "header",
  "nav",
].join(", ");

type Options = Readonly<{
  paneRef: RefObject<HTMLDivElement | null>;
  getSpineKeys: () => ReadonlySet<string>;
  selectionRef: RefObject<OutlineSelection>;
  onActivatePane: () => void;
  dismissTextCaret: () => void;
  setRawSelection: (updater: (current: OutlineSelection) => OutlineSelection) => void;
}>;

export function useOutlineMarquee({
  paneRef,
  getSpineKeys,
  selectionRef,
  onActivatePane,
  dismissTextCaret,
  setRawSelection,
}: Options) {
  const beginMarqueeDrag = useCallback(
    (nativeEvent: MouseEvent, startedOutsideRows: boolean) => {
      if (
        nativeEvent.button !== 0 ||
        nativeEvent.shiftKey ||
        nativeEvent.metaKey ||
        nativeEvent.ctrlKey ||
        nativeEvent.altKey
      ) {
        return;
      }
      const target = nativeEvent.target instanceof HTMLElement ? nativeEvent.target : null;
      if (target?.closest(MARQUEE_BLOCKED_SELECTOR) !== null) {
        return;
      }
      const container = paneRef.current;
      if (container === null) {
        return;
      }
      const spineKeys = getSpineKeys();
      if (spineKeys.size === 0) {
        return;
      }
      const findEnclosingSpineRowKey = (el: HTMLElement | null): string | undefined => {
        let current = el?.closest<HTMLElement>("[data-outline-row]") ?? null;
        while (current !== null && container.contains(current)) {
          const key = current.dataset.outlineRow;
          if (key !== undefined && spineKeys.has(key)) {
            return key;
          }
          current = current.parentElement?.closest<HTMLElement>("[data-outline-row]") ?? null;
        }
        return undefined;
      };
      const startedInTextbox = !startedOutsideRows && target?.closest('[role="textbox"]') !== null;
      const startRowKey = startedOutsideRows ? undefined : findEnclosingSpineRowKey(target);
      const startY = nativeEvent.clientY;
      let dragActive = false;

      const collectSpineBounds = (): RowVerticalBounds[] => {
        const liveSpine = getSpineKeys();
        const bounds: RowVerticalBounds[] = [];
        for (const el of container.querySelectorAll<HTMLElement>("[data-outline-row]")) {
          const pathKey = el.dataset.outlineRow;
          if (pathKey !== undefined && liveSpine.has(pathKey)) {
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
          collectSpineBounds(),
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
          dismissTextCaret();
          onActivatePane();
        }
        if (hits.length === 0) {
          setRawSelection((existing) => clearSelection(existing));
        } else {
          const direction = moveEvent.clientY >= startY ? "forward" : "backward";
          setRawSelection((existing) =>
            setItemSelection(
              existing,
              hits,
              direction,
              direction === "forward" ? hits[0] : hits.at(-1),
              direction === "forward" ? hits.at(-1) : hits[0],
            ),
          );
        }
        window.getSelection()?.removeAllRanges();
      };

      const onMouseUp = () => {
        if (startedOutsideRows && !dragActive && hasSelection(selectionRef.current)) {
          setRawSelection((existing) => clearSelection(existing));
        }
        cleanup();
      };
      const cleanup = () => {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        document.removeEventListener("keydown", onDragKeyDown, true);
      };
      const onDragKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          setRawSelection((existing) => clearSelection(existing));
          cleanup();
        }
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
      document.addEventListener("keydown", onDragKeyDown, true);
    },
    [dismissTextCaret, getSpineKeys, onActivatePane, paneRef, selectionRef, setRawSelection],
  );

  const onViewRootMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      beginMarqueeDrag(event.nativeEvent, false);
    },
    [beginMarqueeDrag],
  );

  // Starting a drag in blank <main> whitespace outside any outline row shares the exact same marquee pipeline.
  useEffect(() => {
    const pageHost = paneRef.current?.closest<HTMLElement>("main");
    if (pageHost == null) {
      return;
    }
    const onMainMouseDown = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target !== null &&
        (paneRef.current?.contains(target) === true || target.closest("[data-outline-row]") !== null)
      ) {
        return;
      }
      beginMarqueeDrag(event, true);
    };
    pageHost.addEventListener("mousedown", onMainMouseDown);
    return () => pageHost.removeEventListener("mousedown", onMainMouseDown);
  }, [beginMarqueeDrag, paneRef]);

  return { onViewRootMouseDown };
}
