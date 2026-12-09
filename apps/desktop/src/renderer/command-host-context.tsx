// Purpose: Hosts the referentially-stable desktop Command Host, split ViewToolbarController context, and single overlay host.

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { isProjected, type NodeAddress, type Workspace } from "@lode/core";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { writeReferenceClipboard } from "./clipboard.ts";
import type { ActiveCommandSurface, CommandHostApi, CommandHostProviderProps, HostEnv } from "./command-host-types.ts";
import { CommandLineDialog } from "./command-line-dialog.tsx";
import { executeRegistryCommand } from "./commands/registry.ts";
import type {
  CommandContext,
  CommandTarget,
  CommandUiActions,
  CommandViewContext,
  PageHeaderTarget,
  RegistryCommandId,
} from "./commands/types.ts";
import type { CopyReferencePayload } from "./line-editor.tsx";
import { OutlineOverlays } from "./outline-overlays.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { useGlobalShortcuts } from "./use-global-shortcuts.ts";
import { useInlineTagHost } from "./use-inline-tag-host.ts";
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
  const inlineTagHost = useInlineTagHost(activeWorkspace);
  const pageTokenRef = useRef<symbol | undefined>(undefined);
  const pageHeaderRef = useRef<PageHeaderTarget | undefined>(undefined);
  const pageViewRef = useRef<CommandViewContext | undefined>(undefined);
  const createdSupertagRef = useRef<((node: NodeAddress, caret: number) => void) | undefined>(undefined);
  const activeSurfaceRef = useRef<ActiveCommandSurface | undefined>(undefined);

  // Keep volatile shell props in a ref so CommandHostApi stays referentially stable across keystrokes.
  const envRef = useRef<HostEnv>({ ...shell, toolbar, t });
  envRef.current = { ...shell, toolbar, t };

  const copyReference = useCallback(
    (replica: Workspace, node: NodeAddress, label: string, writeOs: boolean): CopyReferencePayload | undefined => {
      if (isProjected(node)) {
        return undefined;
      }
      const payload: CopyReferencePayload = { reference: { workspace: replica.id, node }, label };
      if (writeOs) {
        writeReferenceClipboard(payload.reference, payload.label);
      }
      toast({ title: envRef.current.t("reference.copiedToast") });
      return payload;
    },
    [],
  );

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
          void copyReference(replica, node, label, true);
        }
      },
      history: (action) => {
        const { activeWorkspace: replica, closing: isClosing } = envRef.current;
        if (replica === undefined || isClosing) {
          return;
        }
        if (action === "undo") {
          replica.undo();
        } else {
          replica.redo();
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
              copyReference: (node, label) => void copyReference(replicaOverride, node, label, true),
              history: (action) => (action === "undo" ? replicaOverride.undo() : replicaOverride.redo()),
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

  const setActiveSurface = useCallback((surface: ActiveCommandSurface) => {
    if (activeSurfaceRef.current !== undefined && activeSurfaceRef.current.id !== surface.id) {
      activeSurfaceRef.current.clearSelection?.();
    }
    activeSurfaceRef.current = surface;
  }, []);

  const clearActiveSurface = useCallback((id: string) => {
    if (activeSurfaceRef.current?.id === id) {
      activeSurfaceRef.current = undefined;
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
    const surfaceTarget = activeSurfaceRef.current?.getTarget();
    if (surfaceTarget !== undefined) {
      return { target: surfaceTarget, view: activeSurfaceRef.current?.getView?.() };
    }
    return {
      target: pageHeaderRef.current ?? { kind: "global" },
      view: pageViewRef.current,
    };
  }, []);

  useGlobalShortcuts({
    sessions,
    activeWorkspace,
    closing,
    activeSurfaceRef,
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
      tagKeyHandlerRef: inlineTagHost.tagKeyHandlerRef,
      buildContext,
      executeCommand,
      registerPageContext,
      clearPageContext,
      setActiveSurface,
      clearActiveSurface,
      copyReference,
      handleTagTrigger: inlineTagHost.handleTagTrigger,
      clearInlineTag: inlineTagHost.clearInlineTag,
    }),
    [
      buildContext,
      clearActiveSurface,
      clearPageContext,
      copyReference,
      executeCommand,
      inlineTagHost.clearInlineTag,
      inlineTagHost.handleTagTrigger,
      inlineTagHost.tagKeyHandlerRef,
      registerPageContext,
      setActiveSurface,
      ui,
    ],
  );

  return (
    <ViewToolbarContext.Provider value={toolbar}>
      <CommandHostContext.Provider value={api}>
        {children}
        {sessions !== undefined && activeWorkspace !== undefined && (
          <>
            <OutlineOverlays
              addTagHosts={addTagHosts}
              aliasTarget={aliasTarget}
              createSupertagOpen={createSupertagOpen}
              debugInspectorNode={debugInspectorNode}
              inlineTag={inlineTagHost.inlineTag?.session}
              inlineTagReplica={inlineTagHost.inlineTag?.replica ?? activeWorkspace}
              onClearAddTag={() => setAddTagHosts(undefined)}
              onClearAlias={() => setAliasTarget(undefined)}
              onClearDebugInspector={() => setDebugInspectorNode(undefined)}
              onCreatedSupertag={(node, caret) => createdSupertagRef.current?.(node, caret)}
              onDismissInlineTag={inlineTagHost.dismissInlineTag}
              onInspectNode={setDebugInspectorNode}
              onSetCreateSupertagOpen={setCreateSupertagOpen}
              onTagAccepted={inlineTagHost.handleTagAccepted}
              replica={activeWorkspace}
              sessions={sessions}
              tagKeyHandlerRef={inlineTagHost.tagKeyHandlerRef}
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
