// Purpose: Lets scheduler tests control when an already dispatched search releases the worker.

import { BroadcastChannel, parentPort, workerData } from "node:worker_threads";
import type { DocId, WorkspaceVersion } from "@lode/core";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-worker.ts";

const port = parentPort!;
const { id } = workerData as { id: DocId };
const version: WorkspaceVersion = { id, version: new Uint8Array(), histories: {} };
const control = new BroadcastChannel(id);
const paused = Promise.withResolvers<void>();
control.onmessage = () => paused.resolve();

function send(message: SearchWorkerResponse): void {
  port.postMessage(message);
}

port.on("message", (message: SearchWorkerRequest) => {
  if (message.kind === "init") {
    send({ kind: "indexed", version });
    return;
  }
  if (message.kind !== "query") {
    return;
  }
  const { id, request } = message;
  control.postMessage(request.query);
  const done = () => send({ kind: "result", id, result: { status: "ready", kind: "nodes", version, entries: [] } });
  if (request.query === "running") {
    void paused.promise.then(done);
  } else {
    done();
  }
});
