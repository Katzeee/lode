// Purpose: Reads what a projection's copy is created with and the relations its copying follows, before the copying writes anything.

import type { Delta } from "loro-crdt";
import { ownClearDoneStateMapping, ownDoneRecord, ownDoneStateMapping, ownShowCheckbox } from "../../done/reads.ts";
import type { DoneRecord } from "../../done/types.ts";
import { isTupleVertical, readFieldConfig } from "../../fields/reads.ts";
import { DEFAULT_FIELD_CONFIG, type FieldConfig } from "../../fields/types.ts";
import { nameOf } from "../../graph/content.ts";
import { fieldOptionsContainerOf, fieldOptionSourcesContainerOf } from "../../graph/field-containers.ts";
import type { Graph } from "../../graph/graph.ts";
import { homepageContainerOf } from "../../graph/homepage.ts";
import { optionalFieldsContainerOf } from "../../graph/optional-fields.ts";
import { descriptionRead, journalDateRead } from "../../graph/presence.ts";
import { searchExpressionContainerOf } from "../../graph/search-expression.ts";
import { fieldNursery, type CreationFacts } from "../../store/facts.ts";
import type { TableFieldDefaultRecord } from "../../store/table-field-defaults.ts";
import type { NodeId } from "../../store/node-id.ts";
import { activeTags } from "../../tags/templates.ts";
import { sharedViewRead, tableFieldDefaultEntriesRead } from "../../views/reads.ts";
import { isProjected, storedNode, type NodeAddress, type Projected } from "../../projection/address.ts";
import { associatedSubjectAt, holdersAt } from "../../projection/holders.ts";
import { contextOf, project } from "../../projection/proxy.ts";
import {
  childrenOf,
  definitionAt,
  inlineAt,
  inlineTargetAt,
  isFieldSlotProjection,
  kindAt,
  ownerAt,
  throughBoundary,
} from "../../projection/readers.ts";
import {
  materializeDoneMappingRules,
  materializeViewConfig,
  projectDoneMappingRules,
  projectViewConfig,
  type ProjectedDoneMappingRule,
  type ProjectedViewConfig,
} from "./remap.ts";

/** A holder the enumeration reader yields, with the subject its pair names. */
export type HolderRead = { holder: NodeAddress; subject: NodeAddress | undefined };

/** A projected tag entry preserving its source's stable entry id and Lamport order across copies. */
export type ProjectedTagEntry = {
  readonly entryId: string;
  readonly tag: NodeAddress;
  readonly order: number;
};

/** A projected ordered field-set entry preserving its source's entry id, Lamport order, and optional timestamp. */
export type ProjectedTableFieldDefault = {
  readonly entryId: string;
  readonly field: NodeAddress;
  readonly order: number;
  readonly createdAt?: number;
};

/**
 * Everything one projection contributes to its copying, read on the state before the copying writes,
 * so a copy made meanwhile never changes what a projection of the same context reads: once the root's
 * copy exists, a projected owner chain would resolve to it and leave the boundary. Each address is
 * resolved again to the copies made so far when the copying reaches it.
 */
export type ProjectionReads = {
  readonly address: Projected;
  readonly owner: NodeAddress | undefined;
  readonly kind: CreationFacts["kind"];
  readonly tupleVertical: boolean;
  readonly fieldConfig: FieldConfig;
  readonly fieldSourceSupertag: NodeAddress | undefined;
  readonly description: string | undefined;
  readonly journalDate: CreationFacts["journalDate"];
  readonly sharedView: ProjectedViewConfig | undefined;
  readonly doneState: DoneRecord | undefined;
  readonly showCheckbox: boolean | undefined;
  readonly doneStateMapping: readonly ProjectedDoneMappingRule[] | undefined;
  readonly clearDoneStateMapping: readonly ProjectedDoneMappingRule[] | undefined;
  readonly tableFieldDefaults: readonly ProjectedTableFieldDefault[];
  readonly fieldNursery: readonly ProjectedTableFieldDefault[];
  readonly remappedTargets: readonly NodeAddress[];
  readonly sourceId: NodeId;
  /** The copied name's runs, each mention with the address its target reads as when the name is mapped. */
  readonly name: readonly { run: Delta<string>; target?: NodeAddress }[];
  readonly definition: NodeAddress | undefined;
  readonly children: readonly NodeAddress[];
  readonly inline: readonly NodeAddress[];
  readonly holders: readonly HolderRead[];
  readonly tags: readonly ProjectedTagEntry[];
  readonly homepage: Projected | undefined;
  readonly optionalFields: Projected | undefined;
  readonly fieldOptions: Projected | undefined;
  readonly fieldOptionSources: Projected | undefined;
  readonly searchExpression: Projected | undefined;
};

/**
 * The reads of `address`, already resolved. The copied name is the source's effective name, read
 * through `nameOf` so reading never seeds it, and its mentions are mapped only when the node has inline
 * nodes: a tuple or chat name has none and stays raw, as in the reference system.
 */
export function readProjection(graph: Graph, address: Projected): ProjectionReads {
  const source = address.source;
  const stored = storedNode(address);
  if (isFieldSlotProjection(graph, address)) {
    return {
      address,
      owner: ownerAt(graph, address),
      kind: "tuple",
      tupleVertical: false,
      fieldConfig: DEFAULT_FIELD_CONFIG,
      fieldSourceSupertag: undefined,
      description: undefined,
      journalDate: undefined,
      sharedView: undefined,
      doneState: undefined,
      showCheckbox: undefined,
      doneStateMapping: undefined,
      clearDoneStateMapping: undefined,
      tableFieldDefaults: [],
      fieldNursery: [],
      remappedTargets: [],
      sourceId: stored,
      name: [],
      definition: stored,
      children: childrenOf(graph, address).map((line) => line.node),
      inline: [],
      holders: [],
      tags: [],
      homepage: undefined,
      optionalFields: undefined,
      fieldOptions: undefined,
      fieldOptionSources: undefined,
      searchExpression: undefined,
    };
  }
  const inline = inlineAt(graph, address);
  const owner = ownerAt(graph, address);
  const kind = kindAt(graph, address);
  const definition = definitionAt(graph, address);
  const vertical = isTupleVertical(graph, stored);
  const fieldConfig = readFieldConfig(graph, stored);
  const rawView = sharedViewRead(graph, stored);
  const rawDone = ownDoneRecord(graph, stored);
  const rawShowCheckbox = ownShowCheckbox(graph, stored);
  const rawDoneMapping = ownDoneStateMapping(graph, stored);
  const rawClearDoneMapping = ownClearDoneStateMapping(graph, stored);
  const rawFieldDefaults = tableFieldDefaultEntriesRead(graph, stored);
  const rawFieldNursery = fieldNursery.readEntries(graph.store, stored);
  const remappedTargets: NodeAddress[] = [];
  const fieldSourceSupertag =
    fieldConfig.sourceSupertag === undefined
      ? undefined
      : throughBoundary(graph, contextOf(address), fieldConfig.sourceSupertag);
  if (fieldSourceSupertag !== undefined && isProjected(fieldSourceSupertag)) {
    remappedTargets.push(fieldSourceSupertag);
  }
  const sharedView = rawView === undefined ? undefined : projectViewConfig(graph, address, rawView, remappedTargets);
  const doneStateMapping =
    rawDoneMapping === undefined ? undefined : projectDoneMappingRules(graph, address, rawDoneMapping, remappedTargets);
  const clearDoneStateMapping =
    rawClearDoneMapping === undefined
      ? undefined
      : projectDoneMappingRules(graph, address, rawClearDoneMapping, remappedTargets);
  const projectFieldSet = (entries: readonly TableFieldDefaultRecord[]): ProjectedTableFieldDefault[] =>
    entries.map((entry): ProjectedTableFieldDefault => {
      const mapped = throughBoundary(graph, contextOf(address), entry.field);
      if (isProjected(mapped)) {
        remappedTargets.push(mapped);
      }
      return entry.createdAt === undefined
        ? { entryId: entry.entryId, field: mapped, order: entry.order }
        : { entryId: entry.entryId, field: mapped, order: entry.order, createdAt: entry.createdAt };
    });
  const tableFieldDefaults = projectFieldSet(rawFieldDefaults);
  const copiedFieldNursery = projectFieldSet(rawFieldNursery);
  const children = childrenOf(graph, address).map((line) => line.node);
  const tags = projectedTagEntries(graph, address);
  const projectContainer = (container: NodeId | undefined): Projected | undefined => {
    const projected = container === undefined ? undefined : project(graph, contextOf(address), container);
    return projected !== undefined && isProjected(projected) ? projected : undefined;
  };
  const homepage = projectContainer(homepageContainerOf(graph, stored));
  const optionalFields = projectContainer(optionalFieldsContainerOf(graph, stored));
  const fieldOptions = projectContainer(fieldOptionsContainerOf(graph, stored));
  const fieldOptionSources = projectContainer(fieldOptionSourcesContainerOf(graph, stored));
  const searchExpression = projectContainer(searchExpressionContainerOf(graph, stored));
  return {
    address,
    owner,
    kind,
    tupleVertical: vertical,
    fieldConfig,
    fieldSourceSupertag,
    description: descriptionRead(graph, stored),
    journalDate: journalDateRead(graph, stored),
    sharedView,
    doneState: rawDone.done ? rawDone : undefined,
    showCheckbox: rawShowCheckbox,
    doneStateMapping,
    clearDoneStateMapping,
    tableFieldDefaults,
    fieldNursery: copiedFieldNursery,
    remappedTargets,
    sourceId: isProjected(source) ? storedNode(source) : source,
    name: nameOf(graph, stored).map((run) => {
      const ref = run.attributes?.ref;
      return inline.length > 0 && typeof ref === "string"
        ? { run, target: inlineTargetAt(graph, address, ref as NodeId) }
        : { run };
    }),
    definition,
    children,
    inline,
    holders: holdersAt(graph, address).map((holder) => ({ holder, subject: associatedSubjectAt(graph, holder) })),
    tags,
    homepage,
    optionalFields,
    fieldOptions,
    fieldOptionSources,
    searchExpression,
  };
}

/** Projects tag targets through every nested projection layer while preserving source entry ids and order. */
function projectedTagEntries(graph: Graph, address: NodeAddress): ProjectedTagEntry[] {
  if (!isProjected(address)) {
    return activeTags(graph, address);
  }
  const context = contextOf(address);
  return projectedTagEntries(graph, address.source).map((entry) => ({
    entryId: entry.entryId,
    tag: throughBoundary(graph, context, entry.tag),
    order: entry.order,
  }));
}

/**
 * The creation facts of the copy `id`, each address named by `idOf`: a stored node by itself, a
 * projection by the copy id its copying reserved for it. The name becomes `nameBase`, never text,
 * because replicas creating one copy concurrently would each insert it into the shared text.
 */
export function creationFacts(
  reads: ProjectionReads,
  id: NodeId,
  idOf: (address: NodeAddress) => NodeId,
  softIdOf: (address: NodeAddress) => NodeId = idOf,
): CreationFacts {
  const name = reads.name.map(({ run, target }): Delta<string> =>
    target === undefined ? run : { insert: run.insert ?? "", attributes: { ...run.attributes, ref: idOf(target) } },
  );
  const tags = reads.tags.map((entry) => ({
    entryId: entry.entryId,
    tag: idOf(entry.tag),
    order: entry.order,
  }));
  const materializeFieldSet = (entries: readonly ProjectedTableFieldDefault[]): TableFieldDefaultRecord[] =>
    entries.map((entry) =>
      entry.createdAt === undefined
        ? { entryId: entry.entryId, field: softIdOf(entry.field), order: entry.order }
        : { entryId: entry.entryId, field: softIdOf(entry.field), order: entry.order, createdAt: entry.createdAt },
    );
  const tableFieldDefaults = materializeFieldSet(reads.tableFieldDefaults);
  const copiedFieldNursery = materializeFieldSet(reads.fieldNursery);
  const fc = reads.fieldConfig;
  return {
    id,
    kind: reads.kind,
    tupleDefinitionId: reads.definition === undefined ? undefined : idOf(reads.definition),
    tupleVertical: reads.tupleVertical ? true : undefined,
    description: reads.description,
    journalDate: reads.journalDate,
    sharedView: reads.sharedView === undefined ? undefined : materializeViewConfig(reads.sharedView, softIdOf),
    doneState: reads.doneState,
    showCheckbox: reads.showCheckbox,
    doneStateMapping:
      reads.doneStateMapping === undefined ? undefined : materializeDoneMappingRules(reads.doneStateMapping, softIdOf),
    clearDoneStateMapping:
      reads.clearDoneStateMapping === undefined
        ? undefined
        : materializeDoneMappingRules(reads.clearDoneStateMapping, softIdOf),
    fieldDataType: fc.dataType !== DEFAULT_FIELD_CONFIG.dataType ? fc.dataType : undefined,
    fieldCardinality: fc.cardinality !== DEFAULT_FIELD_CONFIG.cardinality ? fc.cardinality : undefined,
    fieldRequired: fc.required !== DEFAULT_FIELD_CONFIG.required ? fc.required : undefined,
    fieldHide: fc.hideField !== DEFAULT_FIELD_CONFIG.hideField ? fc.hideField : undefined,
    fieldAutocollect: fc.autocollect !== DEFAULT_FIELD_CONFIG.autocollect ? fc.autocollect : undefined,
    fieldSourceSupertag: reads.fieldSourceSupertag === undefined ? undefined : softIdOf(reads.fieldSourceSupertag),
    fieldMinValue: fc.minValue,
    fieldMaxValue: fc.maxValue,
    fieldAutoInit: fc.autoInit !== DEFAULT_FIELD_CONFIG.autoInit ? fc.autoInit : undefined,
    tableFieldDefaults: tableFieldDefaults.length > 0 ? tableFieldDefaults : undefined,
    fieldNursery: copiedFieldNursery.length > 0 ? copiedFieldNursery : undefined,
    tags: tags.length > 0 ? tags : undefined,
    sourceId: reads.sourceId,
    nameBase: name.length > 0 ? name : undefined,
  };
}
