// Purpose: Renders the outline page's floating tag completion popup and supertag/alias modal dialogs.

import type { NodeAddress, Workspace } from "@lode/core";
import { AddTagDialog } from "./add-tag-dialog.tsx";
import { AliasDialog } from "./reference-dialogs.tsx";
import { CreateSupertagDialog } from "./schema-panel.tsx";
import { InlineTagPopup } from "./tag-picker.tsx";
import type { useOutlineInteractions } from "./use-outline-interactions.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlineOverlaysProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  isSchemaRoot: boolean;
  interactions: ReturnType<typeof useOutlineInteractions>;
  onCreatedSupertag: (node: NodeAddress, caret: number) => void;
}>;

export function OutlineOverlays({
  sessions,
  replica,
  isSchemaRoot,
  interactions,
  onCreatedSupertag,
}: OutlineOverlaysProps) {
  return (
    <>
      <InlineTagPopup
        keyHandlerRef={interactions.tagKeyHandlerRef}
        onAccepted={interactions.handleTagAccepted}
        onDismiss={interactions.dismissInlineTag}
        replica={replica}
        session={interactions.inlineTag}
        sessions={sessions}
      />
      <AddTagDialog
        host={interactions.addTagHost}
        onOpenChange={(open) => {
          if (!open) {
            interactions.setAddTagHost(undefined);
          }
        }}
        replica={replica}
        sessions={sessions}
      />
      <AliasDialog
        onOpenChange={(open) => {
          if (!open) {
            interactions.setAliasTarget(undefined);
          }
        }}
        replica={replica}
        target={interactions.aliasTarget}
      />
      {isSchemaRoot && (
        <CreateSupertagDialog
          onCreated={(node) => {
            onCreatedSupertag(node, plainText(replica.readNodeHeader(node).name).length);
          }}
          onOpenChange={interactions.setCreateSupertagOpen}
          open={interactions.createSupertagOpen}
          replica={replica}
        />
      )}
    </>
  );
}
