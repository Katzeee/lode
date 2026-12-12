// Purpose: Derives the fixed identities of a workspace's system nodes from its document id.

import type { DocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { JournalGranularity } from "../journal/date.ts";

export const JOURNAL_DEFAULT_ROLES = {
  year: "journalYearDefaults",
  month: "journalMonthDefaults",
  week: "journalWeekDefaults",
  day: "journalDayDefaults",
} as const satisfies Record<JournalGranularity, string>;

/**
 * System roles are identities, not kinds. Containers hold the outline, deleted originals and
 * definitions; the definition roles mark supertags, field definitions and option fields, carry a
 * node's tags, are every metanode's template, and stand for the system empty value a projected
 * empty field shows.
 */
export const SYSTEM_ROLES = [
  "root",
  "home",
  "trash",
  "schema",
  "library",
  "pins",
  "pinned",
  "sidebarAreas",
  ...Object.values(JOURNAL_DEFAULT_ROLES),
  "supertag",
  "fieldDefinition",
  "options",
  "tags",
  "metaTemplate",
  "emptyValue",
  "yes",
  "no",
  "searchAnd",
  "searchOr",
  "searchNot",
  "searchChildOf",
  "searchOwnedBy",
  "searchLinksTo",
  "searchLt",
  "searchGt",
  "searchDefined",
  "searchNotDefined",
  "searchSet",
  "searchNotSet",
  "searchParent",
  "searchGrandparent",
  "searchDone",
  "searchNotDone",
  "searchTodo",
] as const;

export type SystemRole = (typeof SYSTEM_ROLES)[number];

export type SystemNodes = Readonly<Record<SystemRole, NodeId>>;

/** Keyed by document, so two workspaces, or two parts of one, never share a system node. */
export function systemNodes(docId: DocId): SystemNodes {
  return Object.fromEntries(SYSTEM_ROLES.map((role) => [role, `${docId}:${role}`])) as Record<SystemRole, NodeId>;
}

export function journalRoot(system: SystemNodes): NodeId {
  return `${system.home}:journal` as NodeId;
}

export const JOURNAL_MONTHS_KEY = "months";

export function isNavigationContainer(system: SystemNodes, id: NodeId): boolean {
  return id === system.pins || id === system.pinned || id === system.sidebarAreas;
}

export function isJournalRoot(system: SystemNodes, id: NodeId): boolean {
  const base = journalRoot(system);
  return id === base || (id.startsWith(`${base}#`) && !id.slice(base.length + 1).includes(":"));
}

/** Built-in enum values that user tuples (such as Checkbox fields) may reference as values. */
export function isSelectableSystemValue(system: SystemNodes, id: NodeId): boolean {
  return id === system.yes || id === system.no;
}

/** Built-in search operator field definitions used as tuple endpoints inside search expressions. */
export function isSearchOperator(system: SystemNodes, id: NodeId): boolean {
  return (
    id === system.searchAnd ||
    id === system.searchOr ||
    id === system.searchNot ||
    id === system.searchChildOf ||
    id === system.searchOwnedBy ||
    id === system.searchLinksTo ||
    id === system.searchLt ||
    id === system.searchGt
  );
}

/** Built-in sentinel values and keywords valid inside search expressions. */
export function isSearchValueSentinel(system: SystemNodes, id: NodeId): boolean {
  return (
    id === system.searchDefined ||
    id === system.searchNotDefined ||
    id === system.searchSet ||
    id === system.searchNotSet ||
    id === system.searchParent ||
    id === system.searchGrandparent ||
    id === system.searchDone ||
    id === system.searchNotDone ||
    id === system.searchTodo
  );
}

/** The workspace's containers: they live in the workspace itself, like any outline node. */
const CONTAINER_ROLES: ReadonlySet<string> = new Set([
  "root",
  "home",
  "trash",
  "schema",
  "library",
  "pins",
  "pinned",
  "sidebarAreas",
]);
const RESERVED_ROLES: ReadonlySet<string> = new Set(SYSTEM_ROLES.filter((role) => !CONTAINER_ROLES.has(role)));

/**
 * A node reserved for model operations: a definition role, its derived metadata, or a journal
 * settings list. The workspace's outline containers have their own guards.
 */
export function isSystemNode(system: SystemNodes, id: NodeId): boolean {
  const prefixLength = system.root.length - 4;
  if (!id.startsWith(system.root.slice(0, prefixLength))) {
    return false;
  }
  const rest = id.slice(prefixLength);
  const colon = rest.indexOf(":");
  return RESERVED_ROLES.has(colon < 0 ? rest : rest.slice(0, colon));
}
