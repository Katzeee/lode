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

/** Finds the closest remaining sidebar item within the same workspace branch when `item` is removed. */
export function findAdjacentSidebarItem(items: readonly HTMLElement[], item: HTMLElement): HTMLElement | null {
  const index = items.indexOf(item);
  if (index < 0) {
    return items[0] ?? null;
  }
  let topNode = item.closest<HTMLElement>(".cairn-AppShellNavNode");
  while (topNode?.parentElement?.closest<HTMLElement>(".cairn-AppShellNavNode") != null) {
    topNode = topNode.parentElement.closest<HTMLElement>(".cairn-AppShellNavNode");
  }
  const next = items[index + 1] ?? null;
  const prev = items[index - 1] ?? null;
  if (next !== null && (topNode === null || topNode.contains(next))) {
    return next;
  }
  return prev !== null && (topNode === null || topNode.contains(prev)) ? prev : (prev ?? next);
}
