// Purpose: Formats human-readable CLI trees, tables, JSON envelopes, and maps error codes to process exit codes.

import {
  DaemonVersionMismatchError,
  LodeAppError,
  type AppErrorCode,
  type DaemonInfo,
  type FieldListResult,
  type MountedWorkspace,
  type NodeSummary,
  type QueryResult,
  type SearchAppResult,
  type ShowResult,
  type ShowTreeNode,
  type TagListResult,
} from "@lode/client";

export function exitCodeForError(error: unknown): number {
  if (error instanceof DaemonVersionMismatchError) {
    return 5;
  }
  if (error instanceof LodeAppError) {
    const map: Record<AppErrorCode, number> = {
      INVALID_INPUT: 2,
      NOT_FOUND: 3,
      CONFLICT: 4,
      FORBIDDEN: 4,
      UNSUPPORTED: 2,
      SEARCH_UNAVAILABLE: 5,
      INTERNAL: 1,
    };
    return map[error.code];
  }
  return 1;
}

export function formatJsonOk(data: unknown): string {
  return `${JSON.stringify({ ok: true, data }, null, 2)}\n`;
}

export function formatJsonError(error: unknown): string {
  const payload =
    error instanceof LodeAppError
      ? error.toPayload()
      : { code: "INTERNAL", message: error instanceof Error ? error.message : String(error) };
  return `${JSON.stringify({ ok: false, error: payload }, null, 2)}\n`;
}

export function formatNodeLine(node: NodeSummary): string {
  const checkbox = node.done?.showCheckbox ? (node.done.done ? "[x] " : "[ ] ") : "";
  const tags = node.tags.length > 0 ? ` ${node.tags.map((tag) => `#${tag.name}`).join(" ")}` : "";
  const label = node.name === "" ? "(untitled)" : node.name;
  return `${checkbox}${label}${tags}  (${node.id})`;
}

export function formatShowResult(result: ShowResult): string {
  const lines: string[] = [formatNodeLine(result.node)];
  for (const field of result.node.fields) {
    lines.push(`  ${field.fieldName}: ${field.values.join(", ") || "(empty)"}`);
  }
  const renderChild = (child: ShowTreeNode, indent: number): void => {
    const prefix = "  ".repeat(indent);
    lines.push(`${prefix}- ${formatNodeLine(child)}`);
    for (const field of child.fields) {
      lines.push(`${prefix}    ${field.fieldName}: ${field.values.join(", ") || "(empty)"}`);
    }
    for (const nested of child.children ?? []) {
      renderChild(nested, indent + 1);
    }
  };
  for (const child of result.children) {
    renderChild(child, 1);
  }
  if (result.nextCursor !== undefined) {
    lines.push(`... more results available (--cursor ${result.nextCursor})`);
  }
  return `${lines.join("\n")}\n`;
}

export function formatSearchResult(result: SearchAppResult): string {
  if (result.entries.length === 0) {
    return "No matches.\n";
  }
  const lines = result.entries.map((entry) => {
    const tags = entry.tags.length > 0 ? ` ${entry.tags.map((tag) => `#${tag}`).join(" ")}` : "";
    return `${entry.name || "(untitled)"}${tags}  (${entry.node})`;
  });
  if (result.nextCursor !== undefined) {
    lines.push(`... more results available (--cursor ${result.nextCursor})`);
  }
  return `${lines.join("\n")}\n`;
}

export function formatQueryResult(result: QueryResult): string {
  const lines: string[] = [`${result.searchNode.name || result.searchNode.id}: ${result.expression}`];
  if (result.matches.length === 0) {
    lines.push("No matches.");
  } else {
    for (const match of result.matches) {
      lines.push(`- ${formatNodeLine(match)}`);
    }
  }
  if (result.nextCursor !== undefined) {
    lines.push(`... more results available (--cursor ${result.nextCursor})`);
  }
  return `${lines.join("\n")}\n`;
}

export function formatWorkspaces(workspaces: readonly MountedWorkspace[], active?: string): string {
  if (workspaces.length === 0) {
    return "No workspaces mounted.\n";
  }
  return `${workspaces
    .map((ws) => `${ws.directory === active || ws.id === active ? "*" : " "} ${ws.id}  ${ws.directory}`)
    .join("\n")}\n`;
}

export function formatDaemonStatus(status: Readonly<{ profile: string; running: boolean; info?: DaemonInfo }>): string {
  if (!status.running || status.info === undefined) {
    return `stopped (profile: ${status.profile})\n`;
  }
  const { info } = status;
  return `${[
    `running (pid: ${info.pid}, protocol: ${info.protocol}, build: ${info.build})`,
    `profile: ${info.profile}`,
    `capabilities: ${info.capabilities.join(", ")}`,
    `workspaces: ${info.workspaces.length}, connections: ${info.activeConnections}`,
  ].join("\n")}\n`;
}

export function formatTagList(result: TagListResult): string {
  return result.tags.length === 0
    ? "No supertags.\n"
    : `${result.tags.map((tag) => `#${tag.name || "(untitled)"}  (${tag.id})`).join("\n")}\n`;
}

export function formatFieldList(result: FieldListResult): string {
  if (result.fields.length === 0) {
    return "No published fields.\n";
  }
  return `${result.fields
    .map((field) => `${field.name || "(untitled)"} [${field.dataType}/${field.cardinality}]  (${field.id})`)
    .join("\n")}\n`;
}
