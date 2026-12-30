// Purpose: Writes a workspace's system nodes identically on every replica, so merging yields one set.

import type { LoroDoc } from "loro-crdt";
import type { FieldCardinality, FieldDataType } from "../fields/types.ts";
import { systemNodes, type SystemNodes, type SystemRole } from "../graph/system-nodes.ts";
import { writeAllocation } from "../store/allocate.ts";
import { nextCommandId } from "../store/command-id.ts";
import { readDocId, writeDocId, type DocId } from "../store/doc-id.ts";
import { GENESIS } from "../store/origins.ts";
import { insertListing } from "../store/listings.ts";
import { support } from "../store/facts.ts";
import type { Kind } from "../store/kinds.ts";
import { nameText } from "../store/text.ts";
import { Store } from "../store/store.ts";

/** Reserved for genesis; no replica is ever leased this peer id. */
const GENESIS_PEER = 0n;

type SystemSpec = {
  role: SystemRole;
  parent?: SystemRole;
  listed?: boolean;
  kind?: Kind;
  name?: string;
  description?: string;
  /** The definition's one tag, which gives it its role. */
  tag?: SystemRole;
  /** For genesis tuple nodes, the system field definition role they bind to. */
  tupleDefinition?: SystemRole;
  /** Creation field config facts for system field definitions. */
  fieldConfig?: Readonly<{
    dataType?: FieldDataType;
    cardinality?: FieldCardinality;
    sourceSupertag?: SystemRole;
  }>;
};

/**
 * Fixed order and fixed ids. The root lists Home, Trash, Schema and Library. It owns the navigation containers,
 * the navigable workspace Settings node tree (Journaling, Date/Time settings, Move targets), and definition
 * roles without listing them in the outline. Kinds and tags follow the reference system's own system nodes:
 * the supertag and field-definition markers are supertags (the supertag marker tags itself), so is the
 * metanode template, and the options, tags, timezone, and journal default fields are field definitions.
 */
const SPECS: readonly SystemSpec[] = [
  { role: "root" },
  { role: "home", parent: "root", listed: true, kind: "home" },
  { role: "trash", parent: "root", listed: true, name: "Trash" },
  { role: "schema", parent: "root", listed: true, name: "Schema" },
  { role: "library", parent: "root", listed: true, name: "Library" },
  { role: "pins", parent: "root" },
  { role: "pinned", parent: "pins", listed: true, name: "Pinned" },
  { role: "sidebarAreas", parent: "root" },
  { role: "settings", parent: "root", kind: "settings", name: "Settings" },
  {
    role: "settingsJournaling",
    parent: "settings",
    listed: true,
    kind: "settingsSection",
    name: "Journaling",
    description: "Settings for journaling",
  },
  {
    role: "settingsDateTime",
    parent: "settings",
    listed: true,
    kind: "settingsSection",
    name: "Date/Time settings",
    description: "Timezone and other date/time settings",
  },
  {
    role: "settingsMoveTargets",
    parent: "settings",
    listed: true,
    kind: "settingsSection",
    name: "Move targets",
    description: "Any custom move targets that belong to this workspace live here",
  },
  { role: "supertag", parent: "root", kind: "tagDef", name: "supertag", tag: "supertag" },
  { role: "fieldDefinition", parent: "root", kind: "tagDef", name: "field definition", tag: "supertag" },
  { role: "options", parent: "root", name: "options", tag: "fieldDefinition" },
  { role: "tags", parent: "root", name: "supertags", tag: "fieldDefinition" },
  { role: "timezoneField", parent: "root", name: "Time Zone", tag: "fieldDefinition" },
  {
    role: "journalDayField",
    parent: "root",
    name: "Day",
    tag: "fieldDefinition",
    fieldConfig: { dataType: "instance", cardinality: "list", sourceSupertag: "supertag" },
  },
  {
    role: "journalWeekField",
    parent: "root",
    name: "Week",
    tag: "fieldDefinition",
    fieldConfig: { dataType: "instance", cardinality: "list", sourceSupertag: "supertag" },
  },
  {
    role: "journalMonthField",
    parent: "root",
    name: "Month",
    tag: "fieldDefinition",
    fieldConfig: { dataType: "instance", cardinality: "list", sourceSupertag: "supertag" },
  },
  {
    role: "journalYearField",
    parent: "root",
    name: "Year",
    tag: "fieldDefinition",
    fieldConfig: { dataType: "instance", cardinality: "list", sourceSupertag: "supertag" },
  },
  {
    role: "settingsTimezoneTuple",
    parent: "settingsDateTime",
    listed: true,
    kind: "tuple",
    tupleDefinition: "timezoneField",
  },
  { role: "metaTemplate", parent: "root", kind: "tagDef", name: "meta information", tag: "supertag" },
  { role: "emptyValue", parent: "root" },
  { role: "yes", parent: "root", name: "Yes" },
  { role: "no", parent: "root", name: "No" },
  { role: "searchAnd", parent: "root", name: "AND", tag: "fieldDefinition" },
  { role: "searchOr", parent: "root", name: "OR", tag: "fieldDefinition" },
  { role: "searchNot", parent: "root", name: "NOT", tag: "fieldDefinition" },
  { role: "searchChildOf", parent: "root", name: "CHILD OF", tag: "fieldDefinition" },
  { role: "searchOwnedBy", parent: "root", name: "OWNED BY", tag: "fieldDefinition" },
  { role: "searchLinksTo", parent: "root", name: "LINKS TO", tag: "fieldDefinition" },
  { role: "searchLt", parent: "root", name: "LT", tag: "fieldDefinition" },
  { role: "searchGt", parent: "root", name: "GT", tag: "fieldDefinition" },
  { role: "searchDefined", parent: "root", name: "DEFINED" },
  { role: "searchNotDefined", parent: "root", name: "NOT DEFINED" },
  { role: "searchSet", parent: "root", name: "SET" },
  { role: "searchNotSet", parent: "root", name: "NOT SET" },
  { role: "searchParent", parent: "root", name: "PARENT" },
  { role: "searchGrandparent", parent: "root", name: "GRANDPARENT" },
  { role: "searchDone", parent: "root", name: "DONE" },
  { role: "searchNotDone", parent: "root", name: "NOT DONE" },
  { role: "searchTodo", parent: "root", name: "TODO" },
];

/**
 * Writes the creation identity and initial name as peer 0 with a fixed timestamp. Other replicas
 * open this seed so peer 0's writes match byte for byte, and later renames use their own history.
 */
export function genesis(docId: DocId, name = "Workspace"): Store {
  const doc = Store.newDoc();
  doc.setPeerId(GENESIS_PEER);
  const store = new Store(doc);
  const ids = systemNodes(docId);
  const command = nextCommandId(doc);
  writeDocId(doc, docId);
  for (const {
    role,
    parent,
    listed = false,
    kind,
    name: systemName,
    description,
    tag,
    tupleDefinition,
    fieldConfig,
  } of SPECS) {
    const id = ids[role];
    writeAllocation(store, command, [
      {
        id,
        parent: parent && ids[parent],
        listed,
        kind,
        description,
        tupleDefinitionId: tupleDefinition && ids[tupleDefinition],
        fieldDataType: fieldConfig?.dataType,
        fieldCardinality: fieldConfig?.cardinality,
        fieldSourceSupertag: fieldConfig?.sourceSupertag && ids[fieldConfig.sourceSupertag],
        tags: tag ? [{ entryId: `genesis:${role}`, tag: ids[tag], order: 0 }] : undefined,
        createdAt: 0,
      },
    ]);
    // System nodes are named directly: they are not copies, so they have no name base.
    const label = role === "home" ? name : systemName;
    if (label) {
      nameText(store, id).insert(0, label);
    }
    support.write(store, id, command);
  }
  insertListing(store, ids.sidebarAreas, ids.home);
  doc.commit({ origin: GENESIS, timestamp: 0 });
  return store;
}

/** The identity and system nodes of a document genesis wrote. */
export function readGenesis(doc: LoroDoc): { id: DocId; system: SystemNodes } {
  const id = readDocId(doc);
  if (id === undefined) {
    throw new Error("the document has no workspace id; genesis did not write it");
  }
  return { id, system: systemNodes(id) };
}
