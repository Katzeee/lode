// Purpose: Executes App API requests on a hosted workspace's hot replica and sends normal or chunked responses.

import type { Socket } from "node:net";
import {
  dryRunAppMethod,
  executeAppMethod,
  getAppOperation,
  isAppMethod,
  LodeAppError,
  toAppErrorPayload,
  type QueryPort,
} from "@lode/app";
import type { WorkspaceVersion } from "@lode/core";
import { send } from "./framing.ts";
import type { AppChunkResponse, AppRequest, Response } from "./protocol.ts";
import type { HostedWorkspace, WorkspaceHost } from "./workspace-host.ts";

const APP_SEARCH_WAIT_MS = 10_000;
const DEFAULT_CHUNK_SIZE = 100;

export async function handleAppRequest(
  socket: Socket,
  host: WorkspaceHost,
  message: AppRequest,
  signal: AbortSignal,
): Promise<void> {
  try {
    if (!isAppMethod(message.method)) {
      throw new LodeAppError("UNSUPPORTED", `Unsupported App API method: ${String(message.method)}`);
    }
    const spec = getAppOperation(message.method);
    const hosted = host.attach(message.workspace);
    const queryPort = createDaemonQueryPort(hosted, signal);
    const { result, version } = await hosted.authority.executeApp<unknown>({
      requestId: message.requestId,
      sessionId: message.sessionId,
      mutating: spec.mutating,
      dryRun: message.dryRun,
      run: async (workspace) =>
        message.dryRun
          ? dryRunAppMethod(workspace, message.method, message.params)
          : executeAppMethod(workspace, queryPort, message.method, message.params, {
              origin: message.origin ?? "automation",
            }),
    });
    if (socket.destroyed || !socket.writable) {
      return;
    }
    if (message.stream && !message.dryRun) {
      sendStreamedResult(socket, message.id, result, spec.streamKey, version, message.chunkSize ?? DEFAULT_CHUNK_SIZE);
      return;
    }
    sendSafe(socket, { type: "appResult", id: message.id, ok: true, data: result, version });
  } catch (error) {
    sendSafe(socket, {
      type: "appResult",
      id: message.id,
      ok: false,
      error: toAppErrorPayload(error),
    });
  }
}

function createDaemonQueryPort(hosted: HostedWorkspace, signal: AbortSignal): QueryPort {
  return {
    async searchNodes({ query, limit, minVersion }) {
      const request = { type: "searchNodes" as const, query, limit, minVersion };
      let result = await hosted.search.query(request, signal, { waitMs: APP_SEARCH_WAIT_MS });
      if ((result.status === "rebuilding" || result.status === "notCaughtUp") && !signal.aborted) {
        result = await hosted.search.query(request, signal, { waitMs: APP_SEARCH_WAIT_MS });
      }
      if (result.status === "ready" && result.kind === "nodes") {
        return { status: "ready", version: result.version, entries: result.entries };
      }
      return { status: result.status === "ready" ? "unavailable" : result.status };
    },
  };
}

function sendStreamedResult(
  socket: Socket,
  id: string,
  result: unknown,
  streamKey: string | undefined,
  version: WorkspaceVersion,
  rawChunkSize: number,
): void {
  const chunkSize = Number.isInteger(rawChunkSize) && rawChunkSize > 0 ? rawChunkSize : DEFAULT_CHUNK_SIZE;
  const split = extractStreamItems(result, streamKey);
  if (split === undefined) {
    sendSafe(socket, { type: "appChunk", id, items: [result], done: true, version });
    return;
  }
  const { items, meta } = split;
  if (items.length === 0) {
    sendSafe(socket, { type: "appChunk", id, items: [], done: true, meta, version });
    return;
  }
  for (let offset = 0; offset < items.length; offset += chunkSize) {
    const slice = items.slice(offset, offset + chunkSize);
    const done = offset + slice.length >= items.length;
    const chunk: AppChunkResponse = done
      ? { type: "appChunk", id, items: slice, done: true, meta, version }
      : { type: "appChunk", id, items: slice, done: false };
    sendSafe(socket, chunk);
  }
}

function extractStreamItems(
  result: unknown,
  streamKey: string | undefined,
): { items: readonly unknown[]; meta: Record<string, unknown> } | undefined {
  if (streamKey === undefined || typeof result !== "object" || result === null) {
    return undefined;
  }
  const record = result as Record<string, unknown>;
  const value = record[streamKey];
  if (!Array.isArray(value)) {
    return undefined;
  }
  const meta: Record<string, unknown> = { listKey: streamKey };
  for (const [key, entry] of Object.entries(record)) {
    if (key !== streamKey) {
      meta[key] = entry;
    }
  }
  return { items: value, meta };
}

function sendSafe(socket: Socket, response: Response): void {
  if (!socket.destroyed && socket.writable) {
    try {
      send(socket, response);
    } catch {
      socket.destroy();
    }
  }
}
