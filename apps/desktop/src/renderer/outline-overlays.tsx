// Purpose: Renders the single shell-level overlay host for inline completion (`#tag` and `@`/`[[` mention), batch Add Tag, Alias, and Create Supertag dialogs.

import type { DocId, NodeAddress, NodeId, Workspace } from "@lode/core";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import { AddTagDialog } from "./add-tag-dialog.tsx";
import { InlineMentionPopup } from "./mention-picker.tsx";
import { NodeInspectorDialog } from "./node-inspector-dialog.tsx";
import { AliasDialog, type AliasEditTarget } from "./reference-dialogs.tsx";
import { CreateSupertagDialog } from "./schema-panel.tsx";
import { InlineTagPopup } from "./tag-picker.tsx";
import type { InlineCompletionAccepted, InlineCompletionSession } from "./use-inline-completion-host.ts";
import { runsTextLength } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlineOverlaysProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  inlineCompletionReplica: Workspace;
  inlineCompletion: InlineCompletionSession | undefined;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  addTagHosts: readonly NodeAddress[] | undefined;
  aliasTarget: AliasEditTarget | undefined;
  createSupertagOpen: boolean;
  debugInspectorNode: NodeAddress | undefined;
  inlineKeyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
  onInlineCompletionAccepted: (result: InlineCompletionAccepted) => void;
  onDismissInlineCompletion: () => void;
  onClearAddTag: () => void;
  onClearAlias: () => void;
  onClearDebugInspector: () => void;
  onInspectNode: (node: NodeAddress) => void;
  onSetCreateSupertagOpen: (open: boolean) => void;
  onCreatedSupertag: (node: NodeAddress, caret: number) => void;
}>;

export function OutlineOverlays({
  sessions,
  replica,
  inlineCompletionReplica,
  inlineCompletion,
  recentNodesFor,
  addTagHosts,
  aliasTarget,
  createSupertagOpen,
  debugInspectorNode,
  inlineKeyHandlerRef,
  onInlineCompletionAccepted,
  onDismissInlineCompletion,
  onClearAddTag,
  onClearAlias,
  onClearDebugInspector,
  onInspectNode,
  onSetCreateSupertagOpen,
  onCreatedSupertag,
}: OutlineOverlaysProps) {
  return (
    <>
      {inlineCompletion?.trigger.kind === "tag" ? (
        <InlineTagPopup
          keyHandlerRef={inlineKeyHandlerRef}
          onAccepted={onInlineCompletionAccepted}
          onDismiss={onDismissInlineCompletion}
          replica={inlineCompletionReplica}
          session={inlineCompletion}
          sessions={sessions}
        />
      ) : inlineCompletion?.trigger.kind === "mention" ? (
        <InlineMentionPopup
          keyHandlerRef={inlineKeyHandlerRef}
          onAccepted={onInlineCompletionAccepted}
          onDismiss={onDismissInlineCompletion}
          recentNodesFor={recentNodesFor}
          replica={inlineCompletionReplica}
          session={inlineCompletion}
          sessions={sessions}
        />
      ) : null}
      <AddTagDialog
        hosts={addTagHosts}
        onOpenChange={(open) => {
          if (!open) {
            onClearAddTag();
          }
        }}
        replica={replica}
        sessions={sessions}
      />
      <AliasDialog
        onOpenChange={(open) => {
          if (!open) {
            onClearAlias();
          }
        }}
        replica={replica}
        target={aliasTarget}
      />
      <CreateSupertagDialog
        onCreated={(node) => {
          onCreatedSupertag(node, runsTextLength(replica.readNodeHeader(node).name));
        }}
        onOpenChange={onSetCreateSupertagOpen}
        open={createSupertagOpen}
        replica={replica}
      />
      <NodeInspectorDialog
        node={debugInspectorNode}
        onClose={onClearDebugInspector}
        onSelectInspectNode={onInspectNode}
        replica={replica}
      />
    </>
  );
}
