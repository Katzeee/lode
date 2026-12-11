// Purpose: Runs the single global keydown dispatcher, routing global and selection-mode shortcuts through the unified Command Registry.

import { useEffect, type RefObject } from "react";
import type { Workspace } from "@lode/core";
import type { ActiveCommandSurface } from "./command-host-types.ts";
import { executeRegistryCommand, isRegistryCommandId } from "./commands/registry.ts";
import type { CommandContext, CommandTarget, CommandViewContext, RegistryCommandId } from "./commands/types.ts";
import { matchCommand } from "./keybindings.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

const INTERACTIVE_CONTROL_SELECTOR = [
  "button",
  "a[href]",
  "select",
  "input",
  "textarea",
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="tab"]',
].join(", ");

type FocusTargetLike = Readonly<{
  closest: (selector: string) => unknown;
  isContentEditable?: boolean;
}>;

/** True when keyboard focus sits inside an interactive control or editable surface that owns its own Backspace/Delete/key handling. */
export function isInteractiveControlTarget(target: FocusTargetLike | null): boolean {
  return (
    target !== null && (target.isContentEditable === true || target.closest(INTERACTIVE_CONTROL_SELECTOR) !== null)
  );
}

type Options = Readonly<{
  sessions: WorkspaceSessions | undefined;
  activeWorkspace: Workspace | undefined;
  closing: boolean;
  activeSurfaceRef: RefObject<ActiveCommandSurface | undefined>;
  resolveActiveCommandTarget: () => Readonly<{ target: CommandTarget; view?: CommandViewContext }>;
  buildContext: (
    target: CommandTarget,
    replicaOverride?: Workspace,
    viewOverride?: CommandViewContext,
  ) => CommandContext;
  onToggleCommandLine: () => void;
  onCloseCommandLine: () => void;
}>;

export function useGlobalShortcuts({
  sessions,
  activeWorkspace,
  closing,
  activeSurfaceRef,
  resolveActiveCommandTarget,
  buildContext,
  onToggleCommandLine,
  onCloseCommandLine,
}: Options): void {
  useEffect(() => {
    if (sessions === undefined) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inDialog = target?.closest('[role="dialog"]') !== null;
      const inInput = target !== null && target.matches("input, textarea");

      const globalCmd = matchCommand(event, "global");
      if (globalCmd === "command.openLine") {
        event.preventDefault();
        onToggleCommandLine();
        return;
      }
      if (globalCmd !== undefined && (!inDialog || globalCmd === "nav.search") && activeWorkspace !== undefined) {
        if (globalCmd === "nav.search") {
          onCloseCommandLine();
        }
        const resolved = resolveActiveCommandTarget();
        const ctx = buildContext(resolved.target, undefined, resolved.view);
        if (isRegistryCommandId(globalCmd) && executeRegistryCommand(globalCmd, ctx)) {
          event.preventDefault();
        }
        return;
      }

      if (closing || inDialog || inInput || activeWorkspace === undefined) {
        return;
      }

      const surface = activeSurfaceRef.current;
      const activeTarget = surface?.getTarget();
      const outlineCmd = matchCommand(event, "outline");
      if (outlineCmd === undefined) {
        return;
      }

      // Selection-mode shortcuts only apply when focus is outside interactive controls and text editors
      // (selected LineEditors handle their own keydown; blurred selection lives on body/containers).
      if (
        !isInteractiveControlTarget(target) &&
        activeTarget?.kind === "outline-rows" &&
        activeTarget.selectedRows.length > 0
      ) {
        if (outlineCmd === "outline.selectUp" || outlineCmd === "outline.selectDown") {
          if (surface?.stepSelection?.(outlineCmd === "outline.selectUp" ? "up" : "down") === true) {
            event.preventDefault();
          }
          return;
        }
        const mapped: RegistryCommandId | undefined =
          outlineCmd === "outline.backspaceStart" || outlineCmd === "outline.deleteEnd"
            ? "outline.deleteNode"
            : isRegistryCommandId(outlineCmd)
              ? outlineCmd
              : undefined;
        if (mapped !== undefined && executeRegistryCommand(mapped, buildContext(activeTarget))) {
          event.preventDefault();
        }
        return;
      }

      if (outlineCmd === "outline.undo" || outlineCmd === "outline.redo") {
        if (executeRegistryCommand(outlineCmd, buildContext({ kind: "global" }))) {
          event.preventDefault();
        }
      }
    };
    const onCopy = (event: ClipboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        !event.defaultPrevented &&
        !isInteractiveControlTarget(target) &&
        target?.closest('[role="dialog"], [role="menu"], [role="listbox"]') == null &&
        window.getSelection()?.isCollapsed !== false
      ) {
        activeSurfaceRef.current?.copySelectedRows?.(event);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
    };
  }, [
    activeSurfaceRef,
    activeWorkspace,
    buildContext,
    closing,
    onCloseCommandLine,
    onToggleCommandLine,
    resolveActiveCommandTarget,
    sessions,
  ]);
}
