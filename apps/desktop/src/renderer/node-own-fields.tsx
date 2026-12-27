// Purpose: Renders a host node's own field tuples and hidden-fields strip above non-outline views (aligned with the reference `XZ` / `node-own-fields` wrapper).

import type { NodeAddress } from "@lode/core/client";
import { Box, Outline, type OutlineInset } from "@cairn/ui";
import { HiddenFieldsSection } from "./hidden-fields-section.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { pathKeyOf, type NodePath } from "./workspace-helpers.ts";

type NodeOwnFieldsProps = Readonly<{
  node: NodeAddress;
  nodePath: NodePath;
  inset?: OutlineInset;
  inSearchExpression?: boolean;
}>;

export function NodeOwnFields({ node, nodePath, inset = "gutter", inSearchExpression = false }: NodeOwnFieldsProps) {
  const { closing } = useNodeTreePane();
  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    inSearchExpression,
    rootTupleMode: "only",
  });

  if (tree.roots.length === 0 && tree.hiddenRoots.length === 0) {
    return null;
  }

  return (
    <Box pb="2">
      <Outline.Root busy={closing} inset={inset} onMouseDown={tree.onRootMouseDown} ref={tree.rootRef}>
        <HiddenFieldsSection closing={closing} hiddenItems={tree.hiddenRoots} parentPathKey={pathKeyOf(nodePath)} />
        {tree.roots.map((row) => (
          <OutlineRow
            actionContextRef={tree.actionContextRef}
            inSearchExpression={inSearchExpression}
            interactions={tree.rowInteractions}
            key={row.pathKey}
            renderPlaceholder={tree.renderPlaceholder}
            row={row}
            selection={tree.selection}
          />
        ))}
      </Outline.Root>
    </Box>
  );
}
