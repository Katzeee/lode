# Development Guide

## Design

- Lode has no production data or released compatibility surface yet; update data formats, APIs,
  and callers directly in place, rebuild dev workspaces rather than migrating old state, and keep
  compatibility shims and legacy fallback paths out of the codebase.
- Trace production consumers and walk a representative future change before adding or deleting an
  abstraction. Delete speculative machinery with no consumer; keep explicit seams, exhaustive
  dispatch, and atomic state boundaries that keep future operations local.

## Reference alignment

Before designing or implementing any feature—domain model, command, persistence, or UI—trace the
complete flow across all relevant reference modules (including lazy-loaded or secondary ones) so
nothing in your design rests on guesswork. Match its observable serial behaviour; give
concurrent-only states explicit Lode policies; replace its mechanisms with CRDT-native ones whenever
observable results match. Classify each requirement with evidence before reproducing it:

- **Observable (A)**: what one user's sequential operations show in the UI or an export, backed by
  a serial path (export, UI path, or source call path); otherwise unclassified until checked. Fix a
  **defect** (observable behaviour working against the user, e.g. a silent write or irreversible
  change) with the evidently intended result.
- **Mechanism (B)**: how the reference system produces a result. Copy a mechanism only for an
  observable effect it alone produces; if that effect is edge-only, record a deviation instead.
- **Concurrent (C)**: states only concurrent replicas reach. Lode sets the policy, reducing to the
  reference result on serial histories.

Check review findings against this classification before fixing. Every intentional difference
(defect fix or recorded deviation) carries an implementation comment naming it as intentional,
stating the reference result, and giving Lode's reason, plus a test named the same way. If any
layer surfaces a domain-model mismatch with the reference system's observable behaviour, stop and
report it so the domain model is fixed at the root.

## Workspace boundaries

Each workspace is a self-contained knowledge graph whose nodes, outline listings, mentions,
supertags, fields, templates, views, live searches, and Undo history live strictly inside its own
CRDT document. Multi-workspace features belong exclusively to the app shell (mounting, sidebar
areas, cross-workspace bookmarks, split panes, read-only global search/navigation) with no
cross-document graph projection or subscriptions. Treat this as a standing intentional deviation
from the reference system's linked workspaces.

## Desktop UI

`apps/desktop` builds its UI from `@cairn/ui` and `@cairn/design-tokens` in `deps/cairn` (Patina
theme and window chrome), while aligning outline, sidebar, and node interactions to the reference
system. When a view needs a missing capability, add the smallest general primitive in `deps/cairn`
rather than custom CSS or raw visual values in `apps/desktop`.

- Read `deps/cairn/docs/applications.md` when composing desktop pages, navigation, layout, or
  feedback.
- Read `deps/cairn/AGENTS.md` when adding or changing a Cairn component, token, theme, or host
  adapter.
- In a fresh checkout, init `deps/cairn` and run `pnpm install` + `pnpm build:cairn` before
  `pnpm lint` or `pnpm typecheck`.

## Code comments

- Keep reference-project names out of comments and docstrings; use "reference system" instead.
- Start every handwritten code file (including tests, scripts, and executable config, after any
  shebang) with `// Purpose: <One sentence describing this file's responsibility.>` followed by a
  blank line; test headers name the behavior they guard.

## Tests

Tests guard behavior that reading the code cannot confirm—concurrent convergence, persistence
invariants, or dependency-sensitive logic—and live beside their module as `<module>.test.ts`
under `pnpm test`.

- Iterate with `node --test <file>`, and run `pnpm verify` once as the final gate before handing
  off. When `deps/cairn` is unchanged, build desktop directly with `pnpm --filter @lode/desktop build`.
- Put renderer state, command routing, and keybinding logic into DOM-free unit tests; run Electron
  verification only when visual layout, CSS, or native browser/IME behavior changed.
- Scope `apps/desktop/src/main/desktop.test.ts` (`pnpm test:desktop`) strictly to Electron
  main/IPC, daemon persistence, and crash recovery that Node unit tests cannot cover; run it
  only when those boundaries change.
- In review, send work back only for acceptance gaps, correctness/data bugs, architecture
  mismatches, or regressions; record narrow or pre-existing edge cases as non-blocking follow-ups.

## Commits

Use `type: description` (for example `feat: add entity persistence`).

## Documentation

- Ask the user before creating or editing documentation; docs capture durable architecture and
  invariants, not per-feature details.
- Read `docs/core-architecture.md` before changing the domain model, CRDT storage, projection, or
  core commands; read `docs/local-kernel.md` before changing the daemon, thin-client boundary,
  Editor/App APIs, device Undo, or persistence.
- `docs/agents/` holds instructions for agent tools and workflows; read
  `docs/agents/wayfinder/wayfinder.md` before running Wayfinder.
- `_local/` (git-ignored) is the first home for anything kept out of version control. Give each
  item its own named folder there so the tree stays clean. It is not a contract.
