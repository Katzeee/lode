// Purpose: Allocates derived search-expression containers and compiles declarative search clause specs into CRDT-native graph nodes and tuples.

import { writableName } from "../graph/content.ts";
import { searchGenerationRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import { isSearchValueSentinel, isSystemNode } from "../graph/system-nodes.ts";
import type { SearchClauseSpec, SearchTargetSpec } from "../search/query.ts";
import { searchExpressionId } from "../store/derived-id.ts";
import type { SearchGeneration } from "../store/kinds.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { deleteMe } from "./delete.ts";
import { listUnder } from "./listing.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/** Validates that every workspace node target referenced by `clauses` exists live in this workspace. */
export function acceptsSearchClauses(graph: Graph, clauses: readonly SearchClauseSpec[]): boolean {
  return clauses.every((clause) => acceptsClause(graph, clause));
}

function acceptsTarget(graph: Graph, target: SearchTargetSpec): boolean {
  return target === "parent" || target === "grandparent"
    ? true
    : graph.store.has(target) && isPresent(graph, target) && !isInTrash(graph, target);
}

function acceptsFieldDef(graph: Graph, field: NodeId): boolean {
  return (
    graph.store.has(field) &&
    isPresent(graph, field) &&
    !isInTrash(graph, field) &&
    !isSystemNode(graph.system, field) &&
    isFieldDefinition(graph, field)
  );
}

function acceptsClause(graph: Graph, clause: SearchClauseSpec): boolean {
  switch (clause.type) {
    case "supertag":
      return isSupertag(graph, clause.tag) && !isInTrash(graph, clause.tag);
    case "hasField":
      return acceptsFieldDef(graph, clause.field);
    case "field": {
      if (!acceptsFieldDef(graph, clause.field)) {
        return false;
      }
      return clause.match.kind === "equals"
        ? acceptsTarget(graph, clause.match.value) ||
            (typeof clause.match.value === "string" &&
              isSearchValueSentinel(graph.system, clause.match.value as NodeId))
        : true;
    }
    case "childOf":
      return acceptsTarget(graph, clause.parent);
    case "ownedBy":
      return acceptsTarget(graph, clause.owner);
    case "linksTo":
      return acceptsTarget(graph, clause.target);
    case "done":
    case "todo":
    case "text":
      return true;
    case "lt":
    case "gt":
      return (
        acceptsFieldDef(graph, clause.field) &&
        (typeof clause.value === "string" ? true : acceptsTarget(graph, clause.value))
      );
    case "and":
    case "or":
      return clause.clauses.length > 0 && clause.clauses.every((sub) => acceptsClause(graph, sub));
    case "not":
      return acceptsClause(graph, clause.clause);
  }
}

/** Ensures `searchNode` has its derived, unlisted expression container for `generation`. */
export function ensureSearchExpressionContainer(
  writer: Writer,
  searchNode: NodeId,
  generation?: SearchGeneration,
): NodeId | undefined {
  const { graph } = writer;
  const resolvedGen = generation ?? searchGenerationRead(graph, searchNode);
  if (resolvedGen === undefined) {
    return undefined;
  }
  const container = searchExpressionId(searchNode, resolvedGen);
  if (!graph.store.has(container)) {
    writer.create([{ id: container, parent: searchNode, listed: false, kind: "group" }]);
  } else if (!isPresent(graph, container) || ownerOf(graph, container) !== searchNode) {
    writer.touch(container);
    setOwner(writer, container, searchNode);
  }
  return container;
}

/** Replaces all clauses in `searchNode`'s active expression container with `clauses` as real graph nodes/tuples. */
export function replaceSearchExpressionClauses(
  writer: Writer,
  searchNode: NodeId,
  clauses: readonly SearchClauseSpec[],
  generation?: SearchGeneration,
): NodeId | undefined {
  const container = ensureSearchExpressionContainer(writer, searchNode, generation);
  if (container === undefined) {
    return undefined;
  }
  for (const existing of [...listedNodes(writer.graph, container)]) {
    deleteMe(writer, existing, container);
  }
  for (const clause of clauses) {
    appendClauseNode(writer, container, clause);
  }
  return container;
}

/** Compiles one `SearchClauseSpec` into real graph node(s)/tuple(s) listed under `parent`. */
export function appendClauseNode(writer: Writer, parent: NodeId, clause: SearchClauseSpec): NodeId {
  const { graph } = writer;
  const { system } = graph;

  const resolveSpecTarget = (target: SearchTargetSpec): NodeId =>
    target === "parent" ? system.searchParent : target === "grandparent" ? system.searchGrandparent : target;

  switch (clause.type) {
    case "supertag": {
      listUnder(writer, clause.tag, parent);
      return clause.tag;
    }
    case "hasField": {
      listUnder(writer, clause.field, parent);
      return clause.field;
    }
    case "done": {
      const sentinel = clause.done ? system.searchDone : system.searchNotDone;
      listUnder(writer, sentinel, parent);
      return sentinel;
    }
    case "todo": {
      listUnder(writer, system.searchTodo, parent);
      return system.searchTodo;
    }
    case "text": {
      const node = newNodeId();
      writer.create([{ id: node, parent, listed: true }]);
      if (clause.text !== "") {
        writableName(graph, node).insert(0, clause.text);
      }
      return node;
    }
    case "childOf":
      return createOperatorTuple(writer, parent, system.searchChildOf, [resolveSpecTarget(clause.parent)]);
    case "ownedBy":
      return createOperatorTuple(writer, parent, system.searchOwnedBy, [resolveSpecTarget(clause.owner)]);
    case "linksTo":
      return createOperatorTuple(writer, parent, system.searchLinksTo, [resolveSpecTarget(clause.target)]);
    case "field": {
      const tuple = newNodeId();
      writer.create([{ id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: clause.field }]);
      switch (clause.match.kind) {
        case "defined":
          listUnder(writer, system.searchDefined, tuple);
          break;
        case "notDefined":
          listUnder(writer, system.searchNotDefined, tuple);
          break;
        case "set":
          listUnder(writer, system.searchSet, tuple);
          break;
        case "notSet":
          listUnder(writer, system.searchNotSet, tuple);
          break;
        case "equals":
          listUnder(writer, resolveSpecTarget(clause.match.value), tuple);
          break;
        case "text": {
          const val = newNodeId();
          writer.create([{ id: val, parent: tuple, listed: true }]);
          if (clause.match.value !== "") {
            writableName(graph, val).insert(0, clause.match.value);
          }
          break;
        }
      }
      return tuple;
    }
    case "lt":
    case "gt": {
      const op = clause.type === "lt" ? system.searchLt : system.searchGt;
      const outer = newNodeId();
      const inner = newNodeId();
      writer.create([
        { id: outer, parent, listed: true, kind: "tuple", tupleDefinitionId: op },
        { id: inner, parent: outer, listed: true, kind: "tuple", tupleDefinitionId: clause.field },
      ]);
      if (typeof clause.value === "string" && !graph.store.has(clause.value as NodeId)) {
        const literal = newNodeId();
        writer.create([{ id: literal, parent: inner, listed: true }]);
        if (clause.value !== "") {
          writableName(graph, literal).insert(0, clause.value);
        }
      } else {
        listUnder(writer, clause.value as NodeId, inner);
      }
      return outer;
    }
    case "and":
    case "or": {
      const op = clause.type === "and" ? system.searchAnd : system.searchOr;
      const tuple = newNodeId();
      writer.create([{ id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: op }]);
      for (const sub of clause.clauses) {
        appendClauseNode(writer, tuple, sub);
      }
      return tuple;
    }
    case "not": {
      const tuple = newNodeId();
      writer.create([{ id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: system.searchNot }]);
      appendClauseNode(writer, tuple, clause.clause);
      return tuple;
    }
  }
}

function createOperatorTuple(writer: Writer, parent: NodeId, operator: NodeId, targets: readonly NodeId[]): NodeId {
  const tuple = newNodeId();
  writer.create([{ id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: operator }]);
  for (const target of targets) {
    listUnder(writer, target, tuple);
  }
  return tuple;
}
