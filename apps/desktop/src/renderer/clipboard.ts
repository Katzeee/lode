// Purpose: Carries an outline copy or an explicit reference through the desktop clipboard.

import type { DocId, NodeAddress, NodeId, NodeReference, OutlineCopySource } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

const ROW_ATTRIBUTE = "data-lode-row";
const ROW_PATTERN = /data-lode-row=(?:"([^"]+)"|'([^']+)')/;

export type OutlineClipboard =
  Readonly<{ intent: "copy"; source: OutlineCopySource }> | Readonly<{ intent: "reference"; source: NodeReference }>;

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function unescapeHtml(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#34;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

export function serializeClipboardRows(item: OutlineClipboard, label: string): string {
  const payload = JSON.stringify(item);
  return `<span ${ROW_ATTRIBUTE}="${escapeHtml(payload)}">${escapeHtml(label)}</span>`;
}

function isNodeId(value: unknown): value is NodeId {
  return typeof value === "string" && value !== "";
}

function isNodeAddress(value: unknown): value is NodeAddress {
  if (isNodeId(value)) {
    return true;
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const mode: unknown = Reflect.get(value, "mode");
  return (
    (mode === "template" || mode === "emptyField") &&
    isNodeAddress(Reflect.get(value, "instance")) &&
    isNodeAddress(Reflect.get(value, "root")) &&
    isNodeAddress(Reflect.get(value, "source"))
  );
}

export function parseClipboardRows(html: string): OutlineClipboard | undefined {
  const match = ROW_PATTERN.exec(html);
  const raw = match?.[1] ?? match?.[2];
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(unescapeHtml(raw));
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const intent: unknown = Reflect.get(parsed, "intent");
    const source: unknown = Reflect.get(parsed, "source");
    if (typeof source !== "object" || source === null) {
      return undefined;
    }
    const workspace: unknown = Reflect.get(source, "workspace");
    if (typeof workspace !== "string" || workspace === "") {
      return undefined;
    }
    if (intent === "copy") {
      const nodes: unknown = Reflect.get(source, "nodes");
      return Array.isArray(nodes) && nodes.length > 0 && nodes.every(isNodeAddress)
        ? { intent, source: { workspace: workspace as DocId, nodes } }
        : undefined;
    }
    const node: unknown = Reflect.get(source, "node");
    return intent === "reference" && isNodeId(node)
      ? { intent, source: { workspace: workspace as DocId, node } }
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeReferenceClipboard(reference: NodeReference, label: string): void {
  const html = serializeClipboardRows({ intent: "reference", source: reference }, label);
  window.lode.writeClipboard({ text: label, html });
}

export function readOutlineClipboard(): OutlineClipboard | undefined {
  return parseClipboardRows(window.lode.readClipboardHtml());
}

export function writeCopiedRows(
  event: Readonly<{ clipboardData: Pick<DataTransfer, "setData"> | null; preventDefault: () => void }>,
  replica: EditorWorkspace,
  selected: readonly TreeRow[],
  focused?: TreeRow,
): boolean {
  const candidates = selected.length > 0 || focused === undefined ? selected : [focused];
  const rows = candidates.filter(({ line }) => line.node !== replica.system.trash);
  if (rows.length === 0 || event.clipboardData === null) {
    return false;
  }
  const label = rows.map(({ line }) => plainText(line.name)).join("\n");
  const source = { workspace: replica.id, nodes: rows.map(({ line }) => line.node) };
  event.clipboardData.setData("text/html", serializeClipboardRows({ intent: "copy", source }, label));
  event.clipboardData.setData("text/plain", label);
  event.preventDefault();
  return true;
}
