// Purpose: Encodes and decodes .lode-snapshot backup files fetched on demand from the daemon hot replica.

import type { DocId, PeerHistories, WorkspaceSnapshot } from "@lode/core/client";
import { toast } from "@cairn/ui";
import type { Desktop } from "../bridge.ts";
import type { Translator } from "../i18n/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";

export type EmergencySnapshotPayload = Readonly<{
  format: "lode-snapshot";
  version: 1;
  workspaceId: DocId;
  workspaceName: string;
  exportedAt: string;
  bytes: string;
  histories: PeerHistories;
  pending: readonly string[];
}>;

export type ParsedEmergencySnapshot = Readonly<{
  workspaceId: DocId;
  workspaceName: string;
  exportedAt: string;
  snapshot: WorkspaceSnapshot;
}>;

export function emergencySnapshotFilename(workspaceName: string): string {
  const safeName = (workspaceName.trim() || "workspace").replace(/[<>:"/\\|?*]+/g, "-");
  return `${safeName}-${new Date().toISOString().replace(/[:.]/g, "-")}.lode-snapshot`;
}

export async function exportWorkspaceEmergencySnapshot(
  desktop: Desktop,
  workspace: EditorWorkspace | undefined,
  t: Translator,
): Promise<void> {
  if (workspace === undefined) {
    return;
  }
  const { name, snapshot } = await workspace.query({ kind: "exportSnapshot" });
  const result = await desktop.exportSnapshot(
    emergencySnapshotFilename(name),
    serializeEmergencySnapshot(workspace.id, name, snapshot),
  );
  if (result.saved) {
    toast({
      title: t("recovery.exportSuccessTitle"),
      description: t("recovery.exportSuccessDescription", result.path),
      tone: "success",
    });
  }
}

export function serializeEmergencySnapshot(
  workspaceId: DocId,
  workspaceName: string,
  snapshot: WorkspaceSnapshot,
): string {
  const payload: EmergencySnapshotPayload = {
    format: "lode-snapshot",
    version: 1,
    workspaceId,
    workspaceName,
    exportedAt: new Date().toISOString(),
    bytes: encodeBase64(snapshot.bytes),
    histories: snapshot.histories,
    pending: snapshot.pending.map(encodeBase64),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseEmergencySnapshot(content: string): ParsedEmergencySnapshot {
  const parsed = JSON.parse(content) as Partial<EmergencySnapshotPayload>;
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    parsed.format !== "lode-snapshot" ||
    parsed.version !== 1 ||
    typeof parsed.workspaceId !== "string" ||
    typeof parsed.bytes !== "string" ||
    parsed.histories === undefined ||
    !Array.isArray(parsed.pending)
  ) {
    throw new Error("Invalid .lode-snapshot file");
  }
  return {
    workspaceId: parsed.workspaceId,
    workspaceName: typeof parsed.workspaceName === "string" ? parsed.workspaceName : "",
    exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
    snapshot: {
      bytes: decodeBase64(parsed.bytes),
      histories: parsed.histories,
      pending: parsed.pending.map((item) => {
        if (typeof item !== "string") {
          throw new Error("Invalid pending entry in .lode-snapshot file");
        }
        return decodeBase64(item);
      }),
    },
  };
}

function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
