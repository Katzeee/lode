// Purpose: Resolves scoped references across mounted replicas without merging their storage or command histories.

import type { DocId } from "../store/doc-id.ts";
import type { NavigationList } from "./navigation.ts";
import type { NodeHeader } from "./outline.ts";
import type { NodeReference } from "../store/reference.ts";
import type { SearchEntry } from "./search.ts";
import type { Workspace } from "./workspace.ts";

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

  searchNodes(query: string, limit = 30): (SearchEntry & { workspace: DocId })[] {
    const results: (SearchEntry & { workspace: DocId })[] = [];
    for (const [workspace, replica] of this.#workspaces) {
      results.push(...replica.searchNodes(query, limit - results.length).map((entry) => ({ ...entry, workspace })));
      if (results.length >= limit) {
        break;
      }
    }
    return results;
  }
}
