// Purpose: Hosts the referentially-stable desktop Command Host, FocusScopeRegistry, split ViewToolbarController context, and workspace-scoped overlay host.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { isProjected, type NodeAddress } from "@lode/core/client";
import { FocusScopeRegistry } from "@cairn/input";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { writeReferenceClipboard } from "./clipboard.ts";
import {
  createScopedCommandUi,
  resolveScopeCommandTarget,
  type CommandHostApi,
  type CommandHostProviderProps,
  type HostEnv,
  type SurfaceScopeData,
} from "./command-host-types.ts";
import { CommandLineDialog } from "./command-line-dialog.tsx";
import { executeCommandWithMeta } from "./commands/target-meta.ts";
import type {
  CommandContext,
  CommandTarget,
  CommandUiActions,
  CommandViewContext,
  RegistryCommandId,
} from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { runWorkspaceHistory } from "./outline-actions.ts";
import {
  OutlineOverlays,
  type ScopedAddTag,
  type ScopedAlias,
  type ScopedDebugInspector,
} from "./outline-overlays.tsx";
import { SelectionToolbarProvider } from "./selection-toolbar-context.tsx";
import type { ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import { useCommandLineOverlay } from "./use-command-line-overlay.ts";
import { useDesktopKeyDispatcher } from "./use-desktop-key-dispatcher.ts";
import { useDesktopVimHost } from "./use-desktop-vim.ts";
import { useInlineCompletionHost } from "./use-inline-completion-host.ts";
import { useViewToolbarController, type ViewToolbarController } from "./view-toolbar-controller.ts";
import { VimModeIndicator } from "./vim-mode-indicator.tsx";

const CommandHostContext = createContext<CommandHostApi | undefined>(undefined);
const ViewToolbarContext = createContext<ViewToolbarController | undefined>(undefined);

export function CommandHostProvider({ children, ...shell }: CommandHostProviderProps) {
  const { t } = useI18n();
  const toolbar = useViewToolbarController();
  const { sessions, activeWorkspace, closing } = shell;
  const [addTag, setAddTag] = useState<ScopedAddTag>();
  const [alias, setAlias] = useState<ScopedAlias>();
  const [createSupertagReplica, setCreateSupertagReplica] = useState<EditorWorkspace>();
  const [debugInspector, setDebugInspector] = useState<ScopedDebugInspector>();
  const inlineHost = useInlineCompletionHost(activeWorkspace);
  const scopeRegistry = useMemo(() => new FocusScopeRegistry<SurfaceScopeData>(), []);
  const commandLine = useCommandLineOverlay(scopeRegistry);
  const anyModalOpen =
    commandLine.open ||
    addTag !== undefined ||
    alias !== undefined ||
    createSupertagReplica !== undefined ||
    debugInspector !== undefined;
  const vimHost = useDesktopVimHost(scopeRegistry, anyModalOpen);
  const textEditorTargetsRef = useRef(new WeakMap<HTMLElement, ActiveFocusTarget>());
  const pageTokenRef = useRef<symbol | undefined>(undefined);
  const pageHeaderRef = useRef<CommandTarget | undefined>(undefined);
  const pageViewRef = useRef<CommandViewContext | undefined>(undefined);
  const createdSupertagRef = useRef<((node: NodeAddress, caret: number) => void) | undefined>(undefined);
  const inlineOpenRef = useRef(false);
  inlineOpenRef.current = inlineHost.inlineCompletion !== undefined;
  const dismissInlineRef = useRef(inlineHost.dismissInlineCompletion);
  dismissInlineRef.current = inlineHost.dismissInlineCompletion;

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

  const copyReference = useCallback((replica: EditorWorkspace, node: NodeAddress, label: string) => {
    if (isProjected(node)) {
      return;
    }
    writeReferenceClipboard({ workspace: replica.id, node }, label);
    toast({ title: envRef.current.t("reference.copiedToast") });
  }, []);

  const scopedUiFor = useCallback(
    (resolveReplica: () => EditorWorkspace | undefined): CommandUiActions =>
      createScopedCommandUi(resolveReplica, {
        getEnv: () => envRef.current,
        scopeRegistry,
        openCommandLine: commandLine.openWith,
        openDebugInspector: (replica, node) => setDebugInspector({ replica, node }),
        openAddTag: (replica, hosts) => setAddTag({ replica, hosts }),
        openAlias: (replica, target) => setAlias({ replica, target }),
        openCreateSupertag: (replica) => setCreateSupertagReplica(replica),
        copyReference,
        runHistory: runWorkspaceHistory,
      }),
    [commandLine.openWith, copyReference, scopeRegistry],
  );

  const ui: CommandUiActions = useMemo(() => scopedUiFor(() => envRef.current.activeWorkspace), [scopedUiFor]);

  const buildContext = useCallback(
    (target: CommandTarget, replicaOverride?: EditorWorkspace, viewOverride?: CommandViewContext): CommandContext => {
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
      replicaOverride?: EditorWorkspace,
      viewOverride?: CommandViewContext,
    ): boolean => executeCommandWithMeta(id, buildContext(target, replicaOverride, viewOverride)),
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

  const registerTextEditorTarget = useCallback((dom: HTMLElement, target: ActiveFocusTarget) => {
    textEditorTargetsRef.current.set(dom, target);
    return () => {
      if (textEditorTargetsRef.current.get(dom) === target) {
        textEditorTargetsRef.current.delete(dom);
      }
    };
  }, []);

  const resolveFocusTarget = useCallback(
    (domTarget: HTMLElement | null): ActiveFocusTarget | undefined => {
      const editorDom = domTarget?.closest<HTMLElement>(".ProseMirror") ?? null;
      if (editorDom !== null) {
        const editorTarget = textEditorTargetsRef.current.get(editorDom);
        if (editorTarget !== undefined) {
          return editorTarget;
        }
      }
      return scopeRegistry.findInActivePath((scope) => scope.data?.resolveTarget?.(domTarget));
    },
    [scopeRegistry],
  );

  useDesktopKeyDispatcher({
    sessions,
    activeWorkspace,
    closing,
    anyModalOpen,
    scopeRegistry,
    vimHost,
    resolveFocusTarget,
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

  const hasActiveInlineCompletion = useCallback(() => inlineOpenRef.current, []);
  const dismissInlineCompletion = useCallback(() => {
    if (!inlineOpenRef.current) {
      return false;
    }
    dismissInlineRef.current();
    return true;
  }, []);

  const api: CommandHostApi = useMemo(
    () => ({
      ui,
      scopeRegistry,
      vimHost,
      registerTextEditorTarget,
      hasActiveInlineCompletion,
      dismissInlineCompletion,
      inlineKeyHandlerRef: inlineHost.inlineKeyHandlerRef,
      buildContext,
      executeCommand,
      registerPageContext,
      clearPageContext,
      handleInlineTrigger: inlineHost.handleInlineTrigger,
      clearInlineCompletion: inlineHost.clearInlineCompletion,
    }),
    // prettier-ignore
    [buildContext, clearPageContext, dismissInlineCompletion, executeCommand, hasActiveInlineCompletion, inlineHost.clearInlineCompletion, inlineHost.handleInlineTrigger, inlineHost.inlineKeyHandlerRef, registerPageContext, registerTextEditorTarget, scopeRegistry, ui, vimHost],
  );

  return (
    <ViewToolbarContext.Provider value={toolbar}>
      <CommandHostContext.Provider value={api}>
        <SelectionToolbarProvider activeWorkspace={activeWorkspace} closing={closing}>
          {children}
        </SelectionToolbarProvider>
        <VimModeIndicator />
        {sessions !== undefined && activeWorkspace !== undefined && (
          <>
            <OutlineOverlays
              addTag={addTag}
              alias={alias}
              createSupertagReplica={createSupertagReplica}
              debugInspector={debugInspector}
              inlineCompletion={inlineHost.inlineCompletion}
              inlineKeyHandlerRef={inlineHost.inlineKeyHandlerRef}
              isInlineSessionActive={inlineHost.isInlineSessionActive}
              onClearAddTag={() => setAddTag(undefined)}
              onClearAlias={() => setAlias(undefined)}
              onClearCreateSupertag={() => setCreateSupertagReplica(undefined)}
              onClearDebugInspector={() => setDebugInspector(undefined)}
              onCreatedSupertag={(node, caret) => {
                if (createSupertagReplica === activeWorkspace) {
                  createdSupertagRef.current?.(node, caret);
                }
              }}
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

export function useOptionalCommandHost(): CommandHostApi | undefined {
  return useContext(CommandHostContext);
}

export function useViewToolbar(): ViewToolbarController {
  const toolbar = useContext(ViewToolbarContext);
  if (toolbar === undefined) {
    throw new Error("useViewToolbar must be used within CommandHostProvider");
  }
  return toolbar;
}
