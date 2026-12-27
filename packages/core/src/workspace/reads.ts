// Purpose: Exposes the committed read surface of a Workspace replica over its graph, fields, views, search, and navigation.

import { readDoneState, readDoneStateMapping } from "../done/reads.ts";
import type { EffectiveDoneMapping, EffectiveDoneState } from "../done/types.ts";
import {
  isTupleVertical,
  readAutoCollectedFieldValues,
  readFieldConfig,
  readFieldOptions,
  readFieldUsage,
} from "../fields/reads.ts";
import type { FieldConfig, FieldUsage, FieldValidationResult } from "../fields/types.ts";
import {
  formatFieldValue,
  isFieldValueEmpty,
  isFieldVisibilityConfiguration,
  isOwnTemplateField,
  shouldHideField,
  validateFieldValue,
} from "../fields/validate.ts";
import { fieldOptionsContainerOf, fieldOptionSourcesContainerOf } from "../graph/field-containers.ts";
import { homepageContainerOf } from "../graph/homepage.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { optionalFieldsContainerOf, type OptionalFieldEntry } from "../graph/optional-fields.ts";
import type { SystemNodes } from "../graph/system-nodes.ts";
import type { JournalDate, JournalGranularity } from "../journal/date.ts";
import { canEditTableColumnName } from "../operations/command-guards.ts";
import { canCompleteInlineMention, isInlineMentionTarget } from "../operations/mention-lines.ts";
import { offersTextTagging, offersTypedTag } from "../operations/tag-guards.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import {
  readAvailableOptionalFields,
  readCandidateFields,
  readSupertagOptionalFields,
} from "../projection/optional-fields.ts";
import { contextOf, project } from "../projection/proxy.ts";
import { resolveAddress, stableNodeId } from "../projection/resolve.ts";
import {
  describeSearchExpression,
  readLiveSearch,
  searchExpressionAt,
  type LiveSearch,
  type SearchMatch,
  type SearchOptions,
} from "../search/reads.ts";
import { evaluateSearchClauses } from "../search/eval-spec.ts";
import type { SearchClauseSpec } from "../search/query.ts";
import { support, workspaceEditors } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { readNodeView, readViewItems, type NodeViewItems } from "../views/reads.ts";
import type { EffectiveNodeView } from "../views/view.ts";
import { readAncestors } from "./ancestors.ts";
import { readNodeDebugSnapshot, type NodeDebugSnapshot } from "./debug.ts";
import { readAllFieldDefinitions, type FieldDefinitionCatalogEntry } from "./field-catalog.ts";
import { readSupertagHomepage, type SupertagHomepage } from "./homepage.ts";
import { adjacentJournalDate, findAdjacentJournalPart, findJournalPart, readJournalDate } from "./journal.ts";
import { readJournalDefaultTags } from "./journal-defaults.ts";
import { readNavigation, type NavigationList } from "./navigation.ts";
import { readTableCellTuple, type TableCellTuple } from "./table-cells.ts";
import {
  readChildStructure,
  readNodeHeader,
  readOutline,
  readSidebarRows,
  type NodeHeader,
  type Outline,
  type OutlineChildSummary,
} from "./outline.ts";
import * as searchReads from "./search.ts";
import type { ExpandedSearchCandidate, SearchEntry, SearchIndexRecord, TextTagSuggestions } from "./search.ts";

/** Committed read methods inherited by `Workspace`; subclasses supply the graph and open/committed guard. */
export abstract class WorkspaceReads {
  abstract readonly system: SystemNodes;
  protected abstract committedGraph(): Graph;

  readNodeHeader(address: NodeAddress): NodeHeader {
    return readNodeHeader(this.committedGraph(), address);
  }

  /** Read-only CRDT debug snapshot of physical ownership, typed facts, hidden containers, and children. */
  readNodeDebugSnapshot(address: NodeAddress, accountId?: string): NodeDebugSnapshot {
    return readNodeDebugSnapshot(this.committedGraph(), address, accountId);
  }

  /** Resolves or projects a Table cell tuple for `(row, fieldId)` so empty cells materialize atomically on first edit. */
  readTableCellTuple(row: NodeAddress, fieldId: NodeId): TableCellTuple | undefined {
    return readTableCellTuple(this.committedGraph(), row, fieldId);
  }

  /** Whether a Table column header may rename `fieldId` in place under `tableNode` / `supertag`. */
  canEditTableColumnName(tableNode: NodeAddress, fieldId: NodeId, supertag?: NodeAddress): boolean {
    return canEditTableColumnName(this.committedGraph(), tableNode, fieldId, supertag);
  }

  /** The exact NodeId this address holds now or will allocate on next materialization (generation-aware). */
  readStableId(address: NodeAddress): NodeId {
    return stableNodeId(this.committedGraph(), address);
  }

  /** Physical owners, nearest first, excluding the subject and stopping at Home, Schema, Trash or root. */
  readAncestors(address: NodeAddress): NodeId[] {
    return readAncestors(this.committedGraph(), address);
  }

  readJournalDate(address: NodeAddress): JournalDate | undefined {
    return readJournalDate(this.committedGraph(), address);
  }

  adjacentJournalDate(address: NodeAddress, offset: number): JournalDate | undefined {
    return adjacentJournalDate(this.committedGraph(), address, offset);
  }

  findAdjacentJournalPart(address: NodeAddress, offset: number): NodeId | undefined {
    return findAdjacentJournalPart(this.committedGraph(), address, offset);
  }

  readJournalDefaultTags(granularity: JournalGranularity): NodeId[] {
    return readJournalDefaultTags(this.committedGraph(), granularity);
  }

  findJournalPart(date: string, granularity: JournalGranularity = "day"): NodeId | undefined {
    return findJournalPart(this.committedGraph(), date, granularity);
  }

  readNavigation(list: NavigationList): NodeReference[] {
    return readNavigation(this.committedGraph(), list);
  }

  canNavigateTo(node: NodeId): boolean {
    return canNavigateTo(this.committedGraph(), node);
  }

  readPublishedSupertags(): SearchEntry[] {
    return searchReads.readPublishedSupertags(this.committedGraph());
  }

  readPublishedFields(): SearchEntry[] {
    return searchReads.readPublishedFields(this.committedGraph());
  }

  readAllFieldDefinitions(): FieldDefinitionCatalogEntry[] {
    return readAllFieldDefinitions(this.committedGraph());
  }

  isInsideSearchExpression(address: NodeAddress): boolean {
    const graph = this.committedGraph();
    return isInsideSearchExpression(graph, storedNode(resolveAddress(graph, address)));
  }

  readLiveSearch(address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
    return readLiveSearch(this.committedGraph(), address, options);
  }

  evaluateSearchClauses(clauses: readonly SearchClauseSpec[], options?: SearchOptions): SearchMatch[] {
    return evaluateSearchClauses(this.committedGraph(), clauses, options);
  }

  readSearchExpressionContainer(address: NodeAddress): NodeAddress | undefined {
    return searchExpressionAt(this.committedGraph(), address);
  }

  describeSearchExpression(address: NodeAddress): string {
    return describeSearchExpression(this.committedGraph(), address);
  }

  readFieldConfig(address: NodeAddress): FieldConfig {
    return readFieldConfig(this.committedGraph(), address);
  }

  readFieldOptions(fieldAddress: NodeAddress): NodeId[] {
    return readFieldOptions(this.committedGraph(), fieldAddress);
  }

  readAutoCollectedFieldValues(fieldAddress: NodeAddress): NodeId[] {
    return readAutoCollectedFieldValues(this.committedGraph(), fieldAddress);
  }

  readFieldOptionsContainer(field: NodeAddress): NodeAddress | undefined {
    const graph = this.committedGraph();
    const resolved = resolveAddress(graph, field);
    const container = fieldOptionsContainerOf(graph, storedNode(resolved));
    return container === undefined
      ? undefined
      : isProjected(resolved)
        ? project(graph, contextOf(resolved), container)
        : container;
  }

  readFieldOptionSourcesContainer(field: NodeAddress): NodeAddress | undefined {
    const graph = this.committedGraph();
    const resolved = resolveAddress(graph, field);
    const container = fieldOptionSourcesContainerOf(graph, storedNode(resolved));
    return container === undefined
      ? undefined
      : isProjected(resolved)
        ? project(graph, contextOf(resolved), container)
        : container;
  }

  readSupertagOptionalFieldsContainer(supertag: NodeAddress): NodeAddress | undefined {
    const graph = this.committedGraph();
    const resolved = resolveAddress(graph, supertag);
    const container = optionalFieldsContainerOf(graph, storedNode(resolved));
    return container === undefined
      ? undefined
      : isProjected(resolved)
        ? project(graph, contextOf(resolved), container)
        : container;
  }

  readSupertagHomepageContainer(supertag: NodeAddress): NodeAddress | undefined {
    const graph = this.committedGraph();
    const resolved = resolveAddress(graph, supertag);
    const container = homepageContainerOf(graph, storedNode(resolved));
    return container === undefined
      ? undefined
      : isProjected(resolved)
        ? project(graph, contextOf(resolved), container)
        : container;
  }

  validateFieldValue(tupleAddress: NodeAddress): FieldValidationResult | undefined {
    return validateFieldValue(this.committedGraph(), tupleAddress);
  }

  formatFieldValue(tupleAddress: NodeAddress): string {
    return formatFieldValue(this.committedGraph(), tupleAddress);
  }

  isFieldValueEmpty(tupleAddress: NodeAddress): boolean {
    return isFieldValueEmpty(this.committedGraph(), tupleAddress);
  }

  isFieldVisibilityConfiguration(host: NodeAddress): boolean {
    return isFieldVisibilityConfiguration(this.committedGraph(), host);
  }

  isOwnTemplateField(host: NodeAddress, tupleAddress: NodeAddress): boolean {
    return isOwnTemplateField(this.committedGraph(), host, tupleAddress);
  }

  shouldHideField(
    tupleAddress: NodeAddress,
    options?: { readonly host?: NodeAddress; readonly isTemplateOrConfig?: boolean },
  ): boolean {
    return shouldHideField(this.committedGraph(), tupleAddress, options);
  }

  isTupleVertical(tupleAddress: NodeAddress): boolean {
    return isTupleVertical(this.committedGraph(), tupleAddress);
  }

  readFieldUsage(fieldAddress: NodeAddress): FieldUsage {
    return readFieldUsage(this.committedGraph(), fieldAddress);
  }

  readNodeView(address: NodeAddress, accountId?: string): EffectiveNodeView {
    return readNodeView(this.committedGraph(), address, accountId);
  }

  /** Registered editor account ids for this workspace, in deterministic sorted order. */
  readWorkspaceEditors(): string[] {
    return workspaceEditors.readAll(this.committedGraph().store, this.system.root);
  }

  /**
   * Matches the reference system's `shouldCreateUserView()`: personal view overrides apply only when
   * 2 or more editors collaborate in a workspace; single-user workspaces edit shared defaults directly.
   */
  usesPersonalViews(): boolean {
    return this.readWorkspaceEditors().length >= 2;
  }

  readViewItems(address: NodeAddress, accountId?: string, options?: SearchOptions): NodeViewItems {
    return readViewItems(this.committedGraph(), address, accountId, options);
  }

  readSupertagHomepage(address: NodeAddress, accountId?: string): SupertagHomepage | undefined {
    return readSupertagHomepage(this.committedGraph(), address, accountId);
  }

  readSupertagOptionalFields(address: NodeAddress): OptionalFieldEntry[] {
    return readSupertagOptionalFields(this.committedGraph(), address);
  }

  readAvailableOptionalFields(address: NodeAddress): OptionalFieldEntry[] {
    return readAvailableOptionalFields(this.committedGraph(), address);
  }

  readCandidateFields(address: NodeAddress): NodeId[] {
    return readCandidateFields(this.committedGraph(), address);
  }

  readDoneState(address: NodeAddress): EffectiveDoneState {
    return readDoneState(this.committedGraph(), address);
  }

  readDoneStateMapping(address: NodeAddress): EffectiveDoneMapping {
    return readDoneStateMapping(this.committedGraph(), address);
  }

  /** Whether the text classifier can create a tag here, or offer an existing candidate. */
  canTagFromText(host: NodeAddress, tag?: NodeId): boolean {
    const graph = this.committedGraph();
    return tag === undefined ? offersTextTagging(graph, host) : offersTypedTag(graph, host, tag);
  }

  /** Whether inline `@` mention completion is allowed on `host` (within optional `parent`), or can target `target`. */
  canMentionFromText(host: NodeAddress, target?: NodeId, parent?: NodeAddress): boolean {
    const graph = this.committedGraph();
    return target === undefined
      ? canCompleteInlineMention(graph, host, parent)
      : canCompleteInlineMention(graph, host, parent) && isInlineMentionTarget(graph, host, target);
  }

  readTextTagSuggestions(host: NodeAddress, matches: Iterable<SearchEntry>, limit: number): TextTagSuggestions {
    return searchReads.readTextTagSuggestions(this.committedGraph(), host, matches, limit);
  }

  readLocalTextTagSuggestions(host: NodeAddress, query: string, limit: number): TextTagSuggestions {
    return searchReads.readLocalTextTagSuggestions(this.committedGraph(), host, query, limit);
  }

  readInlineMentionSuggestions(
    host: NodeAddress,
    query: string,
    matches: Iterable<ExpandedSearchCandidate>,
    limit: number,
    parent?: NodeAddress,
  ) {
    return searchReads.readInlineMentionSuggestions(this.committedGraph(), host, query, matches, limit, parent);
  }

  readLocalInlineMentionSuggestions(host: NodeAddress, query: string, limit: number, parent?: NodeAddress) {
    return searchReads.readLocalInlineMentionSuggestions(this.committedGraph(), host, query, limit, parent);
  }

  /** Filters per-workspace recently visited nodes into valid empty-query `@` mention candidates. */
  readRecentInlineMentionSuggestions(
    host: NodeAddress,
    recent: readonly NodeId[],
    limit: number,
    parent?: NodeAddress,
  ) {
    return searchReads.readRecentInlineMentionSuggestions(this.committedGraph(), host, recent, limit, parent);
  }

  searchIndexNodes(): IterableIterator<NodeId> {
    return this.committedGraph().store.ownership.ids();
  }

  readSearchIndexRecord(node: NodeId): SearchIndexRecord {
    return searchReads.readSearchIndexRecord(this.committedGraph(), node);
  }

  /** Direct support as observed by index dependencies, independent of the supporting command's identity. */
  readSearchIndexSupport(node: NodeId): boolean {
    return support.read(this.committedGraph().store, node);
  }

  readOutline(address: NodeAddress): Outline {
    return readOutline(this.committedGraph(), address);
  }

  readChildStructure(address: NodeAddress): OutlineChildSummary[] {
    return readChildStructure(this.committedGraph(), address);
  }

  readSidebarRows(address: NodeAddress): Outline["rows"] {
    return readSidebarRows(this.committedGraph(), address);
  }
}
