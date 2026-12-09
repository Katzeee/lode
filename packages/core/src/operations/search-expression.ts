// Purpose: Allocates derived search-expression containers and compiles declarative search clause specs into CRDT-native graph nodes and tuples.

import { writableName } from "../graph/content.ts";
import { searchGenerationRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSearchValueSentinel, isSystemNode } from "../graph/system-nodes.ts";
import { resolveSearchTargetSpec } from "../search/match-spec.ts";
import type { SearchClauseSpec, SearchTargetSpec } from "../search/query.ts";
import { searchExpressionId } from "../store/derived-id.ts";
import type { SearchGeneration } from "../store/kinds.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { deleteMe } from "./delete.ts";
import { ensureDerivedContainer } from "./derived.ts";
import { listUnder } from "./listing.ts";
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
    case "field":
      return acceptsFieldDef(graph, clause.field)
        ? clause.match.kind === "equals"
          ? acceptsTarget(graph, clause.match.value) ||
            (typeof clause.match.value === "string" &&
              isSearchValueSentinel(graph.system, clause.match.value as NodeId))
          : true
        : false;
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
  const resolvedGen = generation ?? searchGenerationRead(writer.graph, searchNode);
  return resolvedGen === undefined
    ? undefined
    : ensureDerivedContainer(writer, searchNode, searchExpressionId(searchNode, resolvedGen));
}

/** Replaces all clauses in `searchNode`'s active expression container with `clauses` as real graph nodes/tuples. */
export function replaceSearchExpressionClauses(
  writer: Writer,
  searchNode: NodeId,
  clauses: readonly SearchClauseSpec[],
  generation?: SearchGeneration,
  options?: { readonly initial?: boolean; readonly bindContainer?: boolean },
): NodeId | undefined {
  const resolvedGen = generation ?? searchGenerationRead(writer.graph, searchNode);
  if (resolvedGen === undefined) {
    return undefined;
  }
  const containerId = searchExpressionId(searchNode, resolvedGen);
  const container = ensureDerivedContainer(writer, searchNode, containerId, { bindToOwner: options?.bindContainer });
  const bindInitial = options?.initial === true;
  for (const existing of [...listedNodes(writer.graph, container)]) {
    deleteMe(writer, existing, container);
  }
  for (const clause of clauses) {
    appendClauseNode(writer, container, clause, bindInitial);
  }
  return container;
}

function listClauseTarget(writer: Writer, parent: NodeId, target: NodeId, bindToParent: boolean): void {
  if (bindToParent) {
    if (!listedNodes(writer.graph, parent).includes(target)) {
      writer.establish([{ type: "listing", parent, id: target }]);
    }
    return;
  }
  listUnder(writer, target, parent);
}

function createTextClauseNode(writer: Writer, parent: NodeId, text: string, bindToParent: boolean): NodeId {
  const node = newNodeId();
  if (bindToParent) {
    writer.create([
      { id: node, parent, boundOwner: parent, listed: true, nameBase: text !== "" ? [{ insert: text }] : undefined },
    ]);
    return node;
  }
  writer.create([{ id: node, parent, listed: true }]);
  if (text !== "") {
    writableName(writer.graph, node).insert(0, text);
  }
  return node;
}

/** Compiles one `SearchClauseSpec` into real graph node(s)/tuple(s) listed under `parent`. */
export function appendClauseNode(
  writer: Writer,
  parent: NodeId,
  clause: SearchClauseSpec,
  bindToParent = false,
): NodeId {
  const { graph } = writer;
  const { system } = graph;
  const boundOwner = bindToParent ? parent : undefined;

  switch (clause.type) {
    case "supertag":
      listClauseTarget(writer, parent, clause.tag, bindToParent);
      return clause.tag;
    case "hasField":
      listClauseTarget(writer, parent, clause.field, bindToParent);
      return clause.field;
    case "done": {
      const sentinel = clause.done ? system.searchDone : system.searchNotDone;
      listClauseTarget(writer, parent, sentinel, bindToParent);
      return sentinel;
    }
    case "todo":
      listClauseTarget(writer, parent, system.searchTodo, bindToParent);
      return system.searchTodo;
    case "text":
      return createTextClauseNode(writer, parent, clause.text, bindToParent);
    case "childOf":
      return createOperatorTuple(
        writer,
        parent,
        system.searchChildOf,
        [resolveSearchTargetSpec(graph, clause.parent)],
        bindToParent,
      );
    case "ownedBy":
      return createOperatorTuple(
        writer,
        parent,
        system.searchOwnedBy,
        [resolveSearchTargetSpec(graph, clause.owner)],
        bindToParent,
      );
    case "linksTo":
      return createOperatorTuple(
        writer,
        parent,
        system.searchLinksTo,
        [resolveSearchTargetSpec(graph, clause.target)],
        bindToParent,
      );
    case "field": {
      const tuple = newNodeId();
      writer.create([{ id: tuple, parent, boundOwner, listed: true, kind: "tuple", tupleDefinitionId: clause.field }]);
      switch (clause.match.kind) {
        case "defined":
          listClauseTarget(writer, tuple, system.searchDefined, bindToParent);
          break;
        case "notDefined":
          listClauseTarget(writer, tuple, system.searchNotDefined, bindToParent);
          break;
        case "set":
          listClauseTarget(writer, tuple, system.searchSet, bindToParent);
          break;
        case "notSet":
          listClauseTarget(writer, tuple, system.searchNotSet, bindToParent);
          break;
        case "equals":
          listClauseTarget(writer, tuple, resolveSearchTargetSpec(graph, clause.match.value), bindToParent);
          break;
        case "text":
          createTextClauseNode(writer, tuple, clause.match.value, bindToParent);
          break;
      }
      return tuple;
    }
    case "lt":
    case "gt": {
      const op = clause.type === "lt" ? system.searchLt : system.searchGt;
      const outer = newNodeId();
      const inner = newNodeId();
      writer.create([
        { id: outer, parent, boundOwner, listed: true, kind: "tuple", tupleDefinitionId: op },
        {
          id: inner,
          parent: outer,
          boundOwner: bindToParent ? outer : undefined,
          listed: true,
          kind: "tuple",
          tupleDefinitionId: clause.field,
        },
      ]);
      if (typeof clause.value === "string" && !graph.store.has(clause.value as NodeId)) {
        createTextClauseNode(writer, inner, clause.value, bindToParent);
      } else {
        listClauseTarget(writer, inner, clause.value as NodeId, bindToParent);
      }
      return outer;
    }
    case "and":
    case "or": {
      const op = clause.type === "and" ? system.searchAnd : system.searchOr;
      const tuple = newNodeId();
      writer.create([{ id: tuple, parent, boundOwner, listed: true, kind: "tuple", tupleDefinitionId: op }]);
      for (const sub of clause.clauses) {
        appendClauseNode(writer, tuple, sub, bindToParent);
      }
      return tuple;
    }
    case "not": {
      const tuple = newNodeId();
      writer.create([
        { id: tuple, parent, boundOwner, listed: true, kind: "tuple", tupleDefinitionId: system.searchNot },
      ]);
      appendClauseNode(writer, tuple, clause.clause, bindToParent);
      return tuple;
    }
  }
}

function createOperatorTuple(
  writer: Writer,
  parent: NodeId,
  operator: NodeId,
  targets: readonly NodeId[],
  bindToParent: boolean,
): NodeId {
  const tuple = newNodeId();
  writer.create([
    {
      id: tuple,
      parent,
      boundOwner: bindToParent ? parent : undefined,
      listed: true,
      kind: "tuple",
      tupleDefinitionId: operator,
    },
  ]);
  for (const target of targets) {
    listClauseTarget(writer, tuple, target, bindToParent);
  }
  return tuple;
}
