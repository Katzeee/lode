// Purpose: Runs the single global keydown and copy dispatcher, routing global commands and delegating active surface shortcuts through FocusScopeRegistry.

import { useEffect } from "react";
import type { Workspace } from "@lode/core";
import { isComposingEvent, type FocusScopeRegistry } from "@cairn/input";
import type { ResolvedScopeCommandTarget, SurfaceScopeData } from "./command-host-types.ts";
import { executeRegistryCommand, isRegistryCommandId } from "./commands/registry.ts";
import {
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
  type CommandViewContext,
} from "./commands/types.ts";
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

/** True when keyboard focus sits inside an interactive control or editable surface that owns its own key handling. */
export function isInteractiveControlTarget(target: FocusTargetLike | null): boolean {
  return (
    target !== null && (target.isContentEditable === true || target.closest(INTERACTIVE_CONTROL_SELECTOR) !== null)
  );
}

type Options = Readonly<{
  sessions: WorkspaceSessions | undefined;
  activeWorkspace: Workspace | undefined;
  closing: boolean;
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>;
  resolveActiveCommandTarget: () => ResolvedScopeCommandTarget;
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
  scopeRegistry,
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
      if (event.defaultPrevented || isComposingEvent(event)) {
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
        const ctx = buildContext(resolved.target, resolved.replica, resolved.view);
        if (isRegistryCommandId(globalCmd) && executeRegistryCommand(globalCmd, ctx)) {
          event.preventDefault();
        }
        return;
      }

      if (closing || inDialog || inInput || activeWorkspace === undefined) {
        return;
      }

      // Non-textbox focus (blurred selection, surface containers, or body) routes directly through
      // the active FocusScopeRegistry chain, sharing the exact same scope handler as focused editors.
      if (!isInteractiveControlTarget(target)) {
        if (scopeRegistry.dispatchKeyDown(event)) {
          event.preventDefault();
          return;
        }
        const historyCmd = matchCommand(event, "outline");
        if (historyCmd === "outline.undo" || historyCmd === "outline.redo") {
          const historyReplica = scopeRegistry.findInActivePath((scope) => scope.data?.getReplica?.());
          if (executeRegistryCommand(historyCmd, buildContext(GLOBAL_COMMAND_TARGET, historyReplica))) {
            event.preventDefault();
          }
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
        scopeRegistry.findInActivePath((scope) => (scope.data?.copySelectedRows?.(event) === true ? true : undefined));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
    };
  }, [
    activeWorkspace,
    buildContext,
    closing,
    onCloseCommandLine,
    onToggleCommandLine,
    resolveActiveCommandTarget,
    scopeRegistry,
    sessions,
  ]);
}
