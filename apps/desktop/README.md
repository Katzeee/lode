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

In Home, `草稿`, `桌面发布复核`, the block reference under `发布说明`, and the `界面` Supertag reference start collapsed. `发布说明` starts open for comparison. Toggle them normally while checking the seed. In Supertags, compare the open `任务` definition with the collapsed `界面` definition.

After opening `桌面发布复核`, compare its locally edited `清单` with the live `清单` under `发布说明`. Edit the `任务` template in Supertags to see which children update. `桌面发布复核` also contains the aliased reference `草稿链接`. Search for `发布说明` or `Release` with Ctrl/⌘+K. Today shows the `#day` template child `日计划`.

Home supports Enter to split or add a row, Tab and Shift+Tab to move between levels, and Ctrl/⌘+Z and Ctrl+Y/⌘+Shift+Z for undo and redo. The replica edits in the renderer. Its preload reads the latest `store.sqlite` snapshot over read-only SQLite, and the daemon socket carries the subsequent updates. The daemon compacts its log after 200 frames or 2 MiB, and on idle exit after 30 seconds.

Run `pnpm verify` after building Cairn. Run `pnpm test:desktop` after `pnpm build:desktop` to exercise the built app, including killing its workspace daemon and verifying recovery from SQLite.
