// Purpose: Guards automatic ReadDependencies tracking across TrackedRead caching, nested mentions, and 0-to-1 LiveSearch updates.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { writableName } from "../graph/content.ts";
import { Workspace, convertToSearch, create, editText, type NodeId } from "../index.ts";
import { writeMention } from "../store/text.ts";
import { editorCommand } from "../workspace/command-scope.ts";
import type { Writer } from "../operations/writer.ts";

const addMention = editorCommand((writer: Writer, host: NodeId, offset: number, target: NodeId): void => {
  writer.touch(host);
  writeMention(writableName(writer.graph, host), offset, target);
});

test("trackRead caches references across unrelated edits and tracks nested mentions automatically", () => {
  const w = Workspace.create(1n, { name: "TrackedMentionTest" });
  try {
    const c = w.execute(create, w.system.home)!;
    w.execute(editText, c, [{ insert: "Before" }]);
    const b = w.execute(create, w.system.home)!;
    w.execute(editText, b, [{ insert: "B:" }]);
    w.execute(addMention, b, 2, c);
    const a = w.execute(create, w.system.home)!;
    w.execute(editText, a, [{ insert: "A->" }]);
    w.execute(addMention, a, 3, b);
    const unrelated = w.execute(create, w.system.home)!;
    w.execute(editText, unrelated, [{ insert: "Other" }]);

    let evaluations = 0;
    let notifications = 0;
    const trackedA = w.trackRead(() => {
      evaluations += 1;
      return w.readNodeHeader(a).name;
    });
    const stop = trackedA.subscribe(() => {
      notifications += 1;
    });
    try {
      const initial = trackedA.read();
      strictEqual(initial[1]?.caption, "B:Before");
      strictEqual(evaluations, 1);

      // Unrelated edit does not invalidate or re-evaluate trackedA.
      w.execute(editText, unrelated, [{ retain: 5 }, { insert: "!" }]);
      strictEqual(notifications, 0);
      strictEqual(trackedA.read(), initial);
      strictEqual(evaluations, 1);

      // Editing C (2 hops away through B) automatically invalidates trackedA.
      w.execute(editText, c, [{ delete: 6 }, { insert: "After" }]);
      strictEqual(notifications, 1);
      const updated = trackedA.read();
      strictEqual(updated[1]?.caption, "B:After");
      strictEqual(evaluations, 2);
    } finally {
      stop();
    }
  } finally {
    w.close();
  }
});

test("trackRead wakes a 0-match LiveSearch on rename (0->1->0) and new node creation without waking unrelated outlines", () => {
  const w = Workspace.create(1n, { name: "TrackedSearchTest" });
  try {
    const folder = w.execute(create, w.system.home)!;
    w.execute(editText, folder, [{ insert: "Records" }]);
    const rec = w.execute(create, folder)!;
    w.execute(editText, rec, [{ insert: "Plain" }]);

    const search = w.execute(create, w.system.home)!;
    w.execute(
      convertToSearch,
      { parent: w.system.home, node: search },
      [{ type: "text", text: "MATCHME" }],
      "Find MATCHME",
    );

    const otherFolder = w.execute(create, w.system.home)!;
    w.execute(editText, otherFolder, [{ insert: "OtherFolder" }]);

    let searchNotices = 0;
    let otherNotices = 0;
    const trackedSearch = w.trackRead(() => w.readViewItems(search));
    const trackedOther = w.trackRead(() => w.readOutline(otherFolder));
    const stopSearch = trackedSearch.subscribe(() => {
      searchNotices += 1;
    });
    const stopOther = trackedOther.subscribe(() => {
      otherNotices += 1;
    });
    try {
      strictEqual(trackedSearch.read().items.length, 0);
      const otherBefore = trackedOther.read();

      // Existing non-matching record renamed to MATCHME -> 0 to 1.
      w.execute(editText, rec, [{ delete: 5 }, { insert: "MATCHME" }]);
      strictEqual(searchNotices, 1);
      strictEqual(otherNotices, 0);
      strictEqual(trackedSearch.read().items.length, 1);
      strictEqual(trackedOther.read(), otherBefore);

      // Renamed back -> 1 to 0.
      w.execute(editText, rec, [{ delete: 7 }, { insert: "Plain" }]);
      strictEqual(searchNotices, 2);
      strictEqual(trackedSearch.read().items.length, 0);

      // Brand-new node created -> universe dependency wakes the 0-match search, not otherFolder.
      const created = w.execute(create, folder)!;
      strictEqual(searchNotices, 3);
      strictEqual(otherNotices, 0);
      strictEqual(trackedSearch.read().items.length, 0);

      w.execute(editText, created, [{ insert: "MATCHME 2" }]);
      strictEqual(searchNotices, 4);
      strictEqual(trackedSearch.read().items.length, 1);
    } finally {
      stopSearch();
      stopOther();
    }
  } finally {
    w.close();
  }
});

test("trackRead observes commits between initial read and subscribe, and across unsubscribe/re-subscribe, while preserving cached references when unchanged", () => {
  const w = Workspace.create(1n, { name: "TrackedLifecycleTest" });
  try {
    const a = w.execute(create, w.system.home)!;
    w.execute(editText, a, [{ insert: "A" }]);
    const other = w.execute(create, w.system.home)!;
    w.execute(editText, other, [{ insert: "Other" }]);

    let evals = 0;
    const tracked = w.trackRead(
      () => {
        evals += 1;
        return { text: w.readNodeHeader(a).name[0]?.text ?? "" };
      },
      (prev, next) => prev.text === next.text,
    );

    // 1. Initial read BEFORE subscribe, then commit on `a`, then subscribe + read.
    const first = tracked.read();
    strictEqual(first.text, "A");
    strictEqual(evals, 1);

    w.execute(editText, a, [{ delete: 1 }, { insert: "new" }]);
    const stop1 = tracked.subscribe(() => {});
    const afterMissed = tracked.read();
    strictEqual(afterMissed.text, "new");
    strictEqual(evals, 2);

    // 2. Unrelated commit while subscribed keeps exact cached reference with 0 re-evaluations.
    w.execute(editText, other, [{ retain: 5 }, { insert: "!" }]);
    strictEqual(tracked.read(), afterMissed);
    strictEqual(evals, 2);

    // 3. Unsubscribe + re-subscribe with NO intervening commit keeps exact cached reference with 0 re-evaluations.
    stop1();
    const stop2 = tracked.subscribe(() => {});
    strictEqual(tracked.read(), afterMissed);
    strictEqual(evals, 2);
    stop2();

    // 4. Unrelated commit while unsubscribed preserves cached reference via `equals`, whereas a real edit updates it.
    w.execute(editText, other, [{ retain: 6 }, { insert: "?" }]);
    const stop3 = tracked.subscribe(() => {});
    strictEqual(tracked.read(), afterMissed);
    stop3();

    w.execute(editText, a, [{ delete: 3 }, { insert: "final" }]);
    const stop4 = tracked.subscribe(() => {});
    strictEqual(tracked.read().text, "final");
    stop4();
  } finally {
    w.close();
  }
});
