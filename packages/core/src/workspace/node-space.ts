// Purpose: Resolves scoped references, cross-workspace tags/headers, linked live searches, and view items across mounted replicas.

import { addTag, removeTag } from "./editor-commands.ts";
import { hasName } from "../graph/content.ts";
import type { PeerGraphs } from "../graph/graph.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { endOf } from "../operations/command-guards.ts";
import { initialize } from "../operations/materialize/initialize.ts";
import { canTag } from "../operations/tag-guards.ts";
import { addForeignTagReference, removeForeignTagReference } from "../operations/tags.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineName, type OutlineNameRun } from "../projection/line-text.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import {
  readLiveSearchInScope,
  tagReferencesAt,
  type LiveSearch,
  type SearchOptions,
  type SearchScope,
} from "../search/reads.ts";
import type { DocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { isSupertag } from "../tags/roles.ts";
import { tagReferences } from "../tags/templates.ts";
import { readViewItemsInScope, type NodeViewItems } from "../views/reads.ts";
import { editorCommand } from "./command-scope.ts";
import type { NavigationList } from "./navigation.ts";
import type { NodeHeader } from "./outline.ts";
import { ATTACH_PEERS, DETACH_PEERS, WORKSPACE_GRAPH, WORKSPACE_PEER_GRAPH, type Workspace } from "./workspace.ts";
import { addressForWrite, distinctAddresses, nodeForWrite } from "../commands/address.ts";

export type ScopedNodeHeader = Omit<NodeHeader, "tags"> & {
  readonly tags: readonly { readonly target: NodeReference; readonly name: OutlineNameRun[] }[];
};

function canWriteForeignTag(graph: WorkspaceGraph, address: NodeAddress): boolean {
  return (
    (isProjected(address) ? showsProjectedRow(graph, address) : isPresent(graph, address)) &&
    canTag(graph, endOf(address))
  );
}

function holdsForeignTag(graph: WorkspaceGraph, address: NodeAddress, tag: NodeReference): boolean {
  return tagReferences(graph, storedNode(address)).some(
    (ref) => ref.workspace === tag.workspace && ref.node === tag.node,
  );
}

type WorkspaceGraph = ReturnType<Workspace[typeof WORKSPACE_GRAPH]>;

const applyForeignTag = editorCommand((writer, nodes: readonly NodeAddress[], tag: NodeReference): boolean => {
  const { graph } = writer;
  let changed = false;
  for (const each of distinctAddresses(writer, nodes)) {
    const address = addressForWrite(writer, each);
    if (!canWriteForeignTag(graph, address) || holdsForeignTag(graph, address, tag)) {
      continue;
    }
    const node = nodeForWrite(writer, address);
    if (node !== undefined && addForeignTagReference(writer, node, tag)) {
      initialize(writer, node);
      changed = true;
    }
  }
  return changed;
});

const clearForeignTag = editorCommand((writer, nodes: readonly NodeAddress[], tag: NodeReference): boolean => {
  const { graph } = writer;
  let changed = false;
  for (const each of distinctAddresses(writer, nodes)) {
    const address = addressForWrite(writer, each);
    if (!canWriteForeignTag(graph, address) || !holdsForeignTag(graph, address, tag)) {
      continue;
    }
    const node = nodeForWrite(writer, address);
    if (node !== undefined && removeForeignTagReference(writer, node, tag)) {
      changed = true;
    }
  }
  return changed;
});

export class NodeSpace {
  readonly root: Workspace;
  readonly #workspaces = new Map<DocId, Workspace>();
  readonly #peerHandles = new Map<DocId, PeerGraphs>();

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
    if (current === workspace) {
      return;
    }
    this.#workspaces.set(workspace.id, workspace);
    const peers = this.#peersFor(workspace.id);
    this.#peerHandles.set(workspace.id, peers);
    workspace[ATTACH_PEERS](peers);
  }

  unmount(id: DocId): void {
    if (id !== this.root.id) {
      const workspace = this.#workspaces.get(id);
      const handle = this.#peerHandles.get(id);
      if (workspace !== undefined && handle !== undefined) {
        workspace[DETACH_PEERS](handle);
      }
      this.#peerHandles.delete(id);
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
   * Reads a node header with cross-workspace tag badges resolved across mounted workspaces, unifying
   * local and foreign supertag identities with live search reads.
   */
  readNodeHeader(workspaceId: DocId, address: NodeAddress): ScopedNodeHeader | undefined {
    const workspace = this.workspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    const base = workspace.readNodeHeader(address);
    const graph = workspace[WORKSPACE_GRAPH]();
    const resolved = resolveAddress(graph, address);
    const localNames = new Map<NodeId, OutlineNameRun[]>();
    for (const local of base.tags) {
      localNames.set(storedNode(local.node), local.name);
    }

    const seen = new Set<string>();
    const tags: { target: NodeReference; name: OutlineNameRun[] }[] = [];
    for (const ref of tagReferencesAt(graph, workspaceId, resolved)) {
      const key = `${ref.workspace}:${ref.node}`;
      if (seen.has(key)) {
        continue;
      }
      if (ref.workspace === workspaceId) {
        const name = localNames.get(ref.node);
        if (name !== undefined) {
          seen.add(key);
          tags.push({ target: ref, name });
        }
        continue;
      }
      const tagWorkspace = this.workspace(ref.workspace);
      if (tagWorkspace === undefined) {
        continue;
      }
      const tagGraph = tagWorkspace[WORKSPACE_GRAPH]();
      if (!isSystemNode(tagGraph.system, ref.node) && isSupertag(tagGraph, ref.node) && hasName(tagGraph, ref.node)) {
        seen.add(key);
        tags.push({ target: ref, name: outlineName(tagGraph, ref.node) });
      }
    }

    return { ...base, tags };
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
   * Evaluates a live search across the evaluation context's workspace and its linked mounted
   * workspaces (matching the reference system's `ZS → Rh` default scope). When an explicit
   * `options.context` points to another mounted workspace, that context workspace determines the
   * default scope; unlinked mounted workspaces are excluded.
   */
  readLiveSearch(workspaceId: DocId, address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
    const scope = this.#searchScope(options?.context?.workspace ?? workspaceId);
    return scope === undefined ? undefined : readLiveSearchInScope(scope, workspaceId, address, options);
  }

  /** Evaluates a node's effective view (search or outline) across the context workspace and its linked workspaces. */
  readViewItems(
    workspaceId: DocId,
    address: NodeAddress,
    accountId?: string,
    options?: SearchOptions,
  ): NodeViewItems | undefined {
    const scope = this.#searchScope(options?.context?.workspace ?? workspaceId);
    return scope === undefined ? undefined : readViewItemsInScope(scope, workspaceId, address, accountId, options);
  }

  #searchScope(contextWorkspaceId: DocId): SearchScope | undefined {
    const contextWorkspace = this.workspace(contextWorkspaceId);
    if (contextWorkspace === undefined) {
      return undefined;
    }
    const graphs = new Map(
      [...this.#workspaces.entries()].map(([id, ws]) => {
        const base = ws[WORKSPACE_GRAPH]();
        return [id, { store: base.store, system: base.system, peers: this.#peersFor(id) }];
      }),
    );
    const allowedWorkspaces = new Set<DocId>([contextWorkspaceId]);
    for (const linked of contextWorkspace.readLinkedWorkspaces()) {
      if (graphs.has(linked)) {
        allowedWorkspaces.add(linked);
      }
    }
    return { graphs, allowedWorkspaces };
  }

  #peersFor(excludeWorkspace?: DocId): PeerGraphs {
    return {
      byWorkspace: (id) => (id === excludeWorkspace ? undefined : this.#workspaces.get(id)?.[WORKSPACE_PEER_GRAPH]()),
      byNode: (nodeId) => {
        for (const [wsId, ws] of this.#workspaces.entries()) {
          if (wsId === excludeWorkspace) {
            continue;
          }
          const graph = ws[WORKSPACE_PEER_GRAPH]();
          if (graph !== undefined && graph.store.has(nodeId)) {
            return graph;
          }
        }
        return undefined;
      },
    };
  }
}
