// Purpose: Builds DOM-free first-class Node picker data (Supertag identity, Field data-type/owner metadata, Node tags, optional path) and query matching shared across all node pickers.

import type { ReactNode } from "react";
import {
  addressKey,
  expandTextForSearch,
  scoreExpandedText,
  type FieldDataType,
  type NodeAddress,
  type NodeHeader,
  type NodeId,
  type Workspace,
} from "@lode/core";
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

function compactAncestorPath(replica: Workspace, node: NodeAddress, t: Translator): string | undefined {
  const ancestors = [...replica.readAncestors(node)].reverse();
  const labels: string[] = [];
  for (let i = 0; i < ancestors.length; i += 1) {
    const ancestor = ancestors[i]!;
    const header = replica.readNodeHeader(ancestor);
    if (header.containerRole !== undefined) {
      continue;
    }
    const next: NodeAddress = i + 1 < ancestors.length ? ancestors[i + 1]! : node;
    const nextHeader = replica.readNodeHeader(next);
    if (
      nextHeader.isFieldDefinition &&
      header.definition !== undefined &&
      addressKey(header.definition) === addressKey(next)
    ) {
      continue;
    }
    const raw = plainText(header.name).trim();
    if (raw === "") {
      continue;
    }
    labels.push(header.isSupertag ? t("outline.tag", raw) : raw);
  }
  if (labels.length === 0) {
    return undefined;
  }
  return labels.length > 3 ? `${labels[0]} › … › ${labels.at(-1)}` : labels.join(" › ");
}

/** Builds a DOM-free SuggestionItem carrying full Node identity (Supertag, Field data type, applied tags, optional path). */
export function buildNodePickerItem(
  replica: Workspace,
  node: NodeAddress,
  t: Translator,
  options: BuildNodePickerOptions = {},
): NodePickerSuggestionItem {
  const header = replica.readNodeHeader(node);
  const rawName = plainText(header.name).trim();
  const name = rawName || t("nav.untitled");
  const id = options.id ?? addressKey(node);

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

  if (header.isFieldDefinition) {
    const config = replica.readFieldConfig(node);
    const typeLabel = fieldDataTypeLabel(config.dataType, t);
    let ownerHint: string | undefined;
    if (options.showFieldMeta) {
      const ancestors = replica.readAncestors(node);
      const ownerTag = ancestors.find((ancestor) => replica.readNodeHeader(ancestor).isSupertag);
      if (ownerTag !== undefined) {
        const tagName = plainText(replica.readNodeHeader(ownerTag).name).trim();
        if (tagName !== "") {
          ownerHint = `${typeLabel} · ${t("outline.tag", tagName)}`;
        }
      }
    }
    const meta = ownerHint ?? typeLabel;
    return {
      id,
      label: name,
      description: meta,
      group: options.group,
      trailing: options.trailing,
      selected: options.selected,
      nodeVisual: { kind: "field", dataType: config.dataType, name, meta },
      searchTerms: `${name} ${meta}`,
    };
  }

  const tags: readonly NodePickerTag[] = header.tags.slice(0, 3).map((tag) => ({
    id: tag.node,
    name: plainText(tag.name).trim() || t("nav.untitled"),
  }));
  const tagText = tags.map((tag) => `#${tag.name}`).join(" ");
  const path = options.showPath ? compactAncestorPath(replica, node, t) : undefined;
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

/** Builds a Supertag-chip visual for search results where only `(node, name)` is available without a local replica read. */
export function supertagPickerVisual(name: string, node?: NodeId): NodePickerVisual {
  return { kind: "supertag", node, name };
}

/** Matches a query against a NodePickerSuggestionItem via the unified text-search kernel (fuzzy, pinyin, kana/romaji, acronyms). */
export function matchesNodePickerQuery(item: NodePickerSuggestionItem, query: string): boolean {
  const needle = query.trim();
  if (needle === "") {
    return true;
  }
  return item.searchTerms !== undefined
    ? scoreExpandedText(needle, expandTextForSearch(item.searchTerms)) !== undefined
    : scoreExpandedText(needle, expandTextForSearch(item.label)) !== undefined ||
        (item.description !== undefined &&
          scoreExpandedText(needle, expandTextForSearch(item.description)) !== undefined);
}
