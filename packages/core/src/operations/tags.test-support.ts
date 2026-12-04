// Purpose: Builds the replicas tag operation tests start from: named supertags, a host's own application, an application shared by reference, and an undone copy keeping its raw pointer.

import { child, command, id, replicas, type Replica } from "../graph/graph.test-support.ts";
import { history, run } from "../history/history.test-support.ts";
import type { Allocation } from "../store/allocate.ts";
import { insertListing } from "../store/listings.ts";
import { sync } from "../store/replicas.test-support.ts";
import { supertags, tag } from "../tags/tags.test-support.ts";

const H = id("H");

/** Replicas with named supertags T, U, V and an untagged H. */
export function tagged(peers?: bigint[]): [Replica, Replica] {
  const [a, b] = replicas([{ name: "H" }, { name: "T" }, { name: "U" }, { name: "V" }], peers) as [Replica, Replica];
  supertags(a, "T", "U", "V");
  sync(a, b);
  return [a, b];
}

/** H's metanode M and application A, with `extra` allocated in the same command. */
export function withApplication(r: Replica, extra: Allocation[] = []): void {
  command(
    r,
    [
      child("M", "H", { listed: false, kind: "metanode" }),
      child("A", "M", { kind: "tuple", tupleDefinitionId: id("tags") }),
      ...extra,
    ],
    () => {},
    [{ host: H, relation: { type: "meta", target: id("M") } }],
  );
}

/** X's metanode MX owns the application MX:tags holding T; H's metanode MH lists it by reference. */
export function referencedApplication(): Replica {
  const [r] = replicas([{ name: "H" }, { name: "X" }, { name: "T" }, { name: "U" }]) as [Replica];
  supertags(r, "T", "U");
  tag(r, "X", ["T"], "MX");
  command(
    r,
    [child("MH", "H", { kind: "metanode", listed: false })],
    () => insertListing(r.store, id("MH"), id("MX:tags")),
    [{ host: H, relation: { type: "meta", target: id("MH") } }],
  );
  return r;
}

/** A host C copied with its metanode CM and application, the copy then undone: C keeps its raw pointer. */
export function undoneCopy(): Replica {
  const [r] = tagged();
  run(r, (writer) =>
    writer.create(
      [
        child("C", "H"),
        child("CM", "C", { listed: false, kind: "metanode" }),
        child("CM:tags", "CM", { kind: "tuple", tupleDefinitionId: id("tags") }),
      ],
      [{ host: id("C"), relation: { type: "meta", target: id("CM") } }],
    ),
  );
  history(r).undo();
  return r;
}
