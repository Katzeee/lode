// Purpose: Serializes and parses structured block-reference clipboard payloads with plain-text fallback.

import type { DocId, NodeId, NodeReference } from "@lode/core";

const REF_ATTRIBUTE = "data-lode-ref";
const REF_PATTERN = /data-lode-ref=(?:"([^"]+)"|'([^']+)')/;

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

export function serializeReferenceHtml(reference: NodeReference, label: string): string {
  const payload = JSON.stringify({ workspace: reference.workspace, node: reference.node });
  return `<span ${REF_ATTRIBUTE}="${escapeHtml(payload)}">${escapeHtml(label)}</span>`;
}

export function parseReferenceHtml(html: string): NodeReference | undefined {
  const match = REF_PATTERN.exec(html);
  const raw = match?.[1] ?? match?.[2];
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(unescapeHtml(raw));
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const workspace: unknown = Reflect.get(parsed, "workspace");
    const node: unknown = Reflect.get(parsed, "node");
    return typeof workspace === "string" && workspace !== "" && typeof node === "string" && node !== ""
      ? { workspace: workspace as DocId, node: node as NodeId }
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeReferenceClipboard(reference: NodeReference, label: string): void {
  const html = serializeReferenceHtml(reference, label);
  window.lode.writeClipboard({ text: label, html });
}

export function readReferenceClipboard(): NodeReference | undefined {
  return parseReferenceHtml(window.lode.readClipboardHtml());
}
