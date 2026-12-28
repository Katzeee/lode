// Purpose: Reads the rows and field input an outline shows at one address.

import { canBecomeTupleRow } from "../commands/tuples.ts";
import { isFieldOptionsContainer, isFieldOptionSourcesContainer } from "../graph/field-containers.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { descriptionRead, isPresent, ownerOf } from "../graph/presence.ts";
import { isInputPosition, valueSlots } from "../graph/tuples.ts";
import { canAssociate } from "../operations/alias-guards.ts";
import { canDeleteOutlineLine, canEditOutlineLineText, canOwn, endOf } from "../operations/command-guards.ts";
import { canEditName, canList } from "../operations/guards.ts";
import { canTag, offersConvertToSupertag, offersTagging } from "../operations/tag-guards.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { namedAssociationAt } from "../projection/holders.ts";
import { lineTextTarget, outlineName, type OutlineNameRun } from "../projection/line-text.ts";
import { readSupertagOptionalFields } from "../projection/optional-fields.ts";
import { hasOutlineLines, outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, definitionAt, inlineAt, isTupleAt, kindAt, ownerAt, sourceAt } from "../projection/readers.ts";
import { isRetiredProjection, resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt, tagBadgesAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";
import { isSupertag } from "../tags/roles.ts";
import { allTemplates } from "../tags/sources.ts";

export type ContainerRole = "options" | "optionSources" | "optionalFields" | "homepage";

export type NodeHeader = {
  name: OutlineNameRun[];
  kind: Kind | undefined;
  definition: NodeAddress | undefined;
  canEditName: boolean;
  description: string | undefined;
  tags: { node: NodeAddress; name: OutlineNameRun[] }[];
  isSupertag: boolean;
  isFieldDefinition: boolean;
  containerRole: ContainerRole | undefined;
  canTag: boolean;
  canRemoveTags: boolean;
  canConvertToSupertag: boolean;
  canPublish: boolean;
  canMakeDiscoverable: boolean;
  offersChildInput: boolean;
};

export type OutlineChildSummary = Readonly<{
  node: NodeAddress;
  isTuple: boolean;
  definition: NodeAddress | undefined;
  direct: boolean;
}>;

export type OutlineRow = OutlineLine &
  NodeHeader & {
    hasChildren: boolean;
    canBecomeTuple: boolean;
    offersChildInput: boolean;
    canDelete: boolean;
    canPromote: boolean;
    canSetAlias: boolean;
    hasAlias: boolean;
    /** Originating supertag that tints this row's bullet or field icon when untagged (matches reference `Gje`). */
    originTag?: { node: NodeAddress; name: OutlineNameRun[] };
  };

/** A single outline level. An input is addressed by its field because it has no node of its own. */
export type Outline = {
  node: NodeAddress;
  rows: OutlineRow[];
  offersChildInput: boolean;
  input: { tuple: NodeAddress } | undefined;
};

export function readNodeHeader(graph: Graph, address: NodeAddress): NodeHeader {
  const node = resolveAddress(graph, address);
  const definition = kindAt(graph, node) === "tuple" ? definitionAt(graph, node) : undefined;
  const label = definition ?? node;
  // A tuple's standalone page header displays its field definition label read-only (matching the
  // reference system's full-width tuple title); rename a field at its definition node instead.
  const canEditLabel = definition === undefined && canEditName(graph, endOf(node));
  return readHeader(graph, node, label, definition, canEditLabel);
}

function readHeader(
  graph: Graph,
  node: NodeAddress,
  label: NodeAddress,
  definition: NodeAddress | undefined,
  canEditLabel: boolean,
): NodeHeader {
  const supertag = isSupertagAt(graph, node);
  const fieldDefinition = isFieldDefinitionAt(graph, node);
  const stored = storedNode(node);
  const containerRole: ContainerRole | undefined = isProjected(node)
    ? undefined
    : isFieldOptionsContainer(graph, stored)
      ? "options"
      : isFieldOptionSourcesContainer(graph, stored)
        ? "optionSources"
        : isOptionalFieldsContainer(graph, stored)
          ? "optionalFields"
          : isHomepageContainer(graph, stored)
            ? "homepage"
            : undefined;
  const { schema } = graph.system;
  const alreadyPublished = !isProjected(node) && ownerOf(graph, node) === schema && lists(graph, schema, node);
  const canMoveToSchema =
    !alreadyPublished && (sameAddress(ownerAt(graph, node), schema) || canOwn(graph, node, schema));
  return {
    name: outlineName(graph, label),
    kind: kindAt(graph, node),
    definition,
    canEditName: canEditLabel,
    description: descriptionRead(graph, stored),
    tags: tagBadgesAt(graph, node).map((tag) => ({ node: tag, name: outlineName(graph, tag) })),
    isSupertag: supertag,
    isFieldDefinition: fieldDefinition,
    containerRole,
    canTag: offersTagging(graph, node),
    canRemoveTags: canTag(graph, endOf(node)),
    canConvertToSupertag: offersConvertToSupertag(graph, [node]),
    canPublish: supertag && canMoveToSchema,
    canMakeDiscoverable: fieldDefinition && canMoveToSchema,
    offersChildInput: offersChildInput(graph, node),
  };
}

export function readOutline(graph: Graph, address: NodeAddress): Outline {
  const node = resolveAddress(graph, address);
  const hostCanAssociate = canAssociate(graph, endOf(node));
  const aliasEligibleKeys = hostCanAssociate
    ? new Set<string>([
        ...childrenOf(graph, node)
          .filter((child) => child.link === "reference")
          .map((child) => addressKey(child.node)),
        ...inlineAt(graph, node).map(addressKey),
      ])
    : undefined;
  const parentIsSupertag = isSupertagAt(graph, node);
  const parentDirectTemplates = tagBadgesAt(graph, node);
  const rows = outlineLines(graph, node).map((line): OutlineRow => {
    const target = resolveAddress(graph, line.node);
    const definition = kindAt(graph, target) === "tuple" ? definitionAt(graph, target) : undefined;
    const label = lineTextTarget(graph, node, target).address;
    const owner = ownerAt(graph, target);
    const canSetAlias = aliasEligibleKeys !== undefined && aliasEligibleKeys.has(addressKey(target));
    const header = readHeader(graph, target, label, definition, canEditOutlineLineText(graph, line));
    const origin =
      header.isSupertag || header.tags.length > 0
        ? undefined
        : resolveRowOriginTag(graph, node, parentIsSupertag, parentDirectTemplates, line, target, definition);
    return {
      ...line,
      ...header,
      hasChildren: hasOutlineLines(graph, target) || hasValueInput(graph, target),
      canBecomeTuple: canBecomeTupleRow(graph, node, target),
      offersChildInput: offersChildInput(graph, target),
      canDelete: canDeleteOutlineLine(graph, target, node),
      canPromote:
        line.link === "reference" &&
        owner !== graph.system.root &&
        !sameAddress(owner, node) &&
        canOwn(graph, target, node),
      canSetAlias,
      hasAlias: canSetAlias && namedAssociationAt(graph, node, target) !== undefined,
      ...(origin !== undefined ? { originTag: { node: origin, name: outlineName(graph, origin) } } : {}),
    };
  });
  return {
    node,
    rows,
    offersChildInput: offersChildInput(graph, node),
    input: hasValueInput(graph, node) ? { tuple: node } : undefined,
  };
}

function offersChildInput(graph: Graph, node: NodeAddress): boolean {
  return isProjected(node)
    ? !isRetiredProjection(graph, node) && canList(graph, endOf(node))
    : node !== graph.system.trash && isPresent(graph, node) && canList(graph, endOf(node));
}

/** Lightweight child list (address, tuple flag, field definition, direct-listing flag) without computing child headers or guards. */
export function readChildStructure(graph: Graph, address: NodeAddress): OutlineChildSummary[] {
  const node = resolveAddress(graph, address);
  return outlineLines(graph, node).map((line) => {
    const target = resolveAddress(graph, line.node);
    return {
      node: line.node,
      isTuple: kindAt(graph, target) === "tuple",
      definition: definitionAt(graph, target),
      direct: !isProjected(node) && !isProjected(line.node) && lists(graph, node, line.node),
    };
  });
}

export function readSidebarRows(graph: Graph, address: NodeAddress): OutlineRow[] {
  return kindAt(graph, address) === "journal"
    ? []
    : readOutline(graph, address).rows.map((row) => (row.kind === "journal" ? { ...row, hasChildren: false } : row));
}

function resolveRowOriginTag(
  graph: Graph,
  parent: NodeAddress,
  parentIsSupertag: boolean,
  parentDirectTemplates: readonly NodeAddress[],
  line: OutlineLine,
  target: NodeAddress,
  definition: NodeAddress | undefined,
): NodeAddress | undefined {
  const src = line.template ?? sourceAt(graph, target);
  if (src !== undefined && parentDirectTemplates.length > 0) {
    const srcOwner = ownerOf(graph, storedNode(src));
    let srcTag = srcOwner !== undefined && isSupertag(graph, srcOwner) ? srcOwner : undefined;
    if (srcTag === undefined && srcOwner !== undefined && isOptionalFieldsContainer(graph, srcOwner)) {
      const containerOwner = ownerOf(graph, srcOwner);
      if (containerOwner !== undefined && isSupertag(graph, containerOwner)) {
        srcTag = containerOwner;
      }
    }
    if (srcTag !== undefined) {
      for (let i = parentDirectTemplates.length - 1; i >= 0; i -= 1) {
        const direct = parentDirectTemplates[i]!;
        const directId = storedNode(direct);
        if (directId === srcTag || allTemplates(graph, directId).includes(srcTag)) {
          return direct;
        }
      }
    }
  }
  if (definition !== undefined && parentDirectTemplates.length > 0) {
    const defId = storedNode(definition);
    for (let i = parentDirectTemplates.length - 1; i >= 0; i -= 1) {
      const direct = parentDirectTemplates[i]!;
      if (
        line.template !== undefined &&
        outlineLines(graph, direct).some((row) => {
          if (!isTupleAt(graph, row.node)) {
            return false;
          }
          const rowDef = definitionAt(graph, row.node);
          return rowDef !== undefined && storedNode(rowDef) === defId;
        })
      ) {
        return direct;
      }
      if (readSupertagOptionalFields(graph, direct).some((entry) => entry.field === defId)) {
        return direct;
      }
    }
  }
  return parentIsSupertag ? parent : undefined;
}

function hasValueInput(graph: Graph, node: NodeAddress): boolean {
  return isProjected(node)
    ? !isRetiredProjection(graph, node) &&
        kindAt(graph, node) === "tuple" &&
        definitionAt(graph, node) !== undefined &&
        childrenOf(graph, node).length === 0
    : (valueSlots(graph, node)?.some(isInputPosition) ?? false);
}
