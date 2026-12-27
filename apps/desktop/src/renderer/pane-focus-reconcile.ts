// Purpose: Runs DOM-free post-commit command focus flushing and neighbor fallback recovery for a Pane.

import type { EditorWorkspace } from "./editor-workspace.ts";
import type { FocusController } from "./focus-controller.ts";
import type { Focus } from "./line-editor-events.ts";
import { reconcilePaneFocusAfterCommit } from "./pane-focus-scope.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneFocusAnchor } from "./vim-pane-track.ts";

export type FlushAndReconcilePaneFocusArgs = Readonly<{
  replica: EditorWorkspace;
  focusController: FocusController;
  model: PaneNavigationModel;
  container: HTMLElement | null;
  isPaneActive: boolean;
  focusedPathKeyRef: { current: string | undefined };
  lastFocusAnchorRef: { current: PaneFocusAnchor | undefined };
  resolvePinnedRecoveryKey?: (vanishedPathKey: string | undefined) => string | undefined;
  focusPath: (pathKey: string, offset: number, end?: number) => void;
}>;

/**
 * Runs explicit command focus flush first, keeping targets queued while subscription updates are in flight
 * and dropping targets no longer reachable in `model` once settled, before falling back to neighbor recovery.
 */
export function flushAndReconcilePaneFocus(args: FlushAndReconcilePaneFocusArgs): void {
  const { replica, focusController, model } = args;
  const deferDrop = replica.hasPendingSubscriptionUpdates;
  const isReachable = (req: Focus): boolean =>
    deferDrop ||
    (req.pathKey !== undefined
      ? model.sitesByKey.has(req.pathKey)
      : model.all.some((entry) => entry.row.key === req.key));
  if (focusController.flushPending(isReachable) || focusController.hasPending) {
    return;
  }
  reconcilePaneFocusAfterCommit(args);
}
