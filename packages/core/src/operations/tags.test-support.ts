// Purpose: Builds the replicas tag operation tests start from: named supertags and an untagged host.

import { id, replicas, type Replica } from "../graph/graph.test-support.ts";
import { sync } from "../store/replicas.test-support.ts";
import { supertags } from "../tags/tags.test-support.ts";

export const H = id("H");

/** Replicas with named supertags T, U, V and an untagged H. */
export function tagged(peers?: bigint[]): [Replica, Replica] {
  const [a, b] = replicas([{ name: "H" }, { name: "T" }, { name: "U" }, { name: "V" }], peers) as [Replica, Replica];
  supertags(a, "T", "U", "V");
  sync(a, b);
  return [a, b];
}
