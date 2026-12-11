// Purpose: Declares the desktop shortcut table, platform-aware matcher, override resolution, and display formatting.

export type KeybindingScope = "global" | "outline" | "format";
export type KeybindingPlatform = "mac" | "other";

export type KeyChord = Readonly<{
  key: string;
  code?: string;
  mod?: boolean;
  alt?: boolean;
  shift?: boolean;
  ctrl?: boolean;
  meta?: boolean;
}>;

export type CommandId =
  | "command.openLine"
  | "nav.search"
  | "nav.today"
  | "nav.back"
  | "nav.forward"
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

export type KeybindingDefinition = Readonly<{
  command: CommandId;
  scope: KeybindingScope;
  all?: readonly KeyChord[];
  mac?: readonly KeyChord[];
  other?: readonly KeyChord[];
}>;

export type KeybindingOverrides = Readonly<Partial<Record<CommandId, readonly KeyChord[]>>>;

export type KeyboardEventLike = Readonly<{
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}>;

export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
export const currentPlatform: KeybindingPlatform = isMac ? "mac" : "other";

export const DEFAULT_KEYBINDINGS: readonly KeybindingDefinition[] = [
  {
    command: "command.openLine",
    scope: "global",
    all: [
      { key: "k", mod: true },
      { key: "p", mod: true, shift: true },
    ],
  },
  { command: "nav.search", scope: "global", all: [{ key: "s", mod: true }] },
  { command: "nav.today", scope: "global", all: [{ key: "d", ctrl: true, shift: true }] },
  {
    command: "nav.back",
    scope: "global",
    mac: [
      { key: "[", mod: true },
      { key: ",", mod: true },
    ],
    other: [
      { key: "ArrowLeft", alt: true },
      { key: ",", mod: true },
    ],
  },
  {
    command: "nav.forward",
    scope: "global",
    mac: [{ key: "]", mod: true }],
    other: [{ key: "ArrowRight", alt: true }],
  },
  {
    command: "nav.zoomIn",
    scope: "outline",
    mac: [{ key: ".", mod: true }],
    other: [
      { key: "ArrowRight", alt: true },
      { key: ".", mod: true },
    ],
  },
  {
    command: "nav.zoomOut",
    scope: "outline",
    mac: [{ key: ",", mod: true }],
    other: [
      { key: "ArrowLeft", alt: true },
      { key: ",", mod: true },
    ],
  },
  { command: "outline.cycleDone", scope: "outline", all: [{ key: "Enter", mod: true }] },
  { command: "outline.enter", scope: "outline", all: [{ key: "Enter" }, { key: "Enter", shift: true }] },
  { command: "outline.escape", scope: "outline", all: [{ key: "Escape" }] },
  { command: "outline.indent", scope: "outline", all: [{ key: "Tab" }] },
  { command: "outline.outdent", scope: "outline", all: [{ key: "Tab", shift: true }] },
  { command: "outline.deleteNode", scope: "outline", all: [{ key: "Backspace", mod: true, shift: true }] },
  { command: "outline.backspaceStart", scope: "outline", all: [{ key: "Backspace" }] },
  { command: "outline.deleteEnd", scope: "outline", all: [{ key: "Delete" }] },
  {
    command: "outline.moveRowUp",
    scope: "outline",
    all: [
      { key: "ArrowUp", mod: true, shift: true },
      { key: "ArrowUp", alt: true, shift: true },
    ],
  },
  {
    command: "outline.moveRowDown",
    scope: "outline",
    all: [
      { key: "ArrowDown", mod: true, shift: true },
      { key: "ArrowDown", alt: true, shift: true },
    ],
  },
  { command: "outline.selectUp", scope: "outline", all: [{ key: "ArrowUp", shift: true }] },
  { command: "outline.selectDown", scope: "outline", all: [{ key: "ArrowDown", shift: true }] },
  { command: "outline.selectAll", scope: "outline", all: [{ key: "a", mod: true }] },
  { command: "outline.collapse", scope: "outline", all: [{ key: "ArrowUp", mod: true }] },
  { command: "outline.expand", scope: "outline", all: [{ key: "ArrowDown", mod: true }] },
  { command: "outline.moveUp", scope: "outline", all: [{ key: "ArrowUp" }] },
  { command: "outline.moveDown", scope: "outline", all: [{ key: "ArrowDown" }] },
  { command: "outline.undo", scope: "outline", all: [{ key: "z", mod: true }] },
  {
    command: "outline.redo",
    scope: "outline",
    all: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
  },
  { command: "tag.add", scope: "outline", all: [{ key: "t", ctrl: true, shift: true }] },
  { command: "format.bold", scope: "format", all: [{ key: "b", mod: true }] },
  { command: "format.italic", scope: "format", all: [{ key: "i", mod: true }] },
  { command: "format.underline", scope: "format", all: [{ key: "u", mod: true }] },
  { command: "format.strike", scope: "format", all: [{ key: "x", mod: true, shift: true }] },
  {
    command: "format.code",
    scope: "format",
    all: [
      { key: "e", mod: true },
      { key: "`", code: "Backquote", mod: true },
    ],
  },
  { command: "format.highlight", scope: "format", all: [{ key: "h", ctrl: true }] },
];

const BY_COMMAND: ReadonlyMap<CommandId, KeybindingDefinition> = new Map(
  DEFAULT_KEYBINDINGS.map((definition) => [definition.command, definition]),
);

export function resolveChords(
  command: CommandId,
  platform: KeybindingPlatform = currentPlatform,
  overrides?: KeybindingOverrides,
): readonly KeyChord[] {
  const custom = overrides?.[command];
  if (custom !== undefined) {
    return custom;
  }
  const definition = BY_COMMAND.get(command);
  return definition === undefined ? [] : (definition[platform] ?? definition.all ?? []);
}

export function matchesChord(
  event: KeyboardEventLike,
  chord: KeyChord,
  platform: KeybindingPlatform = currentPlatform,
): boolean {
  const expectedCtrl = chord.ctrl ?? (chord.mod === true && platform === "other");
  const expectedMeta = chord.meta ?? (chord.mod === true && platform === "mac");
  const expectedAlt = chord.alt ?? false;
  const expectedShift = chord.shift ?? false;
  if (
    event.ctrlKey !== expectedCtrl ||
    event.metaKey !== expectedMeta ||
    event.altKey !== expectedAlt ||
    event.shiftKey !== expectedShift
  ) {
    return false;
  }
  const keyMatches =
    event.key.length === 1 ? event.key.toLowerCase() === chord.key.toLowerCase() : event.key === chord.key;
  return keyMatches || (chord.code !== undefined && event.code === chord.code);
}

export function matchCommand(
  event: KeyboardEventLike,
  scope: KeybindingScope,
  options?: Readonly<{ platform?: KeybindingPlatform; overrides?: KeybindingOverrides }>,
): CommandId | undefined {
  const platform = options?.platform ?? currentPlatform;
  for (const definition of DEFAULT_KEYBINDINGS) {
    if (definition.scope !== scope) {
      continue;
    }
    const chords = resolveChords(definition.command, platform, options?.overrides);
    if (chords.some((chord) => matchesChord(event, chord, platform))) {
      return definition.command;
    }
  }
  return undefined;
}

const DISPLAY_KEY: Readonly<Record<string, string>> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Backspace: "⌫",
  Enter: "↵",
  Escape: "Esc",
};

export function formatChord(chord: KeyChord, platform: KeybindingPlatform = currentPlatform): string {
  const mac = platform === "mac";
  const parts: string[] = [];
  if (chord.ctrl || (chord.mod && !mac)) {
    parts.push(mac ? "⌃" : "Ctrl");
  }
  if (chord.alt) {
    parts.push(mac ? "⌥" : "Alt");
  }
  if (chord.shift) {
    parts.push(mac ? "⇧" : "Shift");
  }
  if (chord.meta || (chord.mod && mac)) {
    parts.push(mac ? "⌘" : "Win");
  }
  const key = DISPLAY_KEY[chord.key] ?? (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key);
  parts.push(key);
  return mac ? parts.join("") : parts.join(" ");
}

export function formatShortcut(
  command: CommandId,
  platform: KeybindingPlatform = currentPlatform,
  overrides?: KeybindingOverrides,
): string {
  const primary = resolveChords(command, platform, overrides)[0];
  return primary === undefined ? "" : formatChord(primary, platform);
}
