// Purpose: Guards createSpaceTrackedRead multi-workspace freshness across initial subscribe, re-subscribe, and unrelated edits on any workspace.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editText } from "@lode/core";
import { createSpaceTrackedRead } from "./use-workspace-read.ts";

test("createSpaceTrackedRead catches commits in either workspace between read and subscribe, and across re-subscribe, while caching unrelated edits", () => {
  const wsA = Workspace.create(1n, { name: "A" });
  const wsB = Workspace.create(2n, { name: "B" });
  try {
    const nodeA = wsA.execute(create, wsA.system.home)!;
    wsA.execute(editText, nodeA, [{ insert: "AA" }]);
    const otherA = wsA.execute(create, wsA.system.home)!;
    wsA.execute(editText, otherA, [{ insert: "OtherA" }]);

    const nodeB = wsB.execute(create, wsB.system.home)!;
    wsB.execute(editText, nodeB, [{ insert: "BA" }]);
    const otherB = wsB.execute(create, wsB.system.home)!;
    wsB.execute(editText, otherB, [{ insert: "OtherB" }]);

    let evals = 0;
    const tracked = createSpaceTrackedRead(
      [wsA, wsB],
      () => {
        evals += 1;
        return {
          a: wsA.readNodeHeader(nodeA).name[0]?.text ?? "",
          b: wsB.readNodeHeader(nodeB).name[0]?.text ?? "",
        };
      },
      (prev, next) => prev.a === next.a && prev.b === next.b,
    );

    // 1. Initial read BEFORE subscribe, then modify ONLY workspace B, then subscribe + read.
    const snap1 = tracked.read();
    strictEqual(snap1.a, "AA");
    strictEqual(snap1.b, "BA");
    strictEqual(evals, 1);

    wsB.execute(editText, nodeB, [{ delete: 2 }, { insert: "B1" }]);
    let notices = 0;
    const stop1 = tracked.subscribe(() => {
      notices += 1;
    });
    const snap2 = tracked.read();
    strictEqual(snap2.a, "AA");
    strictEqual(snap2.b, "B1");
    strictEqual(evals, 2);

    // 2. While subscribed, unrelated edits on BOTH A and B preserve exact reference with 0 re-evaluations.
    wsA.execute(editText, otherA, [{ retain: 6 }, { insert: "!" }]);
    wsB.execute(editText, otherB, [{ retain: 6 }, { insert: "!" }]);
    strictEqual(notices, 0);
    strictEqual(tracked.read(), snap2);
    strictEqual(evals, 2);

    // 3. Unsubscribe + re-subscribe with NO intervening commit preserves exact reference with 0 re-evaluations.
    stop1();
    const stop2 = tracked.subscribe(() => {
      notices += 1;
    });
    strictEqual(tracked.read(), snap2);
    strictEqual(evals, 2);

    // 4. Unsubscribe -> modify ONLY workspace A -> re-subscribe -> read catches A's edit.
    stop2();
    wsA.execute(editText, nodeA, [{ delete: 2 }, { insert: "A2" }]);
    const stop3 = tracked.subscribe(() => {
      notices += 1;
    });
    const snap3 = tracked.read();
    strictEqual(snap3.a, "A2");
    strictEqual(snap3.b, "B1");
    strictEqual(evals, 3);

    // 5. Unsubscribe -> modify ONLY workspace B -> re-subscribe -> read catches B's edit.
    stop3();
    wsB.execute(editText, nodeB, [{ delete: 2 }, { insert: "B2" }]);
    const stop4 = tracked.subscribe(() => {
      notices += 1;
    });
    const snap4 = tracked.read();
    strictEqual(snap4.a, "A2");
    strictEqual(snap4.b, "B2");
    strictEqual(evals, 4);

    // 6. Live subscribed notifications fire for both A and B.
    wsB.execute(editText, nodeB, [{ delete: 2 }, { insert: "B3" }]);
    strictEqual(notices, 1);
    strictEqual(tracked.read().b, "B3");
    wsA.execute(editText, nodeA, [{ delete: 2 }, { insert: "A3" }]);
    strictEqual(notices, 2);
    strictEqual(tracked.read().a, "A3");
    stop4();
  } finally {
    wsA.close();
    wsB.close();
  }
});

test("createSpaceTrackedRead catches commits in workspace A before initial subscribe", () => {
  const wsA = Workspace.create(1n, { name: "A" });
  const wsB = Workspace.create(2n, { name: "B" });
  try {
    const nodeA = wsA.execute(create, wsA.system.home)!;
    wsA.execute(editText, nodeA, [{ insert: "AA" }]);
    const nodeB = wsB.execute(create, wsB.system.home)!;
    wsB.execute(editText, nodeB, [{ insert: "BA" }]);

    const tracked = createSpaceTrackedRead([wsA, wsB], () => ({
      a: wsA.readNodeHeader(nodeA).name[0]?.text ?? "",
      b: wsB.readNodeHeader(nodeB).name[0]?.text ?? "",
    }));

    strictEqual(tracked.read().a, "AA");
    wsA.execute(editText, nodeA, [{ delete: 2 }, { insert: "A-new" }]);
    const stop = tracked.subscribe(() => {});
    strictEqual(tracked.read().a, "A-new");
    strictEqual(tracked.read().b, "BA");
    stop();
  } finally {
    wsA.close();
    wsB.close();
  }
});
