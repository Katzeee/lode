// Purpose: Guards creation facts, those known at allocation and those established later in the command, surviving its undo, and the refusal of an allocation or owner fact before anything is written.

import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { allocate, establish } from "./allocate.ts";
import { nextCommandId } from "./command-id.ts";
import { creation, relationRecords, support } from "./facts.ts";
import { listingEntries } from "./listings.ts";
import type { NodeId } from "./node-id.ts";
import { COMMAND } from "./origins.ts";
import { base, replica } from "./replicas.test-support.ts";
import { nameText } from "./text.ts";

test("undo of a command keeps its allocation and takes one step", () => {
  const a = replica(1n, base([{ id: "H" }]));
  const command = nextCommandId(a.store.doc);
  allocate(
    a.store,
    command,
    [
      { id: "M" as NodeId, parent: "H" as NodeId, listed: false, kind: "metanode" },
      {
        id: "A" as NodeId,
        parent: "M" as NodeId,
        listed: true,
        kind: "tuple",
        tupleDefinitionId: "SYS_A13" as NodeId,
        sourceId: "template-application" as NodeId,
      },
    ],
    [{ host: "H" as NodeId, relation: { type: "assoc", subject: "S" as NodeId, holder: "M" as NodeId } }],
  );
  for (const id of ["M", "A"]) {
    support.write(a.store, id as NodeId, command);
  }
  nameText(a.store, "A" as NodeId).insert(0, "typed");
  a.store.doc.commit({ origin: COMMAND });

  strictEqual(a.undo.undo(), true);
  strictEqual(a.undo.canUndo(), false, "allocation adds no undo step");

  const app = "A" as NodeId;
  deepStrictEqual(
    [
      a.store.ownership.physicalOwner(app),
      creation.kind.read(a.store, app),
      listingEntries(a.store, "M" as NodeId).includes("A" as NodeId),
      relationRecords.read(a.store, "H" as NodeId).length,
    ],
    ["M", "tuple", true, 1],
  );
  deepStrictEqual(
    [creation.tupleDefinitionId.read(a.store, app), creation.sourceId.read(a.store, app)],
    ["SYS_A13", "template-application"],
  );
  deepStrictEqual([support.read(a.store, app), nameText(a.store, "A" as NodeId).toString()], [false, ""]);

  a.undo.redo();
  deepStrictEqual(
    [creation.tupleDefinitionId.read(a.store, app), creation.sourceId.read(a.store, app)],
    ["SYS_A13", "template-application"],
  );
  deepStrictEqual([support.read(a.store, app), nameText(a.store, "A" as NodeId).toString()], [true, "typed"]);
});

test("an id already allocated or repeated, and a parent or host not allocated before it, are refused before anything is written", () => {
  const a = replica(1n, base([{ id: "H" }, { id: "N", parent: "H" }]));
  const version = a.store.doc.oplogVersion().toJSON();
  const allocation = (id: string) => ({ id: id as NodeId, parent: "H" as NodeId, listed: true });
  throws(() => allocate(a.store, nextCommandId(a.store.doc), [allocation("X"), allocation("N")]), /already allocated/);
  throws(() => allocate(a.store, nextCommandId(a.store.doc), [allocation("X"), allocation("X")]), /already allocated/);
  const forward = [allocation("X"), { ...allocation("Y"), parent: "Z" as NodeId }, allocation("Z")];
  throws(() => allocate(a.store, nextCommandId(a.store.doc), forward), /not allocated before it/);
  const host = [
    { host: "U" as NodeId, relation: { type: "assoc" as const, subject: "S" as NodeId, holder: "X" as NodeId } },
  ];
  throws(() => allocate(a.store, nextCommandId(a.store.doc), [allocation("X")], host), /not allocated/);
  deepStrictEqual([a.store.doc.oplogVersion().toJSON(), a.store.has("X" as NodeId)], [version, false]);
  strictEqual(a.store.ownership.incarnationParents("N" as NodeId).length, 1);
});

test("creation facts established later in the command survive its undo, and a cyclic owner is refused before any write", () => {
  const a = replica(1n, base([{ id: "H" }]));
  const command = nextCommandId(a.store.doc);
  const [X, Y] = ["X" as NodeId, "Y" as NodeId];
  allocate(a.store, command, [
    { id: X, listed: false },
    { id: Y, parent: X, listed: false },
  ]);
  support.write(a.store, X, command);
  a.store.doc.commit({ origin: COMMAND });
  const version = a.store.doc.oplogVersion().toJSON();
  throws(() => establish(a.store, command, [{ type: "owner", id: X, owner: Y }]), /cycle/);
  deepStrictEqual(a.store.doc.oplogVersion().toJSON(), version);

  establish(a.store, command, [
    { type: "owner", id: X, owner: "H" as NodeId },
    { type: "listing", parent: "H" as NodeId, id: X },
    { type: "relation", host: X, relation: { type: "assoc", subject: "S" as NodeId, holder: Y } },
  ]);
  a.undo.undo();
  deepStrictEqual(
    [
      a.store.ownership.physicalOwner(X),
      listingEntries(a.store, "H" as NodeId),
      relationRecords.read(a.store, X).length,
    ],
    ["H", ["X"], 1],
  );
});

test("owner changes that are each acceptable alone but cyclic together refuse the whole batch before any write", () => {
  const a = replica(1n, base([{ id: "H" }]));
  const command = nextCommandId(a.store.doc);
  const [A, B, H] = ["A" as NodeId, "B" as NodeId, "H" as NodeId];
  allocate(a.store, command, [
    { id: A, listed: false },
    { id: B, listed: false },
  ]);
  const version = a.store.doc.oplogVersion().toJSON();
  const batch = [
    { type: "listing", parent: H, id: A },
    { type: "owner", id: A, owner: B },
    { type: "owner", id: B, owner: A },
    { type: "relation", host: H, relation: { type: "assoc", subject: "S" as NodeId, holder: A } },
  ] as const;
  throws(() => establish(a.store, command, batch), /cycle/);
  deepStrictEqual(
    [a.store.doc.oplogVersion().toJSON(), a.store.ownership.physicalOwner(A), a.store.ownership.physicalOwner(B)],
    [version, undefined, undefined],
  );
  deepStrictEqual([listingEntries(a.store, H), relationRecords.read(a.store, H)], [[], []]);
});

test("an entry index that is not a whole number from 0 is refused before any write, leaving no identity allocated", () => {
  const a = replica(1n, base([{ id: "H" }, { id: "A" }, { id: "B" }]));
  const [A, B, H, X] = ["A", "B", "H", "X"].map((each) => each as NodeId) as [NodeId, NodeId, NodeId, NodeId];
  const command = nextCommandId(a.store.doc);
  const version = a.store.doc.oplogVersion().toJSON();
  const batch = [
    { type: "owner", id: A, owner: B },
    { type: "listing", parent: H, id: A, index: -1 },
  ] as const;
  throws(() => establish(a.store, command, batch), /entry index/);
  throws(() => allocate(a.store, command, [{ id: X, parent: H, listed: true, index: -1 }]), /entry index/);
  deepStrictEqual(
    [a.store.doc.oplogVersion().toJSON(), a.store.doc.getPendingTxnLength(), a.store.ownership.physicalOwner(A)],
    [version, 0, undefined],
  );
  const reopened = replica(2n, a.store.doc.export({ mode: "snapshot" }));
  deepStrictEqual([a.store.has(X), reopened.store.has(X)], [false, false]);
});
