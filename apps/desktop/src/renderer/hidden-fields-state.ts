// Purpose: Manages reference-aligned per-pane hidden-field visibility sets purely over daemon-delivered field-hide metadata with zero CRDT reads.

import type { FieldHideRule, OutlineRow } from "@lode/core/client";
import type { EditorOutlineTreeRow, EditorParentHideMeta } from "@lode/daemon/editor-contract";
import type { HideFieldAction } from "./hidden-fields-rules.ts";
import { extendPath, pathKeyOf, type NodePath } from "./workspace-helpers.ts";

export {
  canHideFieldRow,
  canRunHideFieldStateAction,
  hiddenFieldKeyForMeta,
  type HiddenFieldScopeOptions,
  type HideFieldAction,
} from "./hidden-fields-rules.ts";

export type HiddenFieldItem = Readonly<{
  /** Key in the parent path's hidden set (`definitionKey` for template fields, `tupleKey` for direct fields). */
  fieldKey: string;
  line: OutlineRow;
  path: NodePath;
  pathKey: string;
  /** Whether the hidden tuple currently stores at least one non-empty value (drives `+` vs `⊕` button icon). */
  hasValue: boolean;
}>;

type ParentHiddenEntry = {
  hiddenKeys: Set<string>;
  initializedTemplates: boolean;
  directConditions: Map<string, FieldHideRule>;
  lastHiddenCount: number;
  lastMeta?: EditorParentHideMeta;
};

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * Pane-scoped hidden-field visibility state mirroring the reference `PanelUIState.hiddenNodes` and
 * `directFieldConditions`: initializes once per parent path so editing a field never hides it mid-keystroke.
 */
export class HiddenFieldsController {
  private readonly entries = new Map<string, ParentHiddenEntry>();
  private readonly expandedSections = new Set<string>();
  private readonly metaByParentPath = new Map<string, EditorParentHideMeta>();

  getParentMeta(parentPathKey: string): EditorParentHideMeta | undefined {
    return this.metaByParentPath.get(parentPathKey);
  }

  /**
   * Resolves the currently hidden field keys for `parentPath` using daemon-supplied `hideMeta` and
   * returns the partitioned visible rows plus ordered `HiddenFieldItem`s.
   */
  partitionRows(
    parentPath: NodePath,
    rows: readonly EditorOutlineTreeRow[],
    hideMeta: EditorParentHideMeta,
  ): Readonly<{ visibleRows: readonly EditorOutlineTreeRow[]; hiddenItems: readonly HiddenFieldItem[] }> {
    const parentPathKey = pathKeyOf(parentPath);
    this.metaByParentPath.set(parentPathKey, hideMeta);
    if (hideMeta.suppressed) {
      this.entries.delete(parentPathKey);
      return { visibleRows: rows, hiddenItems: [] };
    }

    const templateTuples: { key: string; defaultHide: boolean }[] = [];
    const directTuples = new Map<string, { rule: FieldHideRule; defaultHide: boolean }>();

    for (const row of rows) {
      const meta = hideMeta.byRowKey[row.key];
      if (meta === undefined || meta.isOwnTemplate) {
        continue;
      }
      if (meta.isTemplate) {
        templateTuples.push({ key: meta.fieldKey, defaultHide: meta.defaultHide });
      } else {
        directTuples.set(meta.fieldKey, { rule: meta.hideRule, defaultHide: meta.defaultHide });
      }
    }

    if (templateTuples.length === 0 && directTuples.size === 0) {
      const existing = this.entries.get(parentPathKey);
      if (existing !== undefined) {
        pruneDetachedDirectFields(hideMeta, existing, directTuples);
        existing.lastHiddenCount = 0;
        existing.lastMeta = hideMeta;
      }
      return { visibleRows: rows, hiddenItems: [] };
    }

    const entry = this.getOrCreateEntry(parentPathKey, false);
    entry.lastMeta = hideMeta;

    if (!entry.initializedTemplates && templateTuples.length > 0) {
      for (const { key, defaultHide } of templateTuples) {
        if (defaultHide) {
          entry.hiddenKeys.add(key);
        }
      }
      entry.initializedTemplates = true;
    }

    pruneDetachedDirectFields(hideMeta, entry, directTuples);
    for (const [key, { rule, defaultHide }] of directTuples) {
      const prevRule = entry.directConditions.get(key);
      if (prevRule === rule || (prevRule === undefined && rule === "never")) {
        continue;
      }
      entry.directConditions.set(key, rule);
      if (defaultHide) {
        entry.hiddenKeys.add(key);
      } else {
        entry.hiddenKeys.delete(key);
      }
    }

    const hiddenKeys = entry.hiddenKeys;
    if (hiddenKeys.size === 0) {
      entry.lastHiddenCount = 0;
      return { visibleRows: rows, hiddenItems: [] };
    }

    const hiddenByKey = new Map<string, HiddenFieldItem>();
    const visibleRows: EditorOutlineTreeRow[] = [];
    for (const row of rows) {
      const meta = hideMeta.byRowKey[row.key];
      const fieldKey = meta !== undefined && !meta.isOwnTemplate ? meta.fieldKey : undefined;
      if (fieldKey !== undefined && hiddenKeys.has(fieldKey) && !hiddenByKey.has(fieldKey)) {
        const path = extendPath(parentPath, row.key);
        hiddenByKey.set(fieldKey, {
          fieldKey,
          line: row.line,
          path,
          pathKey: pathKeyOf(path),
          hasValue: !meta!.isEmpty,
        });
      } else {
        visibleRows.push(row);
      }
    }
    const hiddenItems = [...hiddenKeys].flatMap((key) => {
      const item = hiddenByKey.get(key);
      return item === undefined ? [] : [item];
    });
    entry.lastHiddenCount = hiddenItems.length;
    return { visibleRows, hiddenItems };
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
  setHideFieldState(parentPathKey: string, action: HideFieldAction): boolean {
    if (action === "reset") {
      return this.entries.delete(parentPathKey);
    }
    const hideMeta = this.metaByParentPath.get(parentPathKey);
    if (hideMeta === undefined || hideMeta.suppressed) {
      return false;
    }
    const entry = this.getOrCreateEntry(parentPathKey, false);
    if (action === "show-all") {
      entry.hiddenKeys.clear();
    }
    let hasTemplateTuple = false;
    const targets = new Map<string, boolean>();
    for (const meta of Object.values(hideMeta.byRowKey)) {
      if (meta.isTemplate) {
        hasTemplateTuple = true;
        if (action !== "show-all" && !meta.isOwnTemplate) {
          targets.set(meta.fieldKey, meta.isEmpty);
        }
        continue;
      }
      if (!hideMeta.isSupertag && meta.hideRule !== "never") {
        entry.directConditions.set(meta.fieldKey, meta.hideRule);
        if (action !== "show-all") {
          targets.set(meta.fieldKey, meta.isEmpty);
        }
      }
    }
    entry.initializedTemplates = hasTemplateTuple || !hideMeta.isSupertag;
    if (action !== "show-all") {
      for (const [key, isEmpty] of targets) {
        if (action === "hide-all" || isEmpty) {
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
    return this.setSectionExpanded(parentPathKey, !this.expandedSections.has(parentPathKey));
  }
}

function pruneDetachedDirectFields(
  hideMeta: EditorParentHideMeta,
  entry: ParentHiddenEntry,
  visibleDirectTuples: ReadonlyMap<string, unknown>,
): void {
  if (entry.directConditions.size === 0) {
    return;
  }
  if (hideMeta.isSupertag) {
    for (const key of entry.directConditions.keys()) {
      entry.hiddenKeys.delete(key);
    }
    entry.directConditions.clear();
    return;
  }
  const trackedKeys = [...entry.directConditions.keys()];
  if (trackedKeys.every((key) => visibleDirectTuples.has(key))) {
    return;
  }
  const ownedTupleKeys = new Set(hideMeta.ownedTupleKeys);
  for (const key of trackedKeys) {
    if (!ownedTupleKeys.has(key)) {
      entry.directConditions.delete(key);
      entry.hiddenKeys.delete(key);
    }
  }
}
