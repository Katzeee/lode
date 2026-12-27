// Purpose: Defines plan+commit App API operations for attaching, removing, and moving template/optional fields on Supertags.

import {
  addFieldOption,
  addOptionalField,
  configureField,
  createFieldDefinition,
  createOptionalField,
  createTupleWithField,
  makeFieldDiscoverable,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  removeSupertagField,
  setFieldValues,
  storedNode,
  type FieldConfigPatch,
  type FieldDataType,
  type FieldValueAtom,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError } from "./contract.ts";
import {
  readFieldOptionItems,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldConfigPatch,
  type CatalogFieldEntry,
} from "./field-write.ts";
import { writeOp } from "./op-types.ts";
import { plainName } from "./reads.ts";
import {
  assertEnumValue,
  normalizeFieldValues,
  normalizeIsoDateValue,
  parseCheckboxLiteral,
  resolveFieldTarget,
  resolveSupertagTarget,
  resolveUniqueEntity,
} from "./resolve.ts";
import { readFieldDetail } from "./schema-reads.ts";
import { todayIsoDate } from "./target.ts";

type PlannedDefaultAtom = FieldValueAtom | Readonly<{ kind: "newOption"; index: number }>;

const FIELD_MOVE_MODES = ["to-optional", "to-template"] as const;

function hasDirectSupertagField(workspace: Workspace, tagId: NodeId, fieldId: NodeId): boolean {
  return (
    workspace.readSupertagOptionalFields(tagId).some((entry) => !entry.inherited && entry.field === fieldId) ||
    workspace
      .readChildStructure(tagId)
      .some(
        (child) =>
          child.direct && child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldId,
      )
  );
}

function planDefaultAtoms(
  dataType: FieldDataType,
  existingOptions: readonly { readonly id: NodeId; readonly name: string }[],
  newOptions: readonly string[],
  yesNo: Readonly<{ yes: NodeId; no: NodeId }>,
  rawValues: readonly string[],
): PlannedDefaultAtom[] {
  const candidates = [
    ...existingOptions.map((opt) => ({ id: opt.id, name: opt.name, newIndex: undefined as number | undefined })),
    ...newOptions.map((name, index) => ({ id: `new:${index}` as NodeId, name, newIndex: index })),
  ];
  return rawValues.map((rawValue): PlannedDefaultAtom => {
    if (dataType === "checkbox") {
      return { kind: "ref", id: parseCheckboxLiteral(rawValue) ? yesNo.yes : yesNo.no };
    }
    if (dataType === "date") {
      return { kind: "date", iso: normalizeIsoDateValue(rawValue) };
    }
    const trimmed = rawValue.trim();
    const matched = trimmed === "" ? undefined : resolveUniqueEntity(candidates, trimmed, "field option");
    if (matched === undefined) {
      return { kind: "text", text: rawValue };
    }
    return matched.newIndex !== undefined
      ? { kind: "newOption", index: matched.newIndex }
      : { kind: "ref", id: matched.id };
  });
}

export const TAG_FIELD_OPS = {
  "tag.field.add": writeOp<
    "tag.field.add",
    {
      tagId: NodeId;
      fieldSpec: string;
      optional: boolean;
      existing: CatalogFieldEntry | undefined;
      configPatch: FieldConfigPatch | undefined;
      newOptions: readonly string[];
      defaultAtoms: readonly PlannedDefaultAtom[] | undefined;
    }
  >(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const fieldSpec = params.field.trim();
      if (fieldSpec === "") {
        throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
      }
      const optional = params.optional === true;
      const catalog = readPublishedCatalog(workspace);
      const tagScope = readHostFieldScope(workspace, catalog, tagId);
      const existing =
        catalog.fieldById.get(fieldSpec as NodeId) ??
        resolveUniqueEntity(tagScope.templateFields, fieldSpec, "field") ??
        resolveUniqueEntity(tagScope.optionalFields, fieldSpec, "optional field") ??
        resolveUniqueEntity(catalog.fields, fieldSpec, "field");
      if (existing !== undefined && hasDirectSupertagField(workspace, tagId, existing.id)) {
        throw new LodeAppError(
          "CONFLICT",
          `Field "${existing.name}" (${existing.id}) is already on supertag ${tagId}`,
          {
            hint: 'Use "lode field config" to update it, or "lode tag field move" to switch template/optional.',
          },
        );
      }
      const configPatch = params.config !== undefined ? resolveFieldConfigPatch(workspace, params.config) : undefined;
      const effectiveDataType: FieldDataType = configPatch?.dataType ?? existing?.dataType ?? "plain";
      const newOptions = (params.options ?? []).map((opt) => {
        const trimmed = opt.trim();
        if (trimmed === "") {
          throw new LodeAppError("INVALID_INPUT", "Option name must not be empty");
        }
        return trimmed;
      });
      let defaultAtoms: PlannedDefaultAtom[] | undefined;
      if (params.defaultValue !== undefined) {
        const rawDefaults = normalizeFieldValues(params.defaultValue);
        if (rawDefaults.length === 0) {
          throw new LodeAppError("INVALID_INPUT", "defaultValue must not be empty when provided");
        }
        const existingOptions =
          existing !== undefined && effectiveDataType !== "checkbox" && effectiveDataType !== "date"
            ? readFieldOptionItems(workspace, existing.id)
            : [];
        defaultAtoms = planDefaultAtoms(effectiveDataType, existingOptions, newOptions, catalog, rawDefaults);
      }
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would add ${optional ? "optional " : ""}field "${fieldSpec}" to supertag ${tagId}.`,
        },
        plan: { tagId, fieldSpec, optional, existing, configPatch, newOptions, defaultAtoms },
      };
    },
    ({ workspace, origin, now }, plan, params) => {
      const { tagId, fieldSpec, optional, existing, configPatch, newOptions, defaultAtoms } = plan;
      const { tupleId, fieldId } = workspace.executeWithOrigin(origin, (scope) => {
        let createdTuple: NodeId | undefined;
        let resolvedFieldId: NodeId | undefined;
        if (optional) {
          if (existing !== undefined) {
            createdTuple = addOptionalField(scope, tagId, existing.id);
            resolvedFieldId = existing.id;
          } else if (params.publish) {
            const pubId = createFieldDefinition(scope, fieldSpec, configPatch);
            if (pubId !== undefined) {
              createdTuple = addOptionalField(scope, tagId, pubId);
              resolvedFieldId = pubId;
            }
          } else {
            const res = createOptionalField(scope, tagId, fieldSpec);
            createdTuple = res?.tuple;
            resolvedFieldId = res?.field;
          }
          if (
            resolvedFieldId !== undefined &&
            configPatch !== undefined &&
            !(existing === undefined && params.publish)
          ) {
            configureField(scope, resolvedFieldId, configPatch);
          }
        } else if (existing === undefined && params.publish) {
          const pubId = createFieldDefinition(scope, fieldSpec, configPatch);
          if (pubId !== undefined) {
            createdTuple = createTupleWithField(scope, tagId, { id: pubId }, "", todayIsoDate(now))?.tuple;
            resolvedFieldId = pubId;
          }
        } else {
          const defSpec = existing !== undefined ? { id: existing.id } : { name: fieldSpec };
          const res = createTupleWithField(scope, tagId, defSpec, "", todayIsoDate(now), undefined, configPatch);
          createdTuple = res?.tuple;
          resolvedFieldId = res?.field;
        }
        if (createdTuple === undefined || resolvedFieldId === undefined) {
          throw new LodeAppError("CONFLICT", `Could not attach field "${fieldSpec}" to supertag ${tagId}`);
        }
        const createdOptionIds = newOptions.map((optName) => {
          const optId = addFieldOption(scope, resolvedFieldId, optName);
          if (optId === undefined) {
            throw new LodeAppError("FORBIDDEN", `Could not add option "${optName}" to field ${resolvedFieldId}`);
          }
          return optId;
        });
        if (existing !== undefined && params.publish) {
          makeFieldDiscoverable(scope, resolvedFieldId);
        }
        if (defaultAtoms !== undefined) {
          const atoms: FieldValueAtom[] = defaultAtoms.map((atom) =>
            atom.kind === "newOption" ? { kind: "ref", id: createdOptionIds[atom.index]! } : atom,
          );
          setFieldValues(scope, createdTuple, atoms);
        }
        return { tupleId: createdTuple, fieldId: resolvedFieldId };
      });
      return {
        tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) },
        tupleId,
        field: readFieldDetail(workspace, fieldId),
        optional,
      };
    },
  ),

  "tag.field.remove": writeOp<"tag.field.remove", { tagId: NodeId; tagName: string; fieldId: NodeId }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tagName = plainName(workspace.readNodeHeader(tagId).name);
      const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
      const wouldApply = hasDirectSupertagField(workspace, tagId, fieldId);
      return {
        preview: {
          wouldApply,
          target: tagId,
          summary: wouldApply
            ? `Would remove field ${fieldId} from supertag ${tagId}.`
            : `Field ${fieldId} is not directly attached to supertag ${tagId}.`,
        },
        plan: { tagId, tagName, fieldId },
      };
    },
    ({ workspace, origin }, { tagId, tagName, fieldId }) => {
      const removed = workspace.executeWithOrigin(origin, (scope) => removeSupertagField(scope, tagId, fieldId));
      return { tag: { id: tagId, name: tagName }, fieldId, removed };
    },
  ),

  "tag.field.move": writeOp<
    "tag.field.move",
    { tagId: NodeId; tagName: string; fieldId: NodeId; mode: (typeof FIELD_MOVE_MODES)[number] }
  >(
    ({ workspace }, params) => {
      const mode = assertEnumValue(FIELD_MOVE_MODES, params.mode, "mode");
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tagName = plainName(workspace.readNodeHeader(tagId).name);
      const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would move field ${fieldId} on supertag ${tagId} (${mode}).`,
        },
        plan: { tagId, tagName, fieldId, mode },
      };
    },
    ({ workspace, origin }, { tagId, tagName, fieldId, mode }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) =>
        mode === "to-optional"
          ? moveFieldToOptional(scope, tagId, fieldId)
          : promoteOptionalFieldToTemplate(scope, tagId, fieldId),
      );
      return { tag: { id: tagId, name: tagName }, fieldId, changed };
    },
  ),
};
