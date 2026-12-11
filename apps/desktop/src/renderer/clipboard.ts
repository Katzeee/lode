// Purpose: Carries an outline copy or an explicit reference through the desktop clipboard.

import type { DocId, NodeId, NodeReference } from "@lode/core";

const ROW_ATTRIBUTE = "data-lode-row";
const ROW_PATTERN = /data-lode-row=(?:"([^"]+)"|'([^']+)')/;

export type ClipboardRow = Readonly<{ intent: "copy" | "reference"; source: NodeReference }>;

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

export function serializeClipboardRow({ intent, source }: ClipboardRow, label: string): string {
  const payload = JSON.stringify({ intent, workspace: source.workspace, node: source.node });
  return `<span ${ROW_ATTRIBUTE}="${escapeHtml(payload)}">${escapeHtml(label)}</span>`;
}

export function parseClipboardRow(html: string): ClipboardRow | undefined {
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
    const workspace: unknown = Reflect.get(parsed, "workspace");
    const node: unknown = Reflect.get(parsed, "node");
    const intent: unknown = Reflect.get(parsed, "intent");
    return (intent === "copy" || intent === "reference") &&
      typeof workspace === "string" &&
      workspace !== "" &&
      typeof node === "string" &&
      node !== ""
      ? { intent, source: { workspace: workspace as DocId, node: node as NodeId } }
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeReferenceClipboard(reference: NodeReference, label: string): void {
  const html = serializeClipboardRow({ intent: "reference", source: reference }, label);
  window.lode.writeClipboard({ text: label, html });
}

export function readClipboardRow(): ClipboardRow | undefined {
  return parseClipboardRow(window.lode.readClipboardHtml());
}
