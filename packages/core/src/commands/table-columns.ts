// Purpose: Allocates blank editable Table columns for ordinary node tables and template field tuples for Supertag homepage tables.

import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { createBlankTableColumn } from "../operations/fields.ts";
import { canList } from "../operations/guards.ts";
import { fieldZoneIndex } from "../operations/optional-fields.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import type { NodeAddress } from "../projection/address.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { readNodeView } from "../views/reads.ts";
import { normalizeNodeViewConfig } from "../views/view.ts";
import { nodeForWrite } from "./address.ts";
import { canEditViewAt, setNodeView } from "./views.ts";

function canAddFieldToSupertag(graph: Graph, supertag: NodeId): boolean {
  return (
    isPresent(graph, supertag) &&
    !isInTrash(graph, supertag) &&
    !isSystemNode(graph.system, supertag) &&
    !isNavigationContainer(graph.system, supertag) &&
    !isHomepageContainer(graph, supertag) &&
    !isOptionalFieldsContainer(graph, supertag) &&
    !isFieldConfigContainer(graph, supertag) &&
    !isSearchExpressionContainer(graph, supertag) &&
    isSupertag(graph, supertag) &&
    canList(graph, supertag)
  );
}

/**
 * Allocates a new blank editable field column and appends it to the Table view. On a Supertag
 * homepage table (`supertag` provided), creates the field tuple directly in `supertag`'s template
 * field zone so every instance shares it (matching the reference system's `addNewColumnToTableNode`).
 */
export function addBlankTableColumn(
  writer: Writer,
  address: NodeAddress,
  accountId?: string,
  supertag?: NodeId,
): NodeId | undefined {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return undefined;
  }
  const current = readNodeView(graph, address, accountId);
  if (current.config.viewType !== "table") {
    return undefined;
  }
  if (supertag !== undefined && !canAddFieldToSupertag(graph, supertag)) {
    return undefined;
  }
  const host = nodeForWrite(writer, address);
  if (host === undefined) {
    return undefined;
  }
  let column: NodeId;
  if (supertag !== undefined) {
    const tuple = newNodeId();
    const field = newNodeId();
    const emptyValue = newNodeId();
    const position = fieldZoneIndex(writer, supertag);
    writer.create([
      { id: tuple, parent: supertag, listed: true, kind: "tuple", tupleDefinitionId: field },
      {
        id: field,
        parent: tuple,
        listed: false,
        tags: [
          {
            entryId: `${writer.command}:${graph.store.nextCommandSequence(writer.command)}`,
            tag: graph.system.fieldDefinition,
            order: 0,
          },
        ],
      },
      { id: emptyValue, parent: tuple, listed: true },
    ]);
    const listed = listedNodes(graph, supertag);
    const currentIndex = listed.indexOf(tuple);
    if (currentIndex >= 0 && currentIndex !== position) {
      moveChildTo(writer, tuple, supertag, supertag, position);
    }
    column = field;
  } else {
    column = createBlankTableColumn(writer, host);
  }
  const nextColumns = [...(current.config.columns ?? []), column];
  const updated = setNodeView(
    writer,
    host,
    normalizeNodeViewConfig({ ...current.config, columns: nextColumns }),
    accountId,
  );
  return updated ? column : undefined;
}
