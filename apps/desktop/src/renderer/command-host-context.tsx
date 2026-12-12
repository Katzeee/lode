// Purpose: Hosts the referentially-stable desktop Command Host, FocusScopeRegistry, split ViewToolbarController context, and single overlay host.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { isProjected, type NodeAddress, type Workspace } from "@lode/core";
import { FocusScopeRegistry } from "@cairn/input";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { writeReferenceClipboard } from "./clipboard.ts";
import type { CommandHostApi, CommandHostProviderProps, HostEnv, SurfaceScopeData } from "./command-host-types.ts";
import { CommandLineDialog } from "./command-line-dialog.tsx";
import { executeRegistryCommand } from "./commands/registry.ts";
import { runWorkspaceHistory } from "./outline-actions.ts";
import type {
  CommandContext,
  CommandTarget,
  CommandUiActions,
  CommandViewContext,
  PageHeaderTarget,
  RegistryCommandId,
} from "./commands/types.ts";
import { OutlineOverlays } from "./outline-overlays.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { SelectionToolbarProvider } from "./selection-toolbar-context.tsx";
import { useGlobalShortcuts } from "./use-global-shortcuts.ts";
import { useInlineCompletionHost } from "./use-inline-completion-host.ts";
import { useViewToolbarController, type ViewToolbarController } from "./view-toolbar-controller.ts";

const CommandHostContext = createContext<CommandHostApi | undefined>(undefined);
const ViewToolbarContext = createContext<ViewToolbarController | undefined>(undefined);

export function CommandHostProvider({ children, ...shell }: CommandHostProviderProps) {
  const { t } = useI18n();
  const toolbar = useViewToolbarController();
  const { sessions, activeWorkspace, closing } = shell;
  const [commandLineOpen, setCommandLineOpen] = useState(false);
  const [commandLineOverride, setCommandLineOverride] = useState<
    Readonly<{ target: CommandTarget; view?: CommandViewContext }> | undefined
  >();
  const [addTagHosts, setAddTagHosts] = useState<readonly NodeAddress[]>();
  const [aliasTarget, setAliasTarget] = useState<AliasEditTarget>();
  const [createSupertagOpen, setCreateSupertagOpen] = useState(false);
  const [debugInspectorNode, setDebugInspectorNode] = useState<NodeAddress>();
  const inlineHost = useInlineCompletionHost(activeWorkspace);
  const scopeRegistry = useMemo(() => new FocusScopeRegistry<SurfaceScopeData>(), []);
  const pageTokenRef = useRef<symbol | undefined>(undefined);
  const pageHeaderRef = useRef<PageHeaderTarget | undefined>(undefined);
  const pageViewRef = useRef<CommandViewContext | undefined>(undefined);
  const createdSupertagRef = useRef<((node: NodeAddress, caret: number) => void) | undefined>(undefined);

  // Keep volatile shell props in a ref so CommandHostApi stays referentially stable across keystrokes.
  const envRef = useRef<HostEnv>({ ...shell, toolbar, t });
  envRef.current = { ...shell, toolbar, t };

  // Register inline completion (#/@) as a high-priority overlay scope while active.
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

  const ui: CommandUiActions = useMemo(
    () => ({
      openNode: (node) => envRef.current.onOpenNode(node),
      openConfigure: (node) => envRef.current.onOpenConfigure(node),
      openDebugInspector: (node) => setDebugInspectorNode(node),
      openToday: () => envRef.current.onOpenToday(),
      openSearch: () => envRef.current.onOpenSearch(),
      openCommandLine: (explicitTarget, explicitView) => {
        setCommandLineOverride(
          explicitTarget === undefined ? undefined : { target: explicitTarget, view: explicitView },
        );
        setCommandLineOpen(true);
      },
      goBack: () => envRef.current.onGoBack(),
      goForward: () => envRef.current.onGoForward(),
      get canGoBack() {
        return envRef.current.canGoBack;
      },
      get canGoForward() {
        return envRef.current.canGoForward;
      },
      openAddTag: (hosts) => {
        if (hosts.length > 0) {
          setAddTagHosts(hosts);
        }
      },
      openAlias: (target) => setAliasTarget(target),
      openCreateSupertag: () => setCreateSupertagOpen(true),
      copyReference: (node, label) => {
        const replica = envRef.current.activeWorkspace;
        if (replica !== undefined) {
          copyReference(replica, node, label);
        }
      },
      history: (action) => {
        const { activeWorkspace: replica, closing: isClosing } = envRef.current;
        if (replica !== undefined) {
          runWorkspaceHistory(replica, action, isClosing);
        }
      },
    }),
    [copyReference],
  );

  const buildContext = useCallback(
    (target: CommandTarget, replicaOverride?: Workspace, viewOverride?: CommandViewContext): CommandContext => {
      const env = envRef.current;
      const replica = replicaOverride ?? env.activeWorkspace;
      if (replica === undefined) {
        throw new Error("CommandHostProvider requires an active workspace to build a command context");
      }
      const scopedUi: CommandUiActions =
        replicaOverride === undefined || replicaOverride === env.activeWorkspace
          ? ui
          : {
              ...ui,
              copyReference: (node, label) => copyReference(replicaOverride, node, label),
              history: (action) => {
                runWorkspaceHistory(replicaOverride, action, envRef.current.closing);
              },
            };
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
    [copyReference, ui],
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
      pageHeader: PageHeaderTarget | undefined,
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

  const toggleCommandLine = useCallback(() => {
    setCommandLineOverride(undefined);
    setCommandLineOpen((open) => !open);
  }, []);
  const closeCommandLine = useCallback(() => {
    setCommandLineOverride(undefined);
    setCommandLineOpen(false);
  }, []);
  const handleCommandLineOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setCommandLineOverride(undefined);
    }
    setCommandLineOpen(open);
  }, []);

  const resolveActiveCommandTarget = useCallback((): Readonly<{
    target: CommandTarget;
    view?: CommandViewContext;
  }> => {
    const resolved = scopeRegistry.findInActivePath((scope) => {
      const target = scope.data?.getTarget?.();
      return target === undefined ? undefined : { target, view: scope.data?.getView?.() };
    });
    if (resolved !== undefined) {
      return resolved;
    }
    return {
      target: pageHeaderRef.current ?? { kind: "global" },
      view: pageViewRef.current,
    };
  }, [scopeRegistry]);

  useGlobalShortcuts({
    sessions,
    activeWorkspace,
    closing,
    scopeRegistry,
    resolveActiveCommandTarget,
    buildContext,
    onToggleCommandLine: toggleCommandLine,
    onCloseCommandLine: closeCommandLine,
  });

  const resolvedCommandLine =
    commandLineOpen && activeWorkspace !== undefined
      ? (commandLineOverride ?? resolveActiveCommandTarget())
      : undefined;
  const commandLineContext =
    resolvedCommandLine !== undefined && activeWorkspace !== undefined
      ? buildContext(resolvedCommandLine.target, activeWorkspace, resolvedCommandLine.view)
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
    [
      buildContext,
      clearPageContext,
      executeCommand,
      inlineHost.clearInlineCompletion,
      inlineHost.handleInlineTrigger,
      inlineHost.inlineKeyHandlerRef,
      registerPageContext,
      scopeRegistry,
      ui,
    ],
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
              addTagHosts={addTagHosts}
              aliasTarget={aliasTarget}
              createSupertagOpen={createSupertagOpen}
              debugInspectorNode={debugInspectorNode}
              inlineCompletion={inlineHost.inlineCompletion?.session}
              inlineCompletionReplica={inlineHost.inlineCompletion?.replica ?? activeWorkspace}
              inlineKeyHandlerRef={inlineHost.inlineKeyHandlerRef}
              onClearAddTag={() => setAddTagHosts(undefined)}
              onClearAlias={() => setAliasTarget(undefined)}
              onClearDebugInspector={() => setDebugInspectorNode(undefined)}
              onCreatedSupertag={(node, caret) => createdSupertagRef.current?.(node, caret)}
              onDismissInlineCompletion={inlineHost.dismissInlineCompletion}
              onInlineCompletionAccepted={inlineHost.handleInlineAccepted}
              onInspectNode={setDebugInspectorNode}
              onSetCreateSupertagOpen={setCreateSupertagOpen}
              recentNodesFor={shell.recentNodesFor}
              replica={activeWorkspace}
              sessions={sessions}
            />
            <CommandLineDialog
              context={commandLineContext}
              onOpenChange={handleCommandLineOpenChange}
              open={commandLineOpen}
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
