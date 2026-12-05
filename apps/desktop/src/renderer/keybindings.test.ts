// Purpose: Guards platform-aware keybinding matching, user override resolution, and display formatting.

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

test("matches platform-specific global navigation and search commands", () => {
  strictEqual(matchCommand(keyEvent({ key: "k", ctrlKey: true }), "global", { platform: "other" }), "nav.search");
  strictEqual(matchCommand(keyEvent({ key: "k", metaKey: true }), "global", { platform: "mac" }), "nav.search");
  strictEqual(matchCommand(keyEvent({ key: "ArrowLeft", altKey: true }), "global", { platform: "other" }), "nav.back");
  strictEqual(
    matchCommand(keyEvent({ key: "ArrowRight", altKey: true }), "global", { platform: "other" }),
    "nav.forward",
  );
  strictEqual(matchCommand(keyEvent({ key: "[", metaKey: true }), "global", { platform: "mac" }), "nav.back");
  strictEqual(matchCommand(keyEvent({ key: "]", metaKey: true }), "global", { platform: "mac" }), "nav.forward");
});

test("matches outline editing and inline formatting commands without cross-modifier leaks", () => {
  strictEqual(
    matchCommand(keyEvent({ key: "Backspace", ctrlKey: true, shiftKey: true }), "outline", { platform: "other" }),
    "outline.deleteNode",
  );
  strictEqual(
    matchCommand(keyEvent({ key: "ArrowUp", altKey: true, shiftKey: true }), "outline", { platform: "other" }),
    "outline.moveRowUp",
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
  strictEqual(formatShortcut("nav.search", "other"), "Ctrl K");
  strictEqual(formatShortcut("nav.search", "mac"), "⌘K");
  strictEqual(formatShortcut("nav.back", "other"), "Alt ←");
  strictEqual(formatShortcut("nav.back", "mac"), "⌘[");

  const overrides = { "nav.search": [{ key: "p", mod: true }] } as const;
  strictEqual(
    matchCommand(keyEvent({ key: "k", ctrlKey: true }), "global", { platform: "other", overrides }),
    undefined,
  );
  strictEqual(
    matchCommand(keyEvent({ key: "p", ctrlKey: true }), "global", { platform: "other", overrides }),
    "nav.search",
  );
  strictEqual(formatShortcut("nav.search", "other", overrides), "Ctrl P");
  strictEqual(formatShortcut("nav.search", "mac", overrides), "⌘P");
});
