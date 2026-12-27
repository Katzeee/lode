// Purpose: Hosts the isolated Pane-tail focus arbiter leaf that flushes explicit command focus and runs fallback recovery strictly after all child views commit without re-rendering NodeTreeProvider.

import { useEffect, useLayoutEffect, useState } from "react";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { FocusController } from "./focus-controller.ts";
import type { Focus } from "./line-editor.tsx";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import { reconcilePaneFocusAfterCommit } from "./pane-focus-scope.ts";
import type { PanePinnedEditRow } from "./use-node-tree-focus.ts";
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
 * Runs explicit command focus flush first, dropping pending targets no longer reachable in `model`
 * (e.g. a task hidden by an active Done filter), and only then falls back to neighbor recovery.
 */
export function flushAndReconcilePaneFocus(args: FlushAndReconcilePaneFocusArgs): void {
  const { focusController, model } = args;
  const isReachable = (req: Focus): boolean =>
    req.pathKey !== undefined
      ? model.sitesByKey.has(req.pathKey)
      : model.all.some((entry) => entry.row.key === req.key);
  if (focusController.flushPending(isReachable) || focusController.hasPending) {
    return;
  }
  reconcilePaneFocusAfterCommit(args);
}

export type PaneFocusArbiterProps = Readonly<{
  replica: EditorWorkspace;
  subscribeFlush: (listener: () => void) => () => void;
  consumePendingCommit: () => void;
  reconcileFocus: () => void;
  expandedByPath: ReadonlyMap<string, boolean>;
  hiddenFieldsVersion: number;
  draftPathKey: string | undefined;
  pinnedEditRow: PanePinnedEditRow | undefined;
}>;

/** Leaf sibling rendered AFTER all Pane views so its layout effect runs strictly after all child editors register. */
export function PaneFocusArbiter({
  replica,
  subscribeFlush,
  consumePendingCommit,
  reconcileFocus,
  expandedByPath,
  hiddenFieldsVersion,
  draftPathKey,
  pinnedEditRow,
}: PaneFocusArbiterProps) {
  const [tick, setTick] = useState(0);
  useEffect(() => replica.subscribeChanges(() => setTick((n) => n + 1)), [replica]);
  useLayoutEffect(() => subscribeFlush(() => setTick((n) => n + 1)), [subscribeFlush]);
  useLayoutEffect(() => {
    consumePendingCommit();
    reconcileFocus();
  }, [tick, expandedByPath, hiddenFieldsVersion, draftPathKey, pinnedEditRow, consumePendingCommit, reconcileFocus]);
  return null;
}
