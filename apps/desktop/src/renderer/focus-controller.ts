// Purpose: Imperatively routes focus and caret placement to mounted LineEditors and queues post-commit focus targets without React tree re-renders.

import type { Focus } from "./line-editor-events.ts";
import type { VimVerticalTarget } from "./vim-surface.ts";

export type FocusHandler = (request: Focus) => void;
export type WrappedVerticalStepper = (direction: "up" | "down", target?: VimVerticalTarget) => boolean;

type Registration = Readonly<{
  pathKey: string;
  nodeKey: string | undefined;
  apply: FocusHandler;
  stepWrapped?: WrappedVerticalStepper;
}>;

function matchesTarget(request: Focus, pathKey: string, nodeKey: string | undefined): boolean {
  return request.pathKey !== undefined ? request.pathKey === pathKey : nodeKey !== undefined && request.key === nodeKey;
}

export const draftFocusKey = (parentPathKey: string): string => `__lode_draft__:${parentPathKey}`;

export function leafKeyOf(pathKey: string): string {
  const slash = pathKey.lastIndexOf("/");
  return slash >= 0 ? pathKey.slice(slash + 1) : pathKey;
}

/**
 * Imperative focus registry modeled on the reference system's FocusService:
 * - Pure navigation (`focusNow`) dispatches directly to the target editor in O(1) with zero React renders.
 * - Post-mutation focus (`focusAfterCommit`) queues a pending request consumed on mount or post-commit flush.
 */
export class FocusController {
  readonly #byPathKey = new Map<string, Registration>();
  readonly #byNodeKey = new Map<string, Registration[]>();
  #pending: Focus | undefined;
  #applying = false;

  register(
    pathKey: string,
    nodeKey: string | undefined,
    apply: FocusHandler,
    stepWrapped?: WrappedVerticalStepper,
  ): () => void {
    const entry: Registration = { pathKey, nodeKey, apply, stepWrapped };
    const previous = this.#byPathKey.get(pathKey);
    if (previous !== undefined) {
      this.#unlinkNodeKey(previous);
    }
    this.#byPathKey.set(pathKey, entry);
    if (nodeKey !== undefined) {
      const list = this.#byNodeKey.get(nodeKey);
      if (list === undefined) {
        this.#byNodeKey.set(nodeKey, [entry]);
      } else {
        list.push(entry);
      }
    }
    if (this.#pending !== undefined && matchesTarget(this.#pending, pathKey, nodeKey)) {
      const request = this.#pending;
      this.#pending = undefined;
      this.#dispatch(entry, request);
    }
    return () => {
      if (this.#byPathKey.get(pathKey) === entry) {
        this.#byPathKey.delete(pathKey);
      }
      this.#unlinkNodeKey(entry);
    };
  }

  get hasPending(): boolean {
    return this.#pending !== undefined;
  }

  /** Immediately focuses an already-mounted target without triggering React re-renders. */
  focusNow(request: Focus): boolean {
    const target = this.#resolve(request);
    if (target === undefined) {
      this.#pending = request;
      return false;
    }
    this.#pending = undefined;
    this.#dispatch(target, request);
    return true;
  }

  /** Queues focus for after an imminent React commit, or applies immediately when no commit is pending. */
  focusAfterCommit(request: Focus, commitPending: boolean): boolean {
    if (!commitPending) {
      return this.focusNow(request);
    }
    this.#pending = request;
    return false;
  }

  /**
   * Applies any queued focus target once React has committed mounted/updated editors.
   * When `isReachable` is supplied and returns `false` for an unmounted request, the stale request is
   * dropped so Pane-level fallback recovery can immediately restore focus to a surviving neighbor.
   */
  flushPending(isReachable?: (request: Focus) => boolean): boolean {
    if (this.#pending === undefined) {
      return false;
    }
    const request = this.#pending;
    const primary = this.#resolve(request);
    if (primary !== undefined) {
      this.#pending = undefined;
      this.#dispatch(primary, request);
      return true;
    }
    if (request.fallback !== undefined) {
      const fallbackRequest: Focus = {
        key: request.fallback.key,
        pathKey: request.fallback.pathKey,
        offset: request.fallback.offset ?? 0,
        sequence: request.sequence,
      };
      const fallbackTarget = this.#resolve(fallbackRequest);
      if (fallbackTarget !== undefined) {
        this.#pending = undefined;
        this.#dispatch(fallbackTarget, fallbackRequest);
        return true;
      }
    }
    if (isReachable !== undefined && !isReachable(request)) {
      this.#pending = undefined;
    }
    return false;
  }

  /** Steps one soft-wrapped visual line inside a mounted editor at `pathKey`; returns false at the wrap boundary. */
  stepWrappedVertical(pathKey: string, direction: "up" | "down", target?: VimVerticalTarget): boolean {
    return this.#byPathKey.get(pathKey)?.stepWrapped?.(direction, target) ?? false;
  }

  /** Cancels a queued focus request when the user manually moves focus elsewhere. */
  abortPending(): void {
    if (!this.#applying) {
      this.#pending = undefined;
    }
  }

  #resolve(request: Focus): Registration | undefined {
    return request.pathKey !== undefined ? this.#byPathKey.get(request.pathKey) : this.#byNodeKey.get(request.key)?.[0];
  }

  #dispatch(entry: Registration, request: Focus): void {
    this.#applying = true;
    try {
      entry.apply(request);
    } finally {
      this.#applying = false;
    }
  }

  #unlinkNodeKey(entry: Registration): void {
    if (entry.nodeKey === undefined) {
      return;
    }
    const list = this.#byNodeKey.get(entry.nodeKey);
    if (list === undefined) {
      return;
    }
    const index = list.indexOf(entry);
    if (index >= 0) {
      list.splice(index, 1);
      if (list.length === 0) {
        this.#byNodeKey.delete(entry.nodeKey);
      }
    }
  }
}
