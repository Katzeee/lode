// Purpose: Maps each EditorCommand kind to its typed result shape for the Kernel Editor API.

import type { InlineMentionResult, NodeAddress, NodeId, OccurrenceAddress } from "@lode/core/client";
import type { EditorMovedOccurrenceResult } from "./editor-contract-commands.ts";

export type EditorCommandResultMap = {
  editLineText: NodeAddress | undefined;
  editText: NodeAddress | undefined;
  deleteText: NodeAddress | undefined;
  anchorEdit: NodeAddress | undefined;
  setDateValue: NodeId | undefined;
  unlink: boolean;
  completeInlineMention: Readonly<{
    result: InlineMentionResult | undefined;
    replacedWithKey?: string;
    plainRefNameLen?: number;
    resolvedHost?: NodeAddress;
  }>;
  create: Readonly<{ node: NodeAddress; key: string }> | undefined;
  createWithText: Readonly<{ node: NodeAddress; key: string }> | undefined;
  outlineEnter:
    | Readonly<{
        node: NodeAddress;
        nodeKey: string;
        isDirectChild: boolean;
        isSibling: boolean;
        insertBefore: boolean;
      }>
    | undefined;
  deleteOccurrence: boolean;
  deleteOccurrences: boolean;
  deleteFromOwner: boolean;
  mergeBackward: boolean;
  mergeForward: boolean;
  indentOccurrences: readonly EditorMovedOccurrenceResult[];
  outdentOccurrences: readonly EditorMovedOccurrenceResult[];
  moveOccurrencesUp: readonly EditorMovedOccurrenceResult[];
  moveOccurrencesDown: readonly EditorMovedOccurrenceResult[];
  move: boolean;
  promote: boolean;
  publish: boolean;
  insertReference: Readonly<{ occurrence: OccurrenceAddress; key: string; nameLen: number }> | undefined;
  pasteOutlineRows: Readonly<{ node: NodeAddress; key: string; nameLen: number }> | undefined;
  materializeDraft:
    | Readonly<{
        node: NodeAddress;
        key: string;
        canTag: boolean;
        canMention: boolean;
      }>
    | undefined;
  vimChangeRows: boolean;
  vimPasteItems: Readonly<{ node: NodeAddress; key: string }> | undefined;
  vimOpenRows: Readonly<{ node: NodeAddress; key: string }> | undefined;
  vimShiftRows: readonly (readonly EditorMovedOccurrenceResult[])[];
  vimJoinRows: number | undefined;
  addTag: boolean;
  removeTag: boolean;
  createAndApplyTag: NodeId | undefined;
  createSupertag: NodeId | undefined;
  convertToSupertag: boolean;
  tagFromText: Readonly<{ tag: NodeId | undefined; resolvedHost?: NodeAddress }>;
  setShowCheckbox: boolean;
  toggleShowCheckbox: boolean;
  setDone: boolean;
  toggleDone: boolean;
  cycleDoneState: boolean;
  setDoneStateMapping: boolean;
  clearDoneStateMapping: boolean;
  configureField: boolean;
  addFieldOption: Readonly<{ node: NodeId; key: string; optionsContainerKey?: string }> | undefined;
  addFieldOptionSource: boolean;
  makeFieldDiscoverable: boolean;
  setTupleVertical: boolean;
  toggleCheckboxField: boolean;
  createTuple: Readonly<{ tuple: NodeId; key: string; definition?: NodeAddress }> | undefined;
  becomeTuple: Readonly<{ tuple: NodeId; key: string; definition?: NodeAddress }> | undefined;
  replaceFieldValue: boolean;
  addFieldValue: boolean;
  pickFieldOption: boolean;
  createAndPickFieldOption: boolean;
  setFieldDateValue: boolean;
  addOptionalField: NodeId | undefined;
  createOptionalField: Readonly<{ field: NodeId; tuple: NodeId; tupleKey: string; containerKey?: string }> | undefined;
  removeOptionalField: boolean;
  moveFieldToOptional: boolean;
  promoteOptionalFieldToTemplate: boolean;
  insertOptionalField: NodeId | undefined;
  setNodeView: boolean;
  setViewType: boolean;
  setViewSort: boolean;
  setViewFilters: boolean;
  setViewColumns: boolean;
  addBlankTableColumn: NodeId | undefined;
  savePersonalViewAsDefault: boolean;
  discardPersonalView: boolean;
  addSupertagSearchTab: Readonly<{ node: NodeId; key: string }> | undefined;
  addSupertagNoteTab: Readonly<{ node: NodeId; key: string }> | undefined;
  addSupertagReferenceTab: boolean;
  removeSupertagTab: boolean;
  reorderSupertagTab: boolean;
  convertToSearch: NodeId | undefined;
  convertToPlainNode: boolean;
  ensureSearchExpression: Readonly<{ container: NodeAddress; key: string }> | undefined;
  createSearchExpressionChild:
    Readonly<{ container: NodeAddress; containerKey: string; node: NodeAddress; key: string }> | undefined;
  setSearchExpression: boolean;
  appendSearchClause: Readonly<{ node: NodeAddress; key: string; containerKey?: string }> | undefined;
  setAlias: boolean;
  removeAlias: boolean;
  pin: boolean;
  unpin: boolean;
  addWorkspaceArea: boolean;
  removeWorkspaceArea: boolean;
  reorderNavigation: boolean;
  findOrCreateJournalPart: NodeId;
  findOrCreateAdjacentJournalPart: NodeId | undefined;
  addJournalDefaultTag: boolean;
  removeJournalDefaultTag: boolean;
  setupJournalDefaultTags: boolean;
};
