// Purpose: Renders and manages the shell-level modal and inline overlay host over EditorWorkspace.

import { useCallback, useState } from "react";
import type { DocId, NodeAddress, NodeId, OccurrenceAddress } from "@lode/core/client";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import { AddTagDialog } from "./add-tag-dialog.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { InlineMentionPopup } from "./mention-picker.tsx";
import { MoveToDialog, type ScopedMoveTo } from "./move-to-dialog.tsx";
import { NodeInspectorDialog } from "./node-inspector-dialog.tsx";
import { AliasDialog, type AliasEditTarget } from "./reference-dialogs.tsx";
import { CreateSupertagDialog } from "./schema-panel.tsx";
import { InlineTagPopup } from "./tag-picker.tsx";
import type { InlineCompletionAccepted, InlineCompletionHostState } from "./use-inline-completion-host.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ScopedAddTag = Readonly<{ replica: EditorWorkspace; hosts: readonly NodeAddress[] }>;
export type ScopedAlias = Readonly<{ replica: EditorWorkspace; target: AliasEditTarget }>;
export type ScopedDebugInspector = Readonly<{ replica: EditorWorkspace; node: NodeAddress }>;

export function useOutlineOverlayState() {
  const [addTag, setAddTag] = useState<ScopedAddTag>();
  const [alias, setAlias] = useState<ScopedAlias>();
  const [createSupertagReplica, setCreateSupertagReplica] = useState<EditorWorkspace>();
  const [debugInspector, setDebugInspector] = useState<ScopedDebugInspector>();
  const [moveTo, setMoveTo] = useState<ScopedMoveTo>();

  const clearAddTag = useCallback(() => setAddTag(undefined), []);
  const clearAlias = useCallback(() => setAlias(undefined), []);
  const clearCreateSupertag = useCallback(() => setCreateSupertagReplica(undefined), []);
  const clearDebugInspector = useCallback(() => setDebugInspector(undefined), []);
  const clearMoveTo = useCallback(() => setMoveTo(undefined), []);

  return {
    addTag,
    alias,
    createSupertagReplica,
    debugInspector,
    moveTo,
    anyOpen:
      addTag !== undefined ||
      alias !== undefined ||
      createSupertagReplica !== undefined ||
      debugInspector !== undefined ||
      moveTo !== undefined,
    openAddTag: useCallback(
      (replica: EditorWorkspace, hosts: readonly NodeAddress[]) => setAddTag({ replica, hosts }),
      [],
    ),
    openAlias: useCallback((replica: EditorWorkspace, target: AliasEditTarget) => setAlias({ replica, target }), []),
    openCreateSupertag: useCallback((replica: EditorWorkspace) => setCreateSupertagReplica(replica), []),
    openDebugInspector: useCallback(
      (replica: EditorWorkspace, node: NodeAddress) => setDebugInspector({ replica, node }),
      [],
    ),
    openMoveTo: useCallback(
      (replica: EditorWorkspace, lines: readonly OccurrenceAddress[], leaveReference: boolean) =>
        setMoveTo({ replica, lines, leaveReference }),
      [],
    ),
    setDebugInspector,
    clearAddTag,
    clearAlias,
    clearCreateSupertag,
    clearDebugInspector,
    clearMoveTo,
  };
}

export type OutlineOverlayState = ReturnType<typeof useOutlineOverlayState>;

type OutlineOverlaysProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: EditorWorkspace;
  overlays: OutlineOverlayState;
  inlineCompletion: InlineCompletionHostState | undefined;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  inlineKeyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
  onInlineCompletionAccepted: (result: InlineCompletionAccepted, sessionId?: symbol) => void;
  onDismissInlineCompletion: (sessionId?: symbol) => void;
  isInlineSessionActive?: (sessionId: symbol) => boolean;
  onCreatedSupertag: (node: NodeAddress, caret: number, nodeKey?: string) => void;
}>;

export function OutlineOverlays({
  sessions,
  replica,
  overlays,
  inlineCompletion,
  recentNodesFor,
  inlineKeyHandlerRef,
  onInlineCompletionAccepted,
  onDismissInlineCompletion,
  isInlineSessionActive,
  onCreatedSupertag,
}: OutlineOverlaysProps) {
  const { addTag, alias, createSupertagReplica, debugInspector, moveTo } = overlays;
  const createReplica = createSupertagReplica ?? replica;
  const debugReplica = debugInspector?.replica ?? replica;
  return (
    <>
      {inlineCompletion?.session.trigger.kind === "tag" ? (
        <InlineTagPopup
          keyHandlerRef={inlineKeyHandlerRef}
          onAccepted={(result) => onInlineCompletionAccepted(result, inlineCompletion.sessionId)}
          onDismiss={() => onDismissInlineCompletion(inlineCompletion.sessionId)}
          replica={inlineCompletion.replica}
          session={inlineCompletion.session}
          sessions={sessions}
        />
      ) : inlineCompletion?.session.trigger.kind === "mention" ? (
        <InlineMentionPopup
          isSessionActive={
            isInlineSessionActive === undefined ? undefined : () => isInlineSessionActive(inlineCompletion.sessionId)
          }
          keyHandlerRef={inlineKeyHandlerRef}
          onAccepted={(result) => onInlineCompletionAccepted(result, inlineCompletion.sessionId)}
          onDismiss={() => onDismissInlineCompletion(inlineCompletion.sessionId)}
          recentNodesFor={recentNodesFor}
          replica={inlineCompletion.replica}
          session={inlineCompletion.session}
          sessions={sessions}
        />
      ) : null}
      <AddTagDialog
        hosts={addTag?.hosts}
        onOpenChange={(open) => {
          if (!open) {
            overlays.clearAddTag();
          }
        }}
        replica={addTag?.replica ?? replica}
        sessions={sessions}
      />
      <AliasDialog
        onOpenChange={(open) => {
          if (!open) {
            overlays.clearAlias();
          }
        }}
        replica={alias?.replica ?? replica}
        target={alias?.target}
      />
      <CreateSupertagDialog
        onCreated={(node, nameLength) => {
          onCreatedSupertag(node, nameLength, typeof node === "string" ? node : undefined);
        }}
        onOpenChange={(open) => {
          if (!open) {
            overlays.clearCreateSupertag();
          }
        }}
        open={createSupertagReplica !== undefined}
        replica={createReplica}
      />
      <NodeInspectorDialog
        node={debugInspector?.node}
        onClose={overlays.clearDebugInspector}
        onSelectInspectNode={(node) => overlays.setDebugInspector({ replica: debugReplica, node })}
        replica={debugReplica}
      />
      <MoveToDialog onClose={overlays.clearMoveTo} target={moveTo} />
    </>
  );
}
