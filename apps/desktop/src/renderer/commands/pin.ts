// Purpose: Resolves workspace-scoped pin/unpin eligibility and toggle actions shared by menus and Command Line.

import { isProjected, sameAddress, type NodeAddress, type NodeReference } from "@lode/core/client";
import type { EditorWorkspace } from "../editor-workspace.ts";

export type PinAction = Readonly<{ pinned: boolean; select: () => void }>;
export type PinFor = (workspace: EditorWorkspace, node: NodeAddress) => PinAction | undefined;

export function createPinFor(root: EditorWorkspace | undefined, pinnedRefs: readonly NodeReference[] = []): PinFor {
  return (workspace, node) => {
    if (root === undefined || isProjected(node)) {
      return undefined;
    }
    const pinned = pinnedRefs.some((ref) => ref.workspace === workspace.id && sameAddress(ref.node, node));
    const canPin =
      !sameAddress(node, workspace.system.home) &&
      !sameAddress(node, workspace.system.schema) &&
      !sameAddress(node, workspace.system.library) &&
      !sameAddress(node, workspace.system.trash);
    return pinned || canPin
      ? {
          pinned,
          select: () =>
            void root.dispatch({
              kind: pinned ? "unpin" : "pin",
              reference: { workspace: workspace.id, node },
            }),
        }
      : undefined;
  };
}
