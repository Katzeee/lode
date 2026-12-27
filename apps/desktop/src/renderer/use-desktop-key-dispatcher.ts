// Purpose: Hosts the single capture-phase desktop window keydown & copy dispatcher over ConditionalKeymap, FocusScopeRegistry, and DesktopVimHost.

import { useEffect, useMemo } from "react";
import { KeymapDispatcher, type FocusScopeRegistry } from "@cairn/input";
import type { ResolvedScopeCommandTarget, SurfaceScopeData } from "./command-host-types.ts";
import { executeRegistryCommand, isRegistryCommandId } from "./commands/registry.ts";
import {
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
  type CommandViewContext,
} from "./commands/types.ts";
import { dispatchDesktopKeyDown, type ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { currentPlatform, type DesktopActionId } from "./keybindings.ts";
import { useActiveDesktopKeymap } from "./user-keybindings.ts";
import type { DesktopVimHost } from "./vim-host.ts";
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
  activeWorkspace: EditorWorkspace | undefined;
  closing: boolean;
  anyModalOpen: boolean;
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>;
  vimHost: DesktopVimHost;
  resolveFocusTarget: (domTarget: HTMLElement | null) => ActiveFocusTarget | undefined;
  resolveActiveCommandTarget: () => ResolvedScopeCommandTarget;
  buildContext: (
    target: CommandTarget,
    replicaOverride?: EditorWorkspace,
    viewOverride?: CommandViewContext,
  ) => CommandContext;
  onToggleCommandLine: () => void;
  onCloseCommandLine: () => void;
}>;

export function useDesktopKeyDispatcher({
  sessions,
  activeWorkspace,
  closing,
  anyModalOpen,
  scopeRegistry,
  vimHost,
  resolveFocusTarget,
  resolveActiveCommandTarget,
  buildContext,
  onToggleCommandLine,
  onCloseCommandLine,
}: Options): void {
  const activeKeymap = useActiveDesktopKeymap();
  const dispatcher = useMemo(() => new KeymapDispatcher(activeKeymap), []);

  useEffect(() => {
    dispatcher.setKeymap(activeKeymap);
  }, [activeKeymap, dispatcher]);

  useEffect(() => {
    if (anyModalOpen) {
      dispatcher.reset();
    }
  }, [anyModalOpen, dispatcher]);

  useEffect(() => {
    if (sessions === undefined) {
      return;
    }
    const onResetSequence = () => dispatcher.reset();
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inOverlayDom = target?.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
      const inNativeInput = target !== null && target.matches("input, textarea");
      const activeTarget = inOverlayDom || inNativeInput ? undefined : resolveFocusTarget(target);
      const inNativeControl =
        activeTarget === undefined && !inOverlayDom && !inNativeInput && isInteractiveControlTarget(target);
      const regionScope = scopeRegistry
        .getActivePath()
        .find((scope) => scope.layer !== "overlay" && scope.data !== undefined);

      const dispatchGlobalCommand = (action: DesktopActionId): boolean => {
        if (action === "command.openLine") {
          onToggleCommandLine();
          return true;
        }
        if (activeWorkspace === undefined) {
          return false;
        }
        if (action === "nav.search") {
          onCloseCommandLine();
        }
        if (action === "outline.undo" || action === "outline.redo") {
          const historyReplica = scopeRegistry.findInActivePath((scope) => scope.data?.getReplica?.());
          return executeRegistryCommand(action, buildContext(GLOBAL_COMMAND_TARGET, historyReplica));
        }
        if (!isRegistryCommandId(action)) {
          return false;
        }
        const resolved = resolveActiveCommandTarget();
        return executeRegistryCommand(action, buildContext(resolved.target, resolved.replica, resolved.view));
      };

      const outcome = dispatchDesktopKeyDown(event, {
        dispatcher,
        platform: currentPlatform,
        vimHost,
        scopeRegistry,
        overlayOpen: anyModalOpen || inOverlayDom,
        inNativeInput,
        inNativeControl,
        closing,
        hasActiveWorkspace: activeWorkspace !== undefined,
        activeTarget,
        regionScope,
        dispatchGlobalCommand,
      });

      if (outcome === "handled") {
        event.preventDefault();
        event.stopPropagation();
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

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onResetSequence);
    window.addEventListener("focusin", onResetSequence, true);
    window.addEventListener("pointerdown", onResetSequence, true);
    window.addEventListener("copy", onCopy);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onResetSequence);
      window.removeEventListener("focusin", onResetSequence, true);
      window.removeEventListener("pointerdown", onResetSequence, true);
      window.removeEventListener("copy", onCopy);
    };
  }, [
    activeWorkspace,
    anyModalOpen,
    buildContext,
    closing,
    dispatcher,
    onCloseCommandLine,
    onToggleCommandLine,
    resolveActiveCommandTarget,
    resolveFocusTarget,
    scopeRegistry,
    sessions,
    vimHost,
  ]);
}
