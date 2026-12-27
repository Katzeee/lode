// Purpose: Re-exports daemon-bundled row read-state types and derives pure inline mention eligibility for OutlineRow.

import type { OutlineRow } from "@lode/core/client";
import type { EditorRowReadState } from "@lode/daemon/editor-contract";

export type OutlineRowReadState = EditorRowReadState;

/** Derives whether an already-rendered row may open `@` / `[[` mention triggers from its own outline row permissions. */
export function canInlineMentionOutlineRow(line: OutlineRow, closing: boolean, isTrashRoot: boolean): boolean {
  return (
    !closing &&
    !isTrashRoot &&
    !line.hasAlias &&
    line.canEditName &&
    line.kind !== "tuple" &&
    line.kind !== "chat" &&
    line.kind !== "associatedData" &&
    line.kind !== "metanode" &&
    line.kind !== "viewDef"
  );
}
