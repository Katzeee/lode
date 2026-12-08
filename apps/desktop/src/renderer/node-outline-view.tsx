// Purpose: Renders the registered "outline" NodeView backed by the pane's shared NodeTreeContext.

import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import type { NodeViewProps } from "./node-view-registry.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";

export function NodeOutlineView({
  node,
  nodePath,
  title,
  viewItems,
  inset = "gutter",
  defaultCollapseTopLevel = false,
  excludeFieldDefinitions,
  inTableCell = false,
  showPlaceholder = true,
}: NodeViewProps) {
  const { t } = useI18n();
  const { closing } = useNodeTreePane();
  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    viewItems,
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
    inTableCell,
  });

  return (
    <Outline.Root busy={closing} inset={inset} label={title === undefined ? undefined : t("outline.region", title)}>
      {tree.roots.map((row) => (
        <OutlineRow
          actionContext={tree.actionContext}
          inTableCell={inTableCell}
          key={row.key}
          renderPlaceholder={tree.renderPlaceholder}
          row={row}
        />
      ))}
      {showPlaceholder && tree.offersChildInput && tree.renderPlaceholder(node, nodePath)}
    </Outline.Root>
  );
}
