// Purpose: Builds daemon commandTargetMeta query descriptors from a CommandContext for menus and Command Line.

import { addressKey, type NodeAddress } from "@lode/core/client";
import type { EditorQuery } from "@lode/daemon/editor-contract";
import { LOCAL_VIEW_ACCOUNT } from "../node-view-helpers.ts";
import { singleOutlineRow, singleTargetNode, targetNodeAddresses, type CommandContext } from "./types.ts";

/** Builds a `commandTargetMeta` EditorQuery for live menus and Command Line evaluation. */
export function buildCommandTargetMetaQuery(
  ctx: CommandContext,
): Extract<EditorQuery, { kind: "commandTargetMeta" }> | undefined {
  const nodes = targetNodeAddresses(ctx);
  const singleRow = singleOutlineRow(ctx);
  const singleNode = singleTargetNode(ctx);
  const nodeList: NodeAddress[] = [...nodes];
  if (singleRow?.line.kind === "tuple" && singleRow.line.definition !== undefined) {
    const defKey = addressKey(singleRow.line.definition);
    if (!nodeList.some((n) => addressKey(n) === defKey)) {
      nodeList.push(singleRow.line.definition);
    }
  }
  const viewAddress =
    ctx.view?.address ?? (singleRow !== undefined && singleRow.line.kind !== "tuple" ? singleRow.line.node : undefined);
  const fieldIds =
    ctx.view !== undefined
      ? [...new Set([...(ctx.view.view.config.columns ?? []), ...ctx.view.candidateFields])]
      : undefined;
  if (nodeList.length === 0 && singleRow === undefined && viewAddress === undefined) {
    return undefined;
  }
  return {
    kind: "commandTargetMeta",
    nodes: nodeList,
    ...(singleRow !== undefined ? { singleRowNode: singleRow.line.node, singleRowParent: singleRow.line.parent } : {}),
    ...(singleNode !== undefined && singleRow?.line.kind !== "tuple" ? { hostForOptional: singleNode } : {}),
    ...(viewAddress !== undefined ? { viewAddress, viewAccountId: LOCAL_VIEW_ACCOUNT } : {}),
    ...(fieldIds !== undefined && fieldIds.length > 0 ? { fieldIds } : {}),
  };
}
