// Purpose: Renders the single shell-level overlay host for inline completion, Add Tag, Alias, Create Supertag, and Debug Inspector scoped to each overlay's originating workspace.

import type { DocId, NodeAddress, NodeId, Workspace } from "@lode/core";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import { AddTagDialog } from "./add-tag-dialog.tsx";
import { InlineMentionPopup } from "./mention-picker.tsx";
import { NodeInspectorDialog } from "./node-inspector-dialog.tsx";
import { AliasDialog, type AliasEditTarget } from "./reference-dialogs.tsx";
import { CreateSupertagDialog } from "./schema-panel.tsx";
import { InlineTagPopup } from "./tag-picker.tsx";
import type { InlineCompletionAccepted, InlineCompletionHostState } from "./use-inline-completion-host.ts";
import { runsTextLength } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ScopedAddTag = Readonly<{ replica: Workspace; hosts: readonly NodeAddress[] }>;
export type ScopedAlias = Readonly<{ replica: Workspace; target: AliasEditTarget }>;
export type ScopedDebugInspector = Readonly<{ replica: Workspace; node: NodeAddress }>;

type OutlineOverlaysProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  inlineCompletion: InlineCompletionHostState | undefined;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  addTag: ScopedAddTag | undefined;
  alias: ScopedAlias | undefined;
  createSupertagReplica: Workspace | undefined;
  debugInspector: ScopedDebugInspector | undefined;
  inlineKeyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
  onInlineCompletionAccepted: (result: InlineCompletionAccepted, sessionId?: symbol) => void;
  onDismissInlineCompletion: (sessionId?: symbol) => void;
  isInlineSessionActive?: (sessionId: symbol) => boolean;
  onClearAddTag: () => void;
  onClearAlias: () => void;
  onClearDebugInspector: () => void;
  onInspectNode: (next: ScopedDebugInspector) => void;
  onClearCreateSupertag: () => void;
  onCreatedSupertag: (node: NodeAddress, caret: number) => void;
}>;

export function OutlineOverlays({
  sessions,
  replica,
  inlineCompletion,
  recentNodesFor,
  addTag,
  alias,
  createSupertagReplica,
  debugInspector,
  inlineKeyHandlerRef,
  onInlineCompletionAccepted,
  onDismissInlineCompletion,
  isInlineSessionActive,
  onClearAddTag,
  onClearAlias,
  onClearDebugInspector,
  onInspectNode,
  onClearCreateSupertag,
  onCreatedSupertag,
}: OutlineOverlaysProps) {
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
            onClearAddTag();
          }
        }}
        replica={addTag?.replica ?? replica}
        sessions={sessions}
      />
      <AliasDialog
        onOpenChange={(open) => {
          if (!open) {
            onClearAlias();
          }
        }}
        replica={alias?.replica ?? replica}
        target={alias?.target}
      />
      <CreateSupertagDialog
        onCreated={(node) => {
          onCreatedSupertag(node, runsTextLength(createReplica.readNodeHeader(node).name));
        }}
        onOpenChange={(open) => {
          if (!open) {
            onClearCreateSupertag();
          }
        }}
        open={createSupertagReplica !== undefined}
        replica={createReplica}
      />
      <NodeInspectorDialog
        node={debugInspector?.node}
        onClose={onClearDebugInspector}
        onSelectInspectNode={(node) => onInspectNode({ replica: debugReplica, node })}
        replica={debugReplica}
      />
    </>
  );
}
