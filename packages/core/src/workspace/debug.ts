// Purpose: Reads a complete read-only CRDT debug snapshot (physical ownership, typed facts, hidden containers, children, and referrers) for any node address.

import { readDoneState, readDoneStateMapping } from "../done/reads.ts";
import type { EffectiveDoneMapping, EffectiveDoneState } from "../done/types.ts";
import { isTupleVertical, readFieldConfig } from "../fields/reads.ts";
import type { FieldConfig } from "../fields/types.ts";
import { fieldOptionsContainerOf, fieldOptionSourcesContainerOf } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf } from "../graph/homepage.ts";
import { occurrences } from "../graph/occurrences.ts";
import { optionalFieldsContainerOf } from "../graph/optional-fields.ts";
import { descriptionRead, isInTrash, isPresent, tupleDefinitionRead } from "../graph/presence.ts";
import { referrers } from "../graph/referrers.ts";
import { searchExpressionContainerOf } from "../graph/search-expression.ts";
import type { JournalDate } from "../journal/date.ts";
import {
  addressKey,
  isProjected,
  storedNode,
  type NodeAddress,
  type Projected,
  type ProjectionMode,
} from "../projection/address.ts";
import { definitionAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt, templatesAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";
import type { NodeId } from "../store/node-id.ts";
import { personalViewRead, sharedViewRead, tableFieldDefaultsRead } from "../views/reads.ts";
import type { NodeViewConfig } from "../views/view.ts";
import { readJournalDate } from "./journal.ts";
import { readNodeHeader } from "./outline.ts";

export type NodeDebugProjection = Readonly<{
  instance: NodeId;
  root: NodeId;
  source: NodeId;
  mode: ProjectionMode;
}>;

export type NodeDebugChild = Readonly<{
  id: NodeId;
  link: "original" | "reference";
  kind: Kind | undefined;
}>;

export type NodeDebugContainers = Readonly<{
  homepage?: NodeId;
  optionalFields?: NodeId;
  fieldOptions?: NodeId;
  fieldOptionSources?: NodeId;
  searchExpression?: NodeId;
}>;

export type NodeDebugSnapshot = Readonly<{
  addressKey: string;
  storedId: NodeId;
  isProjected: boolean;
  projectedAddress: NodeDebugProjection | undefined;
  present: boolean;
  inTrash: boolean;
  kind: Kind | undefined;
  physicalOwner: NodeId | undefined;
  ancestors: readonly NodeId[];
  tupleDefinitionId: NodeId | undefined;
  tupleVertical: boolean;
  isSupertag: boolean;
  isFieldDefinition: boolean;
  tags: readonly NodeId[];
  description: string | undefined;
  journalDate: JournalDate | undefined;
  doneState: EffectiveDoneState;
  doneMapping: EffectiveDoneMapping;
  fieldConfig: FieldConfig | undefined;
  sharedView: NodeViewConfig | undefined;
  personalView: NodeViewConfig | undefined;
  tableFieldDefaults: readonly NodeId[];
  containers: NodeDebugContainers;
  children: readonly NodeDebugChild[];
  referrerCount: number;
  nameRuns: ReturnType<typeof readNodeHeader>["name"];
}>;

function readRawPhysicalAncestors(graph: Graph, start: NodeId): NodeId[] {
  const { ownership } = graph.store;
  const { home, schema, library, trash, settings, root } = graph.system;
  const boundaries = new Set([home, schema, library, trash, settings, root]);
  const visited = new Set([start]);
  const ancestors: NodeId[] = [];
  let child = start;
  while (!boundaries.has(child)) {
    const owner = ownership.physicalOwner(child);
    if (owner === undefined || visited.has(owner) || !ownership.has(owner)) {
      break;
    }
    ancestors.push(owner);
    visited.add(owner);
    child = owner;
  }
  return ancestors;
}

function describeProjection(address: Projected): NodeDebugProjection {
  return {
    instance: storedNode(address.instance),
    root: storedNode(address.root),
    source: storedNode(address.source),
    mode: address.mode,
  };
}

export function readNodeDebugSnapshot(graph: Graph, address: NodeAddress, accountId?: string): NodeDebugSnapshot {
  const resolved = resolveAddress(graph, address);
  const stored = storedNode(resolved);
  const projected = isProjected(resolved);
  const header = readNodeHeader(graph, resolved);
  const rawDef = definitionAt(graph, resolved);
  const tupleDefinitionId =
    rawDef !== undefined ? storedNode(rawDef) : projected ? undefined : tupleDefinitionRead(graph, stored);
  const isFieldDef = isFieldDefinitionAt(graph, resolved);
  const tags = (templatesAt(graph, resolved) ?? []).map(storedNode);
  const ancestors = projected ? [] : readRawPhysicalAncestors(graph, stored);
  return {
    addressKey: addressKey(resolved),
    storedId: stored,
    isProjected: projected,
    projectedAddress: projected ? describeProjection(resolved) : undefined,
    present: isPresent(graph, stored),
    inTrash: isInTrash(graph, stored),
    kind: kindAt(graph, resolved),
    physicalOwner: graph.store.ownership.physicalOwner(stored),
    ancestors,
    tupleDefinitionId,
    tupleVertical: isTupleVertical(graph, resolved),
    isSupertag: isSupertagAt(graph, resolved),
    isFieldDefinition: isFieldDef,
    tags,
    description: descriptionRead(graph, stored),
    journalDate: readJournalDate(graph, resolved),
    doneState: readDoneState(graph, resolved),
    doneMapping: readDoneStateMapping(graph, resolved),
    fieldConfig: isFieldDef ? readFieldConfig(graph, resolved) : undefined,
    sharedView: sharedViewRead(graph, stored),
    personalView: accountId === undefined ? undefined : personalViewRead(graph, stored, accountId),
    tableFieldDefaults: tableFieldDefaultsRead(graph, stored),
    containers: {
      homepage: homepageContainerOf(graph, stored),
      optionalFields: optionalFieldsContainerOf(graph, stored),
      fieldOptions: fieldOptionsContainerOf(graph, stored),
      fieldOptionSources: fieldOptionSourcesContainerOf(graph, stored),
      searchExpression: searchExpressionContainerOf(graph, stored),
    },
    children: occurrences(graph, stored).map((entry) => ({
      id: entry.node,
      link: entry.link,
      kind: kindAt(graph, entry.node),
    })),
    referrerCount: referrers(graph, stored).length,
    nameRuns: header.name,
  };
}
