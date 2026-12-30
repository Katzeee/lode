// Purpose: Defines single-table Editor command specs for text, inline mentions, outline CRUD, and atomic Vim operations.

import type {
  DocId,
  IndentTarget,
  InlineMentionChoice,
  InlineMentionResult,
  InlineRange,
  MoveTarget,
  MovedOccurrence,
  NodeAddress,
  NodeId,
  NodeReference,
  OccurrenceAddress,
  OutdentTarget,
  OutlineCopySource,
  PasteOutlineOptions,
  ReferenceDestination,
  TextDelta,
} from "@lode/core/client";
import type { OperationSpec } from "./spec.ts";

export type EditorMovedOccurrenceResult = MovedOccurrence &
  Readonly<{
    toNodeKey: string;
    toParentKey: string;
  }>;

export type EditorOutlineCommandSpecs = {
  // Text & inline
  editLineText: OperationSpec<NodeAddress | undefined, { line: OccurrenceAddress; delta: readonly TextDelta[] }>;
  editText: OperationSpec<NodeAddress | undefined, { address: NodeAddress; delta: readonly TextDelta[] }>;
  deleteText: OperationSpec<NodeAddress | undefined, { range: InlineRange }>;
  anchorEdit: OperationSpec<
    NodeAddress | undefined,
    { host: NodeAddress; deleteStart: number; deleteEnd: number; insertDelta: readonly TextDelta[] }
  >;
  setDateValue: OperationSpec<NodeId | undefined, { address: NodeAddress; isoDate: string }>;
  unlink: OperationSpec<boolean, { range: InlineRange }>;
  completeInlineMention: OperationSpec<
    Readonly<{
      result: InlineMentionResult | undefined;
      replacedWithKey?: string;
      plainRefNameLen?: number;
      resolvedHost?: NodeAddress;
    }>,
    {
      host: NodeAddress;
      range: Readonly<{ start: number; end: number }>;
      expectedText?: string;
      choice: InlineMentionChoice;
      parent?: NodeAddress;
      query?: string;
      forceInline?: boolean;
      hostKey?: string;
    }
  >;
  // Outline CRUD & structure
  create: OperationSpec<
    Readonly<{ node: NodeAddress; key: string }> | undefined,
    { parent: NodeAddress; position?: number; tag?: NodeId }
  >;
  createWithText: OperationSpec<
    Readonly<{ node: NodeAddress; key: string }> | undefined,
    { parent: NodeAddress; delta: readonly TextDelta[]; position?: number }
  >;
  outlineEnter: OperationSpec<
    | Readonly<{
        node: NodeAddress;
        nodeKey: string;
        isDirectChild: boolean;
        isSibling: boolean;
        insertBefore: boolean;
      }>
    | undefined,
    { line: OccurrenceAddress; range: Readonly<{ start: number; end: number }>; expanded: boolean }
  >;
  deleteOccurrence: OperationSpec<boolean, { line: OccurrenceAddress }>;
  deleteOccurrences: OperationSpec<boolean, { lines: readonly OccurrenceAddress[] }>;
  deleteFromOwner: OperationSpec<boolean, { node: NodeAddress }>;
  mergeBackward: OperationSpec<boolean, { line: OccurrenceAddress; previous: NodeAddress }>;
  mergeForward: OperationSpec<boolean, { line: OccurrenceAddress; next: NodeAddress; expanded: boolean }>;
  indentOccurrences: OperationSpec<
    readonly EditorMovedOccurrenceResult[],
    { targets: readonly (OccurrenceAddress | IndentTarget)[] }
  >;
  outdentOccurrences: OperationSpec<readonly EditorMovedOccurrenceResult[], { targets: readonly OutdentTarget[] }>;
  moveOccurrencesUp: OperationSpec<readonly EditorMovedOccurrenceResult[], { targets: readonly MoveTarget[] }>;
  moveOccurrencesDown: OperationSpec<readonly EditorMovedOccurrenceResult[], { targets: readonly MoveTarget[] }>;
  move: OperationSpec<boolean, { line: OccurrenceAddress; destination: NodeAddress; position?: number }>;
  moveOccurrences: OperationSpec<
    number,
    {
      lines: readonly OccurrenceAddress[];
      destination: NodeAddress | Readonly<{ kind: "today" }>;
      leaveReference?: boolean;
      position?: number;
    }
  >;
  promote: OperationSpec<boolean, { line: OccurrenceAddress }>;
  publish: OperationSpec<boolean, { node: NodeAddress }>;
  insertReference: OperationSpec<
    Readonly<{ occurrence: OccurrenceAddress; key: string; nameLen: number }> | undefined,
    { target: NodeReference; destination: ReferenceDestination }
  >;
  pasteOutlineRows: OperationSpec<
    Readonly<{ node: NodeAddress; key: string; nameLen: number }> | undefined,
    { source: OutlineCopySource; destination: ReferenceDestination; options?: PasteOutlineOptions }
  >;
  // Atomic composite commands (single Undo step)
  materializeDraft: OperationSpec<
    Readonly<{ node: NodeAddress; key: string; canTag: boolean; canMention: boolean }> | undefined,
    { parent: NodeAddress; delta?: readonly TextDelta[]; tag?: NodeId }
  >;
  vimChangeRows: OperationSpec<
    boolean,
    { primary: OccurrenceAddress; deleteRest: readonly OccurrenceAddress[]; replacement?: string }
  >;
  vimPasteItems: OperationSpec<
    Readonly<{ node: NodeAddress; key: string }> | undefined,
    {
      deleteLines?: readonly OccurrenceAddress[];
      parent: NodeAddress;
      basePos: number;
      count: number;
      payload:
        | Readonly<{
            kind: "items";
            items: readonly Readonly<{ workspaceId: DocId; node: NodeAddress; text: string }>[];
          }>
        | Readonly<{ kind: "text"; text: string }>;
    }
  >;
  vimOpenRows: OperationSpec<
    Readonly<{ node: NodeAddress; key: string }> | undefined,
    {
      parent: NodeAddress;
      anchorNode?: NodeAddress;
      placement: "open-below" | "open-above";
      openAsFirstChild: boolean;
      fallbackIndex: number;
      count: number;
      text: string;
      tag?: NodeId;
    }
  >;
  vimShiftRows: OperationSpec<
    readonly (readonly EditorMovedOccurrenceResult[])[],
    {
      operator: "indent" | "outdent";
      repeats: number;
      indentTargets?: readonly IndentTarget[];
      outdentTargets?: readonly Readonly<{
        at: OccurrenceAddress;
        grandparent: NodeAddress;
        ancestorChain: readonly NodeAddress[];
      }>[];
    }
  >;
  vimJoinRows: OperationSpec<
    number | undefined,
    { primary: OccurrenceAddress; primaryExpanded: boolean; mergeNext: readonly NodeAddress[] }
  >;
};
