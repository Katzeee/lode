// Purpose: Declares the strictly-typed command registry contract, target contexts, placements, and helper selectors.

import type { EffectiveNodeView, NodeAddress, NodeId, OutlineRow, Workspace } from "@lode/core";
import type { IconGlyph } from "@cairn/ui";
import type { Translator } from "../../i18n/types.ts";
import type { HideFieldAction } from "../hidden-fields-state.ts";
import type { CommandId } from "../keybindings.ts";
import type { LineRange } from "../line-editor-events.ts";
import { distinctRowNodes } from "../outline-selection.ts";
import type { AliasEditTarget } from "../reference-dialogs.tsx";
import type { ViewToolbarController } from "../view-toolbar-controller.ts";
import type { NodePath, TreeRow } from "../workspace-helpers.ts";
import type { WorkspaceSessions } from "../workspace-sessions.ts";
import type { PinFor } from "./pin.ts";

export type CommandGroup =
  "navigation" | "selection" | "outline" | "done" | "fields" | "tags" | "reference" | "view" | "danger" | "debug";

export type CommandPlacement =
  "command-line" | "row-menu" | "header-menu" | "sidebar-menu" | "table-row-menu" | "homepage-tab-menu";

export type RegistryCommandId =
  | "command.openLine"
  | "nav.openNode"
  | "nav.zoomIn"
  | "nav.zoomOut"
  | "nav.togglePin"
  | "nav.search"
  | "nav.today"
  | "nav.openSupertags"
  | "nav.openTrash"
  | "nav.back"
  | "nav.forward"
  | "nav.removeWorkspace"
  | "outline.toggleExpand"
  | "outline.expand"
  | "outline.collapse"
  | "outline.selectAll"
  | "outline.clearSelection"
  | "outline.escape"
  | "outline.indent"
  | "outline.outdent"
  | "outline.moveRowUp"
  | "outline.moveRowDown"
  | "outline.undo"
  | "outline.redo"
  | "outline.restoreFromTrash"
  | "outline.deleteNode"
  | "done.toggleShowCheckbox"
  | "done.toggleDone"
  | "outline.cycleDone"
  | "field.moveToOptional"
  | "field.promoteToTemplate"
  | "field.insertOptional"
  | "field.configure"
  | "field.toggleVertical"
  | "field.makeDiscoverable"
  | "field.convertToField"
  | "field.hide"
  | "field.showAll"
  | "field.hideAll"
  | "field.showNonEmpty"
  | "field.resetHideState"
  | "field.toggleHiddenSection"
  | "view.toggleCollapseHiddenFields"
  | "search.convertToSearch"
  | "search.convertToPlain"
  | "search.toggleQueryEditor"
  | "tag.add"
  | "tag.remove"
  | "tag.convertToSupertag"
  | "tag.publishToSchema"
  | "tag.createSupertag"
  | "tag.toggleConfigure"
  | "reference.copy"
  | "reference.paste"
  | "reference.promote"
  | "reference.setAlias"
  | "reference.removeAlias"
  | "reference.mentions"
  | "view.viewAs"
  | "view.toggleToolbar"
  | "view.filterBy"
  | "view.sortBy"
  | "view.columns"
  | "view.toggleColumn"
  | "view.clearFilters"
  | "view.clearSort"
  | "view.saveForEveryone"
  | "view.discardPersonal"
  | "homepage.openTabNode"
  | "homepage.moveTabLeft"
  | "homepage.moveTabRight"
  | "homepage.removeTab"
  | "debug.inspectNode"
  | "debug.inspectField"
  | "debug.copyNodeId";

export type CommandHomepageView = Readonly<{
  supertag: NodeAddress;
  activeTab: NodeAddress;
  tabIndex: number;
  tabCount: number;
  onTabRemoved: () => void;
}>;

export type CommandViewContext = Readonly<{
  address: NodeAddress;
  /** Path-scoped key for ephemeral ViewToolbarController state (distinct across occurrences of one node). */
  viewKey: string;
  view: EffectiveNodeView;
  candidateFields: readonly NodeId[];
  homepage?: CommandHomepageView;
  configureOpen?: boolean;
  onToggleConfigure?: () => void;
  onExpandHost?: () => void;
}>;

export type HiddenFieldCommands = Readonly<{
  hideField: (parentPathKey: string, fieldKey: string) => void;
  setHideFieldState: (parent: NodeAddress, parentPathKey: string, action: HideFieldAction) => void;
  findNearestHiddenSection: (path: NodePath) => string | undefined;
  isHiddenSectionExpanded: (parentPathKey: string) => boolean;
  toggleHiddenSectionExpanded: (parentPathKey: string) => void;
}>;

export type OutlineRowsTarget = Readonly<{
  kind: "outline-rows";
  root: NodeAddress;
  rootPath?: NodePath;
  focusedRow?: TreeRow;
  caretRange?: LineRange;
  /** All explicitly selected rows in visible order (used by node-level commands like Done and Tag). */
  selectedRows: readonly TreeRow[];
  /** Ancestor-pruned top-level selected rows (used by structural tree commands like Indent/Outdent/Move/Delete). */
  selectedTopLevelRows?: readonly TreeRow[];
  isTrashRoot: boolean;
  inTableCell?: boolean;
  hiddenFields?: HiddenFieldCommands;
  onToggleExpand?: (pathKey: string, open: boolean) => void;
  onToggleQueryEditor?: (pathKey: string) => void;
  onOpenQueryEditor?: (pathKey: string) => void;
  onRestoreFromTrash?: (node: NodeAddress) => void;
  onDeleteRows?: (rows: readonly TreeRow[]) => void;
  onIndentRows?: (rows: readonly TreeRow[], range?: LineRange) => void;
  onOutdentRows?: (rows: readonly TreeRow[], range?: LineRange) => void;
  onMoveRows?: (rows: readonly TreeRow[], direction: "up" | "down", range?: LineRange) => void;
  onRestoreCaret?: (node: NodeAddress, range: LineRange, pathKey?: string) => void;
  onSelectSingle?: (pathKey: string) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onPasteAtRow?: (row: TreeRow) => void;
  onZoomOut?: () => void;
}>;

export type PageHeaderTarget = Readonly<{
  kind: "page-header";
  node: NodeAddress;
  nodePath?: NodePath;
  title: string;
  offersChildInput: boolean;
  isSchemaRoot: boolean;
  hiddenFields?: HiddenFieldCommands;
  onToggleQueryEditor?: () => void;
  onPasteInRoot?: () => void;
}>;

export type TableRowTarget = Readonly<{
  kind: "table-row";
  root: NodeAddress;
  node: NodeAddress;
  canDelete?: boolean;
  onDelete?: () => void;
}>;

export type SidebarNodeTarget = Readonly<{
  kind: "sidebar-node";
  node: NodeAddress;
  label: string;
  row?: OutlineRow;
  onSelect: () => void;
  onRemoveWorkspace?: () => void;
}>;

export type CommandTarget =
  OutlineRowsTarget | PageHeaderTarget | TableRowTarget | SidebarNodeTarget | Readonly<{ kind: "global" }>;

export type CommandUiActions = Readonly<{
  openNode: (node: NodeAddress) => void;
  openConfigure: (node: NodeAddress) => void;
  openDebugInspector: (node: NodeAddress) => void;
  openToday: () => void;
  openSearch: () => void;
  openCommandLine: (explicitTarget?: CommandTarget, explicitView?: CommandViewContext) => void;
  goBack: () => void;
  goForward: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  openAddTag: (hosts: readonly NodeAddress[]) => void;
  openAlias: (target: AliasEditTarget) => void;
  openCreateSupertag: () => void;
  copyReference: (node: NodeAddress, label: string) => void;
  history: (action: "undo" | "redo") => void;
}>;

export type CommandContext = Readonly<{
  sessions?: WorkspaceSessions;
  replica: Workspace;
  closing: boolean;
  target: CommandTarget;
  view?: CommandViewContext;
  pinFor: PinFor;
  toolbar: ViewToolbarController;
  ui: CommandUiActions;
  t: Translator;
}>;

export type CommandSubItem = Readonly<{
  id: string;
  label: string;
  keywords?: readonly string[];
  icon?: IconGlyph;
  checked?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  run: () => void;
}>;

export type CommandDefinition = Readonly<{
  id: RegistryCommandId;
  group: CommandGroup;
  placements: readonly CommandPlacement[];
  shortcutId?: CommandId;
  label: (ctx: CommandContext) => string;
  keywords?: (ctx: CommandContext) => readonly string[];
  icon?: IconGlyph;
  iconFor?: (ctx: CommandContext) => IconGlyph;
  destructive?: boolean | ((ctx: CommandContext) => boolean);
  when: (ctx: CommandContext) => boolean;
  disabled?: (ctx: CommandContext) => boolean;
  run?: (ctx: CommandContext) => void;
  /** Dynamic sub-items: rendered as submenu in menus, and expanded into flat searchable commands in Command Line. */
  subcommands?: (ctx: CommandContext) => readonly CommandSubItem[];
  /** Dynamic flat items expanded directly in both menus and Command Line (e.g. inline mentions on the row). */
  expandItems?: (ctx: CommandContext) => readonly CommandSubItem[];
}>;

/** All explicitly selected outline rows (or `[focusedRow]`), used by node-property commands like Done and Tag. */
export function targetOutlineRows(ctx: CommandContext): readonly TreeRow[] {
  if (ctx.target.kind !== "outline-rows") {
    return [];
  }
  if (ctx.target.selectedRows.length > 0) {
    return ctx.target.selectedRows;
  }
  return ctx.target.focusedRow === undefined ? [] : [ctx.target.focusedRow];
}

/** Ancestor-pruned top-level outline rows (or `[focusedRow]`), used by structural tree commands. */
export function targetTopLevelOutlineRows(ctx: CommandContext): readonly TreeRow[] {
  if (ctx.target.kind !== "outline-rows") {
    return [];
  }
  const top = ctx.target.selectedTopLevelRows ?? ctx.target.selectedRows;
  if (top.length > 0) {
    return top;
  }
  return ctx.target.focusedRow === undefined ? [] : [ctx.target.focusedRow];
}

/** Primary single row when not operating on a multi-node selection. */
export function singleOutlineRow(ctx: CommandContext): TreeRow | undefined {
  const rows = targetOutlineRows(ctx);
  return rows.length === 1 ? rows[0] : undefined;
}

/** Distinct node addresses targeted by node-level commands across outline, header, table, or sidebar. */
export function targetNodeAddresses(ctx: CommandContext): readonly NodeAddress[] {
  switch (ctx.target.kind) {
    case "outline-rows":
      return distinctRowNodes(targetOutlineRows(ctx));
    case "page-header":
      return [ctx.target.node];
    case "table-row":
      return [ctx.target.node];
    case "sidebar-node":
      return [ctx.target.node];
    case "global":
      return [];
  }
}

/** Single focused/active node address (undefined when multi-selected or global). */
export function singleTargetNode(ctx: CommandContext): NodeAddress | undefined {
  const nodes = targetNodeAddresses(ctx);
  return nodes.length === 1 ? nodes[0] : undefined;
}
