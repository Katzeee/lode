// Purpose: Guards platform-aware keybinding matching, reference-aligned Command Line/Search bindings, overrides, and display formatting.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { formatShortcut, matchCommand, type KeyboardEventLike } from "./keybindings.ts";

function keyEvent(overrides: Partial<KeyboardEventLike> & { key: string }): KeyboardEventLike {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

test("matches platform-specific Command Line, global search, and navigation commands", () => {
  strictEqual(matchCommand(keyEvent({ key: "k", ctrlKey: true }), "global", { platform: "other" }), "command.openLine");
  strictEqual(matchCommand(keyEvent({ key: "k", metaKey: true }), "global", { platform: "mac" }), "command.openLine");
  strictEqual(
    matchCommand(keyEvent({ key: "p", metaKey: true, shiftKey: true }), "global", { platform: "mac" }),
    "command.openLine",
  );
  strictEqual(matchCommand(keyEvent({ key: "s", ctrlKey: true }), "global", { platform: "other" }), "nav.search");
  strictEqual(matchCommand(keyEvent({ key: "s", metaKey: true }), "global", { platform: "mac" }), "nav.search");
  strictEqual(matchCommand(keyEvent({ key: "ArrowLeft", altKey: true }), "global", { platform: "other" }), "nav.back");
  strictEqual(
    matchCommand(keyEvent({ key: "ArrowRight", altKey: true }), "global", { platform: "other" }),
    "nav.forward",
  );
  strictEqual(matchCommand(keyEvent({ key: "[", metaKey: true }), "global", { platform: "mac" }), "nav.back");
  strictEqual(matchCommand(keyEvent({ key: "]", metaKey: true }), "global", { platform: "mac" }), "nav.forward");
});

test("matches outline editing, selection, and inline formatting commands without cross-modifier leaks", () => {
  strictEqual(
    matchCommand(keyEvent({ key: "Backspace", ctrlKey: true, shiftKey: true }), "outline", { platform: "other" }),
    "outline.deleteNode",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "ArrowUp", altKey: true, shiftKey: true }), "outline", { platform: "other" }),
    "outline.moveRowUp",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "ArrowDown", shiftKey: true }), "outline", { platform: "other" }),
    "outline.selectDown",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "a", ctrlKey: true }), "outline", { platform: "other" }),
    "outline.selectAll",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "`", code: "Backquote", ctrlKey: true }), "format", { platform: "other" }),
    "format.code",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "b", ctrlKey: true, shiftKey: true }), "format", { platform: "other" }),
    undefined,
  );
});

test("applies per-command overrides and formats platform shortcut hints", () => {
  strictEqual(formatShortcut("command.openLine", "other"), "Ctrl K");
  strictEqual(formatShortcut("command.openLine", "mac"), "⌘K");
  strictEqual(formatShortcut("nav.search", "other"), "Ctrl S");
  strictEqual(formatShortcut("nav.search", "mac"), "⌘S");
  strictEqual(formatShortcut("nav.back", "other"), "Alt ←");
  strictEqual(formatShortcut("nav.back", "mac"), "⌘[");

  const overrides = { "nav.search": [{ key: "p", mod: true }] } as const;
  strictEqual(
    matchCommand(keyEvent({ key: "s", ctrlKey: true }), "global", { platform: "other", overrides }),
    undefined,
  );
  strictEqual(
    matchCommand(keyEvent({ key: "p", ctrlKey: true }), "global", { platform: "other", overrides }),
    "nav.search",
  );
  strictEqual(formatShortcut("nav.search", "other", overrides), "Ctrl P");
  strictEqual(formatShortcut("nav.search", "mac", overrides), "⌘P");
});
