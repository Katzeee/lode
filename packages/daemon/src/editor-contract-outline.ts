// Purpose: Defines outline tree, page snapshot, and sidebar response types for the Kernel Editor API.

import type {
  EffectiveDoneState,
  EffectiveNodeView,
  FieldDataType,
  FieldHideRule,
  JournalDate,
  NodeAddress,
  NodeHeader,
  NodeId,
  NodeReference,
  NodeViewItems,
  OptionalFieldEntry,
  OutlineRow,
  SupertagHomepage,
} from "@lode/core/client";

export type UndoStateSummary = Readonly<{ canUndo: boolean; canRedo: boolean }>;

export type EditorPinnedRowSpec = Readonly<{
  parentPathKey: string;
  owner: NodeAddress;
  node: NodeAddress;
  nodeKey: string;
  anchorRowKey?: string;
  anchorSide?: "before" | "after";
}>;

export type EditorRowReadState = Readonly<{
  fieldDataType: FieldDataType | undefined;
  journalDate: JournalDate | undefined;
  canInlineTag: boolean;
  doneState: EffectiveDoneState | undefined;
  availableOptional: readonly (OptionalFieldEntry & Readonly<{ name: OutlineRow["name"] }>)[];
  hasCustomChildView: boolean;
  /** Unfiltered sibling index under `line.parent` (used by Vim `o`/`O` without extra RPCs). */
  unfilteredIndex: number;
  /** Value node keys when this row is a horizontal tuple (used by vertical field-value lane nav). */
  horizontalValueKeys?: readonly string[];
}>;

export type EditorTupleHideMeta = Readonly<{
  fieldKey: string;
  isTemplate: boolean;
  isOwnTemplate: boolean;
  hideRule: FieldHideRule;
  defaultHide: boolean;
  isEmpty: boolean;
}>;

export type EditorParentHideMeta = Readonly<{
  suppressed: boolean;
  isSupertag: boolean;
  hasTags: boolean;
  ownedTupleKeys: readonly string[];
  byRowKey: Readonly<Record<string, EditorTupleHideMeta>>;
}>;

export type EditorOutlineTreeRow = Readonly<{
  line: OutlineRow;
  path: readonly string[];
  key: string;
  pathKey: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  previousSiblingPathKey: string | undefined;
  previousSiblingExpanded: boolean | undefined;
  nextSibling: OutlineRow | undefined;
  hasVisibleChildren: boolean;
  isHorizontalTuple: boolean;
  showsChildInput: boolean;
  canExpand: boolean;
  expanded: boolean;
  nodeView?: EffectiveNodeView;
  viewItems?: NodeViewItems;
  searchList?: Readonly<{ primarySupertag?: NodeId; parentPathKey: string }>;
  rowState: EditorRowReadState;
  children: readonly EditorOutlineTreeRow[];
}>;

export type EditorOutlineTreeData = Readonly<{
  rootKey: string;
  roots: readonly EditorOutlineTreeRow[];
  showsChildInput: boolean;
  /** Per-parent field-hiding facts so pane-local HiddenFieldsController runs purely in the renderer. */
  hideMetaByParentPath: Readonly<Record<string, EditorParentHideMeta>>;
  totalRootCount: number;
  nextCursor?: string;
}>;

export type EditorOutlineTreePatch =
  | Readonly<{ kind: "full"; data: EditorOutlineTreeData }>
  | Readonly<{
      kind: "rowsPatch";
      updatedRows: readonly Readonly<{
        pathKey: string;
        line: OutlineRow;
        rowState: EditorRowReadState;
        hasVisibleChildren: boolean;
        isHorizontalTuple: boolean;
        canExpand: boolean;
        nodeView?: EffectiveNodeView;
        viewItems?: NodeViewItems;
      }>[];
      hideMetaByParentPath?: Readonly<Record<string, EditorParentHideMeta>>;
    }>;

export type EditorPatch<T = unknown> =
  Readonly<{ kind: "full"; data: T }> | Extract<EditorOutlineTreePatch, { kind: "rowsPatch" }>;

export type EditorAncestorInfo = Readonly<{
  node: NodeId;
  header: NodeHeader;
  journalDate?: JournalDate;
}>;

export type EditorPageSnapshotData = Readonly<{
  rootKey: string;
  homeName: NodeHeader["name"];
  rootHeader: NodeHeader;
  rootJournalDate?: JournalDate;
  ancestors: readonly EditorAncestorInfo[];
  isInsideTrash: boolean;
  topTrashedNode?: NodeAddress;
  trashHasRows: boolean;
  viewAccount?: string;
  homepage?: SupertagHomepage;
  isFieldConfigPage: boolean;
  isSearchPage: boolean;
  supportsNodeView: boolean;
  rootNodeView?: EffectiveNodeView;
  viewItems?: NodeViewItems;
  candidateFields: readonly NodeId[];
  canTagFromText: boolean;
  canMentionFromText: boolean;
  doneState?: EffectiveDoneState;
  usesPersonalViews: boolean;
}>;

export type EditorSidebarWorkspaceData = Readonly<{
  homeHeader: NodeHeader;
  trashCount: number;
  pinned: readonly NodeReference[];
  sidebarAreas: readonly NodeReference[];
}>;

export type EditorSidebarRowEntry = Readonly<{
  row: OutlineRow;
  stableId: string;
  journalDate?: JournalDate;
}>;
