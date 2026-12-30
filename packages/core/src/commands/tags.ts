// Purpose: Adds and removes a tag on every selected node as one command: Add tag with its repeat, create-and-apply and typed `#query` forms, and Remove tag.

import type { Delta } from "loro-crdt";
import { syncDoneState } from "../done/sync.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { writableName } from "../graph/content.ts";
import { templates } from "../tags/templates.ts";
import type { NodeAddress } from "../projection/address.ts";
import { endOf } from "../operations/command-guards.ts";
import { initialize } from "../operations/materialize/initialize.ts";
import { setSupertagRole } from "../operations/document-type.ts";
import { ensureDefaultSupertagSearch } from "../operations/homepage.ts";
import {
  canTag,
  offersAddTag,
  offersRemoveTag,
  offersTagging,
  offersTextTagging,
  offersTypedTag,
  removesTemplate,
} from "../operations/tag-guards.ts";
import { addTemplate, removeTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { addressForWrite, distinctAddresses, nodeForWrite, type InlineRange } from "./address.ts";
import { editText } from "./text.ts";
import { workspaceTodayIso } from "../workspace/settings.ts";

/**
 * Adds `tag` to every selected node, `nodes[0]` being the focused node the offer is read from, as one
 * command: on each node the tag is added, then initialization runs on the state the addition left. A
 * node already holding the tag, reachable only through a selection, gets no second tag, while its
 * initialization still writes what is newly due. A system node among the selection is skipped. A
 * projected node materializes first, as every mutating call does in the reference system. Returns
 * whether the command was offered.
 */
export function addTag(writer: Writer, nodes: readonly NodeAddress[], tag: NodeId, todayIso?: string): boolean {
  const focused = nodes[0];
  if (focused === undefined || !offersAddTag(writer.graph, focused, tag)) {
    return false;
  }
  tagEach(writer, nodes, tag, todayIso);
  return true;
}

function tagEach(writer: Writer, nodes: readonly NodeAddress[], tag: NodeId, todayIso?: string): void {
  const effectiveToday = todayIso ?? workspaceTodayIso(writer.graph);
  for (const each of distinctAddresses(writer, nodes)) {
    const address = addressForWrite(writer, each);
    if (!canTag(writer.graph, endOf(address))) {
      continue;
    }
    const node = nodeForWrite(writer, address);
    if (node !== undefined) {
      addTemplate(writer, node, tag);
      initialize(writer, node, effectiveToday);
    }
  }
}

/**
 * Creates a supertag named `name`, owned and listed last by Schema, then adds it to every selected node,
 * in one command. Offered where tagging is offered on the focused node. Returns the new supertag.
 */
export function createAndApplyTag(
  writer: Writer,
  nodes: readonly NodeAddress[],
  name: string,
  todayIso?: string,
): NodeId | undefined {
  const focused = nodes[0];
  if (focused === undefined || !offersTagging(writer.graph, focused)) {
    return undefined;
  }
  const tag = createSupertag(writer, name);
  tagEach(writer, nodes, tag, todayIso);
  return tag;
}

/**
 * A new node in Schema given the supertag role and its default "Everything tagged #..." Table search
 * homepage entry in one command. Colour value and field suggestions remain deferred.
 */
export function createSupertag(writer: Writer, name: string): NodeId {
  const { graph } = writer;
  const tag = newNodeId();
  writer.create([{ id: tag, parent: graph.system.schema, listed: true }]);
  if (name !== "") {
    writableName(graph, tag).insert(0, name);
  }
  if (setSupertagRole(writer, tag)) {
    ensureDefaultSupertagSearch(writer, tag);
  }
  return tag;
}

/**
 * Chooses a tag after typing `#query`: the typed text in `range` is removed and the host is tagged, in
 * one command. `tag` names an existing supertag, or `{ create }` the name of a new one, which is created
 * as create-and-apply creates it. Inside a search or tag-parameter field the reference system enters the
 * tag as the field's value instead; that context is deferred with search. Returns the tag applied.
 */
export function tagFromText(
  writer: Writer,
  range: InlineRange,
  tag: NodeId | { readonly create: string },
  todayIso?: string,
): NodeId | undefined {
  const { graph } = writer;
  const offered =
    typeof tag === "string" ? offersTypedTag(graph, range.host, tag) : offersTextTagging(graph, range.host);
  if (!offered) {
    return undefined;
  }
  const removal: Delta<string>[] = [{ delete: range.end - range.start }];
  const host = editText(writer, range.host, range.start === 0 ? removal : [{ retain: range.start }, ...removal]);
  if (host === undefined) {
    return undefined;
  }
  const applied = typeof tag === "string" ? tag : createSupertag(writer, tag.create);
  tagEach(writer, [host], applied, todayIso);
  return applied;
}

/**
 * Removes `tag`, any raw value (the supertag and field-definition markers and empty values included),
 * from every selected node that holds it, `nodes[0]` being the focused node the offer is read from, as
 * one command. Each node's removal covers every contribution it observes. A projected node holding the
 * tag materializes first; the tag then names the copy standing for it.
 *
 * Intentional difference from the reference system: a selected node without the tag is not written,
 * where the reference detaches its empty first application (see `removesTemplate`).
 *
 * Returns whether any node lost the tag.
 */
export function removeTag(writer: Writer, nodes: readonly NodeAddress[], tag: NodeAddress): boolean {
  const { graph } = writer;
  if (!offersRemoveTag(graph, nodes, tag)) {
    return false;
  }
  let removed = false;
  for (const each of distinctAddresses(writer, nodes)) {
    // Each host and the tag are read through the copies the command already wrote, so a later host
    // still names a tag copy an earlier removal released, or one whose owner was never copied.
    const address = addressForWrite(writer, each);
    if (!removesTemplate(graph, address, addressForWrite(writer, tag))) {
      continue;
    }
    // A projected tag is copied with the host's context; the copy it writes is the value to remove.
    const value = nodeForWrite(writer, tag);
    const node = nodeForWrite(writer, address);
    if (node !== undefined && value !== undefined) {
      removeTemplate(writer, node, value);
      syncDoneState(writer, node);
      removed ||= !(templates(graph, node) ?? []).includes(value);
    }
  }
  return removed;
}
