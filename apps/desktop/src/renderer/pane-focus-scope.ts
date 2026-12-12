// Purpose: Provides Pane FocusScope creation, Pane DOM focus restoration, and focus-boundary helpers for usePaneSelection.

import type { Workspace } from "@lode/core";
import type { FocusScope } from "@cairn/input";
import type { CommandHostApi, SurfaceScopeData } from "./command-host-types.ts";
import type { CommandTarget, RegistryCommandId } from "./commands/types.ts";
import type { LineRange } from "./line-editor.tsx";
import { dispatchSelectedRowsKeyDown } from "./outline-actions.ts";
import { hasSelection, shouldClearSelectionOnFocusTarget, type OutlineSelection } from "./outline-selection.ts";

export function dismissTextCaret(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[role="textbox"]') !== null) {
    document.activeElement.blur();
  }
  window.getSelection()?.removeAllRanges();
}

export function compareDomOrder(a: HTMLElement | null, b: HTMLElement | null): number {
  if (a === null || b === null || a === b) {
    return 0;
  }
  const pos = a.compareDocumentPosition(b);
  if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
    return -1;
  }
  return (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 ? 1 : 0;
}

export function shouldClearPaneSelectionOnFocus(
  selection: OutlineSelection,
  container: HTMLElement | null,
  target: EventTarget | null,
): boolean {
  if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) {
    return false;
  }
  const inOverlay = target.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
  const textbox = target.closest<HTMLElement>('[role="textbox"]');
  const rowEl =
    textbox !== null && container !== null && container.contains(textbox)
      ? textbox.closest<HTMLElement>("[data-outline-row]")
      : null;
  const isOwnRowTextbox = rowEl !== null && container !== null && container.contains(rowEl);
  return shouldClearSelectionOnFocusTarget(selection, {
    inOverlay,
    isOwnRowTextbox,
    rowPathKey: isOwnRowTextbox ? rowEl.dataset.outlineRow : undefined,
  });
}

/** Resolves the innermost `[data-outline-row]` path key owning current DOM focus inside a Pane container. */
export function resolveInnermostFocusedRowPathKey(container: HTMLElement | null): string | undefined {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return container !== null && active instanceof HTMLElement && container.contains(active)
    ? active.closest<HTMLElement>("[data-outline-row]")?.dataset.outlineRow
    : undefined;
}

/** Focuses the preferred row textbox, first visible spine row, or first focusable control inside a Pane container. */
export function focusPaneContainer(
  container: HTMLElement | null,
  preferredPathKey: string | undefined,
  firstSpinePathKey: string | undefined,
  onActivated: () => void,
): boolean {
  if (container === null || container.closest("[inert]") !== null) {
    return false;
  }
  const focusAndConfirm = (el: HTMLElement | null): boolean => {
    if (el === null) {
      return false;
    }
    el.focus();
    if (document.activeElement === el || el.contains(document.activeElement)) {
      onActivated();
      return true;
    }
    return false;
  };
  const tryFocusRow = (pathKey: string | undefined): boolean => {
    if (pathKey === undefined) {
      return false;
    }
    for (const el of container.querySelectorAll<HTMLElement>("[data-outline-row]")) {
      if (el.dataset.outlineRow === pathKey) {
        return focusAndConfirm(el.querySelector<HTMLElement>('[role="textbox"]'));
      }
    }
    return false;
  };
  return tryFocusRow(preferredPathKey) || tryFocusRow(firstSpinePathKey)
    ? true
    : focusAndConfirm(container.querySelector<HTMLElement>('[role="textbox"], button:not(:disabled)'));
}

export function createPaneFocusScope(
  args: Readonly<{
    paneScopeId: string;
    host: CommandHostApi;
    replica: Workspace;
    getSelection: () => OutlineSelection;
    getFocusedPathKey: () => string | undefined;
    stepSelection: (fallbackPathKey: string, direction: "up" | "down") => boolean;
    navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
    clearSelection: () => void;
    buildRowsTarget: () => CommandTarget;
    copyRows: (event: ClipboardEvent) => boolean;
    focusPane: () => boolean;
  }>,
): FocusScope<SurfaceScopeData> {
  const focusKey = () => {
    const sel = args.getSelection();
    return (sel.selection.kind === "items" ? sel.selection.focusKey : undefined) ?? args.getFocusedPathKey();
  };
  return {
    id: args.paneScopeId,
    onKeyDown: (event) =>
      dispatchSelectedRowsKeyDown(event, {
        hasSelection: hasSelection(args.getSelection()),
        stepSelection: (dir) => {
          const key = focusKey();
          return key === undefined ? false : args.stepSelection(key, dir);
        },
        moveFromSelection: (dir) => {
          const key = focusKey();
          if (key === undefined) {
            return false;
          }
          args.clearSelection();
          return args.navigateVertical(key, dir, { start: 0, end: 0 });
        },
        executeSelectedCommand: (id: RegistryCommandId) =>
          args.host.executeCommand(id, args.buildRowsTarget(), args.replica),
      }),
    onDeactivate: () => args.clearSelection(),
    data: {
      region: "main",
      paneId: args.paneScopeId,
      focus: args.focusPane,
      hasSelection: () => hasSelection(args.getSelection()),
      getTarget: () => {
        const target = args.buildRowsTarget();
        return target.rowContext === undefined ? undefined : target;
      },
      getReplica: () => args.replica,
      copySelectedRows: (event) => args.copyRows(event),
      clearSelection: args.clearSelection,
    },
  };
}
