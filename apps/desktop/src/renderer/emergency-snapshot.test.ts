// Purpose: Guards emergency .lode-snapshot serialization and confirms unacknowledged CRDT edits survive export and reload.

import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editText } from "@lode/core";
import { parseEmergencySnapshot, serializeEmergencySnapshot } from "./emergency-snapshot.ts";

test("emergency .lode-snapshot preserves unacknowledged edits and reopens cleanly", () => {
  const live = Workspace.create(1n, { name: "EmergencyDemo" });
  let restored: Workspace | undefined;
  try {
    const parent = live.execute(create, live.system.home)!;
    live.execute(editText, parent, [{ insert: "未确认更改" }]);
    const child = live.execute(create, parent)!;
    live.execute(editText, child, [{ insert: "Unacked child" }]);

    const encoded = serializeEmergencySnapshot(live.id, "EmergencyDemo", live.snapshot());
    const parsed = parseEmergencySnapshot(encoded);
    strictEqual(parsed.workspaceId, live.id);
    strictEqual(parsed.workspaceName, "EmergencyDemo");

    restored = Workspace.open(parsed.snapshot, 2n);
    const rootRows = restored.readOutline(restored.system.home).rows;
    deepStrictEqual(
      rootRows.map((row) => row.name.map((run) => run.text).join("")),
      ["未确认更改"],
    );
    const childRows = restored.readOutline(rootRows[0]!.node).rows;
    deepStrictEqual(
      childRows.map((row) => row.name.map((run) => run.text).join("")),
      ["Unacked child"],
    );
  } finally {
    restored?.close();
    live.close();
  }
});

test("invalid .lode-snapshot content is rejected", () => {
  throws(() => parseEmergencySnapshot("{}"));
});
