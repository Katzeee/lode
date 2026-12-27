// Purpose: Defines wire request, response, and notification frame types for the Kernel Editor API.

import type { AppErrorPayload } from "@lode/app/contract";
import type { DocId, SystemNodes, WorkspaceVersion } from "@lode/core/client";
import type { EditorCommand } from "./editor-contract-commands.ts";
import type { EditorPatch, UndoStateSummary } from "./editor-contract-outline.ts";
import type { EditorQuery } from "./editor-contract-queries.ts";

export type EditorHistoryAction = "undo" | "redo" | "beginUndoGroup" | "endUndoGroup";

export type EditorOpenRequest = {
  type: "editorOpen";
  id: string;
  workspace: DocId;
  sessionId: string;
};

export type EditorQueryRequest = {
  type: "editorQuery";
  id: string;
  workspace: DocId;
  query: EditorQuery;
};

export type EditorSubscribeRequest = {
  type: "editorSubscribe";
  id: string;
  subId: string;
  workspace: DocId;
  query: EditorQuery;
};

export type EditorUpdateSubRequest = {
  type: "editorUpdateSub";
  id: string;
  subId: string;
  query: EditorQuery;
};

export type EditorUnsubscribeRequest = {
  type: "editorUnsubscribe";
  id: string;
  subId: string;
};

export type EditorCommandRequest = {
  type: "editorCommand";
  id: string;
  requestId?: string;
  sessionId: string;
  workspace: DocId;
  command: EditorCommand;
  seq?: number;
};

export type EditorHistoryRequest = {
  type: "editorHistory";
  id: string;
  sessionId: string;
  workspace: DocId;
  action: EditorHistoryAction;
  groupId?: string;
};

export type EditorRequest =
  | EditorOpenRequest
  | EditorQueryRequest
  | EditorSubscribeRequest
  | EditorUpdateSubRequest
  | EditorUnsubscribeRequest
  | EditorCommandRequest
  | EditorHistoryRequest;

export type EditorOpenedResponse = {
  type: "editorOpened";
  id: string;
  workspace: Readonly<{ id: DocId; directory: string }>;
  system: SystemNodes;
  version: WorkspaceVersion;
  undoState: UndoStateSummary;
};

export type EditorResultResponse =
  | {
      type: "editorResult";
      id: string;
      ok: true;
      data: unknown;
      version: WorkspaceVersion;
      undoState: UndoStateSummary;
      seq?: number;
    }
  | {
      type: "editorResult";
      id: string;
      ok: false;
      error: AppErrorPayload;
      seq?: number;
    };

export type EditorSubscribedResponse =
  | {
      type: "editorSubscribed";
      id: string;
      subId: string;
      ok: true;
      data: unknown;
      version: WorkspaceVersion;
      undoState: UndoStateSummary;
    }
  | {
      type: "editorSubscribed";
      id: string;
      subId: string;
      ok: false;
      error: AppErrorPayload;
    };

export type EditorUnsubscribedResponse = {
  type: "editorUnsubscribed";
  id: string;
  subId: string;
};

export type EditorUpdateNotification = {
  type: "editorUpdate";
  subId: string;
  workspace: DocId;
  patch: EditorPatch;
  version: WorkspaceVersion;
  undoState: UndoStateSummary;
  sourceSessionId?: string;
  sourceSeq?: number;
};

export type EditorResponse =
  | EditorOpenedResponse
  | EditorResultResponse
  | EditorSubscribedResponse
  | EditorUnsubscribedResponse
  | EditorUpdateNotification;
