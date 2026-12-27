// Purpose: Defines plan+commit App API operations for Supertag creation, inspection, and Extends inheritance.

import { addTag, createSupertag, removeTag, setShowCheckbox, storedNode, type NodeId } from "@lode/core";
import { LodeAppError } from "./contract.ts";
import { readOp, writeOp } from "./op-types.ts";
import { plainName } from "./reads.ts";
import { resolveSupertagTarget } from "./resolve.ts";
import { listTagsUseCase, readTagDetail, showTagUseCase } from "./schema-reads.ts";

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
};
