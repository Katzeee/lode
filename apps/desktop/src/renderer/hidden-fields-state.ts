// Purpose: Manages reference-aligned per-pane hidden-field visibility sets, direct-field rule tracking, reveal/hide transitions, and hide-state commands.

import type { FieldHideRule, NodeAddress, OutlineRow, Workspace } from "@lode/core";
import { extendPath, pathKeyOf, stableAddressKey, type NodePath } from "./workspace-helpers.ts";

export type HideFieldAction = "hide-all" | "show-all" | "show-non-empty" | "reset";

export type HiddenFieldItem = Readonly<{
  /** Key in the parent path's hidden set (`definitionKey` for template fields, `tupleKey` for direct fields). */
  fieldKey: string;
  line: OutlineRow;
  path: NodePath;
  pathKey: string;
  /** Whether the hidden tuple currently stores at least one non-empty value (drives `+` vs `⊕` button icon). */
  hasValue: boolean;
}>;

export type HiddenFieldScopeOptions = Readonly<{
  isTrashRoot?: boolean;
  inSearchExpression?: boolean;
}>;

type ParentHiddenEntry = {
  hiddenKeys: Set<string>;
  initializedTemplates: boolean;
  directConditions: Map<string, FieldHideRule>;
  lastHiddenCount: number;
};

const EMPTY_SET: ReadonlySet<string> = new Set();

function isHidingSuppressed(replica: Workspace, parent: NodeAddress, options: HiddenFieldScopeOptions): boolean {
  return (
    options.isTrashRoot === true ||
    options.inSearchExpression === true ||
    replica.isFieldVisibilityConfiguration(parent)
  );
}

/**
 * Computes the reference-aligned hidden-field key for `line` under `parent`:
 * - Template fields (other than a supertag template's own direct fields) key by field definition;
 * - Direct owned fields on non-template nodes key by tuple address;
 * - All other rows (or rows inside config/search/trash scopes) return `undefined`.
 */
export function hiddenFieldKeyForRow(
  replica: Workspace,
  parent: NodeAddress,
  line: OutlineRow,
  options: HiddenFieldScopeOptions = {},
): string | undefined {
  if (isHidingSuppressed(replica, parent, options) || line.kind !== "tuple" || line.definition === undefined) {
    return undefined;
  }
  if (line.template !== undefined) {
    return replica.isOwnTemplateField(parent, line.node) ? undefined : stableAddressKey(replica, line.definition);
  }
  return replica.readNodeHeader(parent).isSupertag || line.link !== "original"
    ? undefined
    : stableAddressKey(replica, line.node);
}

/** Matches the reference `D0e` context guard for `Show all` / `Hide all` / `Show non-empty` / `Reset hide field state`. */
export function canRunHideFieldStateAction(
  replica: Workspace,
  host: NodeAddress,
  action: HideFieldAction,
  options: HiddenFieldScopeOptions = {},
): boolean {
  if (isHidingSuppressed(replica, host, options)) {
    return false;
  }
  const header = replica.readNodeHeader(host);
  if (header.tags.length > 0) {
    return true;
  }
  return action === "reset" && !header.isSupertag
    ? replica
        .readOutline(host)
        .rows.some(
          (row) =>
            row.kind === "tuple" &&
            row.template === undefined &&
            row.link === "original" &&
            row.definition !== undefined &&
            replica.readFieldConfig(row.definition).hideField !== "never",
        )
    : false;
}

/** Matches the reference `BU` (`Hide field`) guard: template fields (non-own) or direct fields with an active hide rule. */
export function canHideFieldRow(
  replica: Workspace,
  parent: NodeAddress,
  line: OutlineRow,
  options: HiddenFieldScopeOptions = {},
): boolean {
  const key = hiddenFieldKeyForRow(replica, parent, line, options);
  if (key === undefined || line.definition === undefined) {
    return false;
  }
  return line.template !== undefined ? true : replica.readFieldConfig(line.definition).hideField !== "never";
}

/**
 * Pane-scoped hidden-field visibility state mirroring the reference `PanelUIState.hiddenNodes` and
 * `directFieldConditions`: initializes once per parent path so editing a field never hides it mid-keystroke.
 */
export class HiddenFieldsController {
  private readonly entries = new Map<string, ParentHiddenEntry>();
  private readonly expandedSections = new Set<string>();

  /**
   * Resolves the currently hidden field keys for `parent` at `parentPathKey` and returns the partitioned
   * visible lines plus ordered `HiddenFieldItem`s.
   */
  partitionLines(
    replica: Workspace,
    parent: NodeAddress,
    parentPath: NodePath,
    lines: readonly OutlineRow[],
    options: HiddenFieldScopeOptions = {},
  ): Readonly<{ visibleLines: readonly OutlineRow[]; hiddenItems: readonly HiddenFieldItem[] }> {
    const parentPathKey = pathKeyOf(parentPath);
    if (isHidingSuppressed(replica, parent, options)) {
      this.entries.delete(parentPathKey);
      return { visibleLines: lines, hiddenItems: [] };
    }
    const isSupertag = replica.readNodeHeader(parent).isSupertag;
    const templateTuples: { key: string; line: OutlineRow }[] = [];
    const directTuples = new Map<string, { line: OutlineRow; rule: FieldHideRule }>();

    for (const line of lines) {
      if (line.kind !== "tuple" || line.definition === undefined) {
        continue;
      }
      if (line.template !== undefined) {
        if (!replica.isOwnTemplateField(parent, line.node)) {
          templateTuples.push({ key: stableAddressKey(replica, line.definition), line });
        }
        continue;
      }
      if (!isSupertag && line.link === "original") {
        const tupleKey = stableAddressKey(replica, line.node);
        const rule = replica.readFieldConfig(line.definition).hideField;
        directTuples.set(tupleKey, { line, rule });
      }
    }

    if (templateTuples.length === 0 && directTuples.size === 0) {
      const existing = this.entries.get(parentPathKey);
      if (existing !== undefined) {
        existing.lastHiddenCount = 0;
      }
      return { visibleLines: lines, hiddenItems: [] };
    }

    const entry = this.getOrCreateEntry(parentPathKey, false);

    // Initialize template fields once when they first appear (`getOrCreateHiddenNodes` + `awaitingTemplateDefaults`).
    if (!entry.initializedTemplates && templateTuples.length > 0) {
      for (const { key, line } of templateTuples) {
        if (replica.shouldHideField(line.node, { host: parent })) {
          entry.hiddenKeys.add(key);
        }
      }
      entry.initializedTemplates = true;
    }

    // Sync direct fields only when first seen with a non-never rule or when their hideField rule changes (`initializeDirectFieldVisibility`).
    for (const key of [...entry.directConditions.keys()]) {
      if (isSupertag || !directTuples.has(key)) {
        entry.directConditions.delete(key);
        entry.hiddenKeys.delete(key);
      }
    }
    for (const [key, { line, rule }] of directTuples) {
      const prevRule = entry.directConditions.get(key);
      if (prevRule === rule || (prevRule === undefined && rule === "never")) {
        continue;
      }
      entry.directConditions.set(key, rule);
      if (replica.shouldHideField(line.node, { host: parent })) {
        entry.hiddenKeys.add(key);
      } else {
        entry.hiddenKeys.delete(key);
      }
    }

    const hiddenKeys = entry.hiddenKeys;
    if (hiddenKeys.size === 0) {
      entry.lastHiddenCount = 0;
      return { visibleLines: lines, hiddenItems: [] };
    }

    const hiddenByKey = new Map<string, HiddenFieldItem>();
    const visibleLines: OutlineRow[] = [];

    for (const line of lines) {
      const fieldKey = fieldKeyWithinParent(replica, parent, isSupertag, line);
      if (fieldKey !== undefined && hiddenKeys.has(fieldKey) && !hiddenByKey.has(fieldKey)) {
        const path = extendPath(parentPath, stableAddressKey(replica, line.node));
        hiddenByKey.set(fieldKey, {
          fieldKey,
          line,
          path,
          pathKey: pathKeyOf(path),
          hasValue: !replica.isFieldValueEmpty(line.node),
        });
      } else {
        visibleLines.push(line);
      }
    }

    // Follow `hiddenKeys` insertion order, matching the reference `[...hiddenNodes].map(...)`.
    const hiddenItems = [...hiddenKeys].flatMap((key) => {
      const item = hiddenByKey.get(key);
      return item === undefined ? [] : [item];
    });
    entry.lastHiddenCount = hiddenItems.length;
    return { visibleLines, hiddenItems };
  }

  private getOrCreateEntry(parentPathKey: string, initializedTemplates: boolean): ParentHiddenEntry {
    let entry = this.entries.get(parentPathKey);
    if (entry === undefined) {
      entry = { hiddenKeys: new Set(), initializedTemplates, directConditions: new Map(), lastHiddenCount: 0 };
      this.entries.set(parentPathKey, entry);
    }
    return entry;
  }

  getHiddenKeys(parentPathKey: string): ReadonlySet<string> {
    return this.entries.get(parentPathKey)?.hiddenKeys ?? EMPTY_SET;
  }

  showField(parentPathKey: string, fieldKey: string): boolean {
    const entry = this.entries.get(parentPathKey);
    return entry !== undefined && entry.hiddenKeys.delete(fieldKey);
  }

  hideField(parentPathKey: string, fieldKey: string): boolean {
    const entry = this.getOrCreateEntry(parentPathKey, true);
    if (entry.hiddenKeys.has(fieldKey)) {
      return false;
    }
    entry.hiddenKeys.add(fieldKey);
    return true;
  }

  /** Matches the reference `PanelUIState.setHideFieldState` (`HIDE_ALL`, `SHOW_ALL`, `SHOW_NON_EMPTY`, `RESET_STATE`). */
  setHideFieldState(
    replica: Workspace,
    parent: NodeAddress,
    parentPathKey: string,
    action: HideFieldAction,
    options: HiddenFieldScopeOptions = {},
  ): boolean {
    if (action === "reset") {
      return this.entries.delete(parentPathKey);
    }
    if (isHidingSuppressed(replica, parent, options)) {
      return false;
    }
    const entry = this.getOrCreateEntry(parentPathKey, false);
    if (action === "show-all") {
      entry.hiddenKeys.clear();
    }
    const isSupertag = replica.readNodeHeader(parent).isSupertag;
    const rows = replica.readOutline(parent).rows;
    const targets = new Map<string, OutlineRow>();
    let hasTemplateTuple = false;

    for (const row of rows) {
      if (row.kind !== "tuple" || row.definition === undefined) {
        continue;
      }
      if (row.template !== undefined) {
        hasTemplateTuple = true;
        if (action !== "show-all" && !replica.isOwnTemplateField(parent, row.node)) {
          targets.set(stableAddressKey(replica, row.definition), row);
        }
        continue;
      }
      if (!isSupertag && row.link === "original") {
        const rule = replica.readFieldConfig(row.definition).hideField;
        if (rule !== "never") {
          const tupleKey = stableAddressKey(replica, row.node);
          entry.directConditions.set(tupleKey, rule);
          if (action !== "show-all") {
            targets.set(tupleKey, row);
          }
        }
      }
    }

    entry.initializedTemplates = hasTemplateTuple || !isSupertag;

    if (action !== "show-all") {
      for (const [key, row] of targets) {
        if (action === "hide-all" || replica.isFieldValueEmpty(row.node)) {
          entry.hiddenKeys.add(key);
        } else {
          entry.hiddenKeys.delete(key);
        }
      }
    }
    return true;
  }

  /** Matches the reference `HK`: finds the nearest ancestor path (including `path` itself) with active hidden fields. */
  findNearestHiddenSection(path: NodePath): string | undefined {
    for (let len = path.length; len > 0; len--) {
      const candidate = pathKeyOf(path.slice(0, len));
      const entry = this.entries.get(candidate);
      if (entry !== undefined && entry.lastHiddenCount > 0) {
        return candidate;
      }
    }
    return undefined;
  }

  isSectionExpanded(parentPathKey: string): boolean {
    return this.expandedSections.has(parentPathKey);
  }

  setSectionExpanded(parentPathKey: string, open: boolean): boolean {
    if (this.expandedSections.has(parentPathKey) === open) {
      return false;
    }
    if (open) {
      this.expandedSections.add(parentPathKey);
    } else {
      this.expandedSections.delete(parentPathKey);
    }
    return true;
  }

  toggleSectionExpanded(parentPathKey: string): boolean {
    const next = !this.expandedSections.has(parentPathKey);
    return this.setSectionExpanded(parentPathKey, next);
  }
}

function fieldKeyWithinParent(
  replica: Workspace,
  parent: NodeAddress,
  isSupertag: boolean,
  line: OutlineRow,
): string | undefined {
  if (line.kind !== "tuple" || line.definition === undefined) {
    return undefined;
  }
  if (line.template !== undefined) {
    return replica.isOwnTemplateField(parent, line.node) ? undefined : stableAddressKey(replica, line.definition);
  }
  return !isSupertag && line.link === "original" ? stableAddressKey(replica, line.node) : undefined;
}
