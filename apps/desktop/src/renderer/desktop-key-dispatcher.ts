// Purpose: Pure, DOM-free single desktop keyboard dispatcher coordinating KeyContext stacks, ConditionalKeymap sequences, overlays, and DesktopVimHost.

import {
  isComposingEvent,
  mergeKeyContexts,
  type FocusScope,
  type FocusScopeRegistry,
  type KeyContext,
  type KeyContextValue,
  type KeyEventLike,
  type KeymapDispatcher,
  type KeyPlatform,
} from "@cairn/input";
import type { DesktopActionId } from "./keybindings.ts";
import type { DesktopVimHost } from "./vim-host.ts";
import type { VimOuterSurface, VimTextSurface } from "./vim-surface.ts";

/** Live innermost focus target (LineEditor, PaneSiteHost, or SidebarItem) declaring its KeyContext and semantic action handler. */
export type ActiveFocusTarget = Readonly<{
  id: string | symbol;
  getKeyContext: () => KeyContext;
  getVimTextSurface?: () => VimTextSurface | undefined;
  beforeDispatch?: (event: KeyEventLike) => void;
  onUnhandledKey?: (event: KeyEventLike) => void;
  handleAction: (action: DesktopActionId, event: KeyEventLike) => boolean;
}>;

/** Minimal region-scope surface contract consumed by the desktop key dispatcher. */
export type KeyDispatchScopeData = Readonly<{
  getKeyContext?: () => KeyContext;
  handleAction?: (action: DesktopActionId, event: KeyEventLike) => boolean;
  vimSurface?: VimOuterSurface;
}>;

export type DesktopKeyDispatchResult = "handled" | "passthrough";

export type DesktopKeyDispatchEnv<TScopeData extends KeyDispatchScopeData = KeyDispatchScopeData> = Readonly<{
  dispatcher: KeymapDispatcher<DesktopActionId>;
  platform: KeyPlatform;
  vimHost: DesktopVimHost;
  scopeRegistry: FocusScopeRegistry<TScopeData>;
  overlayOpen: boolean;
  inNativeInput: boolean;
  /** True when DOM focus is on an unregistered native interactive control (e.g. toolbar `<button>`) that owns its own activation keys. */
  inNativeControl?: boolean;
  closing: boolean;
  hasActiveWorkspace: boolean;
  activeTarget?: ActiveFocusTarget;
  regionScope?: FocusScope<TScopeData>;
  dispatchGlobalCommand: (action: DesktopActionId) => boolean;
  now?: number;
}>;

const DIALOG_ALLOWED_ACTIONS: ReadonlySet<DesktopActionId> = new Set(["command.openLine", "nav.search"]);
const GLOBAL_ESCAPE_ACTIONS: ReadonlySet<DesktopActionId> = new Set([
  "command.openLine",
  "nav.search",
  "nav.today",
  "nav.back",
  "nav.forward",
  "nav.focusSidebar",
  "nav.focusMain",
  "nav.focusNextRegion",
]);

function isVimGrammarPending(vimHost: DesktopVimHost): boolean {
  if (!vimHost.enabled) {
    return false;
  }
  const state = vimHost.getState();
  return (
    state.mode === "operator-pending" ||
    state.pendingPrefix !== undefined ||
    state.pendingRegister !== undefined ||
    state.count !== undefined
  );
}

/** Builds the live outermost-to-innermost `[workspace, region, target]` KeyContext stack for keymap resolution and debugging. */
export function buildDesktopKeyContextStack<TScopeData extends KeyDispatchScopeData>(
  env: Pick<
    DesktopKeyDispatchEnv<TScopeData>,
    "vimHost" | "overlayOpen" | "inNativeControl" | "closing" | "activeTarget" | "regionScope"
  >,
): readonly KeyContext[] {
  const vimEnabled = env.vimHost.enabled;
  const vimMode = vimEnabled ? env.vimHost.getMode() : "normal";
  const vimNormalOrVisual = vimEnabled && vimMode !== "insert";
  const vimPending = isVimGrammarPending(env.vimHost);
  const workspaceCtx: KeyContext = {
    workspace: true,
    overlayOpen: env.overlayOpen,
    closing: env.closing,
    vimEnabled,
    vimMode,
    vimNormalOrVisual,
    vimPending,
  };
  const regionCtx: KeyContext = env.regionScope?.data?.getKeyContext?.() ?? {};
  const targetCtx: KeyContext = env.activeTarget?.getKeyContext() ?? {
    focusTarget: env.inNativeControl === true ? "native-control" : "none",
  };
  return [workspaceCtx, regionCtx, targetCtx];
}

/** Returns a flat snapshot of all currently active context keys (useful for key-context inspection & tests). */
export function inspectDesktopKeyContext<TScopeData extends KeyDispatchScopeData>(
  env: Pick<
    DesktopKeyDispatchEnv<TScopeData>,
    "vimHost" | "overlayOpen" | "inNativeControl" | "closing" | "activeTarget" | "regionScope"
  >,
): Readonly<Record<string, KeyContextValue>> {
  return mergeKeyContexts(buildDesktopKeyContextStack(env));
}

/**
 * Single desktop keyboard dispatch pipeline:
 * 1. IME/defaultPrevented guard
 * 2. Overlay scopes (inline completion) and dialog/native-input isolation
 * 3. Context stack `[workspace, region, target]` evaluation
 * 4. Pending Vim grammar priority (`r<Space>`, `f<Space>`, `d2w`, `Ctrl+W h`, counts)
 * 5. ConditionalKeymap (multi-chord sequences, user overrides, `null` unbinds, `input.passthrough`, `input.noop`)
 * 6. VimController fallback for modal commands
 */
export function dispatchDesktopKeyDown<TScopeData extends KeyDispatchScopeData>(
  event: KeyEventLike,
  env: DesktopKeyDispatchEnv<TScopeData>,
): DesktopKeyDispatchResult {
  if (event.defaultPrevented === true || isComposingEvent(event)) {
    return "passthrough";
  }

  // Inline completion overlays sit above the active surface; only Vim Insert Escape routes through Vim
  // so dismissing a popup stays in Insert mode cleanly.
  const activePath = env.scopeRegistry.getActivePath();
  const textSurface = env.activeTarget?.getVimTextSurface?.();
  const isVimPopupEscape =
    env.vimHost.enabled &&
    env.vimHost.getMode() === "insert" &&
    event.key === "Escape" &&
    textSurface?.hasActivePopup?.() === true;
  if (!isVimPopupEscape) {
    for (const scope of activePath) {
      if (scope.layer !== "overlay") {
        break;
      }
      if (scope.onKeyDown?.(event, { scope, activePath }) === true) {
        env.dispatcher.reset();
        return "handled";
      }
    }
  }

  // Inside dialogs, menus, listboxes, or native <input>/<textarea>, only dialog-safe global commands run.
  if (env.overlayOpen || env.inNativeInput) {
    const dialogMatch = env.dispatcher.keymap.resolve(
      [event],
      [{ workspace: true, overlayOpen: true, closing: env.closing }],
      env.platform,
    );
    if (dialogMatch.status === "matched" && DIALOG_ALLOWED_ACTIONS.has(dialogMatch.action)) {
      env.dispatcher.reset();
      if (env.dispatchGlobalCommand(dialogMatch.action)) {
        return "handled";
      }
    }
    return "passthrough";
  }

  env.activeTarget?.beforeDispatch?.(event);

  const regionScope =
    env.regionScope ?? activePath.find((scope) => scope.layer !== "overlay" && scope.data !== undefined);
  const contextStack = buildDesktopKeyContextStack({ ...env, regionScope });
  const outerSurface = regionScope?.data?.vimSurface;

  // When Vim is mid-operator, mid-prefix (`r`, `f`, `t`, `g`, `z`, `"`, `Ctrl+W`), or accumulating a count,
  // allow global escape-hatch modifier shortcuts first, then feed Vim directly before single-key keymap rules.
  if (isVimGrammarPending(env.vimHost)) {
    const globalMatch = env.dispatcher.keymap.resolve([event], [contextStack[0]!], env.platform);
    if (globalMatch.status === "matched" && GLOBAL_ESCAPE_ACTIONS.has(globalMatch.action)) {
      env.vimHost.controller.resetPending();
      env.dispatcher.reset();
      if (env.hasActiveWorkspace && env.dispatchGlobalCommand(globalMatch.action)) {
        return "handled";
      }
    }
    if (env.vimHost.handleKeyDown(event, { text: textSurface, outer: outerSurface })) {
      env.dispatcher.reset();
      return "handled";
    }
  }

  const sequenceOrigin = `${regionScope?.id ?? ""}:${env.activeTarget === undefined ? (env.inNativeControl === true ? "native-control" : "none") : String(env.activeTarget.id)}`;
  const match = env.dispatcher.dispatch(event, contextStack, env.platform, env.now, sequenceOrigin);
  if (match.status === "pending") {
    return "handled";
  }
  if (match.status === "matched") {
    if (match.action === "input.passthrough") {
      return "passthrough";
    }
    if (match.action === "input.noop") {
      return "handled";
    }
    const executed =
      env.activeTarget?.handleAction(match.action, event) === true ||
      regionScope?.data?.handleAction?.(match.action, event) === true ||
      (env.hasActiveWorkspace && env.dispatchGlobalCommand(match.action));
    if (executed) {
      return "handled";
    }
    env.activeTarget?.onUnhandledKey?.(event);
    return "passthrough";
  }
  if (match.status === "unbound") {
    return "passthrough";
  }

  // Unregistered native interactive controls (e.g. toolbar buttons like `Create new`) own their native
  // Enter/Space activation and must not fall through to the Pane's Vim outer surface.
  if (
    env.vimHost.enabled &&
    (env.activeTarget !== undefined || env.inNativeControl !== true) &&
    env.vimHost.handleKeyDown(event, { text: textSurface, outer: outerSurface })
  ) {
    return "handled";
  }

  env.activeTarget?.onUnhandledKey?.(event);
  return "passthrough";
}
