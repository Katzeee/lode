// Purpose: Guards command identity uniqueness when a peer reopens from a snapshot.

import { notStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { support } from "./facts.ts";
import { base, command, replica } from "./replicas.test-support.ts";
import type { NodeId } from "./node-id.ts";

test("a peer reopened from its snapshot never repeats a command id", () => {
  const a = replica(1n, base([{ id: "N" }]));
  const before = command(a, (id) => support.write(a.store, "N" as NodeId, id));

  const reopened = replica(1n, a.store.doc.export({ mode: "snapshot" }));
  const after = command(reopened, (id) => support.write(reopened.store, "N" as NodeId, id));

  notStrictEqual(after, before);
});
