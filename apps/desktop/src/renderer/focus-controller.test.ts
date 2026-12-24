// Purpose: Guards imperative focus routing, deferred post-commit delivery, mount claiming, and manual-focus cancellation in FocusController.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { FocusController } from "./focus-controller.ts";
import type { Focus } from "./line-editor-events.ts";

const req = (pathKey: string, key: string, offset: number, sequence = 1): Focus => ({
  key,
  pathKey,
  offset,
  sequence,
});

test("focusNow dispatches synchronously to a mounted target without queuing", () => {
  const controller = new FocusController();
  const seen: Focus[] = [];
  const unregister = controller.register("home/a", "a", (focus) => seen.push(focus));

  strictEqual(controller.focusNow(req("home/a", "a", 3)), true);
  deepStrictEqual(seen, [req("home/a", "a", 3)]);

  unregister();
  strictEqual(controller.focusNow(req("home/a", "a", 5, 2)), false);
});

test("focusAfterCommit waits for commit flush on already-mounted targets and claims on mount for new targets", () => {
  const controller = new FocusController();
  const existingSeen: Focus[] = [];
  const createdSeen: Focus[] = [];

  controller.register("home/existing", "existing", (focus) => existingSeen.push(focus));

  // Existing row whose text is about to change (e.g. mergeBackward): must wait for post-commit flush.
  strictEqual(controller.focusAfterCommit(req("home/existing", "existing", 9, 1), true), false);
  deepStrictEqual(existingSeen, []);
  strictEqual(controller.flushPending(), true);
  deepStrictEqual(existingSeen, [req("home/existing", "existing", 9, 1)]);

  // Newly created row (e.g. Enter): claimed immediately when the new editor registers on mount.
  strictEqual(controller.focusAfterCommit(req("home/new", "new", 0, 2), true), false);
  controller.register("home/new", "new", (focus) => createdSeen.push(focus));
  deepStrictEqual(createdSeen, [req("home/new", "new", 0, 2)]);
  strictEqual(controller.flushPending(), false);
});

test("abortPending cancels a queued target on manual focus while ignoring focus events caused by dispatch itself", () => {
  const controller = new FocusController();
  const seen: Focus[] = [];

  controller.register("home/a", "a", (focus) => {
    controller.abortPending();
    seen.push(focus);
  });
  strictEqual(controller.focusNow(req("home/a", "a", 2, 1)), true);
  deepStrictEqual(seen, [req("home/a", "a", 2, 1)]);

  // Pending focus to an unmounted row reports `hasPending === true` until claimed or cancelled.
  strictEqual(controller.hasPending, false);
  controller.focusAfterCommit(req("home/b", "b", 0, 2), true);
  strictEqual(controller.hasPending, true);
  controller.abortPending();
  strictEqual(controller.hasPending, false);
  controller.register("home/b", "b", (focus) => seen.push(focus));
  deepStrictEqual(seen, [req("home/a", "a", 2, 1)]);
});

test("flushPending falls back to fallback target only when the primary value target is not mounted", () => {
  const controller = new FocusController();
  const valueSeen: Focus[] = [];
  const labelSeen: Focus[] = [];

  controller.register("home/tuple", "tuple", (focus) => labelSeen.push(focus));

  // Primary value target missing after commit -> falls back cleanly to tuple label.
  controller.focusAfterCommit(
    {
      key: "val",
      pathKey: "home/tuple/val",
      offset: 0,
      sequence: 1,
      fallback: { key: "tuple", pathKey: "home/tuple" },
    },
    true,
  );
  strictEqual(controller.flushPending(), true);
  strictEqual(valueSeen.length, 0);
  strictEqual(labelSeen.length, 1);
  strictEqual(labelSeen[0]!.pathKey, "home/tuple");

  // When primary value target mounts (e.g. vertical Checkbox LineEditor or horizontal Checkbox control), primary wins.
  controller.register("home/tuple/val", "val", (focus) => valueSeen.push(focus));
  controller.focusAfterCommit(
    {
      key: "val",
      pathKey: "home/tuple/val",
      offset: 0,
      sequence: 2,
      fallback: { key: "tuple", pathKey: "home/tuple" },
    },
    true,
  );
  strictEqual(controller.flushPending(), true);
  strictEqual(valueSeen.length, 1);
  strictEqual(valueSeen[0]!.pathKey, "home/tuple/val");
  strictEqual(labelSeen.length, 1);

  // An unmounted pending target whose `isReachable` returns false (e.g. a task filtered out by
  // "Only incomplete") is dropped immediately on flush, while a still-reachable target stays queued.
  controller.focusAfterCommit(req("home/hidden-done", "hidden-done", 0, 3), true);
  strictEqual(
    controller.flushPending(() => false),
    false,
  );
  strictEqual(controller.hasPending, false);

  controller.focusAfterCommit(req("home/lazy-row", "lazy-row", 0, 4), true);
  strictEqual(
    controller.flushPending(() => true),
    false,
  );
  strictEqual(controller.hasPending, true);
});
