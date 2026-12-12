// Purpose: Declares the desktop CommandHostApi, FocusScope region/surface payload, target resolution, and region cycling helpers.

import type { ReactNode } from "react";
import type { DocId, NodeAddress, NodeId, Workspace } from "@lode/core";
import type { FocusScope, FocusScopeRegistry } from "@cairn/input";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import type { Translator } from "../i18n/types.ts";
import type { PinFor } from "./commands/pin.ts";
import {
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
  type CommandUiActions,
  type CommandViewContext,
  type RegistryCommandId,
} from "./commands/types.ts";
import type { InlineTrigger } from "./inline-trigger.ts";
import type { InlineAnchorRect, InlineCompletionAccepted } from "./use-inline-completion-host.ts";
import type { ViewToolbarController } from "./view-toolbar-controller.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type FocusRegionKind = "sidebar" | "main" | "search";

export type SurfaceScopeData = Readonly<{
  region?: FocusRegionKind;
  /** Stable pane identifier (single main pane today; distinct IDs once split panes land). */
  paneId?: string;
  /** Focuses this surface region, restoring its last focused item or focusing its first focusable item. */
  focus?: () => boolean;
  /** Closes a modal/overlay presentation of this region (e.g. narrow-window drawer) before transferring focus. */
  exitOverlay?: () => boolean;
  hasSelection?: () => boolean;
  getTarget?: () => CommandTarget | undefined;
  getReplica?: () => Workspace | undefined;
  getView?: () => CommandViewContext | undefined;
  copySelectedRows?: (event: ClipboardEvent) => boolean;
  clearSelection?: () => void;
}>;

export type CommandHostApi = Readonly<{
  ui: CommandUiActions;
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>;
  inlineKeyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
  buildContext: (
    target: CommandTarget,
    replicaOverride?: Workspace,
    viewOverride?: CommandViewContext,
  ) => CommandContext;
  executeCommand: (
    id: RegistryCommandId,
    target: CommandTarget,
    replicaOverride?: Workspace,
    viewOverride?: CommandViewContext,
  ) => boolean;
  registerPageContext: (
    token: symbol,
    pageHeader: CommandTarget | undefined,
    view: CommandViewContext | undefined,
    onCreatedSupertag?: (node: NodeAddress, caret: number) => void,
  ) => void;
  clearPageContext: (token: symbol) => void;
  handleInlineTrigger: (
    editorId: symbol,
    replica: Workspace,
    host: NodeAddress,
    parent: NodeAddress | undefined,
    trigger: InlineTrigger | undefined,
    anchor: InlineAnchorRect | undefined,
    onAccepted: (result: InlineCompletionAccepted) => void,
    onDismissEditor?: () => void,
  ) => void;
  clearInlineCompletion: () => void;
}>;

export type ShellCallbacks = Readonly<{
  sessions: WorkspaceSessions | undefined;
  activeWorkspace: Workspace | undefined;
  closing: boolean;
  pinFor: PinFor;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onOpenSearch: () => void;
}>;

export type CommandHostProviderProps = ShellCallbacks & Readonly<{ children: ReactNode }>;
export type HostEnv = ShellCallbacks & Readonly<{ toolbar: ViewToolbarController; t: Translator }>;

export type ResolvedScopeCommandTarget = Readonly<{
  target: CommandTarget;
  replica?: Workspace;
  view?: CommandViewContext;
}>;

/** Resolves the active CommandTarget from FocusScopeRegistry, prioritizing any selection-owning scope on the active path. */
export function resolveScopeCommandTarget(
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
  pageHeader: CommandTarget | undefined,
  pageView: CommandViewContext | undefined,
): ResolvedScopeCommandTarget {
  const fromSelection = scopeRegistry.findInActivePath((scope) => {
    if (scope.data?.hasSelection?.() !== true) {
      return undefined;
    }
    const target = scope.data.getTarget?.();
    return target === undefined
      ? undefined
      : { target, replica: scope.data.getReplica?.(), view: scope.data.getView?.() };
  });
  if (fromSelection !== undefined) {
    return fromSelection;
  }
  const fromActive = scopeRegistry.findInActivePath((scope) => {
    const target = scope.data?.getTarget?.();
    return target === undefined
      ? undefined
      : { target, replica: scope.data?.getReplica?.(), view: scope.data?.getView?.() };
  });
  return fromActive ?? { target: pageHeader ?? GLOBAL_COMMAND_TARGET, view: pageView };
}

function focusableRegionScopes(
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
): readonly FocusScope<SurfaceScopeData>[] {
  const all = scopeRegistry.list().filter((scope) => scope.layer !== "overlay" && scope.data?.focus !== undefined);
  const sidebar = all.filter((scope) => scope.data?.region === "sidebar");
  const main = all.filter((scope) => scope.data?.region === "main");
  const rest = all.filter((scope) => scope.data?.region !== "sidebar" && scope.data?.region !== "main");
  return [...sidebar, ...main, ...rest];
}

function transferRegionFocus(
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
  targetScope: FocusScope<SurfaceScopeData>,
): boolean {
  const focusTarget = targetScope.data?.focus;
  if (focusTarget === undefined) {
    return false;
  }
  const exitedOverlay =
    scopeRegistry.findInActivePath((scope) =>
      scope.id !== targetScope.id && scope.data?.exitOverlay?.() === true ? true : undefined,
    ) === true;
  if (exitedOverlay) {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (!focusTarget()) {
          requestAnimationFrame(() => void focusTarget());
        }
      });
      return true;
    }
    return focusTarget();
  }
  return focusTarget();
}

/** Focuses a registered region (`"sidebar"` or `"main"`), preferring the currently active scope when multiple panes exist. */
export function focusScopeRegion(
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
  region: FocusRegionKind,
): boolean {
  const activeMatch = scopeRegistry.findInActivePath((scope) =>
    scope.data?.region === region && scope.data.focus !== undefined ? scope : undefined,
  );
  if (activeMatch !== undefined && transferRegionFocus(scopeRegistry, activeMatch)) {
    return true;
  }
  for (const scope of focusableRegionScopes(scopeRegistry)) {
    if (scope.data?.region === region && transferRegionFocus(scopeRegistry, scope)) {
      return true;
    }
  }
  return false;
}

/** Cycles keyboard focus cleanly across registered workspace regions (Sidebar -> Main Pane(s) -> Sidebar). */
export function focusNextScopeRegion(scopeRegistry: FocusScopeRegistry<SurfaceScopeData>): boolean {
  const regions = focusableRegionScopes(scopeRegistry);
  if (regions.length === 0) {
    return false;
  }
  const activeRegionId = scopeRegistry.findInActivePath((scope) =>
    scope.data?.focus !== undefined ? scope.id : undefined,
  );
  const currentIndex = activeRegionId === undefined ? -1 : regions.findIndex((scope) => scope.id === activeRegionId);
  for (let offset = 1; offset <= regions.length; offset++) {
    const candidate = regions[(currentIndex + offset + regions.length) % regions.length]!;
    if (transferRegionFocus(scopeRegistry, candidate)) {
      return true;
    }
  }
  return false;
}

/** Restores keyboard focus after an overlay (Search / Command Line) closes without transferring focus elsewhere. */
export function restoreFocusAfterOverlay(
  previousEl: HTMLElement | null,
  previousRegion: FocusRegionKind | undefined,
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
): void {
  if (previousEl !== null && previousEl.isConnected && previousEl !== document.body) {
    previousEl.focus();
    if (document.activeElement === previousEl) {
      return;
    }
  }
  if (previousRegion !== undefined && focusScopeRegion(scopeRegistry, previousRegion)) {
    return;
  }
  focusScopeRegion(scopeRegistry, "main");
}
