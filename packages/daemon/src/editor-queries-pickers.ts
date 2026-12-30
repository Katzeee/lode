// Purpose: Evaluates picker, suggestion, navigation resolution, debug, and command-target metadata queries for the Editor API.

import {
  addressKey,
  compareNodeId,
  scoreTagSearchEntry,
  type NodeAddress,
  type NodeHeader,
  type NodeId,
  type OutlineNameRun,
  type SearchEntry,
  type Workspace,
} from "@lode/core";
import type {
  EditorCommandTargetMetaData,
  EditorMentionSuggestionsData,
  EditorNavigationResolveEntry,
  EditorNodeDebugData,
  EditorPickerNodeData,
  EditorQuery,
  EditorTagSuggestionsData,
} from "@lode/protocol";

/** Deduplicates candidate field IDs across host/supertag addresses plus explicit column or extra IDs. */
export function collectCandidateFieldIds(
  workspace: Workspace,
  sources: readonly (NodeAddress | undefined)[],
  extraIds: readonly NodeId[] = [],
): NodeId[] {
  const seen = new Set<NodeId>();
  for (const source of sources) {
    if (source === undefined) {
      continue;
    }
    for (const id of workspace.readCandidateFields(source)) {
      seen.add(id);
    }
  }
  for (const id of extraIds) {
    seen.add(id);
  }
  return [...seen];
}

/** Lists concrete field-definition node IDs published directly under the workspace Schema container. */
export function readSchemaFieldIds(workspace: Workspace): NodeId[] {
  return workspace
    .readOutline(workspace.system.schema)
    .rows.filter((row) => row.isFieldDefinition && typeof row.node === "string")
    .map((row) => row.node as NodeId);
}

export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.caption ?? run.date ?? run.text).join("");
}

export function buildPickerNodeData(
  workspace: Workspace,
  node: NodeAddress,
  options: Readonly<{ showPath?: boolean; showFieldMeta?: boolean }> = {},
): EditorPickerNodeData {
  const header = workspace.readNodeHeader(node);
  const key = addressKey(node);
  if (header.isFieldDefinition) {
    const fieldConfig = workspace.readFieldConfig(node);
    let ownerTagName: string | undefined;
    if (options.showFieldMeta) {
      const ownerTag = workspace.readAncestors(node).find((ancestor) => workspace.readNodeHeader(ancestor).isSupertag);
      if (ownerTag !== undefined) {
        const raw = plainText(workspace.readNodeHeader(ownerTag).name).trim();
        if (raw !== "") {
          ownerTagName = raw;
        }
      }
    }
    return {
      node,
      key,
      header,
      fieldConfig,
      ...(ownerTagName !== undefined ? { ownerTagName } : {}),
    };
  }
  let ancestorLabels: { text: string; isSupertag: boolean }[] | undefined;
  if (options.showPath && !header.isSupertag) {
    const ancestors = [...workspace.readAncestors(node)].reverse();
    const labels: { text: string; isSupertag: boolean }[] = [];
    for (let i = 0; i < ancestors.length; i += 1) {
      const ancestor = ancestors[i]!;
      const ancestorHeader = workspace.readNodeHeader(ancestor);
      if (ancestorHeader.containerRole !== undefined) {
        continue;
      }
      const next: NodeAddress = i + 1 < ancestors.length ? ancestors[i + 1]! : node;
      const nextHeader = workspace.readNodeHeader(next);
      if (
        nextHeader.isFieldDefinition &&
        ancestorHeader.definition !== undefined &&
        addressKey(ancestorHeader.definition) === addressKey(next)
      ) {
        continue;
      }
      const raw = plainText(ancestorHeader.name).trim();
      if (raw !== "") {
        labels.push({ text: raw, isSupertag: ancestorHeader.isSupertag });
      }
    }
    if (labels.length > 0) {
      ancestorLabels = labels;
    }
  }
  const journalDate = header.kind === "journalPart" ? workspace.readJournalDate(node) : undefined;
  return {
    node,
    key,
    header,
    ...(journalDate !== undefined ? { journalDate } : {}),
    ...(ancestorLabels !== undefined ? { ancestorLabels } : {}),
  };
}

export function evaluateNodeDebugQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "nodeDebug" }>,
): EditorNodeDebugData {
  const snapshot = workspace.readNodeDebugSnapshot(query.node, query.accountId);
  const ids = new Set<NodeId>();
  if (snapshot.physicalOwner !== undefined) {
    ids.add(snapshot.physicalOwner);
  }
  for (const id of snapshot.ancestors) {
    ids.add(id);
  }
  if (snapshot.tupleDefinitionId !== undefined) {
    ids.add(snapshot.tupleDefinitionId);
  }
  for (const child of snapshot.children) {
    ids.add(child.id);
  }
  const labels: Record<string, string> = {};
  for (const id of ids) {
    labels[id] = plainText(workspace.readNodeHeader(id).name).trim() || id;
  }
  return {
    header: workspace.readNodeHeader(query.node),
    snapshot,
    labels,
  };
}

export function evaluateNavigationResolveQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "navigationResolve" }>,
): readonly EditorNavigationResolveEntry[] {
  return query.nodes.map((node) => {
    const canNav = workspace.canNavigateTo(node);
    if (!canNav) {
      return { node, canNavigateTo: false };
    }
    const header = workspace.readNodeHeader(node);
    const journalDate = header.kind === "journalPart" ? workspace.readJournalDate(node) : undefined;
    return {
      node,
      canNavigateTo: true,
      header,
      ...(query.includeAncestors ? { ancestors: workspace.readAncestors(node) } : {}),
      ...(journalDate !== undefined ? { journalDate } : {}),
    };
  });
}

export function evaluateMentionSuggestionsQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "mentionSuggestions" }>,
): EditorMentionSuggestionsData {
  const trimmed = query.query.trim();
  let entries: readonly SearchEntry[];
  let canCreate: boolean;
  if (trimmed === "") {
    const recents = workspace.readRecentInlineMentionSuggestions(
      query.host,
      query.recentNodes,
      query.limit,
      query.parent,
    );
    entries = recents.entries;
    canCreate = false;
  } else if (query.entries !== undefined) {
    entries = query.entries.filter((e) => workspace.canMentionFromText(query.host, e.node, query.parent));
    canCreate = workspace.canMentionFromText(query.host, undefined, query.parent);
  } else {
    const local = workspace.readLocalInlineMentionSuggestions(query.host, query.query, query.limit, query.parent);
    entries = local.entries;
    canCreate = local.canCreate;
  }
  return {
    items: entries.map((e) => buildPickerNodeData(workspace, e.node, { showPath: true, showFieldMeta: true })),
    canCreate,
  };
}

export function evaluateTagSuggestionsQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "tagSuggestions" }>,
): EditorTagSuggestionsData {
  const trimmed = query.query.trim();
  let entries: readonly SearchEntry[];
  let canCreate: boolean;
  if (query.entries !== undefined) {
    const filtered =
      trimmed === ""
        ? query.entries
        : query.entries
            .map((entry) => ({ entry, hit: scoreTagSearchEntry(trimmed, entry) }))
            .filter((item): item is { entry: SearchEntry; hit: NonNullable<typeof item.hit> } => item.hit !== undefined)
            .sort(
              (a, b) =>
                b.hit.tier - a.hit.tier || b.hit.score - a.hit.score || compareNodeId(a.entry.node, b.entry.node),
            )
            .map((item) => item.entry);
    const retained = workspace.readTextTagSuggestions(query.host, filtered, query.limit);
    entries = retained.entries;
    canCreate = retained.canCreate && trimmed !== "";
  } else {
    const local = workspace.readLocalTextTagSuggestions(query.host, query.query, query.limit);
    entries = local.entries;
    canCreate = local.canCreate && trimmed !== "";
  }
  const hostTagNames = workspace.readNodeHeader(query.host).tags.map((tag) => plainText(tag.name).trim().toLowerCase());
  return { entries, canCreate, hostTagNames };
}

export function evaluateCommandTargetMetaQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "commandTargetMeta" }>,
): EditorCommandTargetMetaData {
  const headers: Record<string, NodeHeader> = {};
  const doneStates: Record<string, ReturnType<Workspace["readDoneState"]>> = {};
  for (const node of query.nodes) {
    const k = addressKey(node);
    headers[k] = workspace.readNodeHeader(node);
    doneStates[k] = workspace.readDoneState(node);
  }
  const parentHeader =
    query.singleRowParent !== undefined ? workspace.readNodeHeader(query.singleRowParent) : undefined;
  const parentAncestors =
    query.singleRowParent !== undefined ? workspace.readAncestors(query.singleRowParent) : undefined;
  const availableOptionalFields =
    query.hostForOptional !== undefined
      ? workspace.readAvailableOptionalFields(query.hostForOptional).map((entry) => ({
          field: entry.field,
          header: workspace.readNodeHeader(entry.field),
        }))
      : [];
  const isTupleVertical =
    query.singleRowNode !== undefined ? workspace.isTupleVertical(query.singleRowNode) : undefined;
  const targetJournalDate = query.nodes.length === 1 ? workspace.readJournalDate(query.nodes[0]!) : undefined;
  const hasJournalDefaultTag =
    targetJournalDate !== undefined
      ? workspace.readJournalDefaultTags(targetJournalDate.granularity).length > 0
      : undefined;
  const canBeMoveTarget = query.nodes.length === 1 ? workspace.canBeMoveTarget(query.nodes[0]!) : undefined;
  const isMoveTarget = query.nodes.length === 1 ? workspace.isMoveTarget(query.nodes[0]!) : undefined;
  const viewItems =
    query.viewAddress !== undefined ? workspace.readViewItems(query.viewAddress, query.viewAccountId) : undefined;
  const viewCandidateFields =
    query.viewAddress !== undefined
      ? collectCandidateFieldIds(
          workspace,
          [query.viewAddress, viewItems?.primarySupertag],
          [...(query.fieldIds ?? []), ...(viewItems?.view.config.columns ?? [])],
        )
      : [...new Set(query.fieldIds ?? [])];
  const fieldNames: Record<string, string> = {};
  for (const id of viewCandidateFields) {
    fieldNames[id] = plainText(workspace.readNodeHeader(id).name).trim();
  }
  return {
    headers,
    doneStates,
    ...(parentHeader !== undefined ? { parentHeader } : {}),
    ...(parentAncestors !== undefined ? { parentAncestors } : {}),
    availableOptionalFields,
    ...(isTupleVertical !== undefined ? { isTupleVertical } : {}),
    ...(targetJournalDate !== undefined ? { targetJournalDate, hasJournalDefaultTag } : {}),
    ...(canBeMoveTarget !== undefined ? { canBeMoveTarget, isMoveTarget } : {}),
    ...(viewItems !== undefined ? { viewItems, viewCandidateFields } : {}),
    fieldNames,
    usesPersonalViews: workspace.usesPersonalViews(),
  };
}
