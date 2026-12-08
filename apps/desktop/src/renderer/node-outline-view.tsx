// Purpose: Renders the registered "outline" NodeView backed by the pane's shared NodeTreeContext, multi-selection, and drag-box selection.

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
    <Outline.Root
      busy={closing}
      inset={inset}
      label={title === undefined ? undefined : t("outline.region", title)}
      onMouseDown={inTableCell ? undefined : tree.onRootMouseDown}
      ref={tree.rootRef}
    >
      {tree.roots.map((row) => (
        <OutlineRow
          actionContext={tree.actionContext}
          inTableCell={inTableCell}
          interactions={tree.rowInteractions}
          key={row.pathKey}
          renderPlaceholder={tree.renderPlaceholder}
          row={row}
          selection={tree.selection}
        />
      ))}
      {showPlaceholder && tree.offersChildInput && tree.renderPlaceholder(node, nodePath)}
    </Outline.Root>
  );
}
