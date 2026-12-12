// Purpose: Runs unified inside-outline and blank-page-margin marquee drag selection for an outline or table surface.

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
  rootRef: RefObject<HTMLDivElement | null>;
  visibleIndexRef: RefObject<ReadonlyMap<string, number>>;
  selectionRef: RefObject<OutlineSelection>;
  allowPageMarquee: boolean;
  onActivateSurface: () => void;
  dismissTextCaret: () => void;
  setRawSelection: (updater: (current: OutlineSelection) => OutlineSelection) => void;
}>;

export function useOutlineMarquee({
  rootRef,
  visibleIndexRef,
  selectionRef,
  allowPageMarquee,
  onActivateSurface,
  dismissTextCaret,
  setRawSelection,
}: Options) {
  const beginMarqueeDrag = useCallback(
    (nativeEvent: MouseEvent, startedOutsideRoot: boolean) => {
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
      const container = rootRef.current;
      if (container === null || (startedOutsideRoot && container.contains(target))) {
        return;
      }
      const findOwnRowKey = (el: HTMLElement | null): string | undefined => {
        let current = el?.closest<HTMLElement>("[data-outline-row]") ?? null;
        while (current !== null && container.contains(current)) {
          const key = current.dataset.outlineRow;
          if (key !== undefined && visibleIndexRef.current.has(key)) {
            return key;
          }
          current = current.parentElement?.closest<HTMLElement>("[data-outline-row]") ?? null;
        }
        return undefined;
      };
      const startedInTextbox = !startedOutsideRoot && target?.closest('[role="textbox"]') !== null;
      const startRowKey = startedOutsideRoot ? undefined : findOwnRowKey(target);
      const startY = nativeEvent.clientY;
      let dragActive = false;

      const collectRowBounds = (): RowVerticalBounds[] => {
        const bounds: RowVerticalBounds[] = [];
        for (const el of container.querySelectorAll<HTMLElement>("[data-outline-row]")) {
          const pathKey = el.dataset.outlineRow;
          if (pathKey !== undefined && visibleIndexRef.current.has(pathKey)) {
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
          dismissTextCaret();
          onActivateSurface();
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
        if (startedOutsideRoot && !dragActive && hasSelection(selectionRef.current)) {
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
    [dismissTextCaret, onActivateSurface, rootRef, selectionRef, setRawSelection, visibleIndexRef],
  );

  const onRootMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      beginMarqueeDrag(event.nativeEvent, false);
    },
    [beginMarqueeDrag],
  );

  // Starting a pointer drag in blank page margin/whitespace outside Outline.Root shares the exact same marquee pipeline.
  useEffect(() => {
    if (!allowPageMarquee) {
      return;
    }
    const pageHost = rootRef.current?.closest<HTMLElement>("main");
    if (pageHost == null) {
      return;
    }
    const onPageMouseDown = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target !== null && target.closest("[data-outline-row]") !== null) {
        return;
      }
      beginMarqueeDrag(event, true);
    };
    pageHost.addEventListener("mousedown", onPageMouseDown);
    return () => pageHost.removeEventListener("mousedown", onPageMouseDown);
  }, [allowPageMarquee, beginMarqueeDrag, rootRef]);

  return { onRootMouseDown };
}
