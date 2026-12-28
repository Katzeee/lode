// Purpose: Initializes an instance after a tag is added: materializes template defaults and auto-initialized template/optional fields, then sets entity and syncs done state.

import { syncDoneState } from "../../done/sync.ts";
import type { Graph } from "../../graph/graph.ts";
import { listedNodes } from "../../graph/occurrences.ts";
import { isInTrash, isPresent, tupleDefinitionRead } from "../../graph/presence.ts";
import { isSystemNode } from "../../graph/system-nodes.ts";
import { isTupleType } from "../../graph/tuples.ts";
import type { NodeId } from "../../store/node-id.ts";
import { entity } from "../../store/facts.ts";
import { isSupertag } from "../../tags/roles.ts";
import { templates } from "../../tags/templates.ts";
import { addressKey, isProjected, storedNode, type Projected } from "../../projection/address.ts";
import { isEmptyByValueAt } from "../../projection/emptiness.ts";
import { mergedList } from "../../projection/merged.ts";
import { readSupertagOptionalFields } from "../../projection/optional-fields.ts";
import { childrenOf, definitionAt, isTupleAt } from "../../projection/readers.ts";
import { applyFieldAutoInit, resolveFieldAutoInitDate } from "../fields.ts";
import { materializeOptionalField } from "../optional-fields.ts";
import type { Writer } from "../writer.ts";
import { materialize } from "./materialize.ts";

/**
 * Runs after a tag is added, in the same command, on the state the addition left:
 * 1. Materializes each projected template field whose first template value is not empty by value.
 * 2. Materializes and evaluates any projected template field whose definition declares `autoInit`.
 * 3. Materializes and evaluates any inherited/own optional field whose definition declares
 *    `autoInit` and is not yet present on the instance (matching reference `runInitialisations`).
 * 4. Sets the entity flag when due and syncs done state.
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
export function initialize(writer: Writer, instance: NodeId, todayIso?: string): void {
  if (isSupertag(writer.graph, instance)) {
    return;
  }
  initializeFields(writer, instance);
  initializeAutoInitFields(writer, instance, todayIso);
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

function initializeAutoInitFields(writer: Writer, instance: NodeId, todayIso?: string): void {
  const done = new Set<string>();
  for (;;) {
    const { graph } = writer;
    const target = mergedList(graph, instance, { kind: "initialization", materializeDefaults: true })
      .map((entry) => entry.node)
      .find((node): node is Projected => {
        if (!isProjected(node) || done.has(addressKey(node)) || !isTupleAt(graph, node)) {
          return false;
        }
        const def = definitionAt(graph, node);
        return def !== undefined && resolveFieldAutoInitDate(graph, instance, storedNode(def), todayIso) !== undefined;
      });
    if (target === undefined) {
      break;
    }
    done.add(addressKey(target));
    const def = definitionAt(graph, target);
    const materialized = materialize(writer, target);
    if (def !== undefined && materialized !== undefined) {
      applyFieldAutoInit(writer, materialized, storedNode(def), todayIso);
    }
  }

  // Matches reference `runInitialisations`: optional fields with an auto-init rule are materialized
  // on tagging when not already present via own or template tuples.
  const presentFields = new Set<NodeId>();
  for (const child of listedNodes(writer.graph, instance)) {
    if (!isPresent(writer.graph, child) || isInTrash(writer.graph, child) || !isTupleType(writer.graph, child)) {
      continue;
    }
    const def = tupleDefinitionRead(writer.graph, child);
    if (def !== undefined) {
      presentFields.add(def);
    }
  }
  for (const entry of mergedList(writer.graph, instance, { kind: "initialization", materializeDefaults: true })) {
    if (!isTupleAt(writer.graph, entry.node)) {
      continue;
    }
    const def = definitionAt(writer.graph, entry.node);
    if (def !== undefined) {
      presentFields.add(storedNode(def));
    }
  }
  for (const optional of readSupertagOptionalFields(writer.graph, instance)) {
    if (presentFields.has(optional.field)) {
      continue;
    }
    if (resolveFieldAutoInitDate(writer.graph, instance, optional.field, todayIso) === undefined) {
      continue;
    }
    presentFields.add(optional.field);
    materializeOptionalField(writer, instance, optional, todayIso);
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
