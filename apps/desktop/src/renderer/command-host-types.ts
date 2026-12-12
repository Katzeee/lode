// Purpose: Declares the desktop CommandHostApi, FocusScope surface payload, and provider environment contracts.

import type { ReactNode } from "react";
import type { DocId, NodeAddress, NodeId, Workspace } from "@lode/core";
import type { FocusScopeRegistry } from "@cairn/input";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import type { Translator } from "../i18n/types.ts";
import type { PinFor } from "./commands/pin.ts";
import type {
  CommandContext,
  CommandTarget,
  CommandUiActions,
  CommandViewContext,
  PageHeaderTarget,
  RegistryCommandId,
} from "./commands/types.ts";
import type { InlineTrigger } from "./inline-trigger.ts";
import type { LineRange } from "./line-editor-events.ts";
import type { InlineAnchorRect, InlineCompletionAccepted } from "./use-inline-completion-host.ts";
import type { ViewToolbarController } from "./view-toolbar-controller.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type SurfaceScopeData = Readonly<{
  getTarget?: () => CommandTarget | undefined;
  getView?: () => CommandViewContext | undefined;
  copySelectedRows?: (event: ClipboardEvent) => boolean;
  clearSelection?: () => void;
  focusEdge?: (edge: "first" | "last", range?: LineRange) => boolean;
  stepSelectionForPath?: (pathKey: string, direction: "up" | "down") => boolean;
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
    pageHeader: PageHeaderTarget | undefined,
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
