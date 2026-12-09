// Purpose: Allocates blank editable Table columns for ordinary node tables and template field tuples for Supertag homepage tables.

import { listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { fieldZoneIndex } from "../operations/optional-fields.ts";
import { moveChildTo } from "../operations/owner.ts";
import { addTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import type { NodeAddress } from "../projection/address.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { readNodeView } from "../views/reads.ts";
import { normalizeNodeViewConfig } from "../views/view.ts";
import { nodeForWrite } from "./address.ts";
import { canEditViewAt, setNodeView } from "./views.ts";

/** Allocates one blank editable field definition owned unlisted by `host` for a new Table column. */
export function createBlankTableColumn(writer: Writer, host: NodeId): NodeId {
  const column = newNodeId();
  writer.create([{ id: column, parent: host, listed: false }]);
  addTemplate(writer, column, writer.graph.system.fieldDefinition);
  return column;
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
  const host = nodeForWrite(writer, address);
  if (host === undefined) {
    return undefined;
  }
  let column: NodeId;
  if (
    supertag !== undefined &&
    isPresent(graph, supertag) &&
    !isInTrash(graph, supertag) &&
    isSupertag(graph, supertag)
  ) {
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
