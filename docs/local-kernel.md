# Local Kernel Architecture

Durable runtime topology, thin-client boundaries, and device-level Undo invariants around
`packages/core`. Wire frames, protocol versions, package entrypoints, and tuning thresholds live in
code.

## Runtime topology

One local profile daemon owns the single authoritative hot `Workspace` replica for each mounted
workspace, guarded by an exclusive workspace lock. Every local client—Desktop GUI (main, preload,
renderer), CLI, and MCP—runs thin with zero CRDT runtime (`loro-crdt`), talking to the daemon over
the profile's local socket.

- **CRDT replica boundary.** The device daemon is the CRDT replica unit: local clients communicate
  with it over RPC, while `packages/core` retains snapshot and update replication for persistence
  compaction and cross-device sync.
- **Thin-client boundary.** Thin clients import only pure types and zero-CRDT helpers from dedicated
  client subpaths. Static import-graph and bundle tests guard this boundary so CRDT or store
  runtimes never leak back into client bundles.

## Kernel APIs

Both API families share the daemon's single hot replica and core domain commands:

| Surface        | Consumers     | Responsibility and state boundary                                                                                                                                                                                                                  |
| -------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Editor API** | Desktop GUI   | Interactive queries, commands, dependency-tracked view subscriptions with minimal incremental patches, and device Undo/Redo. The renderer owns only ephemeral UI state (draft text, caret/selection, IME, Vim mode, focus, optimistic view state). |
| **App API**    | CLI, MCP, SDK | Transport-agnostic use cases (reads, mutations, dry-run validation, chunked streaming, durable idempotency) driven from one declarative operation registry.                                                                                        |

## Device-level Undo & connection roles

Each mounted workspace keeps one `UndoManager` / `History` inside the daemon rather than one per
window or client.

- **Role-locked connections.** Every daemon socket locks a connection role (`interactive` or
  `automation`, defaulting to `automation`).
- **Shared interactive stack.** All `interactive` connections (such as multiple Desktop windows on
  one workspace) share that workspace's Undo stack.
- **Automation isolation.** `automation` writes (CLI, MCP, agents) run through the same domain
  commands and push live updates to connected editors, but commit under an Undo-excluded origin so
  they stay out of interactive Undo and revert atomically on failure.
- **Undo-group cleanup.** Interactive clients may coalesce related commands into one Undo group; the
  daemon automatically closes any open group if its owning connection disconnects.
- **Remote imports.** Cross-replica updates imported from other devices never enter local Undo.

## Subscriptions, indexing, and persistence

- **Reactive push.** Editor subscriptions evaluate queries under core read-tracking so daemon
  commits recompute only affected views and push minimal patches or invalidations rather than full
  snapshots.
- **Replica-free search index.** Full-text search runs lazily in a disposable worker index fed
  incrementally from the hot replica, without opening a second CRDT replica.
- **WAL store & recovery.** Commits persist atomically to a per-workspace SQLite WAL store
  (snapshots, incremental updates, and App idempotency records) with periodic compaction. Reopening
  validates the persisted snapshot and updates before opening the store read-write so corrupt files
  remain untouched; thin clients reconnect and re-subscribe transparently after a daemon restart.
