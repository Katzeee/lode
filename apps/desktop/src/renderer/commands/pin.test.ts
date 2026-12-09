// Purpose: Guards that one stable createPinFor closure reflects live pin and unpin transitions without stale snapshots.

import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create } from "@lode/core";
import { createPinFor } from "./pin.ts";

test("createPinFor reads live pinned membership across pin and unpin toggles", () => {
  const workspace = Workspace.create(1n, { name: "PinLive" });
  try {
    const node = workspace.execute(create, workspace.system.home)!;
    const pinFor = createPinFor(workspace);

    const before = pinFor(workspace, node);
    ok(before !== undefined);
    strictEqual(before.pinned, false);
    before.select();
    strictEqual(workspace.readNavigation("pinned").length, 1);

    const afterPin = pinFor(workspace, node);
    ok(afterPin !== undefined);
    strictEqual(afterPin.pinned, true);
    afterPin.select();
    strictEqual(workspace.readNavigation("pinned").length, 0);

    const afterUnpin = pinFor(workspace, node);
    ok(afterUnpin !== undefined);
    strictEqual(afterUnpin.pinned, false);
  } finally {
    workspace.close();
  }
});
