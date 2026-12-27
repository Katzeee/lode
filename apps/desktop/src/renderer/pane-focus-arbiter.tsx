// Purpose: Hosts the isolated Pane-tail focus arbiter leaf that flushes explicit command focus and runs fallback recovery strictly after all child views commit without re-rendering NodeTreeProvider.

import { useEffect, useLayoutEffect, useState } from "react";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { PanePinnedEditRow } from "./use-node-tree-focus.ts";

export { flushAndReconcilePaneFocus, type FlushAndReconcilePaneFocusArgs } from "./pane-focus-reconcile.ts";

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
  useEffect(() => replica.onSubscriptionUpdatesSettled(() => setTick((n) => n + 1)), [replica]);
  useLayoutEffect(() => subscribeFlush(() => setTick((n) => n + 1)), [subscribeFlush]);
  useLayoutEffect(() => {
    consumePendingCommit();
    reconcileFocus();
  }, [tick, expandedByPath, hiddenFieldsVersion, draftPathKey, pinnedEditRow, consumePendingCommit, reconcileFocus]);
  return null;
}
