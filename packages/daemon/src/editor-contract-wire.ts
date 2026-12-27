// Purpose: Defines the unified wire request, response, and notification envelopes for the Kernel Editor API.

import type { AppErrorPayload } from "@lode/app/contract";
import type { DocId, SystemNodes, WorkspaceVersion } from "@lode/core/client";
import type { EditorCommand } from "./editor-contract-commands.ts";
import type { EditorPatch, UndoStateSummary } from "./editor-contract-outline.ts";
import type { EditorQuery } from "./editor-contract-queries.ts";

export type EditorHistoryAction = "undo" | "redo" | "beginUndoGroup" | "endUndoGroup";

export type EditorOp =
  | { op: "open"; workspace: DocId; sessionId: string }
  | { op: "query"; workspace: DocId; query: EditorQuery }
  | { op: "subscribe"; subId: string; workspace: DocId; query: EditorQuery; epoch?: number }
  | { op: "updateSub"; subId: string; query: EditorQuery; epoch?: number }
  | { op: "unsubscribe"; subId: string }
  | {
      op: "command";
      requestId?: string;
      sessionId: string;
      workspace: DocId;
      command: EditorCommand;
      seq?: number;
    }
  | {
      op: "history";
      requestId?: string;
      sessionId: string;
      workspace: DocId;
      action: EditorHistoryAction;
      groupId?: string;
    };

export type EditorRequest = { type: "editor"; id: string } & EditorOp;

export type EditorOpenData = Readonly<{
  workspace: Readonly<{ id: DocId; directory: string }>;
  system: SystemNodes;
}>;

export type EditorResultResponse =
  | {
      type: "editorResult";
      id: string;
      ok: true;
      data: unknown;
      version?: WorkspaceVersion;
      undoState?: UndoStateSummary;
      rev?: number;
      seq?: number;
    }
  | {
      type: "editorResult";
      id: string;
      ok: false;
      error: AppErrorPayload;
      seq?: number;
    };

export type EditorUpdateNotification = {
  type: "editorUpdate";
  subId: string;
  subEpoch: number;
  workspace: DocId;
  rev: number;
  patch?: EditorPatch;
  error?: AppErrorPayload;
  version: WorkspaceVersion;
  undoState: UndoStateSummary;
  sourceSessionId?: string;
  sourceSeq?: number;
};

export type EditorResponse = EditorResultResponse | EditorUpdateNotification;
