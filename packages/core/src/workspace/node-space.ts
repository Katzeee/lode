// Purpose: Resolves scoped references, cross-workspace tags, linked live searches, and view items across mounted replicas.

import { addTag, removeTag } from "./editor-commands.ts";
import { hasName } from "../graph/content.ts";
import { isInTrash } from "../graph/presence.ts";
import { addForeignTagReference, removeForeignTagReference } from "../operations/tags.ts";
import type { NodeAddress } from "../projection/address.ts";
import { readLiveSearchInScope, type LiveSearch, type SearchOptions, type SearchScope } from "../search/reads.ts";
import type { DocId } from "../store/doc-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { isSupertag } from "../tags/roles.ts";
import { readViewItemsInScope, type NodeViewItems } from "../views/reads.ts";
import { editorCommand } from "./command-scope.ts";
import type { NavigationList } from "./navigation.ts";
import type { NodeHeader } from "./outline.ts";
import { WORKSPACE_GRAPH, type Workspace } from "./workspace.ts";
import { distinctAddresses, nodeForWrite } from "../commands/address.ts";

const applyForeignTag = editorCommand((writer, nodes: readonly NodeAddress[], tag: NodeReference): boolean => {
  let changed = false;
  for (const each of distinctAddresses(writer, nodes)) {
    const node = nodeForWrite(writer, each);
    if (node !== undefined && addForeignTagReference(writer, node, tag)) {
      changed = true;
    }
  }
  return changed;
});

const clearForeignTag = editorCommand((writer, nodes: readonly NodeAddress[], tag: NodeReference): boolean => {
  let changed = false;
  for (const each of distinctAddresses(writer, nodes)) {
    const node = nodeForWrite(writer, each);
    if (node !== undefined && removeForeignTagReference(writer, node, tag)) {
      changed = true;
    }
  }
  return changed;
});

export class NodeSpace {
  readonly root: Workspace;
  readonly #workspaces = new Map<DocId, Workspace>();

  constructor(root: Workspace) {
    this.root = root;
    this.mount(root);
  }

  /** Availability is session-local. Sidebar membership changes through commands on the root document. */
  mount(workspace: Workspace): void {
    const current = this.workspace(workspace.id);
    if (current !== undefined && current !== workspace) {
      throw new Error("A different replica of this workspace is already mounted");
    }
    this.#workspaces.set(workspace.id, workspace);
  }

  unmount(id: DocId): void {
    if (id !== this.root.id) {
      this.#workspaces.delete(id);
    }
  }

  workspace(id: DocId): Workspace | undefined {
    return this.#workspaces.get(id);
  }

  resolve(reference: NodeReference): Workspace | undefined {
    // Intentional deviation: the reference removes pins from the root when an original is deleted
    // in another workspace. Lode hides the pin while that target is in Trash and resolves it again
    // on restore, so a command never writes across two independent history and permission domains.
    const workspace = this.workspace(reference.workspace);
    return workspace?.canNavigateTo(reference.node) ? workspace : undefined;
  }

  readNavigation(list: NavigationList): {
    reference: NodeReference;
    target: { workspace: Workspace; header: NodeHeader } | undefined;
  }[] {
    return this.root.readNavigation(list).map((reference) => {
      const workspace = this.resolve(reference);
      return { reference, target: workspace && { workspace, header: workspace.readNodeHeader(reference.node) } };
    });
  }

  /**
   * Applies a local or cross-workspace supertag to `nodes` in `workspaceId`. A foreign tag must resolve
   * to a live named supertag in a mounted workspace.
   */
  addTag(workspaceId: DocId, nodes: readonly NodeAddress[], tag: NodeReference): boolean {
    const target = this.workspace(workspaceId);
    if (target === undefined) {
      return false;
    }
    if (tag.workspace === workspaceId) {
      return target.execute(addTag, nodes, tag.node);
    }
    const tagWorkspace = this.workspace(tag.workspace);
    if (tagWorkspace === undefined) {
      return false;
    }
    const tagGraph = tagWorkspace[WORKSPACE_GRAPH]();
    return isSupertag(tagGraph, tag.node) && hasName(tagGraph, tag.node) && !isInTrash(tagGraph, tag.node)
      ? target.execute(applyForeignTag, nodes, tag)
      : false;
  }

  /** Removes a local or cross-workspace supertag from `nodes` in `workspaceId`. */
  removeTag(workspaceId: DocId, nodes: readonly NodeAddress[], tag: NodeReference): boolean {
    const target = this.workspace(workspaceId);
    if (target === undefined) {
      return false;
    }
    return tag.workspace === workspaceId
      ? target.execute(removeTag, nodes, tag.node)
      : target.execute(clearForeignTag, nodes, tag);
  }

  /**
   * Evaluates a live search across `workspaceId` and its linked mounted workspaces (matching the
   * reference system's `ZS → Rh` default scope). Mounted workspaces not linked from `workspaceId`
   * are excluded.
   */
  readLiveSearch(workspaceId: DocId, address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
    const scope = this.#searchScope(workspaceId);
    return scope === undefined ? undefined : readLiveSearchInScope(scope, workspaceId, address, options);
  }

  /** Evaluates a node's effective view (search or outline) across `workspaceId` and its linked workspaces. */
  readViewItems(workspaceId: DocId, address: NodeAddress, accountId?: string): NodeViewItems | undefined {
    const scope = this.#searchScope(workspaceId);
    return scope === undefined ? undefined : readViewItemsInScope(scope, workspaceId, address, accountId);
  }

  #searchScope(workspaceId: DocId): SearchScope | undefined {
    const host = this.workspace(workspaceId);
    if (host === undefined) {
      return undefined;
    }
    const graphs = new Map([...this.#workspaces.entries()].map(([id, ws]) => [id, ws[WORKSPACE_GRAPH]()]));
    const allowedWorkspaces = new Set<DocId>([workspaceId]);
    for (const linked of host.readLinkedWorkspaces()) {
      if (graphs.has(linked)) {
        allowedWorkspaces.add(linked);
      }
    }
    return { graphs, allowedWorkspaces };
  }
}
