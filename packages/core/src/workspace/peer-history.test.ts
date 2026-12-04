// Purpose: Guards compatibility at the counter boundary where one replica starts a new session.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { samePrefix } from "./peer-history.ts";

test("resuming a shared prefix conflicts if the previous session also wrote past the resume point", () => {
  const shared = { start: 0, id: "original session" };
  const saved = { end: 5, sessions: [shared] };
  const resumed = { end: 8, sessions: [shared, { start: 5, id: "restored session" }] };
  const originalContinued = { end: 6, sessions: [shared] };

  strictEqual(samePrefix(saved, resumed), true);
  strictEqual(samePrefix(resumed, saved), true);
  strictEqual(samePrefix(originalContinued, resumed), false);
  strictEqual(samePrefix(resumed, originalContinued), false);
});
