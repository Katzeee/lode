// Purpose: Resolves in-flight `@` / `[[` mention acceptance authoritatively and gates source-editor input while a session-bound choice resolves.

import { hasJapaneseKanjiReader, type InlineMentionChoice, type NodeAddress, type Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { workspaceHasHanText } from "./japanese-reader.ts";
import { isLocalMentionReadingsMissing, MENTION_LIMIT } from "./mention-picker-data.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

const GATED_EVENTS = [
  "keydown",
  "keyup",
  "beforeinput",
  "input",
  "paste",
  "cut",
  "drop",
  "mousedown",
  "touchstart",
  "click",
] as const;

const DEFAULT_GATE_TIMEOUT_MS = 5000;

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type AuthoritativeMentionOptions = Readonly<{
  sessions: Pick<WorkspaceSessions, "searchMentions">;
  replica: Workspace;
  host: NodeAddress;
  parent: NodeAddress | undefined;
  query: string;
  signal: AbortSignal;
  ensureKanjiReader: () => Promise<boolean>;
  /** Shared in-flight query result/promise from the popup so Enter reuses the same request. */
  initialResult?: SearchResult | Promise<SearchResult>;
  retryDelayMs?: number;
  maxAttempts?: number;
}>;

/**
 * Resolves an untouched in-flight plain `Enter`/`Tab` authoritatively via the Daemon SQLite index,
 * reusing any active popup request and falling back to the local replica only on `unavailable`
 * (after ensuring Japanese Kanji readings when the workspace contains Han text).
 */
export async function resolveAuthoritativeMentionChoice(
  options: AuthoritativeMentionOptions,
): Promise<InlineMentionChoice | undefined> {
  const {
    sessions,
    replica,
    host,
    parent,
    query,
    signal,
    ensureKanjiReader,
    initialResult,
    retryDelayMs = 50,
    maxAttempts = 30,
  } = options;
  const trimmed = query.trim();
  if (trimmed === "" || signal.aborted) {
    return undefined;
  }
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const result =
      attempt === 0 && initialResult !== undefined
        ? await initialResult
        : await sessions.searchMentions(replica.id, host, query, { parent, limit: MENTION_LIMIT, signal });
    if (signal.aborted) {
      return undefined;
    }
    if (result.status === "ready" && result.kind === "mentions") {
      const first = result.entries.find((entry) => replica.canMentionFromText(host, entry.node, parent));
      if (first !== undefined) {
        return { kind: "existing", node: first.node };
      }
      return result.canCreate ? { kind: "create", name: trimmed } : undefined;
    }
    if (result.status === "rebuilding" || result.status === "notCaughtUp") {
      await sleepAbortable(retryDelayMs, signal);
      if (signal.aborted) {
        return undefined;
      }
      continue;
    }
    const needsKanji = isLocalMentionReadingsMissing(replica);
    if (needsKanji) {
      await ensureKanjiReader();
      if (signal.aborted) {
        return undefined;
      }
    }
    const fresh = replica.readLocalInlineMentionSuggestions(host, query, MENTION_LIMIT, parent);
    const first = fresh.entries[0];
    if (first !== undefined) {
      return { kind: "existing", node: first.node };
    }
    if ((needsKanji || workspaceHasHanText(replica)) && !hasJapaneseKanjiReader()) {
      return undefined;
    }
    return fresh.canCreate ? { kind: "create", name: trimmed } : undefined;
  }
  return undefined;
}

export type GateContainer = Readonly<{ contains(target: Node | null): boolean }>;

export type PendingMentionGateOptions = Readonly<{
  sourceEditor: GateContainer | null | undefined;
  popupPanel: GateContainer | null | undefined;
  /** Called on `Escape` or outside `mousedown`/`touchstart` to cancel the wait and dismiss the popup. */
  onDismiss: () => void;
  /** Called on `compositionstart`, external `focusout`, or safety timeout to abort the wait. */
  onCancel: () => void;
  /** Injectable capture target for DOM-free tests; defaults to `document` in browser environments. */
  eventTarget?: Pick<EventTarget, "addEventListener">;
  timeoutMs?: number;
}>;

/** Resolves the currently focused LineEditor host (or active editable element) for input gating. */
export function resolveActiveSourceEditor(): HTMLElement | null {
  if (typeof document === "undefined") {
    return null;
  }
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body
    ? (active.closest<HTMLElement>(".lode-line-editor") ?? active.closest<HTMLElement>("[contenteditable]") ?? active)
    : null;
}

function eventNodeTarget(target: EventTarget | null): Node | null {
  if (target === null) {
    return null;
  }
  return typeof Node !== "undefined" && target instanceof Node
    ? target instanceof Element
      ? target
      : target.parentElement
    : (target as unknown as Node);
}

/** Returns true when a DOM event target belongs to the originating editor or popup panel (or when no DOM target exists in unit tests). */
export function isEventWithinPendingOwner(
  event: unknown,
  sourceEditor: GateContainer | null | undefined,
  popupPanel: GateContainer | null | undefined,
): boolean {
  if (sourceEditor === null || sourceEditor === undefined) {
    return true;
  }
  if (typeof event !== "object" || event === null || !("target" in event)) {
    return true;
  }
  const node = eventNodeTarget((event as { target: EventTarget | null }).target);
  return node === null || sourceEditor.contains(node) || (popupPanel?.contains(node) ?? false);
}

/** Returns true when DOM focus has not moved outside the originating editor and popup panel. */
export function isFocusWithinPendingOwner(
  sourceEditor: GateContainer | null | undefined,
  popupPanel: GateContainer | null | undefined,
): boolean {
  if (typeof document === "undefined" || sourceEditor === null || sourceEditor === undefined) {
    return true;
  }
  const active = document.activeElement;
  return active === null || active === document.body
    ? true
    : sourceEditor.contains(active) || (popupPanel?.contains(active) ?? false);
}

/**
 * Gates editing input on the originating editor and mention popup while an in-flight plain Enter
 * waits for authoritative search results, matching the reference system's `waitForChoice`:
 * - Events inside the source editor or popup are blocked (`Escape` cancels and dismisses;
 *   `compositionstart` cancels).
 * - Outside `mousedown`/`touchstart` cancels and dismisses without preventing default so clicks
 *   on non-focus-stealing controls (e.g. another row's expand chevron) still execute cleanly with
 *   zero writes to the original row.
 */
export function attachPendingMentionGate(options: PendingMentionGateOptions): () => void {
  const target = options.eventTarget ?? (typeof document === "undefined" ? undefined : document);
  if (target === undefined) {
    return () => {};
  }
  const containers: GateContainer[] = [];
  if (options.sourceEditor !== undefined && options.sourceEditor !== null) {
    containers.push(options.sourceEditor);
  }
  if (options.popupPanel !== undefined && options.popupPanel !== null) {
    containers.push(options.popupPanel);
  }
  const isInContainers = (node: Node | null) =>
    node !== null && containers.some((container) => container.contains(node));
  const listenerAbort = new AbortController();
  let disposed = false;

  const onGatedEvent = (event: Event) => {
    if (disposed) {
      return;
    }
    const node = eventNodeTarget(event.target);
    if (!isInContainers(node)) {
      if (event.type === "mousedown" || event.type === "touchstart") {
        dispose();
        options.onDismiss();
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "keydown" && "key" in event && (event as KeyboardEvent).key === "Escape") {
      dispose();
      options.onDismiss();
    }
  };

  const onCompositionStart = (event: Event) => {
    if (disposed) {
      return;
    }
    const node = eventNodeTarget(event.target);
    if (options.sourceEditor !== undefined && options.sourceEditor !== null && options.sourceEditor.contains(node)) {
      dispose();
      options.onCancel();
    }
  };

  const onFocusOut = (event: Event) => {
    if (disposed) {
      return;
    }
    const node = eventNodeTarget(event.target);
    if (options.sourceEditor === undefined || options.sourceEditor === null || !options.sourceEditor.contains(node)) {
      return;
    }
    const related = "relatedTarget" in event ? eventNodeTarget((event as FocusEvent).relatedTarget) : null;
    if (!isInContainers(related)) {
      dispose();
      options.onCancel();
    }
  };

  const gatedOptions: AddEventListenerOptions = { capture: true, passive: false, signal: listenerAbort.signal };
  const captureOptions: AddEventListenerOptions = { capture: true, signal: listenerAbort.signal };
  for (const type of GATED_EVENTS) {
    target.addEventListener(type, onGatedEvent, gatedOptions);
  }
  target.addEventListener("compositionstart", onCompositionStart, captureOptions);
  target.addEventListener("focusout", onFocusOut, captureOptions);

  const timer = setTimeout(() => {
    dispose();
    options.onCancel();
  }, options.timeoutMs ?? DEFAULT_GATE_TIMEOUT_MS);

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    clearTimeout(timer);
    listenerAbort.abort();
  };

  return dispose;
}
