// Purpose: Reads published tag/field catalogs, plans existing tuples via readChildStructure, and validates disambiguated specs.

import { storedNode, type FieldDataType, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { LodeAppError, type AppErrorCandidate, type ImportNode, type TagRef } from "./contract.ts";
import { plainName } from "./reads.ts";

export type PublishedCatalog = Readonly<{
  tags: readonly { readonly id: NodeId; readonly name: string }[];
  fields: readonly {
    readonly id: NodeId;
    readonly name: string;
    readonly dataType: FieldDataType;
    readonly options: readonly { readonly id: NodeId; readonly name: string }[];
  }[];
  yes: NodeId;
  no: NodeId;
}>;

export type ExistingTuplePlan = Readonly<{
  tupleAddress: NodeAddress;
  fieldId: NodeId;
  dataType: FieldDataType;
  options: readonly { readonly id: NodeId; readonly name: string }[];
  firstValueAddress: NodeAddress | undefined;
  firstValueLength: number;
  firstValueEditable: boolean;
}>;

export function readPublishedCatalog(workspace: Workspace): PublishedCatalog {
  const tags = workspace.readPublishedSupertags().map((entry) => ({ id: entry.node, name: entry.name }));
  const fields = workspace.readPublishedFields().map((entry) => ({
    id: entry.node,
    name: entry.name,
    dataType: workspace.readFieldConfig(entry.node).dataType,
    options: workspace.readFieldOptions(entry.node).map((optId) => ({
      id: optId,
      name: plainName(workspace.readNodeHeader(optId).name),
    })),
  }));
  return { tags, fields, yes: workspace.system.yes, no: workspace.system.no };
}

export function resolveUniqueByIdOrName<T extends { readonly id: NodeId; readonly name: string }>(
  items: readonly T[],
  spec: string,
  kindLabel: string,
): T | undefined {
  const exact = items.find((entry) => entry.id === spec);
  if (exact !== undefined) {
    return exact;
  }
  const lowered = spec.toLowerCase();
  const matches = items.filter((entry) => entry.name.toLowerCase() === lowered);
  if (matches.length > 1) {
    const candidates: AppErrorCandidate[] = matches.map((entry) => ({ id: entry.id, name: entry.name }));
    throw new LodeAppError("CONFLICT", `Ambiguous ${kindLabel} "${spec}" matches ${matches.length} items`, {
      hint: `Specify the exact NodeId for this ${kindLabel} instead of its name.`,
      candidates,
    });
  }
  return matches[0];
}

export function resolveTagInCatalog(
  catalog: PublishedCatalog,
  createdTags: ReadonlyMap<string, TagRef>,
  rawTag: string,
  allowCreate: boolean,
): TagRef | undefined {
  const spec = rawTag.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const existing = resolveUniqueByIdOrName(catalog.tags, spec, "supertag") ?? createdTags.get(spec.toLowerCase());
  if (existing !== undefined) {
    return existing;
  }
  if (!allowCreate) {
    throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`, {
      hint: 'Pass "--create" to create this supertag, or run "lode tag list" to inspect existing supertags.',
    });
  }
  return undefined;
}

export function parseCheckboxValue(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (["true", "yes", "1", "on", "checked"].includes(normalized)) {
    return true;
  }
  if (["false", "no", "0", "off", "unchecked", ""].includes(normalized)) {
    return false;
  }
  throw new LodeAppError("INVALID_INPUT", `Invalid checkbox value "${raw}". Expected true/false or yes/no.`, {
    hint: "Use one of: true, false, yes, no, 1, 0.",
  });
}

export function matchOption(
  options: readonly { readonly id: NodeId; readonly name: string }[],
  rawValue: string,
): NodeId | undefined {
  const trimmed = rawValue.trim();
  return trimmed === "" ? undefined : resolveUniqueByIdOrName(options, trimmed, "field option")?.id;
}

export function planExistingTuple(workspace: Workspace, host: NodeId, rawField: string): ExistingTuplePlan | undefined {
  const spec = rawField.trim();
  const lowered = spec.toLowerCase();
  const tuples = workspace
    .readChildStructure(host)
    .filter((child) => child.isTuple && child.definition !== undefined)
    .map((child) => {
      const definition = child.definition!;
      return {
        node: child.node,
        definition,
        fieldId: storedNode(definition),
        fieldName: plainName(workspace.readNodeHeader(definition).name),
      };
    });
  const exact = tuples.find((entry) => entry.fieldId === spec);
  let matched = exact;
  if (matched === undefined) {
    const byName = tuples.filter((entry) => entry.fieldName.toLowerCase() === lowered);
    if (byName.length > 1) {
      throw new LodeAppError("CONFLICT", `Ambiguous field "${spec}" matches ${byName.length} fields on node ${host}`, {
        hint: "Specify the exact field definition NodeId instead of its name.",
        candidates: byName.map((entry) => ({ id: entry.fieldId, name: entry.fieldName })),
      });
    }
    matched = byName[0];
  }
  if (matched === undefined) {
    return undefined;
  }
  const config = workspace.readFieldConfig(matched.definition);
  const options = workspace.readFieldOptions(matched.definition).map((optId) => ({
    id: optId,
    name: plainName(workspace.readNodeHeader(optId).name),
  }));
  const firstValue = workspace.readChildStructure(matched.node)[0];
  const firstValueHeader = firstValue !== undefined ? workspace.readNodeHeader(firstValue.node) : undefined;
  return {
    tupleAddress: matched.node,
    fieldId: matched.fieldId,
    dataType: config.dataType,
    options,
    firstValueAddress: firstValue?.node,
    firstValueLength: firstValueHeader !== undefined ? plainName(firstValueHeader.name).length : 0,
    firstValueEditable: firstValueHeader?.canEditName ?? false,
  };
}

export function validateFieldWritePlan(
  catalog: PublishedCatalog,
  rawField: string,
  rawValue: string,
  existing: ExistingTuplePlan | undefined,
): void {
  const fieldSpec = rawField.trim();
  if (fieldSpec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  if (existing !== undefined) {
    if (existing.dataType === "checkbox") {
      parseCheckboxValue(rawValue);
      return;
    }
    const matchedOpt = matchOption(existing.options, rawValue);
    if (matchedOpt === undefined && existing.firstValueAddress !== undefined && !existing.firstValueEditable) {
      throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
    }
    return;
  }
  const published = resolveUniqueByIdOrName(catalog.fields, fieldSpec, "field");
  if (published?.dataType === "checkbox") {
    parseCheckboxValue(rawValue);
  } else if (published !== undefined) {
    matchOption(published.options, rawValue);
  }
}

export function validateNodeSpecs(catalog: PublishedCatalog, nodes: readonly ImportNode[]): number {
  let count = 0;
  const emptyCreated = new Map<string, TagRef>();
  const walk = (item: ImportNode): void => {
    count += 1;
    for (const tag of item.tags ?? []) {
      resolveTagInCatalog(catalog, emptyCreated, tag, true);
    }
    for (const [field, value] of Object.entries(item.fields ?? {})) {
      validateFieldWritePlan(catalog, field, value, undefined);
    }
    for (const child of item.children ?? []) {
      walk(child);
    }
  };
  for (const item of nodes) {
    walk(item);
  }
  return count;
}
