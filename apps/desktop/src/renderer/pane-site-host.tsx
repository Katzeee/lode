// Purpose: Declaratively registers any non-row Pane auxiliary site (field controls, virtual drafts, hidden-field strips, optional-field menus, and supertag chips) with stable focus and semantic action handlers (zero component-level keydown branching).

import { useLayoutEffect, useRef, type ReactNode } from "react";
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
  /** Semantic activation (`site.activate` in Vim Normal or native button click). */
  onActivate?: () => boolean | void;
  /** Semantic inline text-insert entry (`site.enterInsert` on virtual draft or field placeholder). */
  onEnterInsert?: () => void;
  /** Semantic item removal (`site.remove` via `x` in Vim Normal or `Backspace`/`Delete` in non-Vim mode). */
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
  const { syncAuxSite, unregisterAuxSite, registerSiteHandlers, focusController, onSiteFocus } = pane;
  const wrapperRef = useRef<HTMLDivElement & HTMLSpanElement>(null);
  const stateRef = useRef({ kind: site.kind, closing, onFocusSite, onActivate, onEnterInsert, onRemove });
  stateRef.current = { kind: site.kind, closing, onFocusSite, onActivate, onEnterInsert, onRemove };
  const { siteKey } = site;

  syncAuxSite(site);

  useLayoutEffect(() => {
    if (delegatesFocus) {
      return;
    }
    const focusDefault = () => {
      wrapperRef.current?.querySelector<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR)?.focus();
    };
    return focusController.register(siteKey, undefined, () => {
      if (stateRef.current.onFocusSite !== undefined) {
        stateRef.current.onFocusSite(focusDefault);
        return;
      }
      focusDefault();
    });
  }, [delegatesFocus, focusController, siteKey]);

  useLayoutEffect(() => {
    const enterInsert = (): boolean => {
      const current = stateRef.current;
      if (current.closing || current.onEnterInsert === undefined) {
        return false;
      }
      current.onEnterInsert();
      if (host.vimHost.enabled && host.vimHost.getMode() !== "insert") {
        host.vimHost.controller.forceMode("insert");
      }
      return true;
    };
    const activate = (): boolean => {
      const current = stateRef.current;
      if (current.closing) {
        return false;
      }
      if (current.onEnterInsert !== undefined) {
        return enterInsert();
      }
      if (current.onActivate !== undefined) {
        return current.onActivate() !== false;
      }
      const target = wrapperRef.current?.querySelector<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR);
      if (target === null || target === undefined) {
        return false;
      }
      target.click();
      return true;
    };
    const remove = (): boolean => {
      const current = stateRef.current;
      if (current.closing || current.onRemove === undefined) {
        return false;
      }
      current.onRemove();
      return true;
    };
    return registerSiteHandlers(siteKey, {
      getKind: () => stateRef.current.kind,
      isClosing: () => stateRef.current.closing,
      canEnterInsert: () => !stateRef.current.closing && stateRef.current.onEnterInsert !== undefined,
      canRemove: () => !stateRef.current.closing && stateRef.current.onRemove !== undefined,
      activate,
      enterInsert,
      remove,
    });
  }, [host.vimHost, registerSiteHandlers, siteKey]);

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

  const Tag = inline ? "span" : "div";
  return (
    <Tag
      className={inline ? "lode-site-host-inline" : undefined}
      data-pane-site={siteKey}
      onFocusCapture={handleFocusCapture}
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
