// Purpose: Renders the single shell-level overlay host for inline tag completion, batch Add Tag, Alias, and Create Supertag dialogs.

import type { NodeAddress, Workspace } from "@lode/core";
import { AddTagDialog } from "./add-tag-dialog.tsx";
import { NodeInspectorDialog } from "./node-inspector-dialog.tsx";
import { AliasDialog, type AliasEditTarget } from "./reference-dialogs.tsx";
import { CreateSupertagDialog } from "./schema-panel.tsx";
import { InlineTagPopup, type InlineTagSession, type SuggestionKeyEvent } from "./tag-picker.tsx";
import { runsTextLength } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlineOverlaysProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  inlineTagReplica: Workspace;
  inlineTag: InlineTagSession | undefined;
  addTagHosts: readonly NodeAddress[] | undefined;
  aliasTarget: AliasEditTarget | undefined;
  createSupertagOpen: boolean;
  debugInspectorNode: NodeAddress | undefined;
  tagKeyHandlerRef: { current: ((event: SuggestionKeyEvent) => boolean) | undefined };
  onTagAccepted: (host: NodeAddress, caret: number) => void;
  onDismissInlineTag: () => void;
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
  inlineTagReplica,
  inlineTag,
  addTagHosts,
  aliasTarget,
  createSupertagOpen,
  debugInspectorNode,
  tagKeyHandlerRef,
  onTagAccepted,
  onDismissInlineTag,
  onClearAddTag,
  onClearAlias,
  onClearDebugInspector,
  onInspectNode,
  onSetCreateSupertagOpen,
  onCreatedSupertag,
}: OutlineOverlaysProps) {
  return (
    <>
      <InlineTagPopup
        keyHandlerRef={tagKeyHandlerRef}
        onAccepted={onTagAccepted}
        onDismiss={onDismissInlineTag}
        replica={inlineTagReplica}
        session={inlineTag}
        sessions={sessions}
      />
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
