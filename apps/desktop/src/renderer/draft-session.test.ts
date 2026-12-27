// Purpose: Guards PendingDraftCoordinator buffering of follow-up edits, inline triggers, Enter queuing, and blur/Escape cancellation.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { NodeId } from "@lode/core/client";
import { PendingDraftCoordinator, type CreatedDraftNode } from "./draft-session.ts";
import type { InlineSession } from "./inline-trigger.ts";
import type { LineDelta } from "./line-document.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("PendingDraftCoordinator buffers rapid follow-up edits, backspaces, inline trigger, and Enter until create resolves", async () => {
  const coordinator = new PendingDraftCoordinator();
  const createGate = deferred<CreatedDraftNode | undefined>();
  const createdNode: CreatedDraftNode = { node: "1:10" as NodeId, key: "1:10", canTag: true, canMention: true };
  const edits: LineDelta[][] = [];
  const handoffs: { caret: number; trigger?: InlineSession }[] = [];
  const splits: number[] = [];
  const trigger: InlineSession = { kind: "tag", prefix: "#", anchor: 2 };

  let createCalls = 0;
  const callbacks = {
    create: () => {
      createCalls += 1;
      return createGate.promise;
    },
    editText: (_created: CreatedDraftNode, delta: LineDelta[]) => {
      edits.push(delta);
      return Promise.resolve();
    },
    handoff: (_created: CreatedDraftNode, caret: number, openInlineTrigger?: InlineSession) => {
      handoffs.push({ caret, trigger: openInlineTrigger });
    },
    splitAfterHandoff: (_created: CreatedDraftNode, caret: number) => {
      splits.push(caret);
    },
  };

  // Initial keystroke starts materializeDraft; follow-up insert + backspace + inline trigger + Enter all buffer cleanly.
  coordinator.materialize("draft:root", [{ insert: "a" }], 1, undefined, callbacks);
  coordinator.materialize("draft:root", [{ retain: 1 }, { insert: "bc" }], 3, undefined, callbacks);
  coordinator.materialize("draft:root", [{ retain: 2 }, { delete: 1 }], 2, undefined, callbacks);
  coordinator.materialize("draft:root", [{ retain: 2 }, { insert: "#" }], 3, trigger, callbacks);
  strictEqual(coordinator.requestEnter("draft:root"), true);
  strictEqual(createCalls, 1, "follow-up edits must never spawn duplicate nodes");

  createGate.resolve(createdNode);
  await new Promise((r) => setTimeout(r, 10));

  deepStrictEqual(edits, [
    [{ retain: 1 }, { insert: "bc" }],
    [{ retain: 2 }, { delete: 1 }],
    [{ retain: 2 }, { insert: "#" }],
  ]);
  deepStrictEqual(handoffs, [{ caret: 3, trigger }]);
  deepStrictEqual(splits, [3]);
});

test("PendingDraftCoordinator cancels focus handoff and Enter split when blurred or escaped mid-flight", async () => {
  const coordinator = new PendingDraftCoordinator();
  const createGate = deferred<CreatedDraftNode | undefined>();
  const createdNode: CreatedDraftNode = { node: "1:11" as NodeId, key: "1:11", canTag: true, canMention: true };
  let handoffCount = 0;
  let splitCount = 0;

  coordinator.materialize("draft:root", [{ insert: "x" }], 1, undefined, {
    create: () => createGate.promise,
    editText: () => Promise.resolve(),
    handoff: () => {
      handoffCount += 1;
    },
    splitAfterHandoff: () => {
      splitCount += 1;
    },
  });
  strictEqual(coordinator.requestEnter("draft:root"), true);
  coordinator.cancel("draft:root");

  createGate.resolve(createdNode);
  await new Promise((r) => setTimeout(r, 10));

  strictEqual(handoffCount, 0);
  strictEqual(splitCount, 0);
});
