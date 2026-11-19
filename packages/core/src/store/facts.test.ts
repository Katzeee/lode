// Purpose: Guards that rewriting a key's current value creates no Loro operation, and that per-command relation keys survive a concurrent removal and step through one peer's undo and redo.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { relationRecords, support } from "./facts.ts";
import type { NodeId } from "./node-id.ts";
import type { Relation } from "./relations.ts";
import { base, command, replica, send, sync, type Replica } from "./replicas.test-support.ts";

test("rewriting a key's current value creates no operation", () => {
  const a = replica(1n, base([{ id: "N" }]));
  const id = command(a, (command) => support.write(a.store, "N" as NodeId, command));
  const version = a.store.doc.oplogVersion().toJSON();

  support.write(a.store, "N" as NodeId, id);
  a.store.doc.commit();

  deepStrictEqual(a.store.doc.oplogVersion().toJSON(), version);
});

const META: Relation = { type: "meta", target: "M" as NodeId };

const metaTargets = (r: Replica) =>
  relationRecords.read(r.store, "H" as NodeId).map((record) => (record.type === "meta" ? record.target : undefined));

for (const [peerA, peerB] of [
  [1n, 2n],
  [2n, 1n],
]) {
  for (const removerFirst of [true, false]) {
    test(`a removal of observed keys keeps a concurrent fresh key (A=${peerA}, remover merged first: ${removerFirst})`, () => {
      const snapshot = base([{ id: "H" }]);
      const a = replica(peerA!, snapshot);
      const b = replica(peerB!, snapshot);
      command(b, (id) => relationRecords.write(b.store, "H" as NodeId, META, id));
      sync(a, b);

      command(a, () => relationRecords.remove(a.store, "H" as NodeId, relationRecords.read(a.store, "H" as NodeId)));
      command(b, (id) => relationRecords.write(b.store, "H" as NodeId, META, id));
      if (removerFirst) {
        send(a, b);
        send(b, a);
      } else {
        send(b, a);
        send(a, b);
      }

      deepStrictEqual(metaTargets(a), ["M"]);
      deepStrictEqual(metaTargets(b), ["M"]);
    });
  }
}

test("one peer's sequential commands leave one key, and undo and redo step through them", () => {
  const a = replica(1n, base([{ id: "H" }]));
  const first = command(a, (id) => relationRecords.write(a.store, "H" as NodeId, META, id));
  const second = command(a, (id) => relationRecords.write(a.store, "H" as NodeId, META, id));
  const commands = () => relationRecords.read(a.store, "H" as NodeId).map((record) => record.command);

  deepStrictEqual(commands(), [second]);
  a.undo.undo();
  deepStrictEqual(commands(), [first]);
  a.undo.redo();
  deepStrictEqual(commands(), [second]);
});
