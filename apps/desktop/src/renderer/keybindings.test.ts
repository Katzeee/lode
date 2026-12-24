// Purpose: Guards conditional desktop keybindings, platform formatting, user overrides (`null` unbind + `<Leader>` sequences), and unified `dispatchDesktopKeyDown` precedence & safety.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  FocusScopeRegistry,
  KeymapDispatcher,
  type KeyContext,
  type KeyEventLike,
  type KeyPlatform,
} from "@cairn/input";
import {
  dispatchDesktopKeyDown,
  inspectDesktopKeyContext,
  type ActiveFocusTarget,
  type KeyDispatchScopeData,
} from "./desktop-key-dispatcher.ts";
import {
  buildDesktopKeymap,
  DEFAULT_DESKTOP_KEYMAP,
  formatShortcut,
  type DesktopActionId,
  type KeyboardEventLike,
} from "./keybindings.ts";
import {
  compileUserKeybindings,
  getActiveDesktopKeymap,
  resetUserKeybindings,
  setUserKeybindings,
  validateUserKeybinding,
} from "./user-keybindings.ts";
import { DesktopVimHost } from "./vim-host.ts";

function keyEvent(overrides: Partial<KeyboardEventLike> & { key: string }): KeyboardEventLike {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

function resolveAction(
  event: KeyEventLike,
  stack: readonly KeyContext[],
  platform: KeyPlatform,
  keymap = DEFAULT_DESKTOP_KEYMAP,
): DesktopActionId | "unbound" | "pending" | undefined {
  const res = keymap.resolve([event], stack, platform);
  if (res.status === "matched") {
    return res.action;
  }
  return res.status === "none" ? undefined : res.status;
}

const GLOBAL_STACK: readonly KeyContext[] = [{ workspace: true, overlayOpen: false }, {}, { focusTarget: "none" }];
const TEXT_STACK: readonly KeyContext[] = [
  { workspace: true, overlayOpen: false, vimEnabled: false, vimNormalOrVisual: false },
  { focusRegion: "main", hasSelection: false },
  {
    focusTarget: "text",
    textWritable: true,
    textSelectionEmpty: true,
    textAtStart: true,
    textAtEnd: true,
    textAtTop: true,
    textAtBottom: true,
    textEmpty: true,
    textAllSelected: true,
  },
];

test("matches platform-specific global, outline, and format commands by context depth without cross-modifier leaks", () => {
  strictEqual(resolveAction(keyEvent({ key: "k", ctrlKey: true }), GLOBAL_STACK, "other"), "command.openLine");
  strictEqual(resolveAction(keyEvent({ key: "k", metaKey: true }), GLOBAL_STACK, "mac"), "command.openLine");
  strictEqual(
    resolveAction(keyEvent({ key: "p", metaKey: true, shiftKey: true }), GLOBAL_STACK, "mac"),
    "command.openLine",
  );
  strictEqual(resolveAction(keyEvent({ key: "s", ctrlKey: true }), GLOBAL_STACK, "other"), "nav.search");
  strictEqual(resolveAction(keyEvent({ key: "s", metaKey: true }), GLOBAL_STACK, "mac"), "nav.search");
  strictEqual(resolveAction(keyEvent({ key: "ArrowLeft", altKey: true }), GLOBAL_STACK, "other"), "nav.back");
  strictEqual(resolveAction(keyEvent({ key: "ArrowRight", altKey: true }), GLOBAL_STACK, "other"), "nav.forward");
  strictEqual(resolveAction(keyEvent({ key: "[", metaKey: true }), GLOBAL_STACK, "mac"), "nav.back");
  strictEqual(resolveAction(keyEvent({ key: "]", metaKey: true }), GLOBAL_STACK, "mac"), "nav.forward");

  // Inside a focused text row (depth 3), Alt+Left/Right resolve to zoomOut/zoomIn instead of global back/forward (depth 1).
  strictEqual(resolveAction(keyEvent({ key: "ArrowLeft", altKey: true }), TEXT_STACK, "other"), "nav.zoomOut");
  strictEqual(resolveAction(keyEvent({ key: "ArrowRight", altKey: true }), TEXT_STACK, "other"), "nav.zoomIn");

  strictEqual(
    resolveAction(keyEvent({ key: "Backspace", ctrlKey: true, shiftKey: true }), TEXT_STACK, "other"),
    "outline.deleteNode",
  );
  strictEqual(
    resolveAction(keyEvent({ key: "ArrowUp", altKey: true, shiftKey: true }), TEXT_STACK, "other"),
    "outline.moveRowUp",
  );
  strictEqual(resolveAction(keyEvent({ key: "ArrowDown", shiftKey: true }), TEXT_STACK, "other"), "outline.selectDown");
  strictEqual(resolveAction(keyEvent({ key: "a", ctrlKey: true }), TEXT_STACK, "other"), "outline.selectAll");
  strictEqual(
    resolveAction(keyEvent({ key: "`", code: "Backquote", ctrlKey: true }), TEXT_STACK, "other"),
    "format.code",
  );
  strictEqual(resolveAction(keyEvent({ key: "b", ctrlKey: true, shiftKey: true }), TEXT_STACK, "other"), undefined);
});

test("supports user keybindings store, null unbinding, validation, and live shortcut formatting", () => {
  try {
    strictEqual(formatShortcut("command.openLine", "other"), "Ctrl K");
    strictEqual(formatShortcut("command.openLine", "mac"), "⌘K");
    strictEqual(formatShortcut("nav.search", "other"), "Ctrl S");
    strictEqual(formatShortcut("nav.search", "mac"), "⌘S");
    strictEqual(formatShortcut("nav.back", "other"), "Alt ←");
    strictEqual(formatShortcut("nav.back", "mac"), "⌘[");

    strictEqual(validateUserKeybinding({ key: "invalidmod-x", command: "nav.search" }).ok, false);
    strictEqual(
      validateUserKeybinding({ key: "space e", command: "nav.focusSidebar", when: "vimEnabled &&" }).ok,
      false,
    );

    const errors = setUserKeybindings([
      { key: "mod-s", command: null },
      { key: "mod-p", command: "nav.search" },
    ]);
    deepStrictEqual(errors, []);
    strictEqual(formatShortcut("nav.search", "other"), "Ctrl P");
    strictEqual(formatShortcut("nav.search", "mac"), "⌘P");

    const { bindings } = compileUserKeybindings([
      { key: "mod-s", command: null },
      { key: "mod-p", command: "nav.search" },
    ]);
    const customKeymap = buildDesktopKeymap(bindings);
    strictEqual(resolveAction(keyEvent({ key: "s", ctrlKey: true }), GLOBAL_STACK, "other", customKeymap), "unbound");
    strictEqual(
      resolveAction(keyEvent({ key: "p", ctrlKey: true }), GLOBAL_STACK, "other", customKeymap),
      "nav.search",
    );
  } finally {
    resetUserKeybindings();
  }
});

test("dispatchDesktopKeyDown unifies Checkbox Space passthrough/Enter activate, <Leader> sequences, Vim pending priority, and overlay isolation", () => {
  const { bindings } = compileUserKeybindings([
    { key: "space e", command: "nav.focusSidebar", when: "vimEnabled && vimMode == normal" },
    { key: "space f f", command: "nav.search", when: "vimEnabled && vimMode == normal" },
  ]);
  const dispatcher = new KeymapDispatcher(buildDesktopKeymap(bindings));
  const scopeRegistry = new FocusScopeRegistry<KeyDispatchScopeData>();
  const vimHost = new DesktopVimHost({ enabled: true, onFocusRegion: () => false });
  const executed: string[] = [];

  scopeRegistry.register({
    id: "pane:1",
    data: {
      getKeyContext: () => ({ focusRegion: "main", hasSelection: false, readOnly: false }),
      handleAction: (action) => {
        if (!action.startsWith("pane.")) {
          return false;
        }
        executed.push(`pane:${action}`);
        return true;
      },
    },
  });
  scopeRegistry.activate("pane:1");

  const checkboxTarget: ActiveFocusTarget = {
    id: "cb:1",
    getKeyContext: () => ({ paneSite: true, focusTarget: "checkbox", canEnterInsert: false, canRemove: false }),
    handleAction: (action) => {
      if (action === "site.activate") {
        executed.push("checkbox:activate");
        return true;
      }
      return false;
    },
  };

  let textContent = "hello";
  let caret = 0;
  const textTarget: ActiveFocusTarget = {
    id: "row:1",
    getKeyContext: () => ({ focusTarget: "text", textWritable: true }),
    getVimTextSurface: () => ({
      id: "row:1",
      writable: true,
      read: () => ({ text: textContent, anchor: caret, head: caret }),
      setSelection: (_a, h) => void (caret = h),
      replaceRange: (from, to, insertText, nextCaret) => {
        textContent = textContent.slice(0, from) + insertText + textContent.slice(to);
        caret = nextCaret;
        return true;
      },
    }),
    handleAction: (action) => {
      if (!action.startsWith("outline.") && !action.startsWith("format.")) {
        return false;
      }
      executed.push(`text:${action}`);
      return true;
    },
  };

  const run = (
    event: KeyEventLike,
    activeTarget: ActiveFocusTarget | undefined,
    overrides: Partial<{ overlayOpen: boolean; inNativeInput: boolean; inNativeControl: boolean; now: number }> = {},
  ) =>
    dispatchDesktopKeyDown(event, {
      dispatcher,
      platform: "other",
      vimHost,
      scopeRegistry,
      overlayOpen: overrides.overlayOpen ?? false,
      inNativeInput: overrides.inNativeInput ?? false,
      inNativeControl: overrides.inNativeControl ?? false,
      closing: false,
      hasActiveWorkspace: true,
      activeTarget,
      now: overrides.now,
      dispatchGlobalCommand: (action) => {
        executed.push(`global:${action}`);
        return true;
      },
    });

  // 1. Standalone Checkbox in Vim Normal: Enter activates via keymap, Space passes through natively to Base UI (never swallowed by leader or Vim).
  strictEqual(run(keyEvent({ key: "Enter" }), checkboxTarget), "handled");
  strictEqual(run(keyEvent({ key: " " }), checkboxTarget), "passthrough");
  deepStrictEqual(executed, ["checkbox:activate"]);

  // 2. User `<Leader>` sequences (`space e`, `space f f`) work cleanly in Vim Normal on text rows.
  executed.length = 0;
  strictEqual(run(keyEvent({ key: " " }), textTarget), "handled");
  strictEqual(dispatcher.hasPending, true);
  strictEqual(run(keyEvent({ key: "e" }), textTarget), "handled");
  strictEqual(run(keyEvent({ key: " " }), textTarget), "handled");
  strictEqual(run(keyEvent({ key: "f" }), textTarget), "handled");
  strictEqual(run(keyEvent({ key: "f" }), textTarget), "handled");
  deepStrictEqual(executed, ["global:nav.focusSidebar", "global:nav.search"]);

  // 3. Vim pending grammar (`r<Space>`) takes priority over `<Leader>` so replacing a char with Space still works!
  strictEqual(run(keyEvent({ key: "r" }), textTarget), "handled");
  strictEqual(run(keyEvent({ key: " " }), textTarget), "handled");
  strictEqual(textContent, " ello");

  // 4. Overlay/dialog isolation blocks normal commands while preserving dialog-safe global commands (`Ctrl+K`, `Ctrl+S`).
  executed.length = 0;
  strictEqual(run(keyEvent({ key: " " }), textTarget, { overlayOpen: true }), "passthrough");
  strictEqual(run(keyEvent({ key: "k", ctrlKey: true }), textTarget, { overlayOpen: true }), "handled");
  deepStrictEqual(executed, ["global:command.openLine"]);

  // 5. Key context inspection merges all 3 layers cleanly.
  const inspected = inspectDesktopKeyContext({
    vimHost,
    overlayOpen: false,
    closing: false,
    activeTarget: checkboxTarget,
    regionScope: scopeRegistry.get("pane:1"),
  });
  strictEqual(inspected.focusRegion, "main");
  strictEqual(inspected.focusTarget, "checkbox");
  strictEqual(inspected.vimMode, "normal");

  // 6. Cross-target multi-chord sequence isolation: starting `space z` on Row A, then switching focus to Row B
  // within the timeout window MUST cancel the pending prefix instead of deleting Row B!
  const crossErrors = setUserKeybindings([
    { key: "space z", command: "outline.deleteNode", when: "vimEnabled && vimMode == normal && focusTarget == text" },
  ]);
  deepStrictEqual(crossErrors, []);
  dispatcher.setKeymap(getActiveDesktopKeymap());
  const rowBTarget: ActiveFocusTarget = {
    ...textTarget,
    id: "text:row-b",
    handleAction: (action) => {
      executed.push(`rowB:${action}`);
      return true;
    },
  };
  executed.length = 0;
  strictEqual(run(keyEvent({ key: " " }), textTarget, { now: 1000 }), "handled");
  strictEqual(dispatcher.hasPending, true);
  // After focus switches to Row B, `space` prefix is cancelled; `z` is resolved fresh as Vim's `z` prefix, never `outline.deleteNode`.
  strictEqual(run(keyEvent({ key: "z" }), rowBTarget, { now: 1355 }), "handled");
  deepStrictEqual(executed, []);
  strictEqual(dispatcher.hasPending, false);
  strictEqual(vimHost.getState().pendingPrefix, "z");
  vimHost.controller.resetPending();

  // 7. Unregistered native interactive controls (e.g. `Create new` button) keep native Enter/Space passthrough
  // without being stolen by Vim's outer pane fallback, while still honoring workspace global shortcuts.
  let outerActivateCalls = 0;
  scopeRegistry.register({
    id: "pane:1",
    data: {
      getKeyContext: () => ({ focusRegion: "main", hasSelection: false }),
      vimSurface: {
        readOnly: false,
        hasSelection: () => false,
        clearSelection: () => undefined,
        moveSpatial: () => false,
        gotoLine: () => false,
        enterVisualLine: () => false,
        swapVisualAnchor: () => false,
        runItemOperator: () => ({ applied: false }),
        activate: () => {
          outerActivateCalls++;
          return true;
        },
      },
    },
  });
  scopeRegistry.activate("pane:1");
  executed.length = 0;
  strictEqual(run(keyEvent({ key: "Enter" }), undefined, { inNativeControl: true }), "passthrough");
  strictEqual(run(keyEvent({ key: " " }), undefined, { inNativeControl: true }), "passthrough");
  strictEqual(outerActivateCalls, 0);
  strictEqual(run(keyEvent({ key: "k", ctrlKey: true }), undefined, { inNativeControl: true }), "handled");
  deepStrictEqual(executed, ["global:command.openLine"]);

  // 8. Unknown command validation rejects invalid IDs, and overriding `mod-s` (or platform-equivalent `ctrl-s`/`cmd-s`)
  // hides the shadowed label from `nav.search`.
  const invalidErrors = setUserKeybindings([
    { key: "mod-s", command: "nav.focusSidebar" },
    { key: "mod-q", command: "not.a.real.command" as DesktopActionId },
  ]);
  strictEqual(invalidErrors.length, 1);
  strictEqual(formatShortcut("nav.search", "other"), "");
  strictEqual(formatShortcut("nav.focusSidebar", "other"), "Ctrl S");

  deepStrictEqual(setUserKeybindings([{ key: "ctrl-s", command: "nav.focusSidebar" }]), []);
  strictEqual(formatShortcut("nav.search", "other"), "");
  strictEqual(formatShortcut("nav.focusSidebar", "other"), "Ctrl S");
  strictEqual(formatShortcut("nav.search", "mac"), "⌘S");

  deepStrictEqual(setUserKeybindings([{ key: "cmd-s", command: "nav.focusSidebar" }]), []);
  strictEqual(formatShortcut("nav.search", "mac"), "");
  strictEqual(formatShortcut("nav.focusSidebar", "mac"), "⌘S");
  strictEqual(formatShortcut("nav.search", "other"), "Ctrl S");
  resetUserKeybindings();
});
