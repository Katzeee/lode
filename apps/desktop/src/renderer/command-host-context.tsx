// Purpose: Hosts the referentially-stable desktop Command Host, FocusScopeRegistry, split ViewToolbarController context, and workspace-scoped overlay host.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { isProjected, type NodeAddress, type Workspace } from "@lode/core";
import { FocusScopeRegistry } from "@cairn/input";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { writeReferenceClipboard } from "./clipboard.ts";
import {
  focusNextScopeRegion,
  focusScopeRegion,
  resolveScopeCommandTarget,
  type CommandHostApi,
  type CommandHostProviderProps,
  type HostEnv,
  type SurfaceScopeData,
} from "./command-host-types.ts";
import { CommandLineDialog } from "./command-line-dialog.tsx";
import { executeRegistryCommand } from "./commands/registry.ts";
import type {
  CommandContext,
  CommandTarget,
  CommandUiActions,
  CommandViewContext,
  RegistryCommandId,
} from "./commands/types.ts";
import { runWorkspaceHistory } from "./outline-actions.ts";
import {
  OutlineOverlays,
  type ScopedAddTag,
  type ScopedAlias,
  type ScopedDebugInspector,
} from "./outline-overlays.tsx";
import { SelectionToolbarProvider } from "./selection-toolbar-context.tsx";
import { useCommandLineOverlay } from "./use-command-line-overlay.ts";
import { useGlobalShortcuts } from "./use-global-shortcuts.ts";
import { useInlineCompletionHost } from "./use-inline-completion-host.ts";
import { useViewToolbarController, type ViewToolbarController } from "./view-toolbar-controller.ts";

const CommandHostContext = createContext<CommandHostApi | undefined>(undefined);
const ViewToolbarContext = createContext<ViewToolbarController | undefined>(undefined);

export function CommandHostProvider({ children, ...shell }: CommandHostProviderProps) {
  const { t } = useI18n();
  const toolbar = useViewToolbarController();
  const { sessions, activeWorkspace, closing } = shell;
  const [addTag, setAddTag] = useState<ScopedAddTag>();
  const [alias, setAlias] = useState<ScopedAlias>();
  const [createSupertagReplica, setCreateSupertagReplica] = useState<Workspace>();
  const [debugInspector, setDebugInspector] = useState<ScopedDebugInspector>();
  const inlineHost = useInlineCompletionHost(activeWorkspace);
  const scopeRegistry = useMemo(() => new FocusScopeRegistry<SurfaceScopeData>(), []);
  const commandLine = useCommandLineOverlay(scopeRegistry);
  const pageTokenRef = useRef<symbol | undefined>(undefined);
  const pageHeaderRef = useRef<CommandTarget | undefined>(undefined);
  const pageViewRef = useRef<CommandViewContext | undefined>(undefined);
  const createdSupertagRef = useRef<((node: NodeAddress, caret: number) => void) | undefined>(undefined);

  const envRef = useRef<HostEnv>({ ...shell, toolbar, t });
  envRef.current = { ...shell, toolbar, t };

  useEffect(() => {
    if (inlineHost.inlineCompletion === undefined) {
      return;
    }
    return scopeRegistry.register({
      id: "__overlay:inline-completion__",
      layer: "overlay",
      order: 100,
      onKeyDown: (event) => inlineHost.inlineKeyHandlerRef.current?.(event as KeyboardEvent) ?? false,
    });
  }, [inlineHost.inlineCompletion, inlineHost.inlineKeyHandlerRef, scopeRegistry]);

  const copyReference = useCallback((replica: Workspace, node: NodeAddress, label: string) => {
    if (isProjected(node)) {
      return;
    }
    writeReferenceClipboard({ workspace: replica.id, node }, label);
    toast({ title: envRef.current.t("reference.copiedToast") });
  }, []);

  const scopedUiFor = useCallback(
    (resolveReplica: () => Workspace | undefined): CommandUiActions => ({
      openNode: (node) => envRef.current.onOpenNode(node),
      openConfigure: (node) => envRef.current.onOpenConfigure(node),
      openDebugInspector: (node) => {
        const replica = resolveReplica();
        if (replica !== undefined) {
          setDebugInspector({ replica, node });
        }
      },
      openToday: () => envRef.current.onOpenToday(),
      openSearch: () => envRef.current.onOpenSearch(),
      openCommandLine: commandLine.openWith,
      goBack: () => envRef.current.onGoBack(),
      goForward: () => envRef.current.onGoForward(),
      get canGoBack() {
        return envRef.current.canGoBack;
      },
      get canGoForward() {
        return envRef.current.canGoForward;
      },
      focusSidebar: () => focusScopeRegion(scopeRegistry, "sidebar"),
      focusMain: () => focusScopeRegion(scopeRegistry, "main"),
      focusNextRegion: () => focusNextScopeRegion(scopeRegistry),
      openAddTag: (hosts) => {
        const replica = resolveReplica();
        if (replica !== undefined && hosts.length > 0) {
          setAddTag({ replica, hosts });
        }
      },
      openAlias: (target) => {
        const replica = resolveReplica();
        if (replica !== undefined) {
          setAlias({ replica, target });
        }
      },
      openCreateSupertag: () => {
        const replica = resolveReplica();
        if (replica !== undefined) {
          setCreateSupertagReplica(replica);
        }
      },
      copyReference: (node, label) => {
        const replica = resolveReplica();
        if (replica !== undefined) {
          copyReference(replica, node, label);
        }
      },
      history: (action) => {
        const replica = resolveReplica();
        if (replica !== undefined) {
          runWorkspaceHistory(replica, action, envRef.current.closing);
        }
      },
    }),
    [commandLine.openWith, copyReference, scopeRegistry],
  );

  const ui: CommandUiActions = useMemo(() => scopedUiFor(() => envRef.current.activeWorkspace), [scopedUiFor]);

  const buildContext = useCallback(
    (target: CommandTarget, replicaOverride?: Workspace, viewOverride?: CommandViewContext): CommandContext => {
      const env = envRef.current;
      const replica = replicaOverride ?? env.activeWorkspace;
      if (replica === undefined) {
        throw new Error("CommandHostProvider requires an active workspace to build a command context");
      }
      const scopedUi =
        replicaOverride === undefined || replicaOverride === env.activeWorkspace
          ? ui
          : scopedUiFor(() => replicaOverride);
      return {
        sessions: env.sessions,
        replica,
        closing: env.closing,
        target,
        view: viewOverride,
        pinFor: env.pinFor,
        toolbar: env.toolbar,
        ui: scopedUi,
        t: env.t,
      };
    },
    [scopedUiFor, ui],
  );

  const executeCommand = useCallback(
    (
      id: RegistryCommandId,
      target: CommandTarget,
      replicaOverride?: Workspace,
      viewOverride?: CommandViewContext,
    ): boolean => executeRegistryCommand(id, buildContext(target, replicaOverride, viewOverride)),
    [buildContext],
  );

  const registerPageContext = useCallback(
    (
      token: symbol,
      pageHeader: CommandTarget | undefined,
      view: CommandViewContext | undefined,
      onCreatedSupertag?: (node: NodeAddress, caret: number) => void,
    ) => {
      pageTokenRef.current = token;
      pageHeaderRef.current = pageHeader;
      pageViewRef.current = view;
      createdSupertagRef.current = onCreatedSupertag;
    },
    [],
  );

  const clearPageContext = useCallback((token: symbol) => {
    if (pageTokenRef.current === token) {
      pageTokenRef.current = undefined;
      pageHeaderRef.current = undefined;
      pageViewRef.current = undefined;
      createdSupertagRef.current = undefined;
    }
  }, []);

  const resolveActiveCommandTarget = useCallback(
    () => resolveScopeCommandTarget(scopeRegistry, pageHeaderRef.current, pageViewRef.current),
    [scopeRegistry],
  );

  useGlobalShortcuts({
    sessions,
    activeWorkspace,
    closing,
    scopeRegistry,
    resolveActiveCommandTarget,
    buildContext,
    onToggleCommandLine: commandLine.toggle,
    onCloseCommandLine: commandLine.close,
  });

  const resolvedCommandLine =
    commandLine.open && activeWorkspace !== undefined
      ? (commandLine.override ?? resolveActiveCommandTarget())
      : undefined;
  const commandLineContext =
    resolvedCommandLine !== undefined && activeWorkspace !== undefined
      ? buildContext(
          resolvedCommandLine.target,
          resolvedCommandLine.replica ?? activeWorkspace,
          resolvedCommandLine.view,
        )
      : undefined;

  const api: CommandHostApi = useMemo(
    () => ({
      ui,
      scopeRegistry,
      inlineKeyHandlerRef: inlineHost.inlineKeyHandlerRef,
      buildContext,
      executeCommand,
      registerPageContext,
      clearPageContext,
      handleInlineTrigger: inlineHost.handleInlineTrigger,
      clearInlineCompletion: inlineHost.clearInlineCompletion,
    }),
    // prettier-ignore
    [buildContext, clearPageContext, executeCommand, inlineHost.clearInlineCompletion, inlineHost.handleInlineTrigger, inlineHost.inlineKeyHandlerRef, registerPageContext, scopeRegistry, ui],
  );

  return (
    <ViewToolbarContext.Provider value={toolbar}>
      <CommandHostContext.Provider value={api}>
        <SelectionToolbarProvider activeWorkspace={activeWorkspace} closing={closing}>
          {children}
        </SelectionToolbarProvider>
        {sessions !== undefined && activeWorkspace !== undefined && (
          <>
            <OutlineOverlays
              addTag={addTag}
              alias={alias}
              createSupertagReplica={createSupertagReplica}
              debugInspector={debugInspector}
              inlineCompletion={inlineHost.inlineCompletion?.session}
              inlineCompletionReplica={inlineHost.inlineCompletion?.replica ?? activeWorkspace}
              inlineKeyHandlerRef={inlineHost.inlineKeyHandlerRef}
              onClearAddTag={() => setAddTag(undefined)}
              onClearAlias={() => setAlias(undefined)}
              onClearCreateSupertag={() => setCreateSupertagReplica(undefined)}
              onClearDebugInspector={() => setDebugInspector(undefined)}
              onCreatedSupertag={(node, caret) => createdSupertagRef.current?.(node, caret)}
              onDismissInlineCompletion={inlineHost.dismissInlineCompletion}
              onInlineCompletionAccepted={inlineHost.handleInlineAccepted}
              onInspectNode={setDebugInspector}
              recentNodesFor={shell.recentNodesFor}
              replica={activeWorkspace}
              sessions={sessions}
            />
            <CommandLineDialog
              context={commandLineContext}
              onCommandExecuted={commandLine.markCommandExecuted}
              onOpenChange={commandLine.onOpenChange}
              open={commandLine.open}
            />
          </>
        )}
      </CommandHostContext.Provider>
    </ViewToolbarContext.Provider>
  );
}

export function useCommandHost(): CommandHostApi {
  const host = useContext(CommandHostContext);
  if (host === undefined) {
    throw new Error("useCommandHost must be used within CommandHostProvider");
  }
  return host;
}

export function useViewToolbar(): ViewToolbarController {
  const toolbar = useContext(ViewToolbarContext);
  if (toolbar === undefined) {
    throw new Error("useViewToolbar must be used within CommandHostProvider");
  }
  return toolbar;
}
