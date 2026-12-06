# Lode Desktop

Run from the Lode repository root with Node 24 or later and the pnpm version in `package.json`.

```sh
git submodule update --init --recursive
pnpm install
pnpm build:desktop
pnpm start:desktop
```

Cairn lives at `deps/cairn` and owns the Patina styles, typography, and shared components. Its packages join this pnpm workspace, so `pnpm install` installs everything once. To work on both repositories, run `pnpm dev:desktop` and edit Cairn in its submodule. Run `pnpm build:cairn` in another terminal to refresh the linked components and styles. Vite picks up the rebuilt renderer assets. Changes to Electron main, preload or daemon code require restarting `pnpm dev:desktop`.

Create a workspace in the app's default data directory or choose a folder. Launch with `pnpm start:desktop -- --workspace=<absolute-directory>` to open an existing workspace directly. Starting Lode without a path reopens the most recent workspace.

Run `pnpm dev:desktop:seed` to open the M2 acceptance workspace with Vite hot reload and a separate Electron profile. It reopens the same workspace with your edits. Add `--fresh` to start from a new copy and keep the previous workspace on disk. The workspaces and profile live in the git-ignored `_local/dev-seed/` directory.

Run `pnpm seed:workspace` or `pnpm seed:workspace --fresh` to prepare that same workspace without Electron. The command prints the absolute path for a CLI, TUI, or test runner to open. Use a fresh copy for tests that need the original data.

In Home, compare the template children under `界面对齐` and `验收记录` after editing `检查清单` on the `#任务` definition. Open `验收资料` to find the aliased reference to `Design Notes`, or search for `对齐` and `Design` with Ctrl/⌘+K. Today shows the `#day` template child `每日计划`.

Home supports Enter to split or add a row, Tab and Shift+Tab to move between levels, and Ctrl/⌘+Z and Ctrl+Y/⌘+Shift+Z for undo and redo. The replica edits in the renderer. Its preload reads the latest `store.sqlite` snapshot over read-only SQLite, and the daemon socket carries the subsequent updates. The daemon compacts its log after 200 frames or 2 MiB, and on idle exit after 30 seconds.

Run `pnpm verify` after building Cairn. Run `pnpm test:desktop` after `pnpm build:desktop` to exercise the built app, including killing its workspace daemon and verifying recovery from SQLite.
