// Purpose: Guards that createPinFor reflects live pinned membership transitions and dispatches pin/unpin commands.

import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { create } from "@lode/core";
import { createTestEditorWorkspace } from "../test-editor-transport.ts";
import { createPinFor } from "./pin.ts";

test("createPinFor reflects live pinned membership across pin and unpin toggles", async () => {
  const { workspace, editor, flush, close } = createTestEditorWorkspace("PinLive");
  try {
    const node = workspace.execute(create, workspace.system.home)!;

    const before = createPinFor(editor, workspace.readNavigation("pinned"))(editor, node);
    ok(before !== undefined);
    strictEqual(before.pinned, false);
    before.select();
    await flush();
    strictEqual(workspace.readNavigation("pinned").length, 1);

    const afterPin = createPinFor(editor, workspace.readNavigation("pinned"))(editor, node);
    ok(afterPin !== undefined);
    strictEqual(afterPin.pinned, true);
    afterPin.select();
    await flush();
    strictEqual(workspace.readNavigation("pinned").length, 0);

    const afterUnpin = createPinFor(editor, workspace.readNavigation("pinned"))(editor, node);
    ok(afterUnpin !== undefined);
    strictEqual(afterUnpin.pinned, false);
  } finally {
    close();
  }
});
