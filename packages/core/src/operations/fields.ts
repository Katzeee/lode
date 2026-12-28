// Purpose: Allocates field occurrences, maintains their option containers, and applies field auto-initialization.

import { writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { journalDateRead, ownerOf } from "../graph/presence.ts";
import { readFieldConfig } from "../fields/reads.ts";
import { fieldOptionsId, fieldOptionSourcesId } from "../store/derived-id.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { dateInsert } from "../store/text.ts";
import { ensureDerivedContainer } from "./derived.ts";
import { addChild } from "./listing.ts";
import { addTemplate } from "./tags.ts";
import type { Writer } from "./writer.ts";

/** Creates an unlisted field owned by `parent` so the calling command can insert it at the destination. */
export function createFieldTuple(
  writer: Writer,
  parent: NodeId,
  definition: NodeId,
  { primary, description }: { primary?: NodeId; description?: string } = {},
): NodeId {
  const tuple = newNodeId();
  const field = {
    id: tuple,
    parent,
    listed: false,
    kind: "tuple" as const,
    tupleDefinitionId: definition,
    description,
  };
  if (primary === undefined) {
    writer.create([field, { id: newNodeId(), parent: tuple, listed: true }]);
  } else {
    writer.create([field]);
    addChild(writer, tuple, primary);
  }
  return tuple;
}

/** Allocates one blank editable field definition owned unlisted by `host` for a new Table column. */
export function createBlankTableColumn(writer: Writer, host: NodeId): NodeId {
  const column = newNodeId();
  writer.create([{ id: column, parent: host, listed: false }]);
  addTemplate(writer, column, writer.graph.system.fieldDefinition);
  return column;
}

/** Ensures `field` has its derived, unlisted pre-determined options container. */
export function ensureFieldOptionsContainer(writer: Writer, field: NodeId): NodeId {
  return ensureDerivedContainer(writer, field, fieldOptionsId(field));
}

/** Ensures `field` has its derived, unlisted dynamic option-sources container. */
export function ensureFieldOptionSourcesContainer(writer: Writer, field: NodeId): NodeId {
  return ensureDerivedContainer(writer, field, fieldOptionSourcesId(field));
}

/**
 * Resolves the ISO date `fieldDef`'s `autoInit` rule produces for a field hosted on `host`, or
 * `undefined` when no auto-init value applies (e.g. `autoInit: "none"` or no ancestor journal day).
 */
export function resolveFieldAutoInitDate(
  graph: Graph,
  host: NodeId | undefined,
  fieldDef: NodeId,
  todayIso?: string,
): string | undefined {
  const config = readFieldConfig(graph, fieldDef);
  if (config.autoInit === "current-date") {
    return todayIso ?? currentLocalIsoDate();
  }
  if (config.autoInit === "ancestor-day-date") {
    return host === undefined ? undefined : findAncestorDayIso(graph, host);
  }
  return undefined;
}

/**
 * Applies `fieldDef`'s `autoInit` rule to an empty value node of `tuple` (e.g. setting an inline
 * date mark to the current civil date or the date of an ancestor journal day node).
 */
export function applyFieldAutoInit(writer: Writer, tuple: NodeId, fieldDef: NodeId, todayIso?: string): boolean {
  const { graph } = writer;
  const valueNode = listedNodes(graph, tuple)[0];
  if (valueNode === undefined || valueNode === graph.system.emptyValue) {
    return false;
  }
  const dateIso = resolveFieldAutoInitDate(graph, ownerOf(graph, tuple), fieldDef, todayIso);
  if (dateIso === undefined) {
    return false;
  }
  const text = writableName(graph, valueNode);
  if (text.length > 0) {
    return false;
  }
  writer.touch(valueNode);
  text.applyDelta([dateInsert(dateIso)]);
  return true;
}

function findAncestorDayIso(graph: Graph, start: NodeId): string | undefined {
  const visited = new Set<NodeId>();
  for (
    let current: NodeId | undefined = start;
    current !== undefined && !visited.has(current);
    current = ownerOf(graph, current)
  ) {
    visited.add(current);
    const jDate = journalDateRead(graph, current);
    if (jDate !== undefined && jDate.granularity === "day") {
      return jDate.date;
    }
  }
  return undefined;
}

function currentLocalIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
