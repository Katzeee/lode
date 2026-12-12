// Purpose: Reads per-row OutlineRow metadata strictly from the row's own node (no parent outline or sibling reads).

import type { FieldDataType, JournalDate, NodeAddress, OutlineRow, Workspace } from "@lode/core";
import type { EffectiveDoneState, OptionalFieldEntry } from "@lode/core";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type OutlineRowReadState = Readonly<{
  fieldDataType: FieldDataType | undefined;
  journalDate: JournalDate | undefined;
  canInlineTag: boolean;
  doneState: EffectiveDoneState | undefined;
  availableOptional: readonly OptionalFieldEntry[];
  hasCustomChildView: boolean;
}>;

/**
 * Reads row-local reactive metadata for one `OutlineRow`. Deliberately avoids parent-outline or
 * sibling queries (such as `canMentionFromText(..., parent)`) so editing one row never invalidates
 * sibling row subscriptions.
 */
export function readOutlineRowState(
  replica: Workspace,
  row: Pick<TreeRow, "line" | "expanded" | "nodeView">,
  options: Readonly<{ fieldDefForIcon: NodeAddress | undefined; closing: boolean; isTrashRoot: boolean }>,
): OutlineRowReadState {
  const { line, expanded } = row;
  const { fieldDefForIcon, closing, isTrashRoot } = options;
  const isTuple = line.kind === "tuple";
  return {
    fieldDataType: fieldDefForIcon === undefined ? undefined : replica.readFieldConfig(fieldDefForIcon).dataType,
    journalDate: line.kind === "journalPart" ? replica.readJournalDate(line.node) : undefined,
    canInlineTag: !closing && !line.hasAlias && !isTuple && replica.canTagFromText(line.node),
    doneState: !isTrashRoot && !isTuple ? replica.readDoneState(line.node) : undefined,
    availableOptional: expanded && !isTrashRoot && !isTuple ? replica.readAvailableOptionalFields(line.node) : [],
    hasCustomChildView:
      !isTrashRoot &&
      !isTuple &&
      (row.nodeView !== undefined
        ? row.nodeView.config.viewType !== "outline"
        : replica.readNodeView(line.node, viewAccountFor(replica)).config.viewType !== "outline"),
  };
}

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
