// Purpose: Initializes an instance after a tag is added: materializes each projected field whose first template value is not empty, one at a time, then sets the entity flag when due.

import { syncDoneState } from "../../done/sync.ts";
import type { Graph } from "../../graph/graph.ts";
import { isSystemNode } from "../../graph/system-nodes.ts";
import type { NodeId } from "../../store/node-id.ts";
import { entity } from "../../store/facts.ts";
import { isSupertag } from "../../tags/roles.ts";
import { templates } from "../../tags/templates.ts";
import { addressKey, isProjected, type Projected } from "../../projection/address.ts";
import { isEmptyByValueAt } from "../../projection/emptiness.ts";
import { mergedList } from "../../projection/merged.ts";
import { childrenOf, isTupleAt } from "../../projection/readers.ts";
import type { Writer } from "../writer.ts";
import { materialize } from "./materialize.ts";

/**
 * Runs after the tag, in the same command, on the state the addition left, so the templates are read
 * in the order the tag was actually written. Every entry of the initialization reader that is a
 * projected tuple whose first value is not empty by value is materialized with its values, each on
 * the state the previous one left. A field the instance already has is filled by its own tuple, never
 * projected, so it is never refilled, even when empty. Then the instance gets the entity flag when it
 * is due. Formulas, checkbox defaults, initialization expressions, optional fields and done-state sync
 * are outside 0.1.
 *
 * Intentional difference from the reference system (defect correction): when `instance` is itself a
 * supertag, initialization is skipped uniformly. In the reference system, extending a supertag via
 * Configure Supertag ("Extend from" / `addExtendedTemplate`) calls `addTemplate` without
 * `runInitialisations`, whereas outline `Add tag` runs `setDefaultValues` even on a supertag, which
 * freezes parent defaults as local tuples on the child supertag and breaks both live default
 * propagation and clean removal of the parent supertag. Skipping initialization for supertags keeps
 * inherited fields projected on the child supertag (where `showsAsEmptyField` already returns false)
 * until the user explicitly edits a field on the child supertag to override it.
 */
export function initialize(writer: Writer, instance: NodeId): void {
  if (isSupertag(writer.graph, instance)) {
    return;
  }
  initializeFields(writer, instance);
  if (entityFlagDue(writer.graph, instance)) {
    writer.touch(instance);
    entity.write(writer.graph.store, instance, writer.command);
  }
  syncDoneState(writer, instance);
}

/**
 * The entity flag is due on a node that does not yet carry it, does not hold the supertag role and has a
 * tag that is not a system node. No command clears it, Remove tag included.
 */
export function entityFlagDue(graph: Graph, node: NodeId): boolean {
  return (
    !entity.read(graph.store, node) &&
    !isSupertag(graph, node) &&
    (templates(graph, node) ?? []).some((tag) => !isSystemNode(graph.system, tag))
  );
}

function initializeFields(writer: Writer, instance: NodeId): void {
  const done = new Set<string>();
  for (;;) {
    const { graph } = writer;
    const field = mergedList(graph, instance, { kind: "initialization", materializeDefaults: true })
      .map((entry) => entry.node)
      .find(
        (node): node is Projected =>
          isProjected(node) && !done.has(addressKey(node)) && isTupleAt(graph, node) && hasDefault(graph, node),
      );
    if (field === undefined) {
      return;
    }
    done.add(addressKey(field));
    materialize(writer, field);
  }
}

/**
 * The first value decides, judged as a node by itself and as the projection shows it, never as its
 * template source: an empty first value keeps the field projected even when later values or a reference
 * make the tuple itself read as not empty, and a projected first value whose child resolves to a copy
 * moved elsewhere reads that child as a reference.
 */
function hasDefault(graph: Graph, field: Projected): boolean {
  const first = childrenOf(graph, field)[0];
  return first !== undefined && !isEmptyByValueAt(graph, first.node);
}
