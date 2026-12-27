// Purpose: Applies pre-planned text edits, tags, field config patches, and typed multi-value field writes in CommandScope.

import {
  addFieldValue,
  addTag,
  appendTextFieldValue,
  createAndApplyTag,
  editText,
  ensureFieldTuple,
  replaceFieldValue,
  replaceTextFieldValue,
  type CommandScope,
  type FieldConfigPatch,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { resolveTagInCatalog, type PlannedFieldWrite, type PublishedCatalog } from "./catalog-plan.ts";
import { LodeAppError, type FieldConfigPatchInput, type TagRef } from "./contract.ts";
import { resolveSupertagTarget, stripTagPrefix, todayIsoDate } from "./target.ts";

export {
  normalizeFieldValues,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldInScope,
  resolveTagInCatalog,
  validateNodeSpecs,
  type CatalogFieldEntry,
  type HostFieldScope,
  type PlannedFieldWrite,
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
  const spec = stripTagPrefix(rawTag);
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

/** Resolves a FieldConfigPatchInput into a validated Core FieldConfigPatch before entering a write scope. */
export function resolveFieldConfigPatch(workspace: Workspace, input: FieldConfigPatchInput): FieldConfigPatch {
  if (input.minValue !== undefined && input.minValue !== null && !Number.isFinite(input.minValue)) {
    throw new LodeAppError("INVALID_INPUT", "minValue must be a finite number");
  }
  if (input.maxValue !== undefined && input.maxValue !== null && !Number.isFinite(input.maxValue)) {
    throw new LodeAppError("INVALID_INPUT", "maxValue must be a finite number");
  }
  const sourceSupertag =
    input.sourceSupertag === undefined || input.sourceSupertag === null
      ? input.sourceSupertag
      : resolveSupertagTarget(workspace, input.sourceSupertag);
  return {
    ...(input.dataType !== undefined ? { dataType: input.dataType } : {}),
    ...(input.cardinality !== undefined ? { cardinality: input.cardinality } : {}),
    ...(input.required !== undefined ? { required: input.required } : {}),
    ...(input.hideField !== undefined ? { hideField: input.hideField } : {}),
    ...(input.autocollect !== undefined ? { autocollect: input.autocollect } : {}),
    ...(sourceSupertag !== undefined ? { sourceSupertag } : {}),
    ...(input.minValue !== undefined ? { minValue: input.minValue } : {}),
    ...(input.maxValue !== undefined ? { maxValue: input.maxValue } : {}),
    ...(input.autoInit !== undefined ? { autoInit: input.autoInit } : {}),
  };
}

/** Applies a pre-planned field write inside `CommandScope`, reusing projected/optional tuples first. */
export function applyPlannedFieldWrite(scope: CommandScope, host: NodeId, plan: PlannedFieldWrite, now?: Date): NodeId {
  const tupleId = ensureFieldTuple(scope, host, plan.target, todayIsoDate(now));
  if (tupleId === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot set field "${plan.fieldName}" on node ${host}`);
  }
  plan.atoms.forEach((atom, index) => {
    const append = plan.append || index > 0;
    const ok =
      atom.kind === "ref"
        ? append
          ? addFieldValue(scope, tupleId, atom.id)
          : replaceFieldValue(scope, tupleId, atom.id)
        : atom.kind === "date"
          ? append
            ? appendTextFieldValue(scope, tupleId, atom.iso, "date")
            : replaceTextFieldValue(scope, tupleId, atom.iso, "date")
          : append
            ? appendTextFieldValue(scope, tupleId, atom.text, "plain")
            : replaceTextFieldValue(scope, tupleId, atom.text, "plain");
    // No-op when value is already equal on replace/append; only throw if tuple is invalid (handled above).
    void ok;
  });
  return tupleId;
}
