// Purpose: Defines the discriminated EditorCommand union for interactive mutations over the Kernel Editor API.

import type {
  AddSupertagSearchTabOptions,
  BecomeTupleField,
  DocId,
  DoneMappingRule,
  FieldConfigPatch,
  IndentTarget,
  InlineMentionChoice,
  InlineRange,
  JournalGranularity,
  MoveTarget,
  MovedOccurrence,
  NavigationList,
  NodeAddress,
  NodeId,
  NodeReference,
  NodeViewConfig,
  OccurrenceAddress,
  OutdentTarget,
  OutlineCopySource,
  PasteOutlineOptions,
  ReferenceDestination,
  SearchClauseSpec,
  TextDelta,
  ViewFilter,
  ViewSort,
  ViewType,
} from "@lode/core/client";

export type EditorMovedOccurrenceResult = MovedOccurrence &
  Readonly<{
    toNodeKey: string;
    toParentKey: string;
  }>;

export type EditorCommand =
  // Text & inline
  | Readonly<{ kind: "editLineText"; line: OccurrenceAddress; delta: readonly TextDelta[] }>
  | Readonly<{ kind: "editText"; address: NodeAddress; delta: readonly TextDelta[] }>
  | Readonly<{ kind: "deleteText"; range: InlineRange }>
  | Readonly<{
      kind: "anchorEdit";
      host: NodeAddress;
      deleteStart: number;
      deleteEnd: number;
      insertDelta: readonly TextDelta[];
    }>
  | Readonly<{ kind: "setDateValue"; address: NodeAddress; isoDate: string }>
  | Readonly<{ kind: "unlink"; range: InlineRange }>
  | Readonly<{
      kind: "completeInlineMention";
      host: NodeAddress;
      range: Readonly<{ start: number; end: number }>;
      expectedText?: string;
      choice: InlineMentionChoice;
      parent?: NodeAddress;
      query?: string;
      forceInline?: boolean;
      hostKey?: string;
    }>
  // Outline CRUD & structure
  | Readonly<{ kind: "create"; parent: NodeAddress; position?: number; tag?: NodeId }>
  | Readonly<{ kind: "createWithText"; parent: NodeAddress; delta: readonly TextDelta[]; position?: number }>
  | Readonly<{
      kind: "outlineEnter";
      line: OccurrenceAddress;
      range: Readonly<{ start: number; end: number }>;
      expanded: boolean;
    }>
  | Readonly<{ kind: "deleteOccurrence"; line: OccurrenceAddress }>
  | Readonly<{ kind: "deleteOccurrences"; lines: readonly OccurrenceAddress[] }>
  | Readonly<{ kind: "deleteFromOwner"; node: NodeAddress }>
  | Readonly<{ kind: "mergeBackward"; line: OccurrenceAddress; previous: NodeAddress }>
  | Readonly<{ kind: "mergeForward"; line: OccurrenceAddress; next: NodeAddress; expanded: boolean }>
  | Readonly<{ kind: "indentOccurrences"; targets: readonly (OccurrenceAddress | IndentTarget)[] }>
  | Readonly<{ kind: "outdentOccurrences"; targets: readonly OutdentTarget[] }>
  | Readonly<{ kind: "moveOccurrencesUp"; targets: readonly MoveTarget[] }>
  | Readonly<{ kind: "moveOccurrencesDown"; targets: readonly MoveTarget[] }>
  | Readonly<{ kind: "move"; line: OccurrenceAddress; destination: NodeAddress; position?: number }>
  | Readonly<{ kind: "promote"; line: OccurrenceAddress }>
  | Readonly<{ kind: "publish"; node: NodeAddress }>
  | Readonly<{ kind: "insertReference"; target: NodeReference; destination: ReferenceDestination }>
  | Readonly<{
      kind: "pasteOutlineRows";
      source: OutlineCopySource;
      destination: ReferenceDestination;
      options?: PasteOutlineOptions;
    }>
  // Atomic composite commands (single Undo step)
  | Readonly<{
      kind: "materializeDraft";
      parent: NodeAddress;
      delta?: readonly TextDelta[];
      tag?: NodeId;
    }>
  | Readonly<{
      kind: "vimChangeRows";
      primary: OccurrenceAddress;
      deleteRest: readonly OccurrenceAddress[];
      replacement?: string;
    }>
  | Readonly<{
      kind: "vimPasteItems";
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
    }>
  | Readonly<{
      kind: "vimOpenRows";
      parent: NodeAddress;
      anchorNode?: NodeAddress;
      placement: "open-below" | "open-above";
      openAsFirstChild: boolean;
      fallbackIndex: number;
      count: number;
      text: string;
      tag?: NodeId;
    }>
  | Readonly<{
      kind: "vimShiftRows";
      operator: "indent" | "outdent";
      repeats: number;
      indentTargets?: readonly IndentTarget[];
      outdentTargets?: readonly Readonly<{
        at: OccurrenceAddress;
        grandparent: NodeAddress;
        ancestorChain: readonly NodeAddress[];
      }>[];
    }>
  | Readonly<{
      kind: "vimJoinRows";
      primary: OccurrenceAddress;
      primaryExpanded: boolean;
      mergeNext: readonly NodeAddress[];
    }>
  // Tags & roles
  | Readonly<{ kind: "addTag"; nodes: readonly NodeAddress[]; tag: NodeId }>
  | Readonly<{ kind: "removeTag"; nodes: readonly NodeAddress[]; tag: NodeId }>
  | Readonly<{ kind: "createAndApplyTag"; nodes: readonly NodeAddress[]; name: string }>
  | Readonly<{ kind: "createSupertag"; name: string }>
  | Readonly<{ kind: "convertToSupertag"; nodes: readonly NodeAddress[]; owner?: NodeAddress }>
  | Readonly<{
      kind: "tagFromText";
      host: NodeAddress;
      range: Readonly<{ start: number; end: number }>;
      expectedText?: string;
      tag: NodeId | { readonly create: string };
      parent?: NodeAddress;
      hostKey?: string;
    }>
  // Done
  | Readonly<{ kind: "setShowCheckbox"; nodes: readonly NodeAddress[]; show: boolean | null }>
  | Readonly<{ kind: "toggleShowCheckbox"; nodes: readonly NodeAddress[] }>
  | Readonly<{ kind: "setDone"; nodes: readonly NodeAddress[]; done: boolean }>
  | Readonly<{ kind: "toggleDone"; nodes: readonly NodeAddress[] }>
  | Readonly<{ kind: "cycleDoneState"; nodes: readonly NodeAddress[] }>
  | Readonly<{
      kind: "setDoneStateMapping";
      supertag: NodeAddress;
      checked: readonly DoneMappingRule[];
      unchecked: readonly DoneMappingRule[];
    }>
  | Readonly<{ kind: "clearDoneStateMapping"; supertag: NodeAddress }>
  // Fields & tuples
  | Readonly<{ kind: "configureField"; fieldAddress: NodeAddress; patch: FieldConfigPatch }>
  | Readonly<{ kind: "addFieldOption"; fieldAddress: NodeAddress; name: string }>
  | Readonly<{ kind: "addFieldOptionSource"; fieldAddress: NodeAddress; source: NodeId }>
  | Readonly<{ kind: "makeFieldDiscoverable"; fieldAddress: NodeAddress }>
  | Readonly<{ kind: "setTupleVertical"; tupleAddress: NodeAddress; vertical: boolean }>
  | Readonly<{ kind: "toggleCheckboxField"; tupleAddress: NodeAddress }>
  | Readonly<{
      kind: "createTuple";
      parent: NodeAddress;
      field: BecomeTupleField;
      initialValue?: string;
      todayIso?: string;
      position?: number;
      configPatch?: FieldConfigPatch;
    }>
  | Readonly<{
      kind: "becomeTuple";
      line: OccurrenceAddress;
      field: BecomeTupleField;
      initialValue?: string;
      todayIso?: string;
    }>
  | Readonly<{ kind: "replaceFieldValue"; tupleAddress: NodeAddress; value: NodeId }>
  | Readonly<{ kind: "addFieldValue"; tupleAddress: NodeAddress; value: NodeId }>
  | Readonly<{ kind: "pickFieldOption"; tupleAddress: NodeAddress; option: NodeId; mode: "replace" | "append" }>
  | Readonly<{
      kind: "createAndPickFieldOption";
      tupleAddress: NodeAddress;
      fieldAddress: NodeAddress;
      name: string;
      mode: "replace" | "append";
    }>
  | Readonly<{
      kind: "setFieldDateValue";
      tupleAddress: NodeAddress;
      valueNode?: NodeAddress;
      isoDate: string;
    }>
  | Readonly<{ kind: "addOptionalField"; supertag: NodeAddress; field: NodeId }>
  | Readonly<{ kind: "createOptionalField"; supertag: NodeAddress; name: string; configPatch?: FieldConfigPatch }>
  | Readonly<{ kind: "removeOptionalField"; supertag: NodeAddress; field: NodeId }>
  | Readonly<{ kind: "moveFieldToOptional"; supertag: NodeAddress; tuple: NodeId }>
  | Readonly<{ kind: "promoteOptionalFieldToTemplate"; supertag: NodeAddress; tuple: NodeId }>
  | Readonly<{ kind: "insertOptionalField"; host: NodeAddress; field: NodeId }>
  // Views & tables
  | Readonly<{ kind: "setNodeView"; address: NodeAddress; config: NodeViewConfig; accountId?: string }>
  | Readonly<{ kind: "setViewType"; address: NodeAddress; viewType: ViewType; accountId?: string }>
  | Readonly<{ kind: "setViewSort"; address: NodeAddress; sort: readonly ViewSort[]; accountId?: string }>
  | Readonly<{ kind: "setViewFilters"; address: NodeAddress; filters: readonly ViewFilter[]; accountId?: string }>
  | Readonly<{ kind: "setViewColumns"; address: NodeAddress; columns: readonly NodeId[]; accountId?: string }>
  | Readonly<{ kind: "addBlankTableColumn"; tableNode: NodeAddress; supertag?: NodeAddress; accountId?: string }>
  | Readonly<{ kind: "savePersonalViewAsDefault"; address: NodeAddress; accountId: string }>
  | Readonly<{ kind: "discardPersonalView"; address: NodeAddress; accountId: string }>
  // Supertag homepage
  | Readonly<{ kind: "addSupertagSearchTab"; supertag: NodeAddress; options?: AddSupertagSearchTabOptions }>
  | Readonly<{ kind: "addSupertagNoteTab"; supertag: NodeAddress; name?: string }>
  | Readonly<{ kind: "addSupertagReferenceTab"; supertag: NodeAddress; target: NodeId }>
  | Readonly<{ kind: "removeSupertagTab"; supertag: NodeAddress; tab: NodeAddress }>
  | Readonly<{ kind: "reorderSupertagTab"; supertag: NodeAddress; tab: NodeAddress; position: number }>
  // Search, alias, navigation, journal
  | Readonly<{
      kind: "convertToSearch";
      line: OccurrenceAddress;
      clauses?: readonly SearchClauseSpec[];
      untitledName?: string;
    }>
  | Readonly<{ kind: "convertToPlainNode"; node: NodeAddress }>
  | Readonly<{ kind: "ensureSearchExpression"; node: NodeAddress }>
  | Readonly<{ kind: "createSearchExpressionChild"; node: NodeAddress }>
  | Readonly<{ kind: "setSearchExpression"; node: NodeAddress; clauses: readonly SearchClauseSpec[] }>
  | Readonly<{ kind: "appendSearchClause"; node: NodeAddress; clause: SearchClauseSpec }>
  | Readonly<{ kind: "setAlias"; host: NodeAddress; subject: NodeAddress; alias: string }>
  | Readonly<{ kind: "removeAlias"; host: NodeAddress; subject: NodeAddress }>
  | Readonly<{ kind: "pin"; reference: NodeReference }>
  | Readonly<{ kind: "unpin"; reference: NodeReference }>
  | Readonly<{ kind: "addWorkspaceArea"; workspace: DocId }>
  | Readonly<{ kind: "removeWorkspaceArea"; workspace: DocId }>
  | Readonly<{ kind: "reorderNavigation"; list: NavigationList; reference: NodeReference; position: number }>
  | Readonly<{ kind: "findOrCreateJournalPart"; date: string; granularity?: JournalGranularity }>
  | Readonly<{ kind: "findOrCreateAdjacentJournalPart"; address: NodeAddress; offset: -1 | 1 }>
  | Readonly<{ kind: "addJournalDefaultTag"; granularity: JournalGranularity; tag: NodeId }>
  | Readonly<{ kind: "removeJournalDefaultTag"; granularity: JournalGranularity; tag: NodeId }>
  | Readonly<{
      kind: "setupJournalDefaultTags";
      defaults: readonly Readonly<{ granularity: JournalGranularity; tagName: string }>[];
    }>;

export type EditorCommandKind = EditorCommand["kind"];
