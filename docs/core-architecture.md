# Core Architecture

Durable domain model, CRDT-native storage model, and invariants for `packages/core`. Concrete fact
keys, system roles, commands, and APIs live in code.

## Domain model

| Concept                    | Role and boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node**                   | Universal graph entity with a stable `NodeId` independent of position, a nominal `Kind` (structural form such as `tuple` or `search`), CRDT rich text name, ordered child listing, and typed facts. Contextual roles (such as supertag or field definition) are expressed by tags/relations, never by `Kind`.                                                                                                                                                                                   |
| **Ownership & Occurrence** | Physical ownership (a single Loro tree governing Trash and lifecycle) is separate from ordered child listings. A node appears as an **original** under its owner and as a **reference** in any other listing; deleting an original moves it to Trash, while deleting a reference only unlists that occurrence.                                                                                                                                                                                  |
| **Tuple & Field**          | A field definition is a normal node. A tuple stores its field-definition endpoint as a pointer fact—never at listing index 0—so its child listing holds only value nodes. Field values always remain graph nodes (including system value nodes and inline-marked rich text); a field's data type interprets, validates non-blockingly, and presents them without downgrading values to opaque tuple scalars. When concurrent deletes leave no stored values, reads expose a virtual input slot. |
| **Supertag & Template**    | Tags are Observed-Remove ordered entries on a node; transitive ancestor tags compose in deterministic order. A supertag's own child listing is its template, merged into instances via projection rather than eager cloning.                                                                                                                                                                                                                                                                    |
| **Association**            | Per-host contextual metadata about a subject—a `(host, subject) -> holder` relation (such as a host's alias for a subject) stored as command-contributed records. Concurrent records stay stored without rewrite; reads pick one effective holder deterministically.                                                                                                                                                                                                                            |
| **Projection**             | Read-time virtual address (`NodeId \| Projected`, in `template` or `emptyField` mode) showing template nodes or empty field slots in an instance's context without allocating storage.                                                                                                                                                                                                                                                                                                          |
| **System identity**        | Workspace-scoped deterministic genesis nodes (`<docId>:<role>`, written identically on every replica) for workspace containers, built-in roles, built-in value identities (such as empty or boolean values), and operators.                                                                                                                                                                                                                                                                     |

## Storage & CRDT-native model

Lode matches the reference system's observable graph model while replacing single-writer storage
mechanisms with CRDT-native primitives over one Loro document per workspace:

- **Root containers keyed by `NodeId`.** A node's facts map, rich text name, and child listing are
  root containers keyed by `NodeId` rather than nested inside a tree node. Every incarnation of one
  `NodeId` shares them, no two replicas race to create them, and changing a node's physical owner
  never touches any listing. Duplicate concurrent listing inserts render once at the first entry.
- **First-class graph objects vs. derived containers.** Anything needing node identity, graph
  references, outline editing, or per-item concurrent merge stays as real nodes and ordered
  listings—never an opaque JSON blob. When a node owns a 1:1 role-specific ordered collection
  distinct from its own outline/template children (such as a supertag's homepage or optional fields,
  a field's options, or a search node's expression), it lives in a **deterministic derived
  container** (`<owner>:<role>`) so internal structures never pollute user content and concurrent
  creation converges on one node. Retired derived roles advance by generation (`#1`, `#2`) instead
  of reusing an old ID.
- **Typed node facts by concurrency shape.** Node metadata, scalar/enum configuration, and relation
  indices live in the node's facts map—replacing the reference system's metanode and system-tuple
  storage mechanism. All map access goes through one module, and every fact declares the shape its
  writers need:
  - _Creation fact_: written once at allocation in an Undo-excluded commit; never mutated later.
  - _Latch_: set monotonically to one value in an Undo-excluded commit; never cleared.
  - _Contribution_ (per-peer or per-command): undoable command writes isolated to one key per writer
    or command, used for presence/flags, association relations, and Observed-Remove ordered sets so
    concurrent assertions merge and observed removal only deletes what the remover saw.
  - _Causal register_: undoable multi-value or scalar state resolved by observed-command causal
    frontier with deterministic tie-break (supports shared and scoped variants).
- **Rich text and inline marks.** Mutable text is never a map fact; node names and inline marks
  (mentions, dates) live in root CRDT text with character-level merge.

## Allocation, presence, and Undo

- **Allocation vs. presence.** Nodes and their creation facts are allocated in commits excluded from
  Undo so one replica's Undo never erases another replica's concurrent work on the same node. A node
  is **present** while some non-undone command holds `support` on it directly or transitively
  through any physically owned descendant; withdrawing all support makes the node read as Trash.
- **Commands, guards, and materialization.** Every mutation runs as one command through a single
  writer: interactive commands record one peer-isolated Undo step (withdrawing only that peer's
  writes), while automation commands commit under an Undo-excluded origin and revert on failure.
  Guards validate addresses before materializing anything, and semantic no-ops return before
  touching any node so they add no support, materialize nothing, and record no Undo step.
- **Projection resolution and materialization.** Reads never allocate. A projected address resolves
  to the newest current materialized copy under its deterministic copy ID and generation (never
  guessed from its source), or stays projected. On the first write to a projected address, outer
  contexts materialize first and copy recursively along the projection boundary.

## Conceptual layers & lifecycle

`Store (Loro CRDT & indexes)` → `Graph (presence-gated semantic reads)` → `Projection (virtual
template & empty-field reads)` → `Operations (atomic writes, guards & materialization)` →
`Commands (single-step undoable actions)` → `Workspace (genesis, peer leases, replication, reactive
invalidation, editor API)`

- **Layer discipline.** Each layer builds strictly on those below it; domain feature modules (tags,
  done states, views, search, journal) compose these primitives without bypassing the fact or
  command boundaries.
- **Deterministic convergence.** Every conflict among concurrent replicas (incarnations, causal
  register ties, association holders) breaks by a fixed total order over domain identities without
  coordination; storage is never rewritten solely to pick a winner.
- **Reactive reads & replication.** Synchronous graph reads record `(NodeId, channel)` dependencies
  so committed writes publish minimal invalidations. Each replica writes under a leased peer
  identity; replication rejects divergent histories for the same peer and retains out-of-order
  pending updates across snapshots until their dependencies arrive.
