// Purpose: Applies pre-planned text edits, tag applications, and field writes inside a CommandScope.

import {
  addTag,
  create,
  createAndApplyTag,
  createTuple,
  createWithText,
  editText,
  replaceFieldValue,
  type CommandScope,
  type NodeAddress,
  type NodeId,
} from "@lode/core";
import {
  matchOption,
  parseCheckboxValue,
  resolveTagInCatalog,
  resolveUniqueByIdOrName,
  type ExistingTuplePlan,
  type PublishedCatalog,
} from "./catalog-plan.ts";
import { LodeAppError, type TagRef } from "./contract.ts";
import { todayIsoDate } from "./target.ts";

export {
  planExistingTuple,
  readPublishedCatalog,
  resolveTagInCatalog,
  validateFieldWritePlan,
  validateNodeSpecs,
  type ExistingTuplePlan,
  type PublishedCatalog,
} from "./catalog-plan.ts";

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
  const existing = resolveTagInCatalog(catalog, createdTags, spec, allowCreate);
  if (existing !== undefined) {
    const offered = addTag(scope, [host], existing.id);
    if (!offered) {
      throw new LodeAppError("FORBIDDEN", `Cannot apply tag "${spec}" to node ${host}`);
    }
    return existing;
  }
  const created = createAndApplyTag(scope, [host], spec);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create and apply tag "${spec}" on node ${host}`);
  }
  const ref: TagRef = { id: created, name: spec };
  createdTags.set(spec.toLowerCase(), ref);
  return ref;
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

  const published = resolveUniqueByIdOrName(catalog.fields, fieldSpec, "field");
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
