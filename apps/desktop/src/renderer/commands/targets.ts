// Purpose: Provides single-source capability target builders for page headers and sidebar navigation nodes.

import type { NodeAddress, OutlineRow } from "@lode/core/client";
import type { EditorWorkspace } from "../editor-workspace.ts";
import { pathKeyOf, type NodePath } from "../workspace-helpers.ts";
import type { CommandTarget, HiddenFieldCommands } from "./types.ts";

export type PageHeaderTargetOptions = Readonly<{
  node: NodeAddress;
  title: string;
  nodePath?: NodePath;
  offersChildInput?: boolean;
  hiddenFields?: HiddenFieldCommands;
  onToggleQueryEditor?: () => void;
  onPasteInRoot?: () => void;
}>;

/** Builds a capability-bearing CommandTarget for a page, tab, configure, or column header. */
export function buildPageHeaderTarget(options: PageHeaderTargetOptions): CommandTarget {
  const { node, title, nodePath, offersChildInput = false, hiddenFields, onToggleQueryEditor, onPasteInRoot } = options;
  return {
    describe: { kind: "page", label: title },
    nodes: { addresses: [node], label: title, editable: true },
    pasteable: offersChildInput && onPasteInRoot !== undefined ? { paste: onPasteInRoot } : undefined,
    queryEditor: onToggleQueryEditor === undefined ? undefined : { toggle: onToggleQueryEditor },
    hiddenFields:
      nodePath !== undefined && hiddenFields !== undefined
        ? { host: node, hostPathKey: pathKeyOf(nodePath), sectionPath: nodePath, commands: hiddenFields }
        : undefined,
  };
}

export type SidebarNodeTargetOptions = Readonly<{
  replica: EditorWorkspace;
  node: NodeAddress;
  label: string;
  row?: OutlineRow;
  hasChildren?: boolean;
  expanded?: boolean;
  onSetExpanded?: (open: boolean) => void;
  onSelect: () => void;
  onRemoveWorkspace?: () => void;
}>;

/** Builds a capability-bearing CommandTarget for a sidebar navigation tree node. */
export function buildSidebarNodeTarget(options: SidebarNodeTargetOptions): CommandTarget {
  const {
    replica,
    node,
    label,
    row,
    hasChildren = false,
    expanded = false,
    onSetExpanded,
    onSelect,
    onRemoveWorkspace,
  } = options;
  return {
    describe: { kind: "single", label },
    nodes: { addresses: [node], label, editable: false },
    openable: { open: onSelect, isReference: row?.link === "reference" },
    deletable:
      row?.canDelete === true
        ? {
            count: 1,
            isReference: row.link === "reference",
            delete: () => void replica.dispatch({ kind: "deleteOccurrence", line: row }),
          }
        : undefined,
    expandable:
      onSetExpanded !== undefined && (hasChildren || expanded)
        ? { canExpand: hasChildren, expanded, setExpanded: onSetExpanded }
        : undefined,
    workspaceRemovable: onRemoveWorkspace === undefined ? undefined : { removeWorkspace: onRemoveWorkspace },
  };
}
