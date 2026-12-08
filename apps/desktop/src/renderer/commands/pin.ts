// Purpose: Resolves workspace-scoped pin/unpin eligibility and toggle actions shared by menus and Command Line.

import { isProjected, pin, sameAddress, unpin, type NodeAddress, type Workspace } from "@lode/core";

export type PinAction = Readonly<{ pinned: boolean; select: () => void }>;
export type PinFor = (workspace: Workspace, node: NodeAddress) => PinAction | undefined;

export function createPinFor(root: Workspace | undefined): PinFor {
  const pinnedNodes = new Set(root?.readNavigation("pinned").map(({ workspace, node }) => `${workspace}:${node}`));
  return (workspace, node) => {
    if (root === undefined || isProjected(node)) {
      return undefined;
    }
    const pinned = pinnedNodes.has(`${workspace.id}:${node}`);
    const canPin =
      !sameAddress(node, workspace.system.home) &&
      !sameAddress(node, workspace.system.schema) &&
      workspace.canNavigateTo(node);
    return pinned || canPin
      ? { pinned, select: () => root.execute(pinned ? unpin : pin, { workspace: workspace.id, node }) }
      : undefined;
  };
}
