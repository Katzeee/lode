// Purpose: Registers and removes workspace editor accounts that gate personal view drafts.

import type { Writer } from "../operations/writer.ts";
import { workspaceEditors } from "../store/facts.ts";

/** Registers an editor account on the workspace root (2+ editors enable personal view drafts, matching the reference system). */
export function addWorkspaceEditor(writer: Writer, accountId: string): boolean {
  const normalized = accountId.trim();
  const { root } = writer.graph.system;
  if (normalized === "" || workspaceEditors.read(writer.graph.store, root, normalized)) {
    return false;
  }
  writer.touch(root);
  workspaceEditors.write(writer.graph.store, root, normalized, writer.command, true);
  return true;
}

/** Removes an editor account from the workspace root. */
export function removeWorkspaceEditor(writer: Writer, accountId: string): boolean {
  const normalized = accountId.trim();
  const { root } = writer.graph.system;
  if (normalized === "" || !workspaceEditors.read(writer.graph.store, root, normalized)) {
    return false;
  }
  writer.touch(root);
  workspaceEditors.write(writer.graph.store, root, normalized, writer.command, false);
  return true;
}
