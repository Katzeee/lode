// Purpose: Reads the lines an outline shows under a node: its template children when the content gate is open, then its own children.

import type { Graph } from "../graph/graph.ts";
import { homepageEntries } from "../graph/homepage.ts";
import { isOptionalFieldsContainer, ownOptionalFieldEntries } from "../graph/optional-fields.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { allTemplates, overrideSupertags } from "../tags/sources.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress, type Projected } from "./address.ts";
import { mergedList, type MergedEntry } from "./merged.ts";
import { contextOf } from "./proxy.ts";
import {
  childrenOf,
  definitionAt,
  hasChildrenOf,
  kindAt,
  nameKey,
  ownerAt,
  throughBoundary,
  type Line,
} from "./readers.ts";
import { isRetiredProjection, resolveAddress } from "./resolve.ts";
import { hasValidTemplateAt, isSupertagAt, templateSourcesAt } from "./tag-reads.ts";

/** An outline line, with the template child it stands for when it comes from the merged list. */
export type OutlineLine = Line & { template?: NodeAddress };

/**
 * Template children first, then the node's own children not already shown among them. Without a valid
 * first tag, only the node's own children. A copy whose template child was removed stays among the own
 * children.
 */
export function outlineLines(graph: Graph, node: NodeAddress): OutlineLine[] {
  node = resolveAddress(graph, node);
  if (isProjected(node) && isRetiredProjection(graph, node)) {
    return [];
  }
  const own = childrenOf(graph, node);
  if (!hasValidTemplateAt(graph, node)) {
    return own;
  }
  const merged = mergedList(graph, node, { kind: "outline" });
  const shown = new Set(merged.map((entry) => addressKey(entry.node)));
  return [
    ...merged.map((entry) => mergedLine(graph, node, own, entry)),
    ...own.filter((line) => !shown.has(addressKey(line.node))),
  ];
}

/** Collects all tuples (own or projected) on `candidate` whose definition endpoint is `fieldDef`. */
export function fieldTuplesOn(graph: Graph, candidate: NodeAddress, fieldDef: NodeId): NodeAddress[] {
  const result: NodeAddress[] = [];
  for (const line of outlineLines(graph, candidate)) {
    const entry = resolveAddress(graph, line.node);
    if (kindAt(graph, entry) !== "tuple") {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def !== undefined && storedNode(def) === fieldDef) {
      result.push(entry);
    }
  }
  return result;
}

/** Collects every field definition already present on `address` (own or projected) by id and lowercased name. */
export function presentFieldDefinitions(
  graph: Graph,
  address: NodeAddress,
): { readonly ids: Set<NodeId>; readonly lowerNames: Set<string> } {
  const ids = new Set<NodeId>();
  const lowerNames = new Set<string>();
  for (const line of outlineLines(graph, address)) {
    const entry = resolveAddress(graph, line.node);
    if (kindAt(graph, entry) !== "tuple") {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def !== undefined) {
      ids.add(storedNode(def));
      const lower = nameKey(graph, def).toLowerCase();
      if (lower !== "") {
        lowerNames.add(lower);
      }
    }
  }
  return { ids, lowerNames };
}

/**
 * Resolves the originating supertag that tints an untagged outline row's bullet or field icon
 * (matching reference `Gje`): source template/optional supertag mapped to the parent's matching
 * direct tag, fallback by field definition on the parent's direct tags, or the parent itself when
 * viewing a supertag's Default content.
 */
export function originatingSupertag(
  graph: Graph,
  parent: NodeAddress,
  parentIsSupertag: boolean,
  parentDirectTemplates: readonly NodeAddress[],
  line: OutlineLine,
  target: NodeAddress,
  definition: NodeAddress | undefined,
): NodeAddress | undefined {
  const resolvedTarget = resolveAddress(graph, target);
  const storedSource = isProjected(resolvedTarget) ? undefined : sourceRead(graph, resolvedTarget);
  const src = storedSource ?? (isProjected(resolvedTarget) ? resolvedTarget.source : undefined) ?? line.template;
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
  if (storedSource === undefined && definition !== undefined && parentDirectTemplates.length > 0) {
    const defId = storedNode(definition);
    for (let i = parentDirectTemplates.length - 1; i >= 0; i -= 1) {
      const direct = parentDirectTemplates[i]!;
      const directId = storedNode(direct);
      if (line.template !== undefined && fieldTuplesOn(graph, direct, defId).length > 0) {
        return direct;
      }
      if (
        [directId, ...overrideSupertags(graph, directId)].some((tag) =>
          ownOptionalFieldEntries(graph, tag).some((entry) => entry.field === defId),
        )
      ) {
        return direct;
      }
    }
  }
  return parentIsSupertag ? parent : undefined;
}

/** Short-circuiting check for whether an outline under `node` has at least one line. */
export function hasOutlineLines(graph: Graph, node: NodeAddress): boolean {
  node = resolveAddress(graph, node);
  return (
    !(isProjected(node) && isRetiredProjection(graph, node)) &&
    (hasChildrenOf(graph, node) ||
      (hasValidTemplateAt(graph, node) && mergedList(graph, node, { kind: "outline" }).length > 0))
  );
}

/** A projected node remains editable only while its instance still shows it (in its outline or a projected supertag's homepage). */
export function showsProjectedRow(graph: Graph, row: Projected): boolean {
  const instance = resolveAddress(graph, row.instance);
  if (isProjected(instance) ? !showsProjectedRow(graph, instance) : !isPresent(graph, instance)) {
    return false;
  }
  const target = addressKey(row);
  const seen = new Set<string>();
  const pending = [instance];
  const visit = (node: NodeAddress): boolean => {
    // A nested projection checks its own instance separately. Shared nodes can leave this context.
    if (!isProjected(node) || !sameAddress(node.instance, instance)) {
      return false;
    }
    const key = addressKey(node);
    if (key === target) {
      return true;
    }
    if (!seen.has(key)) {
      seen.add(key);
      pending.push(node);
    }
    return false;
  };
  while (pending.length > 0) {
    const parent = pending.pop()!;
    for (const { node } of outlineLines(graph, parent)) {
      if (visit(node)) {
        return true;
      }
    }
    if (isProjected(parent) && isSupertagAt(graph, parent)) {
      const context = contextOf(parent);
      for (const { node } of homepageEntries(graph, storedNode(parent))) {
        if (visit(throughBoundary(graph, context, node))) {
          return true;
        }
      }
    }
  }
  return false;
}

function mergedLine(graph: Graph, parent: NodeAddress, own: readonly Line[], entry: MergedEntry): OutlineLine {
  const local = own.find((line) => sameAddress(line.node, entry.node));
  const link = local?.link ?? linkUnder(graph, entry.node, parent);
  return { parent, node: entry.node, link, template: entry.template };
}

/**
 * Whether a node the parent does not list reads as an original or a reference under it. Owned by the
 * parent: original. A projection: original only in its own instance. A real node from a template:
 * original when one of the parent's templates owns it, reference when one only lists it.
 */
function linkUnder(graph: Graph, node: NodeAddress, parent: NodeAddress): Line["link"] {
  if (sameAddress(ownerAt(graph, node), parent)) {
    return "original";
  }
  if (isProjected(node)) {
    return sameAddress(node.instance, parent) ? "original" : "reference";
  }
  for (const source of templateSourcesAt(graph, parent, "outline")) {
    if (sameAddress(ownerAt(graph, node), source)) {
      return "original";
    }
    if (childrenOf(graph, source).some((line) => sameAddress(line.node, node))) {
      return "reference";
    }
  }
  return "original";
}
