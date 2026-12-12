// Purpose: Pure keyboard navigation resolver for the sidebar tree and DOM item lookup helpers shared by WorkspaceSidebar.

import type { KeyEventLike } from "@cairn/input";
import type { RegistryCommandId } from "./commands/types.ts";
import { matchCommand } from "./keybindings.ts";

export type SidebarKeyState = Readonly<{
  index: number;
  count: number;
  expandable: boolean;
  expanded: boolean;
  hasParent: boolean;
}>;

export type SidebarNavAction =
  | Readonly<{ kind: "focusIndex"; index: number }>
  | Readonly<{ kind: "toggleExpand"; expand: boolean }>
  | Readonly<{ kind: "focusParent" }>
  | Readonly<{ kind: "focusMain" }>
  | Readonly<{ kind: "executeCommand"; command: RegistryCommandId }>;

/** Resolves keyboard navigation and shortcut commands inside the Sidebar region without DOM dependencies. */
export function resolveSidebarKeyAction(event: KeyEventLike, state: SidebarKeyState): SidebarNavAction | undefined {
  const { index, count, expandable, expanded, hasParent } = state;
  const unmodified = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  if (unmodified) {
    switch (event.key) {
      case "ArrowDown":
        return index >= 0 && index + 1 < count ? { kind: "focusIndex", index: index + 1 } : undefined;
      case "ArrowUp":
        return index > 0 ? { kind: "focusIndex", index: index - 1 } : undefined;
      case "Home":
        return count > 0 ? { kind: "focusIndex", index: 0 } : undefined;
      case "End":
        return count > 0 ? { kind: "focusIndex", index: count - 1 } : undefined;
      case "ArrowRight":
        if (expandable && !expanded) {
          return { kind: "toggleExpand", expand: true };
        }
        return expandable && expanded && index + 1 < count ? { kind: "focusIndex", index: index + 1 } : undefined;
      case "ArrowLeft":
        if (expandable && expanded) {
          return { kind: "toggleExpand", expand: false };
        }
        return hasParent ? { kind: "focusParent" } : undefined;
      case "Escape":
        return { kind: "focusMain" };
      default:
        break;
    }
  }
  const outlineCmd = matchCommand(event, "outline");
  return outlineCmd === "outline.deleteNode" || outlineCmd === "outline.undo" || outlineCmd === "outline.redo"
    ? { kind: "executeCommand", command: outlineCmd }
    : undefined;
}

const SIDEBAR_ITEM_SELECTOR =
  "button.cairn-AppShellNavAction:not(:disabled), button.cairn-AppShellNavRowMain:not(:disabled)";

export function querySidebarItems(container: HTMLElement | null): HTMLElement[] {
  return container === null ? [] : [...container.querySelectorAll<HTMLElement>(SIDEBAR_ITEM_SELECTOR)];
}

export function findParentSidebarItem(item: HTMLElement): HTMLElement | null {
  const ownNode = item.closest<HTMLElement>(".cairn-AppShellNavNode");
  const parentNode = ownNode?.parentElement?.closest<HTMLElement>(".cairn-AppShellNavNode") ?? null;
  return parentNode?.querySelector<HTMLElement>(":scope > .cairn-AppShellNavRow > .cairn-AppShellNavRowMain") ?? null;
}

export function findDisclosureButton(item: HTMLElement): HTMLButtonElement | null {
  const row = item.closest<HTMLElement>(".cairn-AppShellNavRow");
  return (
    row?.querySelector<HTMLButtonElement>(":scope > .cairn-AppShellNavDisclosureSlot > .cairn-AppShellNavDisclosure") ??
    null
  );
}

export function findWorkspaceRootNode(item: HTMLElement | null): HTMLElement | null {
  let topNode = item?.closest<HTMLElement>(".cairn-AppShellNavNode") ?? null;
  while (topNode?.parentElement?.closest<HTMLElement>(".cairn-AppShellNavNode") != null) {
    topNode = topNode.parentElement.closest<HTMLElement>(".cairn-AppShellNavNode");
  }
  return topNode;
}

export function queryWorkspaceSidebarItems(
  container: HTMLElement | null,
  workspaceId: string | undefined,
): HTMLElement[] {
  return container === null || workspaceId === undefined
    ? []
    : querySidebarItems(container).filter(
        (el) => el.closest<HTMLElement>("[data-sidebar-workspace]")?.dataset.sidebarWorkspace === workspaceId,
      );
}

/** Finds the closest surviving sidebar item in the same workspace branch when `item` (and its expanded subtree) is removed. */
export function findAdjacentSidebarItem(items: readonly HTMLElement[], item: HTMLElement): HTMLElement | null {
  const index = items.indexOf(item);
  if (index < 0) {
    return items[0] ?? null;
  }
  const ownNode = item.closest<HTMLElement>(".cairn-AppShellNavNode");
  const topNode = findWorkspaceRootNode(item);
  const inDeletedSubtree = (el: HTMLElement) => el === item || (ownNode !== null && ownNode.contains(el));
  const inSameTree = (el: HTMLElement) => topNode === null || topNode.contains(el);
  for (let i = index + 1; i < items.length; i++) {
    const candidate = items[i]!;
    if (!inDeletedSubtree(candidate) && inSameTree(candidate)) {
      return candidate;
    }
  }
  for (let i = index - 1; i >= 0; i--) {
    const candidate = items[i]!;
    if (!inDeletedSubtree(candidate) && inSameTree(candidate)) {
      return candidate;
    }
  }
  return null;
}
