// Purpose: Finds and creates date-addressed journal nodes in a workspace's Calendar outline.

import type { Graph } from "../graph/graph.ts";
import { isPresent, journalDateRead } from "../graph/presence.ts";
import { JOURNAL_MONTHS_KEY, journalRoot } from "../graph/system-nodes.ts";
import {
  isoWeek,
  isoYearStart,
  journalDate,
  parseJournalDate,
  shiftJournalDate,
  type JournalDate,
  type JournalGranularity,
} from "../journal/date.ts";
import type { Writer } from "../operations/writer.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { allocatedGenerations, generation } from "../store/derived-id.ts";
import { listingEntries } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { applyJournalDefaults } from "./journal-defaults.ts";
import { workspaceTodayIso } from "./settings.ts";

type Part = { key: string; name: string; index?: number } & (
  { kind: "journalPart"; journalDate: JournalDate } | { kind: "journal" | undefined; journalDate?: undefined }
);

export function readJournalDate(graph: Graph, address: NodeAddress): JournalDate | undefined {
  return journalDateRead(graph, storedNode(resolveAddress(graph, address)));
}

export function adjacentJournalDate(graph: Graph, address: NodeAddress, offset: number): JournalDate | undefined {
  const date = readJournalDate(graph, address);
  return date === undefined ? undefined : shiftJournalDate(date.date, date.granularity, offset);
}

export function findAdjacentJournalPart(graph: Graph, address: NodeAddress, offset: number): NodeId | undefined {
  const target = adjacentJournalDate(graph, address, offset);
  return target === undefined ? undefined : findJournalPart(graph, target.date, target.granularity);
}

export function findOrCreateAdjacentJournalPart(
  writer: Writer,
  address: NodeAddress,
  offset: number,
  todayIso?: string,
): NodeId | undefined {
  const target = adjacentJournalDate(writer.graph, address, offset);
  return target === undefined ? undefined : findOrCreateJournalPart(writer, target.date, target.granularity, todayIso);
}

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

export function findOrCreateJournalPart(
  writer: Writer,
  date: string,
  granularity: JournalGranularity = "day",
  todayIso?: string,
): NodeId {
  const { graph } = writer;
  const effectiveToday = todayIso ?? workspaceTodayIso(graph);
  const resolvedDate = date === "today" ? effectiveToday : date;
  let parent = graph.system.home;
  for (const part of journalPath(resolvedDate, granularity)) {
    const { current, next } = findPart(graph, parent, part);
    if (current === undefined) {
      writer.create([
        {
          id: next,
          parent,
          listed: true,
          kind: part.kind,
          index: part.index,
          nameBase: [{ insert: part.name }],
          journalDate: part.journalDate,
        },
      ]);
      if (part.journalDate !== undefined) {
        applyJournalDefaults(writer, next, part.journalDate.granularity, effectiveToday);
      }
    }
    parent = current ?? next;
  }
  return parent;
}

function findPart(graph: Graph, parent: NodeId, { key, kind }: Part): { current: NodeId | undefined; next: NodeId } {
  // Intentional deviation: the reference looks up periods by their current title and can miss a
  // renamed node. Lode addresses the period independently, so opening the date keeps the same note.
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
  const day = parseJournalDate(date);
  const iso = isoWeek(day);
  // Intentional deviation: the reference looks up a month under the input day's ISO week-year.
  // Lode uses the month's calendar year so all dates in one month open the same monthly note.
  const year = granularity === "month" ? day.getUTCFullYear() : iso.year;
  const yearLabel = String(year).padStart(4, "0");
  const path: Part[] = [
    { key: "calendar", name: "Calendar", kind: "journal" },
    {
      key: `year:${yearLabel}`,
      name: yearLabel,
      kind: "journalPart",
      journalDate: journalDate(isoYearStart(year), "year"),
    },
  ];

  switch (granularity) {
    case "year":
      break;
    case "month": {
      const month = date.slice(0, 7);
      path.push(
        { key: JOURNAL_MONTHS_KEY, name: "Months", kind: undefined },
        { key: `month:${month}`, name: month, kind: "journalPart", journalDate: { date: `${month}-01`, granularity } },
      );
      break;
    }
    case "day":
    case "week": {
      const week = String(iso.number).padStart(2, "0");
      path.push({
        key: `week:${week}`,
        name: `Week ${week}`,
        kind: "journalPart",
        index: 0,
        journalDate: journalDate(iso.monday, "week"),
      });
      if (granularity === "day") {
        const weekday = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(day);
        path.push({
          key: `day:${date}`,
          name: `${date} - ${weekday}`,
          kind: "journalPart",
          index: 0,
          journalDate: { date, granularity },
        });
      }
      break;
    }
  }
  return path;
}
