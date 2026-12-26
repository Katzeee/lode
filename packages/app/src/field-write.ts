// Purpose: Plans and applies text edits, tag resolution, and field writes without reading inside an open command transaction.

import {
  addTag,
  create,
  createAndApplyTag,
  createTuple,
  createWithText,
  editText,
  replaceFieldValue,
  storedNode,
  type CommandScope,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError, type TagRef } from "./contract.ts";
import { plainName } from "./reads.ts";
import { todayIsoDate } from "./target.ts";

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

export function planExistingTuple(workspace: Workspace, host: NodeId, rawField: string): ExistingTuplePlan | undefined {
  const spec = rawField.trim();
  const lowered = spec.toLowerCase();
  const row = workspace
    .readOutline(host)
    .rows.find(
      (candidate) =>
        candidate.kind === "tuple" &&
        candidate.definition !== undefined &&
        (storedNode(candidate.definition) === spec || plainName(candidate.name).toLowerCase() === lowered),
    );
  if (row?.definition === undefined) {
    return undefined;
  }
  const fieldId = storedNode(row.definition);
  const config = workspace.readFieldConfig(row.definition);
  const options = workspace.readFieldOptions(row.definition).map((optId) => ({
    id: optId,
    name: plainName(workspace.readNodeHeader(optId).name),
  }));
  const firstValue = workspace.readOutline(row.node).rows[0];
  const firstValueHeader = firstValue !== undefined ? workspace.readNodeHeader(firstValue.node) : undefined;
  return {
    tupleAddress: row.node,
    fieldId,
    dataType: config.dataType,
    options,
    firstValueAddress: firstValue?.node,
    firstValueLength: firstValueHeader !== undefined ? plainName(firstValueHeader.name).length : 0,
    firstValueEditable: firstValueHeader?.canEditName ?? false,
  };
}

export function applyTextReplacement(
  scope: CommandScope,
  address: NodeAddress,
  currentLength: number,
  canEdit: boolean,
  nextText: string,
): NodeAddress {
  if (!canEdit) {
    throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
  }
  const delta = [
    ...(currentLength > 0 ? [{ delete: currentLength }] : []),
    ...(nextText !== "" ? [{ insert: nextText }] : []),
  ];
  if (delta.length === 0) {
    return address;
  }
  const edited = editText(scope, address, delta);
  if (edited === undefined) {
    throw new LodeAppError("FORBIDDEN", "Node text could not be updated");
  }
  return edited;
}

export function applyPlannedTag(
  catalog: PublishedCatalog,
  createdTags: Map<string, TagRef>,
  scope: CommandScope,
  host: NodeId,
  rawTag: string,
  allowCreate: boolean,
): TagRef {
  const spec = rawTag.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const lowered = spec.toLowerCase();
  const existing =
    catalog.tags.find((entry) => entry.id === spec || entry.name.toLowerCase() === lowered) ?? createdTags.get(lowered);
  if (existing !== undefined) {
    const offered = addTag(scope, [host], existing.id);
    if (!offered) {
      throw new LodeAppError("FORBIDDEN", `Cannot apply tag "${spec}" to node ${host}`);
    }
    return existing;
  }
  if (!allowCreate) {
    throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`);
  }
  const created = createAndApplyTag(scope, [host], spec);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create and apply tag "${spec}" on node ${host}`);
  }
  const ref: TagRef = { id: created, name: spec };
  createdTags.set(lowered, ref);
  return ref;
}

export function parseCheckboxValue(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (["true", "yes", "1", "on", "checked"].includes(normalized)) {
    return true;
  }
  if (["false", "no", "0", "off", "unchecked", ""].includes(normalized)) {
    return false;
  }
  throw new LodeAppError("INVALID_INPUT", `Invalid checkbox value "${raw}". Expected true/false or yes/no.`);
}

export function applyPlannedFieldWrite(
  catalog: PublishedCatalog,
  scope: CommandScope,
  host: NodeId,
  rawField: string,
  rawValue: string,
  existing: ExistingTuplePlan | undefined,
  now?: Date,
): NodeId | undefined {
  const fieldSpec = rawField.trim();
  if (fieldSpec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  if (existing !== undefined) {
    if (existing.dataType === "checkbox") {
      const targetValue = parseCheckboxValue(rawValue) ? catalog.yes : catalog.no;
      replaceFieldValue(scope, existing.tupleAddress, targetValue);
      return existing.fieldId;
    }
    const matchedOpt = matchOption(existing.options, rawValue);
    if (matchedOpt !== undefined) {
      replaceFieldValue(scope, existing.tupleAddress, matchedOpt);
      return existing.fieldId;
    }
    if (existing.firstValueAddress !== undefined) {
      applyTextReplacement(
        scope,
        existing.firstValueAddress,
        existing.firstValueLength,
        existing.firstValueEditable,
        rawValue,
      );
      return existing.fieldId;
    }
    const createdValue =
      rawValue === ""
        ? create(scope, existing.tupleAddress)
        : createWithText(scope, existing.tupleAddress, [{ insert: rawValue }]);
    if (createdValue === undefined) {
      throw new LodeAppError("FORBIDDEN", "Cannot write value to this field");
    }
    return existing.fieldId;
  }

  const lowered = fieldSpec.toLowerCase();
  const published = catalog.fields.find((entry) => entry.id === fieldSpec || entry.name.toLowerCase() === lowered);
  const defSpec = published !== undefined ? { id: published.id } : { name: fieldSpec };
  const isCheckbox = published?.dataType === "checkbox";
  const matchedOption = published !== undefined ? matchOption(published.options, rawValue) : undefined;
  const initialValue = isCheckbox || matchedOption !== undefined ? "" : rawValue;
  const createdTuple = createTuple(scope, host, defSpec, initialValue, todayIsoDate(now));
  if (createdTuple === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot set field "${fieldSpec}" on node ${host}`);
  }
  if (isCheckbox) {
    const targetValue = parseCheckboxValue(rawValue) ? catalog.yes : catalog.no;
    replaceFieldValue(scope, createdTuple, targetValue);
  } else if (matchedOption !== undefined) {
    replaceFieldValue(scope, createdTuple, matchedOption);
  }
  return published?.id;
}

function matchOption(
  options: readonly { readonly id: NodeId; readonly name: string }[],
  rawValue: string,
): NodeId | undefined {
  const trimmed = rawValue.trim();
  const lowered = trimmed.toLowerCase();
  return options.find((opt) => opt.id === trimmed || opt.name.toLowerCase() === lowered)?.id;
}
