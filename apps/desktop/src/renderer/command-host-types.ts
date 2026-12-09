// Purpose: Declares the desktop CommandHostApi, ActiveCommandSurface, and provider environment contracts.

import type { ReactNode } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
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
import type { CopyReferencePayload } from "./line-editor.tsx";
import type { SuggestionKeyEvent, TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import type { ViewToolbarController } from "./view-toolbar-controller.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ActiveCommandSurface = Readonly<{
  id: string;
  getTarget: () => CommandTarget | undefined;
  getView?: () => CommandViewContext | undefined;
  stepSelection?: (direction: "up" | "down") => boolean;
  clearSelection?: () => void;
}>;

export type CommandHostApi = Readonly<{
  ui: CommandUiActions;
  tagKeyHandlerRef: { current: ((event: SuggestionKeyEvent) => boolean) | undefined };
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
  setActiveSurface: (surface: ActiveCommandSurface) => void;
  clearActiveSurface: (id: string) => void;
  copyReference: (
    replica: Workspace,
    node: NodeAddress,
    label: string,
    writeOs: boolean,
  ) => CopyReferencePayload | undefined;
  handleTagTrigger: (
    replica: Workspace,
    host: NodeAddress,
    trigger: TagTrigger | undefined,
    anchor: TagAnchorRect | undefined,
    onAccepted: (host: NodeAddress, caret: number) => void,
  ) => void;
  clearInlineTag: () => void;
}>;

export type ShellCallbacks = Readonly<{
  sessions: WorkspaceSessions | undefined;
  activeWorkspace: Workspace | undefined;
  closing: boolean;
  pinFor: PinFor;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onOpenRawNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onOpenSearch: () => void;
}>;

export type CommandHostProviderProps = ShellCallbacks & Readonly<{ children: ReactNode }>;
export type HostEnv = ShellCallbacks & Readonly<{ toolbar: ViewToolbarController; t: Translator }>;
