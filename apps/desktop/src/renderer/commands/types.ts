// Purpose: Declares the capability-driven CommandTarget contract, command registry types, placements, and node/row selectors.

import type { EffectiveNodeView, JournalGranularity, NodeAddress, NodeId, OccurrenceAddress } from "@lode/core/client";
import type { EditorCommandTargetMetaData, EditorParentHideMeta } from "@lode/protocol";
import type { IconGlyph } from "@cairn/ui";
import type { MessageKey, Translator } from "../../i18n/types.ts";
import type { EditorWorkspace } from "../editor-workspace.ts";
import type { HideFieldAction } from "../hidden-fields-state.ts";
import type { CommandId } from "../keybindings.ts";
import type { LineRange } from "../line-editor-events.ts";
import type { AliasEditTarget } from "../reference-dialogs.tsx";
import type { ViewToolbarController } from "../view-toolbar-controller.ts";
import type { NodePath, TreeRow } from "../workspace-helpers.ts";
import type { WorkspaceSessions } from "../workspace-sessions.ts";
import type { PinFor } from "./pin.ts";

export type CommandGroup =
  "navigation" | "selection" | "outline" | "done" | "fields" | "tags" | "reference" | "view" | "danger" | "debug";

export type CommandPlacement =
  "command-line" | "row-menu" | "header-menu" | "sidebar-menu" | "homepage-tab-menu" | "journal-menu";

export type RegistryCommandId =
  | "command.openLine"
  | "nav.openNode"
  | "nav.zoomIn"
  | "nav.zoomOut"
  | "nav.togglePin"
  | "nav.search"
  | "nav.today"
  | "nav.thisWeek"
  | "nav.thisMonth"
  | "nav.thisYear"
  | "nav.openSupertags"
  | "nav.openTrash"
  | "nav.openWorkspaceSettings"
  | "nav.openHomeSettings"
  | "nav.openAppPreferences"
  | "nav.back"
  | "nav.forward"
  | "nav.focusSidebar"
  | "nav.focusMain"
  | "nav.focusNextRegion"
  | "nav.removeWorkspace"
  | "move.toggleTarget"
  | "move.to"
  | "move.toAndLeaveReference"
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
  | "view.toggleVimMode"
  | "view.toggleVimCursorBlink"
  | "search.convertToSearch"
  | "search.convertToPlain"
  | "search.toggleQueryEditor"
  | "tag.add"
  | "tag.remove"
  | "tag.convertToSupertag"
  | "tag.publishToSchema"
  | "tag.createSupertag"
  | "tag.toggleConfigure"
  | "journal.createDefaultTag"
  | "journal.removeDefaultTag"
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
  usesPersonalViews?: boolean;
  homepage?: CommandHomepageView;
  configureOpen?: boolean;
  onToggleConfigure?: () => void;
  onExpandHost?: () => void;
}>;

export type HiddenFieldCommands = Readonly<{
  hideField: (parentPathKey: string, fieldKey: string) => void;
  setHideFieldState: (parent: NodeAddress, parentPathKey: string, action: HideFieldAction) => void;
  getParentMeta: (parentPathKey: string) => EditorParentHideMeta | undefined;
  findNearestHiddenSection: (path: NodePath) => string | undefined;
  isHiddenSectionExpanded: (parentPathKey: string) => boolean;
  toggleHiddenSectionExpanded: (parentPathKey: string) => void;
}>;

export type TargetDescription =
  Readonly<{ kind: "single" | "page"; label: string }> | Readonly<{ kind: "selected"; count: number }>;

export type TargetNodeDescriptor = Readonly<{
  /** Distinct node addresses targeted by node-level commands (Pin, Copy Ref, Debug, Tag, Done). */
  addresses: readonly NodeAddress[];
  /** Explicit label for reference copying when not backed by a single TreeRow. */
  label?: string;
  /** True on editable document surfaces (non-Trash outline/table rows and page headers); false on Sidebar/Trash. */
  editable?: boolean;
}>;

export type OpenableCapability = Readonly<{
  open: () => void;
  isReference?: boolean;
  zoomable?: boolean;
}>;

export type DeletableCapability = Readonly<{
  count: number;
  isReference?: boolean;
  delete: () => void;
}>;

export type SelectionCapability = Readonly<{
  selectedCount: number;
  selectAll: () => void;
  clearSelection: () => void;
  selectFocused?: () => void;
}>;

export type TreeEditCapability = Readonly<{
  canIndent: boolean;
  canOutdent: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  indent: () => void;
  outdent: () => void;
  moveUp: () => void;
  moveDown: () => void;
}>;

export type ExpandableCapability = Readonly<{
  canExpand: boolean;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
}>;

export type PasteableCapability = Readonly<{
  paste: () => void;
}>;

export type QueryEditorCapability = Readonly<{
  toggle: () => void;
}>;

export type TrashRestorableCapability = Readonly<{
  restore: () => void;
}>;

export type HiddenFieldsCapability = Readonly<{
  host: NodeAddress;
  hostPathKey: string;
  sectionPath: NodePath;
  commands: HiddenFieldCommands;
}>;

export type RowContextCapability = Readonly<{
  /** All explicitly selected rows (or `[focusedRow]`) for row-scoped commands. */
  rows: readonly TreeRow[];
  /** Top-level selected rows (ancestors only, excluding selected descendants) for structural moves/deletes. */
  topLevelRows?: readonly TreeRow[];
  singleRow?: TreeRow;
  root: NodeAddress;
  rootPath?: NodePath;
  isTrashRoot: boolean;
  inTableCell?: boolean;
  caretRange?: LineRange;
  restoreCaret: (node: NodeAddress, range: LineRange, pathKey?: string) => void;
  openQueryEditor?: (pathKey: string) => void;
  zoomOut?: () => void;
}>;

export type WorkspaceRemovableCapability = Readonly<{
  removeWorkspace: () => void;
}>;

/**
 * Capability-driven target carried by CommandContext. Every capability bundle declared on a target
 * guarantees its required action implementation, preventing view-name branching and silent no-ops.
 */
export type CommandTarget = Readonly<{
  describe?: TargetDescription;
  nodes?: TargetNodeDescriptor;
  openable?: OpenableCapability;
  deletable?: DeletableCapability;
  selection?: SelectionCapability;
  treeEdit?: TreeEditCapability;
  expandable?: ExpandableCapability;
  pasteable?: PasteableCapability;
  queryEditor?: QueryEditorCapability;
  trashRestorable?: TrashRestorableCapability;
  hiddenFields?: HiddenFieldsCapability;
  rowContext?: RowContextCapability;
  workspaceRemovable?: WorkspaceRemovableCapability;
}>;

export const GLOBAL_COMMAND_TARGET: CommandTarget = {};

export type CommandUiActions = Readonly<{
  openNode: (node: NodeAddress) => void;
  openConfigure: (node: NodeAddress) => void;
  openPreferences: () => void;
  openMoveTo: (lines: readonly OccurrenceAddress[], leaveReference: boolean) => void;
  openDebugInspector: (node: NodeAddress) => void;
  openJournalPeriod: (granularity?: JournalGranularity) => void;
  openSearch: () => void;
  openCommandLine: (explicitTarget?: CommandTarget, explicitView?: CommandViewContext) => void;
  goBack: () => void;
  goForward: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  focusSidebar: () => boolean;
  focusMain: () => boolean;
  focusNextRegion: () => boolean;
  openAddTag: (hosts: readonly NodeAddress[]) => void;
  openAlias: (target: AliasEditTarget) => void;
  openCreateSupertag: () => void;
  copyReference: (node: NodeAddress, label: string) => void;
  history: (action: "undo" | "redo") => void;
}>;

export type CommandContext = Readonly<{
  sessions?: WorkspaceSessions;
  replica: EditorWorkspace;
  closing: boolean;
  target: CommandTarget;
  view?: CommandViewContext;
  /** Daemon-evaluated metadata for the current command target (populated by menus and Command Line). */
  meta?: EditorCommandTargetMetaData;
  pinFor: PinFor;
  toolbar: ViewToolbarController;
  ui: CommandUiActions;
  t: Translator;
}>;

/** Declarative localized label bound to a semantic `MessageKey` so all loaded locales and synonyms index automatically. */
export type LabelSpec =
  | MessageKey
  | Readonly<{
      key: MessageKey;
      render: (t: Translator) => string;
    }>;

export type CommandSubItem = Readonly<{
  id: string;
  /** Stable action key for Command Line Frecency (defaults to `id` when static). */
  frecencyKey?: string;
  label: LabelSpec;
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
  label: (ctx: CommandContext) => LabelSpec;
  icon?: IconGlyph;
  iconFor?: (ctx: CommandContext) => IconGlyph;
  destructive?: boolean | ((ctx: CommandContext) => boolean);
  when: (ctx: CommandContext) => boolean;
  disabled?: (ctx: CommandContext) => boolean;
  run?: (ctx: CommandContext) => void;
  subcommands?: (ctx: CommandContext) => readonly CommandSubItem[];
  expandItems?: (ctx: CommandContext) => readonly CommandSubItem[];
}>;

/** All explicitly selected outline rows (or `[focusedRow]`) when operating on an outline/table row target. */
export function targetOutlineRows(ctx: CommandContext): readonly TreeRow[] {
  return ctx.target.rowContext?.rows ?? [];
}

/** Primary single row when not operating on a multi-node selection. */
export function singleOutlineRow(ctx: CommandContext): TreeRow | undefined {
  return ctx.target.rowContext?.singleRow;
}

/** Distinct node addresses targeted by node-level commands across any surface. */
export function targetNodeAddresses(ctx: CommandContext): readonly NodeAddress[] {
  return ctx.target.nodes?.addresses ?? [];
}

/** Single focused/active node address (undefined when multi-selected or global). */
export function singleTargetNode(ctx: CommandContext): NodeAddress | undefined {
  const nodes = targetNodeAddresses(ctx);
  return nodes.length === 1 ? nodes[0] : undefined;
}

export { buildCommandTargetMetaQuery } from "./target-meta.ts";
