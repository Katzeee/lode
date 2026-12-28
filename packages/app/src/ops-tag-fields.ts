// Purpose: Defines plan+commit App API operations for attaching, removing, and moving template/optional fields on Supertags.

import {
  addFieldOption,
  addOptionalField,
  configureField,
  createOptionalField,
  createTupleWithField,
  localIsoDate,
  makeFieldDiscoverable,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  removeSupertagField,
  storedNode,
  type FieldConfigPatch,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError } from "./contract.ts";
import {
  resolveFieldInScope,
  readHostFieldScope,
  readPublishedCatalog,
  type CatalogFieldEntry,
} from "./field-write.ts";
import { planFieldAtoms, applyFieldAtoms, type PlannedAtom } from "./field-atoms.ts";
import { writeOp } from "./op-types.ts";
import { plainName } from "./reads.ts";
import {
  assertEnumValue,
  normalizeFieldValues,
  resolveFieldConfigPatch,
  resolveFieldTarget,
  resolveSupertagTarget,
} from "./resolve.ts";
import { readFieldDetail } from "./schema-reads.ts";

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
      defaultAtoms: readonly PlannedAtom[] | undefined;
    }
  >(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const fieldSpec = params.field.trim();
      const optional = params.optional === true;
      const catalog = readPublishedCatalog(workspace);
      const tagScope = readHostFieldScope(workspace, catalog, tagId);
      const existing = resolveFieldInScope(catalog, tagScope, fieldSpec, true);
      if (existing !== undefined && hasDirectSupertagField(workspace, tagId, existing.id)) {
        throw new LodeAppError(
          "CONFLICT",
          `Field "${existing.name}" (${existing.id}) is already on supertag ${tagId}`,
          {
            hint: 'Use "lode field config" to update it, or "lode tag field move" to switch template/optional.',
          },
        );
      }
      const configPatch =
        params.config !== undefined
          ? resolveFieldConfigPatch(
              workspace,
              params.config,
              existing !== undefined ? workspace.readFieldConfig(existing.id).dataType : undefined,
            )
          : undefined;
      const newOptions = (params.options ?? []).map((opt) => {
        const trimmed = opt.trim();
        if (trimmed === "") {
          throw new LodeAppError("INVALID_INPUT", "Option name must not be empty");
        }
        return trimmed;
      });
      const defaultAtoms =
        params.defaultValue === undefined
          ? undefined
          : planFieldAtoms(workspace, existing?.id, normalizeFieldValues(params.defaultValue), {
              config: configPatch,
              options: newOptions,
            });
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
        let resolvedFieldId = existing?.id;
        if (optional) {
          if (resolvedFieldId !== undefined) {
            createdTuple = addOptionalField(scope, tagId, resolvedFieldId);
            if (createdTuple !== undefined && configPatch !== undefined) {
              configureField(scope, resolvedFieldId, configPatch);
            }
          } else {
            const result = createOptionalField(scope, tagId, fieldSpec, configPatch);
            createdTuple = result?.tuple;
            resolvedFieldId = result?.field;
          }
        } else {
          const defSpec = existing !== undefined ? { id: existing.id } : { name: fieldSpec };
          const result = createTupleWithField(scope, tagId, defSpec, "", localIsoDate(now), undefined, configPatch);
          createdTuple = result?.tuple;
          resolvedFieldId = result?.field;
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
        if (params.publish) {
          makeFieldDiscoverable(scope, resolvedFieldId);
        }
        if (defaultAtoms !== undefined) {
          applyFieldAtoms(scope, createdTuple, defaultAtoms, createdOptionIds);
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
      const fieldId = resolveFieldTarget(workspace, params.field, tagId);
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
      const fieldId = resolveFieldTarget(workspace, params.field, tagId);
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
