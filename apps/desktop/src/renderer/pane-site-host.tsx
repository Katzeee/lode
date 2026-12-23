// Purpose: Registers any non-row Pane auxiliary site (field controls, virtual drafts, hidden-field strips, optional-field menus, and supertag chips) with stable focus, single primary-action activation, and unified Vim/normal keyboard routing.

import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useCommandHost } from "./command-host-context.tsx";
import { usePaneViewParent } from "./focus-scope.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import {
  isSideSlot,
  paneSlotSiteKey,
  type PaneAuxSite,
  type PaneAuxSiteKind,
  type PaneAuxSlot,
} from "./pane-navigation.ts";

const FOCUSABLE_CONTROL_SELECTOR =
  'button:not(:disabled):not([tabindex="-1"]), [role="checkbox"]:not([aria-disabled="true"]):not([tabindex="-1"]), [tabindex="0"]';

export type PaneSiteHostProps = Readonly<{
  site: Omit<PaneAuxSite, "order"> & { order?: number };
  closing: boolean;
  inline?: boolean;
  /** True while a child editor (e.g. active draft LineEditor) owns FocusController registration for this siteKey. */
  delegatesFocus?: boolean;
  /** Optional custom focus handler (e.g. virtual draft auto-activating its LineEditor outside Vim Normal mode). */
  onFocusSite?: (focusDefault: () => void) => void;
  /** Activates this site (`Enter` in Vim Normal, `Space`/`Enter` on standalone checkboxes, or native button activation). */
  onActivate?: () => boolean | void;
  /** Enters inline text insertion (`i`/`a`/`I`/`A`/`o`/`O`/`Enter` in Vim Normal on draft or field placeholder). */
  onEnterInsert?: () => void;
  /** Removes this item (`x` in Vim Normal, `Backspace`/`Delete` in non-Vim mode). */
  onRemove?: () => void;
  children: ReactNode;
}>;

export function PaneSiteHost({
  site,
  closing,
  inline = false,
  delegatesFocus = false,
  onFocusSite,
  onActivate,
  onEnterInsert,
  onRemove,
  children,
}: PaneSiteHostProps) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const {
    syncAuxSite,
    unregisterAuxSite,
    registerSiteActivator,
    focusController,
    onSiteFocus,
    navigateVertical,
    navigateHorizontal,
    navigateTab,
  } = pane;
  const wrapperRef = useRef<HTMLDivElement & HTMLSpanElement>(null);
  const callbacksRef = useRef({ closing, onFocusSite, onActivate, onEnterInsert, onRemove });
  callbacksRef.current = { closing, onFocusSite, onActivate, onEnterInsert, onRemove };
  const { siteKey } = site;

  syncAuxSite(site);

  const triggerEnterInsert = (): boolean => {
    const cb = callbacksRef.current;
    if (cb.closing || cb.onEnterInsert === undefined) {
      return false;
    }
    cb.onEnterInsert();
    if (host.vimHost.enabled) {
      host.vimHost.controller.forceMode("insert");
    }
    return true;
  };

  useLayoutEffect(() => {
    if (delegatesFocus) {
      return;
    }
    const focusDefault = () => {
      wrapperRef.current?.querySelector<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR)?.focus();
    };
    return focusController.register(siteKey, undefined, () => {
      if (callbacksRef.current.onFocusSite !== undefined) {
        callbacksRef.current.onFocusSite(focusDefault);
        return;
      }
      focusDefault();
    });
  }, [delegatesFocus, focusController, siteKey]);

  const activateControl = (): boolean => {
    const cb = callbacksRef.current;
    if (cb.closing) {
      return false;
    }
    if (cb.onEnterInsert !== undefined) {
      cb.onEnterInsert();
      if (host.vimHost.enabled && host.vimHost.getState().pendingExecution === undefined) {
        host.vimHost.controller.forceMode("insert");
      }
      return true;
    }
    if (cb.onActivate !== undefined) {
      return cb.onActivate() !== false;
    }
    const target = wrapperRef.current?.querySelector<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR);
    if (target === null || target === undefined) {
      return false;
    }
    target.click();
    return true;
  };

  useLayoutEffect(
    () => registerSiteActivator(siteKey, activateControl),
    [host.vimHost, registerSiteActivator, siteKey],
  );

  useLayoutEffect(
    () => () => {
      unregisterAuxSite(siteKey);
    },
    [unregisterAuxSite, siteKey],
  );

  const handleFocusCapture = (event: React.FocusEvent<HTMLElement>) => {
    if (event.target instanceof HTMLElement && event.target.closest("[data-pane-site]") !== wrapperRef.current) {
      return;
    }
    onSiteFocus(siteKey);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target !== null && target.closest("[data-pane-site]") !== wrapperRef.current) {
      return;
    }
    if (
      target !== null &&
      (target.matches('input, textarea, [role="textbox"]') ||
        target.closest('[role="dialog"], [role="listbox"], [role="menu"]') !== null)
    ) {
      return;
    }

    const cb = callbacksRef.current;
    const noMods = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (host.vimHost.enabled) {
      if (!cb.closing && host.vimHost.getMode() === "normal" && noMods) {
        if (
          cb.onEnterInsert !== undefined &&
          (event.key === "i" ||
            event.key === "a" ||
            event.key === "I" ||
            event.key === "A" ||
            event.key === "o" ||
            event.key === "O")
        ) {
          event.preventDefault();
          event.stopPropagation();
          triggerEnterInsert();
          return;
        }
        if (site.kind === "checkbox" && event.key === " ") {
          // Let Base UI's native WAI-ARIA APG Space handler toggle the checkbox once on keydown+keyup.
          return;
        }
        if (cb.onRemove !== undefined && event.key === "x") {
          event.preventDefault();
          event.stopPropagation();
          cb.onRemove();
          return;
        }
      }
      const outerSurface = host.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
      if (host.vimHost.handleKeyDown(event.nativeEvent, { outer: outerSurface })) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    if (!noMods) {
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (navigateVertical(siteKey, event.key === "ArrowUp" ? "up" : "down", { start: 0, end: 0 })) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (navigateHorizontal(siteKey, event.key === "ArrowLeft" ? "left" : "right")) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === "Tab") {
      if (navigateTab(siteKey, event.shiftKey ? "prev" : "next")) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && cb.onRemove !== undefined && !cb.closing) {
      event.preventDefault();
      event.stopPropagation();
      cb.onRemove();
    }
  };

  const Tag = inline ? "span" : "div";
  return (
    <Tag
      className={inline ? "lode-site-host-inline" : undefined}
      data-pane-site={siteKey}
      onFocusCapture={handleFocusCapture}
      onKeyDownCapture={handleKeyDown}
      ref={wrapperRef}
    >
      {children}
    </Tag>
  );
}

export type PaneSideSlotHostProps = Readonly<{
  kind: Extract<PaneAuxSiteKind, "placeholder" | "checkbox" | "picker" | "date">;
  closing: boolean;
  /** Optional secondary slot beside mounted value text (e.g. Option/Date trigger button next to value editor). */
  subSlot?: "trigger";
  onEnterInsert?: () => void;
  children: ReactNode;
}>;

/** Convenience wrapper registering a field's side-slot control (`value`, `cell:*`, or `:trigger`) from PaneViewParent context. */
export function PaneSideSlotHost({ kind, closing, subSlot, onEnterInsert, children }: PaneSideSlotHostProps) {
  const parentInfo = usePaneViewParent();
  const slot = parentInfo !== undefined && isSideSlot(parentInfo.slot) ? parentInfo.slot : undefined;
  if (parentInfo === undefined || slot === undefined) {
    return <>{children}</>;
  }
  const auxSlot: PaneAuxSlot = subSlot === undefined ? slot : `${slot}:${subSlot}`;
  return (
    <PaneSiteHost
      closing={closing}
      onEnterInsert={onEnterInsert}
      site={{
        siteKey: paneSlotSiteKey(parentInfo.hostRowPathKey, auxSlot),
        anchorPathKey: parentInfo.hostRowPathKey,
        placement: "side-slot",
        slot: auxSlot,
        kind,
      }}
    >
      {children}
    </PaneSiteHost>
  );
}
