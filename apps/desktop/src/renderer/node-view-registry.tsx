// Purpose: Declares the single NodeView registry and dispatcher (outline, table, and future views) used uniformly by pages, tabs, expanded rows, and table cells.

import type { ComponentType, ReactNode } from "react";
import { addressKey, type NodeAddress, type NodeId, type NodeViewItems, type ViewType } from "@lode/core";
import type { OutlineInset } from "@cairn/ui";
import { NodeOwnFields } from "./node-own-fields.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import type { NodePath } from "./workspace-helpers.ts";

export type NodeViewProps = Readonly<{
  node: NodeAddress;
  nodePath: NodePath;
  title?: string;
  viewItems?: NodeViewItems;
  homepageSupertag?: NodeAddress;
  forceViewType?: ViewType;
  inset?: OutlineInset;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTableCell?: boolean;
  inFieldValue?: boolean;
  isTemplateOrConfig?: boolean;
  inSearchExpression?: boolean;
  /** Excludes root-level host field tuples already rendered by the enclosing `NodeOwnFields` wrapper. */
  excludeOwnFields?: boolean;
  showPlaceholder?: boolean;
  createRowSignal?: number;
}>;

export type NodeViewComponent = ComponentType<NodeViewProps>;

const registry = new Map<ViewType, NodeViewComponent>();

export function registerNodeView(viewType: ViewType, component: NodeViewComponent): void {
  registry.set(viewType, component);
}

/**
 * Resolves and renders any node's active view through the single registered view table
 * (matching the reference system's `Pg(node) → ViewClass`), eliminating per-container view branches.
 */
export function NodeView(props: NodeViewProps): ReactNode {
  const { replica } = useNodeTreePane();
  const explicitViewType = props.forceViewType ?? props.viewItems?.view.config.viewType;
  const effectiveViewType = useWorkspaceRead<ViewType>(
    replica,
    () => explicitViewType ?? replica.readNodeView(props.node, viewAccountFor(replica)).config.viewType,
    [explicitViewType, addressKey(props.node)],
  );
  const ViewComponent = registry.get(effectiveViewType) ?? registry.get("outline");
  if (ViewComponent === undefined) {
    return null;
  }
  const wrapOwnFields =
    effectiveViewType !== "outline" && !props.inTableCell && !props.inFieldValue && !props.isTemplateOrConfig;
  if (!wrapOwnFields) {
    return <ViewComponent {...props} />;
  }
  return (
    <>
      <NodeOwnFields
        inSearchExpression={props.inSearchExpression}
        inset={props.inset}
        node={props.node}
        nodePath={props.nodePath}
      />
      <ViewComponent {...props} excludeOwnFields />
    </>
  );
}
