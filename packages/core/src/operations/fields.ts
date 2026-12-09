// Purpose: Creates and maintains derived field option containers and executes field auto-initialization rules.

import { writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, journalDateRead, ownerOf } from "../graph/presence.ts";
import { readFieldConfig } from "../fields/reads.ts";
import { fieldOptionsId, fieldOptionSourcesId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { dateInsert } from "../store/text.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/** Ensures `field` has its derived, unlisted pre-determined options container. */
export function ensureFieldOptionsContainer(writer: Writer, field: NodeId): NodeId {
  return ensureDerivedFieldContainer(writer, field, fieldOptionsId(field));
}

/** Ensures `field` has its derived, unlisted dynamic option-sources container. */
export function ensureFieldOptionSourcesContainer(writer: Writer, field: NodeId): NodeId {
  return ensureDerivedFieldContainer(writer, field, fieldOptionSourcesId(field));
}

function ensureDerivedFieldContainer(writer: Writer, field: NodeId, container: NodeId): NodeId {
  const { graph } = writer;
  if (!graph.store.has(container)) {
    writer.create([{ id: container, parent: field, listed: false, kind: "group" }]);
  } else if (!isPresent(graph, container) || ownerOf(graph, container) !== field) {
    writer.touch(container);
    setOwner(writer, container, field);
  }
  return container;
}

/**
 * Applies `fieldDef`'s `autoInit` rule to an empty value node of `tuple` (e.g. setting an inline
 * date mark to the current civil date or the date of an ancestor journal day node).
 */
export function applyFieldAutoInit(writer: Writer, tuple: NodeId, fieldDef: NodeId, todayIso?: string): boolean {
  const { graph } = writer;
  const config = readFieldConfig(graph, fieldDef);
  if (config.autoInit === "none") {
    return false;
  }
  const valueNode = listedNodes(graph, tuple)[0];
  if (valueNode === undefined || valueNode === graph.system.emptyValue) {
    return false;
  }
  let dateIso: string | undefined;
  if (config.autoInit === "current-date") {
    dateIso = todayIso ?? currentLocalIsoDate();
  } else if (config.autoInit === "ancestor-day-date") {
    dateIso = findAncestorDayIso(graph, tuple);
  }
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
    let current = ownerOf(graph, start);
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
