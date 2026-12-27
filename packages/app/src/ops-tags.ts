// Purpose: Defines plan+commit App API operations for Supertag creation, inspection, Extends, and template/optional fields.

import {
  addFieldOption,
  addOptionalField,
  addTag,
  configureField,
  createFieldDefinition,
  createOptionalField,
  createSupertag,
  createTupleWithField,
  deleteFromOwner,
  makeFieldDiscoverable,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  removeTag,
  setShowCheckbox,
  storedNode,
  type FieldConfigPatch,
  type FieldDataType,
  type NodeId,
} from "@lode/core";
import { LodeAppError } from "./contract.ts";
import {
  applyFieldAtoms,
  planFieldAtoms,
  readPublishedCatalog,
  resolveFieldConfigPatch,
  type CatalogFieldEntry,
} from "./field-write.ts";
import { readOp, writeOp } from "./op-types.ts";
import { plainName } from "./reads.ts";
import {
  normalizeFieldValues,
  normalizeIsoDateValue,
  parseCheckboxLiteral,
  resolveFieldTarget,
  resolveSupertagTarget,
} from "./resolve.ts";
import { listTagsUseCase, readFieldDetail, readTagDetail, showTagUseCase } from "./schema-reads.ts";
import { todayIsoDate } from "./target.ts";

export const TAG_OPS = {
  "tag.list": readOp<"tag.list">(({ workspace }) => listTagsUseCase(workspace)),
  "tag.show": readOp<"tag.show">(({ workspace }, params) => showTagUseCase(workspace, params)),

  "tag.create": writeOp<"tag.create", { name: string; parentIds: readonly NodeId[] }>(
    ({ workspace }, params) => {
      const name = params.name.trim();
      if (name === "") {
        throw new LodeAppError("INVALID_INPUT", "Supertag name must not be empty");
      }
      const parentIds = (params.extends ?? []).map((p) => resolveSupertagTarget(workspace, p));
      return {
        preview: {
          wouldApply: true,
          summary: `Would create supertag "#${name}"${parentIds.length > 0 ? ` extending ${parentIds.length} supertag(s)` : ""}.`,
          details: { extends: parentIds, showCheckbox: params.showCheckbox ?? false },
        },
        plan: { name, parentIds },
      };
    },
    ({ workspace, origin }, { name, parentIds }, params) => {
      const tagId = workspace.executeWithOrigin(origin, (scope) => {
        const id = createSupertag(scope, name);
        for (const parentId of parentIds) {
          addTag(scope, [id], parentId);
        }
        if (params.showCheckbox !== undefined) {
          setShowCheckbox(scope, id, params.showCheckbox);
        }
        return id;
      });
      return { tag: readTagDetail(workspace, tagId) };
    },
  ),

  "tag.extends.add": writeOp<"tag.extends.add", { tagId: NodeId; parentId: NodeId; already: boolean }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const parentId = resolveSupertagTarget(workspace, params.parent);
      if (tagId === parentId) {
        throw new LodeAppError("INVALID_INPUT", "A supertag cannot extend itself");
      }
      const already = workspace.readNodeHeader(tagId).tags.some((t) => storedNode(t.node) === parentId);
      return {
        preview: {
          wouldApply: !already,
          target: tagId,
          summary: already
            ? `Supertag ${tagId} already extends ${parentId}.`
            : `Would make ${tagId} extend ${parentId}.`,
        },
        plan: { tagId, parentId, already },
      };
    },
    ({ workspace, origin }, { tagId, parentId, already }) => {
      const changed = already
        ? false
        : workspace.executeWithOrigin(origin, (scope) => addTag(scope, [tagId], parentId));
      return {
        tag: readTagDetail(workspace, tagId),
        parent: { id: parentId, name: plainName(workspace.readNodeHeader(parentId).name) },
        changed,
      };
    },
  ),

  "tag.extends.remove": writeOp<"tag.extends.remove", { tagId: NodeId; parentId: NodeId }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const parentId = resolveSupertagTarget(workspace, params.parent);
      const has = workspace.readNodeHeader(tagId).tags.some((t) => storedNode(t.node) === parentId);
      return {
        preview: {
          wouldApply: has,
          target: tagId,
          summary: has
            ? `Would remove parent ${parentId} from supertag ${tagId}.`
            : `Supertag ${tagId} does not extend ${parentId}.`,
        },
        plan: { tagId, parentId },
      };
    },
    ({ workspace, origin }, { tagId, parentId }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => removeTag(scope, [tagId], parentId));
      return {
        tag: readTagDetail(workspace, tagId),
        parent: { id: parentId, name: plainName(workspace.readNodeHeader(parentId).name) },
        changed,
      };
    },
  ),

  "tag.field.add": writeOp<
    "tag.field.add",
    {
      tagId: NodeId;
      fieldSpec: string;
      optional: boolean;
      existing: CatalogFieldEntry | undefined;
      configPatch: FieldConfigPatch | undefined;
      effectiveDataType: FieldDataType;
      defaultValues: readonly string[] | undefined;
      yesNo: Readonly<{ yes: NodeId; no: NodeId }>;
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
      const existing =
        catalog.fieldById.get(fieldSpec as NodeId) ??
        catalog.fields.find((entry) => entry.name.toLowerCase() === fieldSpec.toLowerCase());
      const configPatch = params.config !== undefined ? resolveFieldConfigPatch(workspace, params.config) : undefined;
      const effectiveDataType: FieldDataType = configPatch?.dataType ?? existing?.dataType ?? "plain";
      const defaultValues = params.defaultValue !== undefined ? normalizeFieldValues(params.defaultValue) : undefined;
      if (defaultValues !== undefined) {
        if (defaultValues.length === 0) {
          throw new LodeAppError("INVALID_INPUT", "defaultValue must not be empty when provided");
        }
        for (const raw of defaultValues) {
          if (effectiveDataType === "checkbox") {
            parseCheckboxLiteral(raw);
          } else if (effectiveDataType === "date") {
            normalizeIsoDateValue(raw);
          }
        }
      }
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would add ${optional ? "optional " : ""}field "${fieldSpec}" to supertag ${tagId}.`,
        },
        plan: {
          tagId,
          fieldSpec,
          optional,
          existing,
          configPatch,
          effectiveDataType,
          defaultValues,
          yesNo: { yes: catalog.yes, no: catalog.no },
        },
      };
    },
    ({ workspace, origin, now }, plan, params) => {
      const { tagId, fieldSpec, optional, existing, configPatch, effectiveDataType, defaultValues, yesNo } = plan;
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
            const res = createTupleWithField(scope, tagId, { id: pubId }, "", todayIsoDate(now));
            createdTuple = res?.tuple;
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
        const createdOptions: { readonly id: NodeId; readonly name: string }[] = [];
        for (const optName of params.options ?? []) {
          const optId = addFieldOption(scope, resolvedFieldId, optName.trim());
          if (optId !== undefined) {
            createdOptions.push({ id: optId, name: optName.trim() });
          }
        }
        if (existing !== undefined && params.publish) {
          makeFieldDiscoverable(scope, resolvedFieldId);
        }
        if (defaultValues !== undefined) {
          const allOptions = [...(existing?.options ?? []), ...createdOptions];
          const atoms = planFieldAtoms(effectiveDataType, allOptions, yesNo, defaultValues);
          applyFieldAtoms(scope, createdTuple, atoms, false);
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

  "tag.field.remove": writeOp<
    "tag.field.remove",
    { tagId: NodeId; tagName: string; fieldId: NodeId; ownTemplateTupleId: NodeId | undefined }
  >(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tagName = plainName(workspace.readNodeHeader(tagId).name);
      const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
      const ownTemplateTuple = workspace
        .readChildStructure(tagId)
        .find((child) => child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldId);
      const ownTemplateTupleId =
        ownTemplateTuple !== undefined && typeof ownTemplateTuple.node === "string" ? ownTemplateTuple.node : undefined;
      return {
        preview: { wouldApply: true, target: tagId, summary: `Would remove field ${fieldId} from supertag ${tagId}.` },
        plan: { tagId, tagName, fieldId, ownTemplateTupleId },
      };
    },
    ({ workspace, origin }, { tagId, tagName, fieldId, ownTemplateTupleId }) => {
      const removed = workspace.executeWithOrigin(origin, (scope) => {
        if (removeOptionalField(scope, tagId, fieldId)) {
          return true;
        }
        return ownTemplateTupleId !== undefined ? deleteFromOwner(scope, ownTemplateTupleId) : false;
      });
      return { tag: { id: tagId, name: tagName }, fieldId, removed };
    },
  ),

  "tag.field.move": writeOp<"tag.field.move", { tagId: NodeId; tagName: string; fieldId: NodeId }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tagName = plainName(workspace.readNodeHeader(tagId).name);
      const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would move field ${fieldId} on supertag ${tagId} (${params.mode}).`,
        },
        plan: { tagId, tagName, fieldId },
      };
    },
    ({ workspace, origin }, { tagId, tagName, fieldId }, params) => {
      const changed = workspace.executeWithOrigin(origin, (scope) =>
        params.mode === "to-optional"
          ? moveFieldToOptional(scope, tagId, fieldId)
          : promoteOptionalFieldToTemplate(scope, tagId, fieldId),
      );
      return { tag: { id: tagId, name: tagName }, fieldId, changed };
    },
  ),
};
