# Mugen: working notes for coding agents

Read this file first, then `CLAUDE.md`. `CLAUDE.md` is the full, current
description of the architecture, the design rules, the tests and the release
pipeline; keep it up to date when you change how something works. This file
says where the work stands, what comes next, and how the owner wants commits,
tags and releases handled.

Mugen is one desktop for coding agents (Claude Code, Antigravity, Codex,
OpenCode, Kiro, Grok Build, Muse Code) on the user's own subscriptions. It is a
portfolio project inspired by T3 Code, built from scratch with its own name and
logo. It is not a fork: never copy T3 Code's code, name or branding.

Talk to the owner in Indonesian. Code, comments, commit messages and docs stay
in English.

## Where it stands (2026-12-13)

- Latest published release: **v0.6.3** (diff tabs, editing in the Files tab).
- On `main`, pushed, CI green, **not released yet** (they make v0.6.4):
  - `28f6b70` Unsaved Files edits kept in localStorage, so they survive a
    reload or restart (`apps/web/src/app/drafts.ts`).
  - `e536d97` Search inside files from the Files tab (`files.grep`,
    `apps/server/src/grep.ts`, `apps/web/src/app/findInFiles.ts`).
  - `aa0bbc1` Add, rename and delete files and folders in the Files tree;
    deletes go to the system trash (`files.change`,
    `apps/server/src/trash.ts`, `apps/web/src/app/TreeRows.tsx`). Also fixed:
    tracked files deleted from disk no longer show in Files or @-mentions,
    and files inside a folder are indented past the folder's icon.

## What to do next, in order

1. **Release v0.6.4** with the three changes above (steps below). In the
   release notes, drop the known limitation "Unsaved edits in Files are kept
   only while Mugen runs" from the v0.6.3 notes: it is fixed. Mention that
   deleting from the Files tab goes to the Recycle Bin / Trash.
2. **Ctrl+Shift+F**: open the Files tab straight in "Search inside files"
   mode with the search box focused, like an editor. Shortcuts live in
   `App.tsx` / `SidePanel.tsx`; the panel state is in `panelTabs.ts`.
3. **macOS build**: a macOS runner in `.github/workflows/release.yml`
   (unsigned `.dmg`/`.zip`, `latest-mac.yml` for the updater). It can't be
   tested on the owner's Windows machine, so say so plainly.
4. **Real tests of Grok Build and Muse Code** (`providers/acp-agents.ts`):
   only checked against `test/fixtures/fake-acp-agent.mjs` so far. Needs the
   owner to install the CLI and sign in, and uses their quota: ask first.
5. Later: test the `.deb` in WSL; remote access (it needs authentication
   before the server listens beyond 127.0.0.1).

Housekeeping the owner does themself: remove `C:\workspace\kiro.txt` (left by
a Kiro test) and, if they like, empty one test folder named `lib` from the
Recycle Bin.

## How to work

- Before you hand over a change: `npm run typecheck`, `npm test` and
  `npm run build -w @mugen/web` must pass. Add tests for new logic (node:test
  via tsx; no network, no agents, no sign-in, temp folders only).
- Check UI changes in a browser against `npm run dev` (web on
  http://localhost:5180). Make throwaway threads and repos in a temp folder
  and delete them afterwards. Never edit the owner's real projects to test.
- Style only through tokens in `apps/web/src/design/tokens.css`; reuse the
  primitives in `design/components.tsx`.
- Stop only processes you started.

## Rules that are not negotiable

- **Never commit, tag or push yourself.** When a change is ready, give the
  owner the PowerShell commands, each in its own code block, and let them
  run them:

  ```powershell
  git add -A
  ```

  ```powershell
  git commit -m "Short sentence in the imperative, in English"
  ```

  ```powershell
  git push
  ```

- Commit messages: one plain English sentence, no prefixes like `feat:`, **no
  attribution lines** (no "Co-authored-by", no "Generated with"), and never
  mention T3 or T3 Code in commits or in any public text of the repo.
- **Never touch credentials.** Mugen must not read, store or forward Claude,
  Google or OpenAI tokens (never open `~/.codex/auth.json`), must not offer
  its own Claude.ai login and has no API-key field. Never run
  `opencode models --verbose` (it prints provider options that can hold API
  keys).
- Don't click Sign out or Update on the owner's real accounts, don't run
  installers and don't run real agent turns (they use the owner's quota)
  without asking first.
- Never write the owner's email or other personal details into requests to
  outside services.
- `gh` is not installed. Read CI and releases through the public GitHub API,
  for example:

  ```powershell
  (Invoke-RestMethod "https://api.github.com/repos/ryanmhildan/mugen/actions/runs?per_page=3").workflow_runs | Select-Object name, head_sha, status, conclusion
  ```

## How to release (example: v0.6.4)

1. Bump the version from 0.6.3 to 0.6.4 in all of these:
   - `package.json`, `apps/desktop/package.json`, `apps/server/package.json`,
     `apps/web/package.json`, `packages/contracts/package.json`
   - `package-lock.json`: the six `"version"` entries of Mugen's own
     packages (the root twice, then `apps/desktop`, `apps/server`,
     `apps/web`, `packages/contracts`); no other package
   - `MUGEN_VERSION` in `packages/contracts/src/index.ts`
2. Write `docs/releases/v0.6.4.md` in the same shape as
   `docs/releases/v0.6.3.md`: a one-line summary, **Highlights** (and
   **Fixes** if any), **Install** (Windows, Linux, updating from 0.2.0 or
   newer, the agents table) and **Known limitations**. No checksum section:
   the workflow adds one.
3. README: update the feature list if needed and add the roadmap lines
   (`- [x] ...` for the work, then `- [x] v0.6.4 release: ...`).
4. Run typecheck, tests and the web build.
5. Give the owner these commands, one block each:

   ```powershell
   git add -A
   ```

   ```powershell
   git commit -m "Release 0.6.4: <the highlights in a few words>"
   ```

   ```powershell
   git push
   ```

   ```powershell
   git tag v0.6.4
   ```

   ```powershell
   git push origin v0.6.4
   ```

6. Pushing the tag starts `.github/workflows/release.yml`. It checks that the
   tag matches the version, runs typecheck and tests, builds on Windows and
   Ubuntu and opens a **draft** release with `Mugen-Setup-0.6.4.exe`, its
   `.blockmap`, the `.AppImage`, the `.deb`, `latest.yml` and
   `latest-linux.yml`. Check the run through the API.
7. **The owner reviews and publishes the draft on GitHub.** You never
   publish. Once it is published, every installed copy (0.2.0 or newer)
   downloads it and installs on restart. Confirm afterwards:

   ```powershell
   $r = Invoke-RestMethod "https://api.github.com/repos/ryanmhildan/mugen/releases/latest"; $r.tag_name; $r.assets | Select-Object name, size
   ```

8. Update the "Where it stands" section of this file.
