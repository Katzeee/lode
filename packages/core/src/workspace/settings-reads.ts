// Purpose: Exposes committed journal, navigation, and workspace settings reads inherited by WorkspaceReads.

import { canEditDoneStateAt } from "../commands/done.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import type { SystemNodes } from "../graph/system-nodes.ts";
import type { JournalDate, JournalGranularity, WorkspaceTimezoneSetting } from "../journal/date.ts";
import {
  canDeleteFromOwner,
  canDeleteOccurrence,
  canMoveOccurrence,
  canMoveOutlineOccurrence,
  endOf,
} from "../operations/command-guards.ts";
import { canList, isLockedSettingsNode } from "../operations/guards.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { adjacentJournalDate, findAdjacentJournalPart, findJournalPart, readJournalDate } from "./journal.ts";
import { isJournalDefaultTagBound, readAllJournalDefaultTags, readJournalDefaultTags } from "./journal-defaults.ts";
import { readNavigation, type NavigationList } from "./navigation.ts";
import {
  canBeMoveTarget,
  isMoveTarget,
  isMoveTargetBound,
  readMoveTargets,
  readWorkspaceTimezone,
  workspaceTodayIso,
} from "./settings.ts";

/** Committed journal, navigation, and workspace settings read methods inherited by `WorkspaceReads`. */
export abstract class WorkspaceSettingsReads {
  abstract readonly system: SystemNodes;
  protected abstract committedGraph(): Graph;

  readJournalDate(address: NodeAddress): JournalDate | undefined {
    return readJournalDate(this.committedGraph(), address);
  }

  adjacentJournalDate(address: NodeAddress, offset: number): JournalDate | undefined {
    return adjacentJournalDate(this.committedGraph(), address, offset);
  }

  findAdjacentJournalPart(address: NodeAddress, offset: number): NodeId | undefined {
    return findAdjacentJournalPart(this.committedGraph(), address, offset);
  }

  readJournalDefaultTags(granularity: JournalGranularity): NodeId[] {
    return readJournalDefaultTags(this.committedGraph(), granularity);
  }

  readAllJournalDefaultTags(): Readonly<Record<JournalGranularity, readonly NodeId[]>> {
    return readAllJournalDefaultTags(this.committedGraph());
  }

  isJournalDefaultTagBound(granularity: JournalGranularity, tag: NodeId): boolean {
    return isJournalDefaultTagBound(this.committedGraph(), granularity, tag);
  }

  readWorkspaceTimezone(): WorkspaceTimezoneSetting {
    return readWorkspaceTimezone(this.committedGraph());
  }

  workspaceTodayIso(now?: Date, systemTimezone?: string): string {
    return workspaceTodayIso(this.committedGraph(), now, systemTimezone);
  }

  canBeMoveTarget(target: NodeAddress): boolean {
    return canBeMoveTarget(this.committedGraph(), target);
  }

  readMoveTargets(): NodeId[] {
    return readMoveTargets(this.committedGraph());
  }

  isMoveTarget(target: NodeAddress): boolean {
    return isMoveTarget(this.committedGraph(), target);
  }

  isMoveTargetBound(target: NodeAddress): boolean {
    return isMoveTargetBound(this.committedGraph(), target);
  }

  canMove(
    from: NodeAddress,
    node: NodeAddress,
    to: NodeAddress,
    options?: Readonly<{ leaveReference?: boolean }>,
  ): boolean {
    return canMoveOutlineOccurrence(this.committedGraph(), from, node, to, options);
  }

  canMoveOccurrence(from: NodeAddress, node: NodeAddress, options?: Readonly<{ leaveReference?: boolean }>): boolean {
    return canMoveOccurrence(this.committedGraph(), from, node, options);
  }

  canList(parent: NodeAddress): boolean {
    const graph = this.committedGraph();
    return canList(graph, endOf(resolveAddress(graph, parent)));
  }

  isLockedSettingsNode(node: NodeAddress): boolean {
    const graph = this.committedGraph();
    return isLockedSettingsNode(graph, storedNode(resolveAddress(graph, node)));
  }

  canDeleteOccurrence(node: NodeAddress, parent: NodeAddress): boolean {
    return canDeleteOccurrence(this.committedGraph(), node, parent);
  }

  canDeleteFromOwner(node: NodeAddress): boolean {
    return canDeleteFromOwner(this.committedGraph(), node);
  }

  canEditDoneState(node: NodeAddress): boolean {
    return canEditDoneStateAt(this.committedGraph(), node);
  }

  findJournalPart(date: string, granularity: JournalGranularity = "day"): NodeId | undefined {
    return findJournalPart(this.committedGraph(), date, granularity);
  }

  readNavigation(list: NavigationList): NodeReference[] {
    return readNavigation(this.committedGraph(), list);
  }

  canNavigateTo(node: NodeId): boolean {
    return canNavigateTo(this.committedGraph(), node);
  }
}
