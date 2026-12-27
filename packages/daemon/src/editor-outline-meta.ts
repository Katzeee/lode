// Purpose: Computes per-row metadata, parent field-hiding facts, and view/pinned row helpers for outline tree evaluation.

import {
  addressKey,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import type {
  EditorOutlineTreeRow,
  EditorParentHideMeta,
  EditorPinnedRowSpec,
  EditorRowReadState,
  EditorTupleHideMeta,
} from "./editor-contract.ts";

export type LevelInputPolicy = Readonly<{
  offersChildInput: boolean;
  isSearch: boolean;
  primarySupertag?: NodeId;
  isVerticalTuple: boolean;
}>;

export function pathKeyOf(path: readonly string[]): string {
  return path.join("/");
}

export function isViewEligibleNode(workspace: Workspace, line: OutlineRow, isTrashRoot: boolean): boolean {
  return (
    !isTrashRoot &&
    line.kind !== "tuple" &&
    !sameAddress(line.node, workspace.system.schema) &&
    !sameAddress(line.node, workspace.system.trash)
  );
}

export function isExcludedColumnTuple(
  definition: NodeAddress | undefined,
  excluded: ReadonlySet<NodeId> | undefined,
): boolean {
  return definition !== undefined && !isProjected(definition) && excluded?.has(definition) === true;
}

export function filterDisplayedColumnTuples(
  rows: readonly OutlineRow[],
  excluded: ReadonlySet<NodeId> | undefined,
): readonly OutlineRow[] {
  return excluded === undefined || excluded.size === 0
    ? rows
    : rows.filter((child) => child.kind !== "tuple" || !isExcludedColumnTuple(child.definition, excluded));
}

export function buildSearchResultRow(
  workspace: Workspace,
  parent: NodeAddress,
  address: NodeAddress,
  link: OutlineRow["link"],
): OutlineRow {
  const header = workspace.readNodeHeader(address);
  const sub = workspace.readOutline(address);
  const isSearch = header.kind === "search";
  return {
    parent,
    node: address,
    link,
    ...header,
    canEditName: header.canEditName && (!header.isFieldDefinition || link === "original"),
    kind: isSearch ? "search" : undefined,
    definition: undefined,
    hasChildren: sub.rows.length > 0 || sub.input !== undefined || isSearch,
    canBecomeTuple: false,
    offersChildInput: !isSearch && sub.offersChildInput,
    canDelete: false,
    canPromote: false,
    canSetAlias: false,
    hasAlias: false,
  };
}

export function viewItemRows(workspace: Workspace, parent: NodeAddress, viewItems: NodeViewItems): OutlineRow[] {
  const childByKey = new Map(workspace.readOutline(parent).rows.map((row) => [addressKey(row.node), row]));
  return viewItems.items.map(
    (item) =>
      (item.source === "child" ? childByKey.get(addressKey(item.address)) : undefined) ??
      buildSearchResultRow(workspace, parent, item.address, item.link),
  );
}

export function insertPinnedRow(
  workspace: Workspace,
  parent: NodeAddress,
  parentPath: readonly string[],
  scopedLines: readonly OutlineRow[],
  pinnedRow: EditorPinnedRowSpec,
): readonly OutlineRow[] {
  if (scopedLines.some((line) => workspace.readStableId(line.node) === pinnedRow.nodeKey)) {
    return scopedLines;
  }
  const liveOwnerRow = workspace.readOutline(pinnedRow.owner).rows.find((row) => sameAddress(row.node, pinnedRow.node));
  if (liveOwnerRow === undefined) {
    return scopedLines;
  }
  const pinnedLine = sameAddress(pinnedRow.owner, parent)
    ? liveOwnerRow
    : buildSearchResultRow(workspace, parent, pinnedRow.node, "original");
  if (pinnedRow.anchorRowKey !== undefined) {
    const anchorIdx = scopedLines.findIndex(
      (line) => [...parentPath, workspace.readStableId(line.node)].join("/") === pinnedRow.anchorRowKey,
    );
    if (anchorIdx >= 0) {
      const insertAt = pinnedRow.anchorSide === "before" ? anchorIdx : anchorIdx + 1;
      return [...scopedLines.slice(0, insertAt), pinnedLine, ...scopedLines.slice(insertAt)];
    }
  }
  return [...scopedLines, pinnedLine];
}

export function showsTrailingChildInput(
  workspace: Workspace,
  level: LevelInputPolicy,
  isRoot: boolean,
  lines: readonly OutlineRow[],
): boolean {
  const last = lines.at(-1);
  return (
    level.offersChildInput &&
    !level.isSearch &&
    (isRoot ||
      last === undefined ||
      (!level.isVerticalTuple &&
        (!lines.some((line) => line.template === undefined) ||
          (last.kind === "tuple" && !workspace.isTupleVertical(last.node)))))
  );
}

export function readParentHideMeta(
  workspace: Workspace,
  parent: NodeAddress,
  lines: readonly OutlineRow[],
  options: Readonly<{ isTrashRoot: boolean; inSearchExpression: boolean }>,
): EditorParentHideMeta {
  const suppressed =
    options.isTrashRoot || options.inSearchExpression || workspace.isFieldVisibilityConfiguration(parent);
  if (suppressed) {
    return { suppressed: true, isSupertag: false, hasTags: false, ownedTupleKeys: [], byRowKey: {} };
  }
  const parentHeader = workspace.readNodeHeader(parent);
  const isSupertag = parentHeader.isSupertag;
  const hasTags = parentHeader.tags.length > 0;
  const byRowKey: Record<string, EditorTupleHideMeta> = {};
  for (const line of lines) {
    if (line.kind !== "tuple" || line.definition === undefined) {
      continue;
    }
    const rowKey = workspace.readStableId(line.node);
    const isTemplate = line.template !== undefined;
    const isOwnTemplate = isTemplate && workspace.isOwnTemplateField(parent, line.node);
    const fieldKey = isTemplate
      ? isOwnTemplate
        ? ""
        : workspace.readStableId(line.definition)
      : !isSupertag && line.link === "original"
        ? rowKey
        : "";
    if (fieldKey === "") {
      continue;
    }
    byRowKey[rowKey] = {
      fieldKey,
      isTemplate,
      isOwnTemplate,
      hideRule: workspace.readFieldConfig(line.definition).hideField,
      defaultHide: workspace.shouldHideField(line.node, { host: parent }),
      isEmpty: workspace.isFieldValueEmpty(line.node),
    };
  }
  const ownedTupleKeys = isSupertag
    ? []
    : workspace
        .readOutline(parent)
        .rows.filter((row) => row.kind === "tuple" && row.link === "original")
        .map((row) => workspace.readStableId(row.node));
  return { suppressed: false, isSupertag, hasTags, ownedTupleKeys, byRowKey };
}

export function readRowState(
  workspace: Workspace,
  line: OutlineRow,
  expanded: boolean,
  nodeView: EditorOutlineTreeRow["nodeView"],
  isHorizontalTuple: boolean,
  unfilteredIndex: number,
  options: Readonly<{ accountId?: string; closing: boolean; isTrashRoot: boolean }>,
): EditorRowReadState {
  const isTuple = line.kind === "tuple";
  const fieldDefForIcon = isTuple ? line.definition : line.isFieldDefinition ? line.node : undefined;
  const horizontalValueKeys = isHorizontalTuple
    ? workspace.readOutline(line.node).rows.map((val) => workspace.readStableId(val.node))
    : undefined;
  return {
    fieldDataType: fieldDefForIcon === undefined ? undefined : workspace.readFieldConfig(fieldDefForIcon).dataType,
    journalDate: line.kind === "journalPart" ? workspace.readJournalDate(line.node) : undefined,
    canInlineTag: !options.closing && !line.hasAlias && !isTuple && workspace.canTagFromText(line.node),
    doneState: !options.isTrashRoot && !isTuple ? workspace.readDoneState(line.node) : undefined,
    availableOptional:
      expanded && !options.isTrashRoot && !isTuple
        ? workspace.readAvailableOptionalFields(line.node).map((entry) => ({
            ...entry,
            name: workspace.readNodeHeader(entry.field).name,
          }))
        : [],
    hasCustomChildView:
      !options.isTrashRoot &&
      !isTuple &&
      (nodeView !== undefined
        ? nodeView.config.viewType !== "outline"
        : workspace.readNodeView(line.node, options.accountId).config.viewType !== "outline"),
    unfilteredIndex,
    ...(horizontalValueKeys !== undefined ? { horizontalValueKeys } : {}),
  };
}
