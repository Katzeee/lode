// Purpose: Declares the unified conditional desktop keymap (global, format, outline, pane site, and sidebar actions) and shortcut formatting over @cairn/input ConditionalKeymap.

import {
  ConditionalKeymap,
  formatKeyChord,
  formatKeySequence,
  matchesKeyChord,
  parseKeySequence,
  type ConditionalKeyBinding,
  type KeyChord,
  type KeyContext,
  type KeyEventLike,
  type KeyPlatform,
} from "@cairn/input";

export type { KeyChord };
export type KeybindingPlatform = KeyPlatform;

export type CommandId =
  | "command.openLine"
  | "nav.search"
  | "nav.today"
  | "nav.back"
  | "nav.forward"
  | "nav.focusSidebar"
  | "nav.focusMain"
  | "nav.focusNextRegion"
  | "nav.zoomIn"
  | "nav.zoomOut"
  | "outline.enter"
  | "outline.cycleDone"
  | "outline.escape"
  | "outline.indent"
  | "outline.outdent"
  | "outline.backspaceStart"
  | "outline.deleteEnd"
  | "outline.deleteNode"
  | "outline.moveUp"
  | "outline.moveDown"
  | "outline.moveLeft"
  | "outline.moveRight"
  | "outline.moveRowUp"
  | "outline.moveRowDown"
  | "outline.selectUp"
  | "outline.selectDown"
  | "outline.selectAll"
  | "outline.expand"
  | "outline.collapse"
  | "outline.undo"
  | "outline.redo"
  | "tag.add"
  | "format.bold"
  | "format.italic"
  | "format.underline"
  | "format.strike"
  | "format.code"
  | "format.highlight";

export type SurfaceActionId =
  | "site.activate"
  | "site.enterInsert"
  | "site.remove"
  | "pane.moveUp"
  | "pane.moveDown"
  | "pane.moveLeft"
  | "pane.moveRight"
  | "pane.tabNext"
  | "pane.tabPrev"
  | "sidebar.moveUp"
  | "sidebar.moveDown"
  | "sidebar.moveFirst"
  | "sidebar.moveLast"
  | "sidebar.expand"
  | "sidebar.collapse"
  | "sidebar.focusMain"
  | "sidebar.activate"
  | "sidebar.deleteNode"
  | "input.passthrough"
  | "input.noop";

export type DesktopActionId = CommandId | SurfaceActionId;
export type KeyboardEventLike = KeyEventLike;

export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
export const currentPlatform: KeybindingPlatform = isMac ? "mac" : "other";

const bind = (
  key: string,
  action: DesktopActionId,
  when?: string,
  platform?: KeyPlatform,
): ConditionalKeyBinding<DesktopActionId> => ({
  sequence: parseKeySequence(key),
  action,
  ...(when !== undefined ? { when } : {}),
  ...(platform !== undefined ? { platform } : {}),
  source: "builtin",
});

const TEXT = "focusTarget == text && !overlayOpen";
const TEXT_OR_SELECTED =
  "((focusTarget == text) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen";
const NON_TEXT_SITE = "focusRegion == main && paneSite && !overlayOpen";
const SIDEBAR_ITEM = "focusRegion == sidebar && focusTarget == sidebar-item && !overlayOpen";

/** Single declarative built-in desktop keymap table covering global, editor, site, and sidebar contexts. */
export const DEFAULT_KEYMAP_BINDINGS: readonly ConditionalKeyBinding<DesktopActionId>[] = [
  // Global shortcuts (depth 0/1; command.openLine and nav.search remain active inside dialogs).
  bind("mod-k", "command.openLine"),
  bind("mod-shift-p", "command.openLine"),
  bind("mod-s", "nav.search"),
  bind("ctrl-shift-d", "nav.today", "!overlayOpen"),
  bind("mod-[", "nav.back", "!overlayOpen", "mac"),
  bind("mod-,", "nav.back", "!overlayOpen", "mac"),
  bind("alt-left", "nav.back", "!overlayOpen", "other"),
  bind("mod-,", "nav.back", "!overlayOpen", "other"),
  bind("mod-]", "nav.forward", "!overlayOpen", "mac"),
  bind("alt-right", "nav.forward", "!overlayOpen", "other"),
  bind("mod-shift-e", "nav.focusSidebar", "!overlayOpen"),
  bind("mod-shift-m", "nav.focusMain", "!overlayOpen"),
  bind("f6", "nav.focusNextRegion", "!overlayOpen"),

  // Inline formatting (text target, depth 3).
  bind("mod-b", "format.bold", TEXT),
  bind("mod-i", "format.italic", TEXT),
  bind("mod-u", "format.underline", TEXT),
  bind("mod-shift-x", "format.strike", TEXT),
  bind("mod-e", "format.code", TEXT),
  bind("mod-backquote", "format.code", TEXT),
  bind("ctrl-h", "format.highlight", TEXT),

  // Text-target zoom overrides global back/forward via deeper context (depth 3 > depth 1).
  bind("mod-.", "nav.zoomIn", TEXT, "mac"),
  bind("alt-right", "nav.zoomIn", TEXT, "other"),
  bind("mod-.", "nav.zoomIn", TEXT, "other"),
  bind("mod-,", "nav.zoomOut", TEXT, "mac"),
  bind("alt-left", "nav.zoomOut", TEXT, "other"),
  bind("mod-,", "nav.zoomOut", TEXT, "other"),

  // Outline text & selection shortcuts.
  bind("mod-enter", "outline.cycleDone", TEXT),
  bind("enter", "outline.enter", `${TEXT} && !vimNormalOrVisual`),
  bind("shift-enter", "outline.enter", `${TEXT} && !vimNormalOrVisual`),
  bind("shift-enter", "input.noop", `${TEXT} && vimNormalOrVisual`),
  bind("escape", "outline.escape", `${TEXT_OR_SELECTED} && !vimEnabled`),
  bind("tab", "outline.indent", TEXT_OR_SELECTED),
  bind("shift-tab", "outline.outdent", TEXT_OR_SELECTED),
  bind("mod-shift-backspace", "outline.deleteNode", TEXT_OR_SELECTED),
  bind(
    "backspace",
    "outline.backspaceStart",
    `((focusTarget == text && !vimNormalOrVisual && (hasSelection || (textSelectionEmpty && textAtStart))) || (focusRegion == main && focusTarget == none && hasSelection && !vimNormalOrVisual)) && !overlayOpen`,
  ),
  bind("backspace", "input.noop", `${TEXT} && vimNormalOrVisual`),
  bind(
    "delete",
    "outline.deleteEnd",
    `((focusTarget == text && !vimNormalOrVisual && (hasSelection || (textSelectionEmpty && textAtEnd))) || (focusRegion == main && focusTarget == none && hasSelection && !vimNormalOrVisual)) && !overlayOpen`,
  ),
  bind("delete", "input.noop", `${TEXT} && vimNormalOrVisual`),
  bind("mod-shift-up", "outline.moveRowUp", TEXT_OR_SELECTED),
  bind("alt-shift-up", "outline.moveRowUp", TEXT_OR_SELECTED),
  bind("mod-shift-down", "outline.moveRowDown", TEXT_OR_SELECTED),
  bind("alt-shift-down", "outline.moveRowDown", TEXT_OR_SELECTED),
  bind(
    "shift-up",
    "outline.selectUp",
    `((focusTarget == text && (hasSelection || textAtTop)) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen`,
  ),
  bind(
    "shift-down",
    "outline.selectDown",
    `((focusTarget == text && (hasSelection || textAtBottom)) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen`,
  ),
  bind(
    "mod-a",
    "outline.selectAll",
    `((focusTarget == text && (hasSelection || textEmpty || textAllSelected)) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen`,
  ),
  bind("mod-up", "outline.collapse", TEXT_OR_SELECTED),
  bind("mod-down", "outline.expand", TEXT_OR_SELECTED),
  bind(
    "up",
    "outline.moveUp",
    `((focusTarget == text && (hasSelection || textAtTop)) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen`,
  ),
  bind(
    "down",
    "outline.moveDown",
    `((focusTarget == text && (hasSelection || textAtBottom)) || (focusRegion == main && focusTarget == none && hasSelection)) && !overlayOpen`,
  ),
  bind("left", "outline.moveLeft", `${TEXT} && !hasSelection && textSelectionEmpty && textAtStart`),
  bind("right", "outline.moveRight", `${TEXT} && !hasSelection && textSelectionEmpty && textAtEnd`),
  bind("ctrl-shift-t", "tag.add", TEXT_OR_SELECTED),

  // Workspace history across main pane (text, aux site, or blurred) and sidebar.
  bind("mod-z", "outline.undo", "(focusRegion == main || focusRegion == sidebar) && !overlayOpen"),
  bind("mod-shift-z", "outline.redo", "(focusRegion == main || focusRegion == sidebar) && !overlayOpen"),
  bind("mod-y", "outline.redo", "(focusRegion == main || focusRegion == sidebar) && !overlayOpen"),

  // Non-text Pane auxiliary sites (checkboxes, tags, pickers, dates, drafts, field placeholders, reveal buttons).
  bind("enter", "site.activate", `${NON_TEXT_SITE} && vimEnabled && vimMode == normal`),
  bind("space", "input.passthrough", `${NON_TEXT_SITE} && focusTarget == checkbox && vimEnabled && vimMode == normal`),
  bind("i", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("a", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("I", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("A", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("o", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("O", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("enter", "site.enterInsert", `${NON_TEXT_SITE} && canEnterInsert && vimEnabled && vimMode == normal`),
  bind("x", "site.remove", `${NON_TEXT_SITE} && canRemove && vimEnabled && vimMode == normal`),
  bind("backspace", "site.remove", `${NON_TEXT_SITE} && canRemove && !vimEnabled`),
  bind("delete", "site.remove", `${NON_TEXT_SITE} && canRemove && !vimEnabled`),
  bind("up", "pane.moveUp", NON_TEXT_SITE),
  bind("down", "pane.moveDown", NON_TEXT_SITE),
  bind("left", "pane.moveLeft", NON_TEXT_SITE),
  bind("right", "pane.moveRight", NON_TEXT_SITE),
  bind("tab", "pane.tabNext", NON_TEXT_SITE),
  bind("shift-tab", "pane.tabPrev", NON_TEXT_SITE),

  // Sidebar tree navigation and commands.
  bind("down", "sidebar.moveDown", SIDEBAR_ITEM),
  bind("up", "sidebar.moveUp", SIDEBAR_ITEM),
  bind("home", "sidebar.moveFirst", SIDEBAR_ITEM),
  bind("end", "sidebar.moveLast", SIDEBAR_ITEM),
  bind("right", "sidebar.expand", SIDEBAR_ITEM),
  bind("left", "sidebar.collapse", SIDEBAR_ITEM),
  bind("escape", "sidebar.focusMain", `${SIDEBAR_ITEM} && !vimPending`),
  bind("enter", "sidebar.activate", SIDEBAR_ITEM),
  bind("mod-shift-backspace", "sidebar.deleteNode", SIDEBAR_ITEM),
];

export const DEFAULT_DESKTOP_KEYMAP = new ConditionalKeymap<DesktopActionId>(DEFAULT_KEYMAP_BINDINGS);

/** Complete set of valid desktop action IDs derived from the declarative default keymap. */
export const KNOWN_DESKTOP_ACTION_IDS: ReadonlySet<string> = new Set(
  DEFAULT_KEYMAP_BINDINGS.map((binding) => binding.action).filter(
    (action): action is DesktopActionId => action !== null,
  ),
);

export function isDesktopActionId(value: string): value is DesktopActionId {
  return KNOWN_DESKTOP_ACTION_IDS.has(value);
}

export function buildDesktopKeymap(
  userBindings: readonly ConditionalKeyBinding<DesktopActionId>[] = [],
): ConditionalKeymap<DesktopActionId> {
  return userBindings.length === 0
    ? DEFAULT_DESKTOP_KEYMAP
    : new ConditionalKeymap<DesktopActionId>([...DEFAULT_KEYMAP_BINDINGS, ...userBindings]);
}

export function matchesChord(
  event: KeyboardEventLike,
  chord: KeyChord,
  platform: KeybindingPlatform = currentPlatform,
): boolean {
  return matchesKeyChord(event, chord, platform);
}

export function formatChord(chord: KeyChord, platform: KeybindingPlatform = currentPlatform): string {
  return formatKeyChord(chord, platform);
}

let activeKeymapProvider: () => ConditionalKeymap<DesktopActionId> = () => DEFAULT_DESKTOP_KEYMAP;

/** Connects `formatShortcut` to the reactive user-keybindings keymap without circular imports. */
export function registerActiveKeymapProvider(provider: () => ConditionalKeymap<DesktopActionId>): void {
  activeKeymapProvider = provider;
}

export function formatShortcut(
  action: DesktopActionId,
  platform: KeybindingPlatform = currentPlatform,
  options?: Readonly<{ keymap?: ConditionalKeymap<DesktopActionId>; contextStack?: readonly KeyContext[] }>,
): string {
  const keymap = options?.keymap ?? activeKeymapProvider();
  const bindings = keymap.bindingsForAction(action, platform, options?.contextStack);
  // Prefer the first user binding if present, otherwise the first built-in binding (lowest registration order).
  const userBinding = bindings.find((b) => b.source === "user");
  const primary = userBinding ?? bindings.at(-1);
  return primary === undefined ? "" : formatKeySequence(primary.sequence, platform);
}
