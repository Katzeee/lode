// Purpose: Builds DOM-free first-class Node picker items purely from daemon EditorPickerNodeData and scores queries via @lode/core/text-search.

import type { ReactNode } from "react";
import type { ExpandedMatchResult, FieldDataType, NodeAddress, NodeHeader, NodeId } from "@lode/core/client";
import { expandTextForSearch, scoreExpandedText } from "@lode/core/text-search";
import type { EditorPickerNodeData } from "@lode/daemon/editor-contract";
import type { SuggestionItem } from "@cairn/ui";
import type { Translator } from "../i18n/types.ts";
import { fieldDataTypeLabel } from "./field-helpers.ts";
import { plainText } from "./workspace-helpers.ts";

export type NodePickerTag = Readonly<{
  id?: NodeAddress;
  name: string;
}>;

export type NodePickerVisual =
  | Readonly<{ kind: "supertag"; node?: NodeAddress; name: string }>
  | Readonly<{ kind: "field"; dataType: FieldDataType; name: string; meta?: string }>
  | Readonly<{
      kind: "node";
      node: NodeAddress;
      header: Pick<NodeHeader, "name" | "tags" | "isSupertag" | "isFieldDefinition" | "kind">;
      name: string;
      untitled: boolean;
      tags: readonly NodePickerTag[];
      path?: string;
      description?: string;
    }>;

export type NodePickerSuggestionItem = SuggestionItem &
  Readonly<{
    nodeVisual?: NodePickerVisual;
    searchTerms?: string;
    selected?: boolean;
  }>;

export type BuildNodePickerOptions = Readonly<{
  id?: string;
  group?: string;
  selected?: boolean;
  showPath?: boolean;
  showFieldMeta?: boolean;
  trailing?: ReactNode;
}>;

function formatAncestorPath(
  labels: readonly Readonly<{ text: string; isSupertag: boolean }>[] | undefined,
  t: Translator,
): string | undefined {
  if (labels === undefined || labels.length === 0) {
    return undefined;
  }
  const formatted = labels.map((entry) => (entry.isSupertag ? t("outline.tag", entry.text) : entry.text));
  return formatted.length > 3 ? `${formatted[0]} › … › ${formatted.at(-1)}` : formatted.join(" › ");
}

/** Builds a DOM-free SuggestionItem carrying full Node identity purely from daemon `EditorPickerNodeData`. */
export function buildNodePickerItem(
  data: EditorPickerNodeData,
  t: Translator,
  options: BuildNodePickerOptions = {},
): NodePickerSuggestionItem {
  const { node, key, header, fieldConfig, ownerTagName, ancestorLabels } = data;
  const rawName = plainText(header.name).trim();
  const name = rawName || t("nav.untitled");
  const id = options.id ?? key;

  if (header.isSupertag) {
    return {
      id,
      label: t("outline.tag", name),
      group: options.group,
      trailing: options.trailing,
      selected: options.selected,
      nodeVisual: { kind: "supertag", node, name },
      searchTerms: `${name} #${name}`,
    };
  }

  if (header.isFieldDefinition && fieldConfig !== undefined) {
    const typeLabel = fieldDataTypeLabel(fieldConfig.dataType, t);
    const ownerHint =
      options.showFieldMeta && ownerTagName !== undefined && ownerTagName !== ""
        ? `${typeLabel} · ${t("outline.tag", ownerTagName)}`
        : undefined;
    const meta = ownerHint ?? typeLabel;
    return {
      id,
      label: name,
      description: meta,
      group: options.group,
      trailing: options.trailing,
      selected: options.selected,
      nodeVisual: { kind: "field", dataType: fieldConfig.dataType, name, meta },
      searchTerms: `${name} ${meta}`,
    };
  }

  const tags: readonly NodePickerTag[] = header.tags.slice(0, 3).map((tag) => ({
    id: tag.node,
    name: plainText(tag.name).trim() || t("nav.untitled"),
  }));
  const tagText = tags.map((tag) => `#${tag.name}`).join(" ");
  const path = options.showPath ? formatAncestorPath(ancestorLabels, t) : undefined;
  const description = header.description?.trim() || undefined;

  return {
    id,
    label: name,
    description: tagText === "" ? path : tagText,
    group: options.group,
    trailing: options.trailing,
    selected: options.selected,
    nodeVisual: {
      kind: "node",
      node,
      header,
      name,
      untitled: rawName === "",
      tags,
      path,
      description,
    },
    searchTerms: `${name} ${tagText} ${path ?? ""} ${description ?? ""}`,
  };
}

/** Builds a Supertag-chip visual for search results where only `(node, name)` is available. */
export function supertagPickerVisual(name: string, node?: NodeId): NodePickerVisual {
  return { kind: "supertag", node, name };
}

/**
 * Scores a `NodePickerSuggestionItem` via `@lode/core/text-search`, preferring direct label hits
 * over secondary metadata/searchTerms hits.
 */
export function scoreNodePickerQuery(item: NodePickerSuggestionItem, query: string): ExpandedMatchResult | undefined {
  const needle = query.trim();
  if (needle === "") {
    return undefined;
  }
  const labelHit = scoreExpandedText(needle, expandTextForSearch(item.label));
  const secondaryText = item.searchTerms ?? item.description;
  const secondaryRaw =
    secondaryText !== undefined && secondaryText !== item.label
      ? scoreExpandedText(needle, expandTextForSearch(secondaryText))
      : undefined;
  const secondaryHit =
    secondaryRaw === undefined ? undefined : { ...secondaryRaw, tier: Math.min(3, secondaryRaw.tier) };
  if (labelHit === undefined) {
    return secondaryHit;
  }
  if (secondaryHit === undefined) {
    return labelHit;
  }
  return labelHit.tier >= secondaryHit.tier ? labelHit : secondaryHit;
}

/** Filters and ranks Node picker items by match tier and fzy score, preserving original order on ties and empty queries. */
export function filterAndRankNodePickerItems<T extends NodePickerSuggestionItem>(
  items: readonly T[],
  query: string,
): T[] {
  if (query.trim() === "") {
    return [...items];
  }
  const ranked: { item: T; hit: ExpandedMatchResult; index: number }[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const hit = scoreNodePickerQuery(item, query);
    if (hit !== undefined) {
      ranked.push({ item, hit, index });
    }
  }
  ranked.sort(
    (left, right) => right.hit.tier - left.hit.tier || right.hit.score - left.hit.score || left.index - right.index,
  );
  return ranked.map((entry) => entry.item);
}

/** Matches a query against a NodePickerSuggestionItem via `@lode/core/text-search`. */
export function matchesNodePickerQuery(item: NodePickerSuggestionItem, query: string): boolean {
  return query.trim() === "" || scoreNodePickerQuery(item, query) !== undefined;
}
