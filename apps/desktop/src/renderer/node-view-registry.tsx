// Purpose: Declares the single NodeView registry and dispatcher (outline, table, and future views) used uniformly by pages, tabs, expanded rows, and table cells.

import { useMemo, type ComponentType, type ReactNode } from "react";
import { addressKey, type NodeAddress, type NodeId, type NodeViewItems, type ViewType } from "@lode/core/client";
import type { OutlineInset } from "@cairn/ui";
import { NodeOwnFields } from "./node-own-fields.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import type { NodePath } from "./workspace-helpers.ts";

export type NodeViewProps = Readonly<{
  node: NodeAddress;
  nodePath: NodePath;
  title?: string;
  viewItems?: NodeViewItems;
  homepageSupertag?: NodeAddress;
  forceViewType?: ViewType;
  inset?: OutlineInset;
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

export type NodeViewRegistrationOptions = Readonly<{
  /** True for non-outline renderers whose host own-fields should be rendered above them by `NodeOwnFields`. */
  separatesOwnFields?: boolean;
}>;

type RegisteredNodeView = Readonly<{
  component: NodeViewComponent;
  separatesOwnFields: boolean;
}>;

const registry = new Map<ViewType, RegisteredNodeView>();

export function registerNodeView(
  viewType: ViewType,
  component: NodeViewComponent,
  options: NodeViewRegistrationOptions = {},
): void {
  registry.set(viewType, { component, separatesOwnFields: options.separatesOwnFields === true });
}

export function nodeViewSeparatesOwnFields(viewType: ViewType): boolean {
  return (registry.get(viewType) ?? registry.get("outline"))?.separatesOwnFields === true;
}

/**
 * Resolves and renders any node's active view through the single registered view table
 * (matching the reference system's `Pg(node) → ViewClass`), eliminating per-container view branches.
 */
export function NodeView(props: NodeViewProps): ReactNode {
  const { replica } = useNodeTreePane();
  const explicitViewType = props.forceViewType ?? props.viewItems?.view.config.viewType;
  const nodeKey = addressKey(props.node);
  const viewQuery = useMemo(
    () =>
      explicitViewType === undefined
        ? ({ kind: "nodeView", node: props.node, accountId: LOCAL_VIEW_ACCOUNT } as const)
        : undefined,
    [explicitViewType, nodeKey],
  );
  const viewData = useEditorQuery(replica, viewQuery);
  const effectiveViewType: ViewType = explicitViewType ?? viewData?.view.config.viewType ?? "outline";
  const entry = registry.get(effectiveViewType) ?? registry.get("outline");
  if (entry === undefined) {
    return null;
  }
  const ViewComponent = entry.component;
  const wrapOwnFields =
    entry.separatesOwnFields && !props.inTableCell && !props.inFieldValue && !props.isTemplateOrConfig;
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
