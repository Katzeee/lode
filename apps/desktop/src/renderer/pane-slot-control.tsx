// Purpose: Registers non-text field value controls (placeholders, checkboxes, option pickers, date pickers) as Pane navigation sites with unified arrow, Tab, and Vim keyboard routing.

import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useCommandHost } from "./command-host-context.tsx";
import { usePaneViewParent } from "./focus-scope.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { isSideSlot, paneSlotSiteKey, type PaneSlotControlKind } from "./pane-navigation.ts";

const FOCUSABLE_CONTROL_SELECTOR =
  'button:not(:disabled), [role="checkbox"]:not([aria-disabled="true"]), [tabindex="0"]';

export type PaneSlotControlHostProps = Readonly<{
  kind: PaneSlotControlKind;
  closing: boolean;
  onActivatePlaceholder?: () => void;
  children: ReactNode;
}>;

export function PaneSlotControlHost({ kind, closing, onActivatePlaceholder, children }: PaneSlotControlHostProps) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const parentInfo = usePaneViewParent();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const slot = parentInfo !== undefined && isSideSlot(parentInfo.slot) ? parentInfo.slot : undefined;
  const siteKey =
    parentInfo !== undefined && slot !== undefined ? paneSlotSiteKey(parentInfo.hostRowPathKey, slot) : undefined;

  if (parentInfo !== undefined && slot !== undefined && siteKey !== undefined) {
    pane.syncSlotControl({
      siteKey,
      hostRowPathKey: parentInfo.hostRowPathKey,
      slot,
      kind,
    });
  }

  useLayoutEffect(() => {
    if (siteKey === undefined) {
      return;
    }
    const unregisterFocus = pane.focusController.register(siteKey, undefined, () => {
      wrapperRef.current?.querySelector<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR)?.focus();
    });
    return () => {
      unregisterFocus();
      pane.unregisterSlotControl(siteKey);
    };
  }, [pane, siteKey]);

  if (siteKey === undefined) {
    return <>{children}</>;
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      target !== null &&
      (target.matches("input, textarea") || target.closest('[role="dialog"], [role="listbox"], [role="menu"]') !== null)
    ) {
      return;
    }

    if (host.vimHost.enabled) {
      if (
        kind === "placeholder" &&
        !closing &&
        host.vimHost.getMode() === "normal" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (event.key === "i" || event.key === "a")
      ) {
        event.preventDefault();
        event.stopPropagation();
        onActivatePlaceholder?.();
        host.vimHost.controller.forceMode("insert");
        return;
      }
      const outerSurface = host.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
      if (host.vimHost.handleKeyDown(event.nativeEvent, { outer: outerSurface })) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (pane.navigateVertical(siteKey, event.key === "ArrowUp" ? "up" : "down", { start: 0, end: 0 })) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (pane.navigateHorizontal(siteKey, event.key === "ArrowLeft" ? "left" : "right")) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === "Tab") {
      if (pane.navigateTab(siteKey, event.shiftKey ? "prev" : "next")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };

  return (
    <div
      data-pane-site={siteKey}
      onFocusCapture={() => pane.onSiteFocus(siteKey)}
      onKeyDown={handleKeyDown}
      ref={wrapperRef}
    >
      {children}
    </div>
  );
}
