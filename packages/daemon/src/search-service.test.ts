// Purpose: Ensures canceled and expired queued searches never reach a busy index worker.

import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { BroadcastChannel } from "node:worker_threads";
import { newDocId } from "@lode/core";
import { SearchService } from "./search-service.ts";

test(
  "cancellation and timeout remove waiting searches before the running query releases the worker",
  { timeout: 5_000 },
  async () => {
    const id = newDocId();
    const worker = new URL("./search-service.test-support.ts", import.meta.url);
    const service = new SearchService(worker, ".", id);
    const control = new BroadcastChannel(id);
    const started = Promise.withResolvers<void>();
    const latestReceived = Promise.withResolvers<void>();
    const received: string[] = [];
    control.onmessage = ({ data }: { data: string }) => {
      received.push(data);
      if (data === "running") {
        started.resolve();
      } else if (data === "latest") {
        latestReceived.resolve();
      }
    };
    const query = (text: string, signal = new AbortController().signal) =>
      service.query({ type: "searchNodes", query: text }, signal);
    try {
      const running = query("running");
      await started.promise;
      const abort = new AbortController();
      const cancelled = query("cancelled", abort.signal);
      abort.abort();
      equal((await cancelled).status, "unavailable");
      equal((await query("expired")).status, "unavailable");
      equal((await running).status, "unavailable");
      const latest = query("latest");
      control.postMessage("release");
      equal((await latest).status, "ready");
      await latestReceived.promise;
      deepStrictEqual(received, ["running", "latest"]);
    } finally {
      control.close();
      await service.close();
    }
  },
);
