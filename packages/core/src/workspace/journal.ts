// Purpose: Finds and creates date-addressed journal nodes in a workspace's Calendar outline.

import type { Graph } from "../graph/graph.ts";
import { isPresent } from "../graph/presence.ts";
import { journalRoot } from "../graph/system-nodes.ts";
import type { Writer } from "../operations/writer.ts";
import type { Allocation } from "../store/allocate.ts";
import { allocatedGenerations, generation } from "../store/derived-id.ts";
import { listingEntries } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";

export type JournalGranularity = "year" | "month" | "week" | "day";

type Part = { key: string; name: string; kind: Allocation["kind"]; index?: number };

export function findJournalPart(
  graph: Graph,
  date: string,
  granularity: JournalGranularity = "day",
): NodeId | undefined {
  let parent = graph.system.home;
  for (const part of journalPath(date, granularity)) {
    const { current } = findPart(graph, parent, part);
    if (current === undefined) {
      return undefined;
    }
    parent = current;
  }
  return parent;
}

export function findOrCreateJournalPart(writer: Writer, date: string, granularity: JournalGranularity = "day"): NodeId {
  const { graph } = writer;
  let parent = graph.system.home;
  const missing: Allocation[] = [];
  for (const part of journalPath(date, granularity)) {
    const { current, next } = findPart(graph, parent, part);
    if (current === undefined) {
      missing.push({
        id: next,
        parent,
        listed: true,
        kind: part.kind,
        index: part.index,
        nameBase: [{ insert: part.name }],
      });
    }
    parent = current ?? next;
  }
  if (missing.length > 0) {
    writer.create(missing);
  }
  return parent;
}

function findPart(graph: Graph, parent: NodeId, { key, kind }: Part): { current: NodeId | undefined; next: NodeId } {
  const base = kind === "journal" ? journalRoot(graph.system) : (`${parent}:${key}` as NodeId);
  const ids = allocatedGenerations(graph.store, base);
  const entries = listingEntries(graph.store, parent);
  // A concurrent restore can bring back an older generation. Keep both outlines and look up the newest live one.
  const current = ids.findLast(
    (id) => graph.store.ownership.physicalOwner(id) === parent && isPresent(graph, id) && entries.includes(id),
  );
  return { current, next: generation(base, ids.length) };
}

function journalPath(date: string, granularity: JournalGranularity): Part[] {
  const day = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError("A journal date must be a valid YYYY-MM-DD calendar date");
  }
  const thursday = new Date(day);
  thursday.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % 7));
  const weekYear = String(thursday.getUTCFullYear()).padStart(4, "0");
  const yearStart = new Date(`${weekYear}-01-01T00:00:00Z`);
  const week = String(Math.floor((thursday.getTime() - yearStart.getTime()) / (7 * 86_400_000)) + 1).padStart(2, "0");
  // Intentional deviation: the reference looks up a month under the input day's ISO week-year.
  // Lode uses the month's calendar year so all dates in one month open the same monthly note.
  const year = granularity === "month" ? date.slice(0, 4) : weekYear;
  const path: Part[] = [
    { key: "calendar", name: "Calendar", kind: "journal" },
    { key: `year:${year}`, name: year, kind: "journalPart" },
  ];

  switch (granularity) {
    case "year":
      break;
    case "month": {
      const month = date.slice(0, 7);
      path.push(
        { key: "months", name: "Months", kind: undefined },
        { key: `month:${month}`, name: month, kind: "journalPart" },
      );
      break;
    }
    case "day":
    case "week":
      path.push({ key: `week:${week}`, name: `Week ${week}`, kind: "journalPart", index: 0 });
      if (granularity === "day") {
        const weekday = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(day);
        path.push({ key: `day:${date}`, name: `${date} - ${weekday}`, kind: "journalPart", index: 0 });
      }
      break;
  }
  return path;
}
