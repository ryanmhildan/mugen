# Mugen

One desktop for coding agents (Claude Code, Antigravity, Codex, OpenCode, ...) on the user's own
subscriptions. A portfolio project inspired by T3 Code, built from scratch, with
its own name and logo. It is not a fork: do not copy T3 Code's code or branding.

## Run

```powershell
npm install
npm run dev        # server on 127.0.0.1:4870, web on http://localhost:5180
npm run typecheck
npm test           # node:test via tsx: apps/server/test, apps/web/test
npm run desktop    # build apps/desktop/out and open the Electron app
npm run dist       # installer in apps/desktop/release (NSIS on Windows)
```

Data lives in `~/.mugen/mugen.db` (override with `MUGEN_HOME`).

## Layout

- `packages/contracts`: the wire types between server and clients
  (`ClientMessage`, `ServerMessage`, `ThreadEvent`). Clients never see a
  provider's native messages. Every tool call carries a shared `tool` kind
  (read, edit, execute, search, fetch, think, agent, other), `paths`,
  `command` and `diffs` (`FileDiff`); `permission` events record what the
  access level allowed or refused. Events stored before stage 3 lack these
  fields, so readers must treat them as optional.
- `apps/server`: Node + `ws` + `node:sqlite`.
  - `orchestrator.ts` runs turns, persists `ThreadEvent`s, broadcasts them.
  - `providers/*.ts`: one adapter per provider, each turns its own protocol
    into `AdapterEvent`s (`providers/types.ts`). The orchestrator must not
    branch on provider names.
    - `claude.ts`: Claude Agent SDK `query()`. `claude-tools.ts` maps Claude
      Code tool inputs (Edit, Write, Bash, ...) to the shared fields; refusals
      come from `result.permission_denials`. Accept edits still lets Claude
      Code run file commands such as `mkdir`. A `compact_boundary` (from
      `/compact`, or automatic when the context is full) becomes a
      `compacted` event, shown as a separator in the transcript.
    - `acp-agent.ts` + `acp.ts`: the shared ACP adapter (JSON-RPC lines on
      stdio). `acpAdapter(spec)` runs a turn for any ACP agent; a spec gives
      the binary, args, env, authenticate, configure (mode and model) and how
      each access level answers permission requests (`true`, `false` or
      `"ask"`). Tool call updates are merged per id (`mergeToolCall`) and a
      call is shown once it leaves `pending` (or when a permission request
      names it). A turn that ends with 0 output tokens and no reply or tool
      call is reported as an error (`silentTurn`): OpenCode ends a failed
      model call that way.
    - `antigravity.ts`: spawns `agy acp` per turn on the shared adapter:
      initialize → authenticate (`oauth-personal`)
      → `session/new` or `session/resume` → `session/set_mode` →
      `session/set_model` → `session/prompt`. Effort is part of the model id
      (`gemini-4-neon-high`). Access maps to agy modes: plan → `plan`,
      acceptEdits → `auto` + refuse permission requests, full access → `auto`
      + allow them. agy's own `auto` mode decides which commands need a
      request (it ran `git init` without one). Diffs arrive in the completed
      `tool_call_update` content, with paths like `/C:/...`.
    - `agy` must be 1.5.1 or newer (`agy update`). Lookup order: binary path
      from Settings, `MUGEN_AGY_PATH`, `%LOCALAPPDATA%\agy\bin`,
      `~/.local/bin`, PATH.
    - `opencode.ts`: `opencode acp` on the shared adapter. Models are
      dynamic: `registry.ts` runs `opencode models` (ids only; never
      `--verbose`, which prints provider options that can hold API keys)
      and `setProviderModels` (contracts) makes them `opencode:<vendor>/<id>`;
      they reach the web in `ProviderStatus.models`.
      `session/new` returns `configOptions`; mode (`build`/`plan`) and model
      are set with `session/set_config_option`. Reasoning is OpenCode's
      per-model variants: setting a model answers with an option of category
      `thought_level` (id `effort`, e.g. low, high, max, default) when the
      model has any. `probeOpenCodeEfforts` opens one session without a
      prompt in `<MUGEN_HOME>/agent-check`, sets each model in turn and
      keeps the variants that are Mugen levels (`effortsAmong`; default,
      minimal, none and custom names are dropped) as the model's efforts,
      cached per OpenCode version and model id until the server restarts.
      This leaves OpenCode's own recent-model list alone. Each turn sets the
      closest level from the answer (`variantFor`, `closestEffort`), since
      OpenCode refuses a value the model doesn't have. Access becomes OpenCode
      permission rules in `OPENCODE_CONFIG_CONTENT` (`openCodeConfig`, on
      the build and plan agents too, since agent rules win): plan → edit and
      bash deny, Ask first → ask (forwarded to the card), acceptEdits → edit
      allow + bash ask, refused by the adapter, full access → allow. Edits
      bring ACP `diff` content; `write` gives none, so a new file's diff is
      built from its input when the output says `exists: false`
      (`newFileDiff`). Free models need OpenCode 1.18.0 or newer. API keys
      for other providers (Groq, OpenRouter, OpenAI-compatible resellers)
      stay in OpenCode's own config through `opencode auth login`; Mugen has
      no key field. On Windows the npm `.cmd` shim can't be spawned, so the
      lookup uses the package's native `bin/opencode.exe`: binary path from
      Settings, `MUGEN_OPENCODE_PATH`, `%APPDATA%\npm\node_modules\opencode-ai\bin`,
      `~/.opencode/bin`, PATH.
    - `acp-agents.ts`: Kiro (`kiro-cli acp --agent-engine=v3`), Grok Build
      (`grok agent stdio`) and Muse Code (`muse acp`), one table entry each
      (`ACP_CLI_AGENTS`: binary name, `MUGEN_<ID>_PATH`, version args, auth
      methods, login/logout/update args). Nothing about their models or
      modes is written down: `checkAcpAgent` opens a session without a
      prompt in `<MUGEN_HOME>/agent-check` and lists the models it offers
      (`sessionModels`, either `models.availableModels` or a `configOptions`
      entry of category `model`; one `<id>:default` when it offers none),
      and each turn picks the mode with `pickMode` (a mode named like plan
      for plan, else default/build/code/agent or the current one) and sets
      both with `setSessionChoice` (`session/set_config_option`, else
      `session/set_model` / `session/set_mode`). A resumed turn uses the
      last offer seen. `resume: "auto"` loads with `session/load` when the
      agent has `loadSession` but no `sessionCapabilities.resume` (Kiro),
      hiding the replay. Answers: plan refuses, Ask first asks, Accept edits
      allows read and edit requests and refuses the rest (`"edits"`), full
      access allows. Grok authenticates with `cached_token` (from
      `grok login`) or `xai.api_key` (the user's own `XAI_API_KEY`), with
      `_meta.headless`. `test/acp-agents.test.ts` drives the table against
      `test/fixtures/fake-acp-agent.mjs`. Muse signs in inside the CLI
      (`/login`) and has no known update command.
    - Kiro, as run for real (kiro-cli 3.10.0, Windows): installed in
      `%LOCALAPPDATA%\Kiro-Cli`; `whoami --format json` gives the account's
      email. Everything is `configOptions`: mode (`vibe` = Default, `plan`,
      spec and custom agents), model (`auto`, `claude-sonnet-4.5`,
      `claude-haiku-4.5`, ...; ids double as names, so `modelLabel` makes
      them readable) and `autopilot` (on = runs tools without asking; set
      off except at full access). v3 has no `session/set_model`, and
      right after it starts `session/new` can answer before the model list
      has loaded (it follows as `config_option_update`), so an agent with
      config options always gets `set_config_option` and the check waits up
      to 5 s for the models. Kiro asks permissions in parallel, then once
      more for the whole turn ("Review changes", toolCallId
      `turn_approval_*`, `keepsChanges`): kept at every level but plan,
      recorded as a permission event. Resume is `session/load`. Kiro keeps
      a session list, so the Settings check deletes its empty session
      (`session/delete`). Small models (Claude Haiku 4.5 here) sometimes invent paths
      like `/workspace/x` (written to `C:\workspace`).
    - `codex.ts`: spawns `codex app-server` per turn and reuses the JSON-RPC
      line client in `acp.ts` (app-server accepts the same framing):
      `initialize` → `initialized` → `thread/start` or `thread/resume`
      (Codex thread id = `providerSessionId`) → `turn/start` with `effort`;
      the turn ends on `turn/completed`. Access maps to sandbox + approval
      policy: plan → `read-only`/`never`, Ask first →
      `workspace-write`/`untrusted` (questions arrive as
      `item/commandExecution/requestApproval` and
      `item/fileChange/requestApproval`, answered `accept`/`decline`),
      acceptEdits → `workspace-write`/`on-request` + decline, full access →
      `danger-full-access`/`never`. Items map to tool calls: commandExecution
      (shown without the `powershell.exe -Command` wrapper, from
      `commandActions`), fileChange (unified diff → `FileDiff`), mcpToolCall,
      webSearch, collabAgentToolCall; contextCompaction becomes a
      `compacted` event. The workspace sandbox blocks writes to
      `.git`, so `git add` fails there unless access is full. Protocol types:
      `codex app-server generate-ts --out <dir>`. Lookup order: binary path
      from Settings, `MUGEN_CODEX_PATH`, the npm package's vendored binary,
      `~/.local/bin`, PATH, then the newest copy the Codex desktop app keeps
      in `%LOCALAPPDATA%\OpenAI\Codex\bin\<build>\codex.exe` (that copy
      updates with the app, so Update only says so).
    - `registry.ts`: Settings → Providers. Checks each CLI (`claude --version`,
      `claude auth status`; `agy --version`, ACP `authenticate`, plan from
      `_meta.antigravity.tier.name`; `codex --version`, app-server
      `account/read` for the ChatGPT plan; `opencode --version`,
      `opencode models`) and runs actions. Sign in opens the
      CLI's own login in a terminal window (`claude auth login`;
      `codex login`; `agy`, where the user types `/logout` to switch
      account; `opencode auth login`, shown as Add provider). Sign out runs
      `claude auth logout` or `codex logout` (`opencode auth logout` opens a
      terminal); update runs `<cli> update` (`opencode upgrade`). Kiro, Grok
      and Muse go through `actAgent`, from their `ACP_CLI_AGENTS` entry. The
      web's provider card takes each agent's CLI name and account hint from
      `AGENT_TEXT` in `Settings.tsx`. Settings (enabled,
      display name, binary path) live in the `settings` table; a provider
      that is turned off can't start turns.
- Switching a thread to another provider's model records a `handoff` event,
  clears `providerSessionId` and sets the new provider. Whenever a turn starts
  without a provider session in a thread that has history, `handoff.ts`
  prepends the transcript so far (`transcriptContext`, capped at 60k chars,
  keeping the first message and the most recent ones). A message that starts
  with a `/command` stays first and the transcript follows it (it becomes
  part of the command's arguments), so Claude Code still expands it. The
  transcript the user sees keeps the plain message.
- Images (`attachments.ts`): `turn.send` carries `images` (base64,
  `ImageUpload`). The server checks the bytes (PNG, JPEG, GIF, WebP; at most
  `MAX_IMAGES` of `MAX_IMAGE_BYTES`), stores them in
  `<MUGEN_HOME>/attachments/<threadId>/<id>.<ext>` and records only
  `{id, name, mimeType}` on the user event. The HTTP server serves them at
  `/attachments/<threadId>/<id>` (Vite proxies that path in dev); deleting a
  thread removes its folder. Adapters get `TurnInput.images`: Claude as image
  blocks in a one-message streaming prompt (`claudeMessage`), agy as ACP
  `image` blocks (`acpPrompt`), Codex as `localImage` paths (`codexInput`).
  The composer (`draftImages.ts`, `images.ts`) takes paste, drop and the
  attach button.
- Project folder (`FolderPicker` in `App.tsx`): a menu of recent folders
  (`recentFolders` in `format.ts`: the last one used, then the folders of
  recently active threads, a worktree thread counting as its repository),
  "Choose a different folder…" and "Type a path…". The dialog is Electron's
  `dialog.showOpenDialog` in the desktop app (`chooseFolder` on the bridge,
  IPC `mugen:folder:choose`); in a browser the server opens the system's own
  (`folderDialog.ts`, `folder.choose` → `folder.chosen`): on Windows the
  modern IFileOpenDialog through PowerShell (C# compiled by `Add-Type`; a
  Windows test compiles it), `osascript` on macOS, `zenity` or `kdialog` on
  Linux. Without one, the menu falls back to typing the path.
- @-mentions (`files.ts`, `mention.ts`, `useMentions.ts`): typing `@word`
  in the composer sends `files.search` for the thread's folder (the chosen
  folder on the new-thread screen). The server lists files with
  `git ls-files --cached --others --exclude-standard` (ignored files left
  out) minus `ls-files --deleted` (tracked files gone from the disk), or
  walks the folder skipping `node_modules`, `dist` and the like,
  caches the list for 10 s and ranks it (`rankFiles`: file name, then path,
  then letters in order). Picking a file writes `@path` (quoted when it has
  spaces) into the message; agents get it as plain text and open the file
  themselves.
- Slash commands (`slash.ts`, `useSlash.ts`, server `commands.ts`): a
  message that starts with `/` opens a menu while the caret is in its first
  word. Mugen's own commands act at once and send nothing: `/new`,
  `/changes`, and `/plan`, `/ask`, `/edits`, `/full` for the access level.
  For Claude models the menu adds `/compact` (once the thread has a session)
  and Claude Code's custom commands and skills, which `commands.list` reads
  from `<cwd>/.claude/{commands,skills}` and the user's Claude config
  (`CLAUDE_CONFIG_DIR`; a project command wins over a user one of the same
  name). Picking one writes `/name ` into the message and Claude Code
  expands it when the turn runs. Agent commands are left out during
  research and review, where the message is wrapped.
- Import (`importer.ts`): lists `~/.claude/projects/<folder>/<id>.jsonl`
  (or `CLAUDE_CONFIG_DIR`) by peeking at the first and last 256 KB, and
  converts a whole file into events: typed user text (without
  `<system-reminder>`, task notifications or meta lines; `/commands`
  tidied), assistant text, tool calls and results. Sidechains and thinking
  are skipped. Title: `custom-title`, else `ai-title`, else the first
  message. The cwd is the latest one in the file, because sessions can move.
  The thread keeps `importedFrom`; its first turn resumes with
  `forkSession`, so Claude Code's original session file is never changed.
  `thread_sessions` (db.ts) keeps every provider session a thread has held,
  including ones it dropped when switching provider, so the import list
  never offers a session that already belongs to a thread.
  Mugen only reads these files.
- Research → Review → Execute (`thread.flow`): the thread starts on the
  research model in plan mode, and messages are wrapped in `researchPrompt`.
  A research turn that ends ok and wrote text moves to `review`; the UI then
  shows the review card. `flow.execute` switches to the execute model with its
  access level and sends `executePrompt(note)`; after that turn the flow is
  `done`. A message sent during review goes back to research.
- Ask first (access `default`): adapters call `input.askPermission`, which the
  orchestrator turns into a `PermissionRequest` on `thread.waiting`; the UI
  answers with `permission.answer`. Claude asks through `canUseTool`; agy runs
  in its `default` mode and forwards `session/request_permission`. Every
  answer is stored once as a `permission` event.
- Git (`git.ts`): runs the user's own `git` in the thread's folder. Status is
  porcelain v1 (`-z --branch`), whose paths are from the repository's root
  even when the thread works in a subfolder; `GitStatus.prefix` (from
  `rev-parse --show-prefix`, e.g. `apps/web/`) says where the thread's
  folder sits. A file diff is `HEAD:<path>` against the disk, both from the
  root (`rev-parse --show-toplevel`; 300 KB cap, binary check, path must
  stay inside the repository); commit is `add -A` + `commit`. Mugen never
  pushes. In a folder without git, the Changes panel lists the edits agents
  made in the thread. Review files open in Files (an arrow on hover, or the
  diff's header) when `gitPathInFolder` finds them inside the thread's
  folder and they aren't deleted.
- Side panel (`SidePanel.tsx`), beside the chat: a strip of open tabs, like
  a browser's. Review (the Changes panel) and Files open once; terminals and
  browsers as often as the + menu adds them (Ctrl+Shift+` or
  `/new-terminal`, `/new-browser`), and a diff tab once per file
  (`openDiff`, from Review rows or edit steps in the transcript; the +
  menu has none). A diff tab (`DiffTab.tsx`) keeps its file as git lists
  it (the transcript's folder path gets `GitStatus.prefix` in front) and
  shows the last commit against the disk, asking `git.file` again
  whenever its answer is gone (a new git status drops a thread's diffs,
  so it refreshes after each turn). Outside a repository it shows the
  agents' edits to that file from the transcript. Each thread keeps its own tabs
  (`panelTabs.ts`: `addTab`, `showKind`, `closeTab`, `openUrl`; saved in
  localStorage as `mugen.panel.<threadId>`, checked by `parsePanel`). The top
  bar buttons, `/changes`, `/files`, `/terminal`, `/browser` and Ctrl+` show
  the first tab of a kind (adding one if needed) or close the panel when it
  is showing. Whether the panel is open carries from thread to thread; its
  left edge resizes it (`prefs.panelWidth`; the chat keeps at least 380px).
  Tabs stay mounted once shown; closing the last tab closes the panel. Tabs
  move by dragging along the strip (pointer events, not HTML drag and drop,
  which would drop a tab's name into the message box; `dropTarget` gives
  the tab it lands before, a bar marks it, and a release away from the
  strip leaves it) or with Ctrl+Shift+PageUp/PageDown on a focused tab
  (`moveTab`, `shiftTab`); the order is saved with the tabs. Panel
  replies (`files.list`, `file.content`, `terminal.*`) skip the reducer:
  `useMugen().listen` hands them to the tab that asked.
  - Files: `files.list` (the same list as @-mentions) as a tree
    (`fileTree.ts`) with a filter. "Search inside files" (or Ctrl+Shift+F,
    via `openSearch` in `panelTabs.ts`, which opens Files, leaves any open
    file and bumps a transient `find` counter stripped by `clearFind` /
    `parsePanel` so reloads don't steal focus) turns the filter
    into a text search (`files.grep` → `files.found`, `grep.ts`): plain
    text, case ignored unless Match case, at least 2 characters, sent
    250 ms after typing stops. In a repository `git grep -n -z -I
    --untracked -F` runs in the folder (ignored and binary files left
    out); elsewhere the listed files under 1 MB are read one by one. At
    most 500 lines (`truncated`) and 10 s; a newer search from the same
    connection aborts the one before. Each line comes without its
    indentation, cut around the first match when long, with `ranges` for
    every match (`matchLine`), marked with `--find-match`; results are
    grouped by file (`findInFiles.ts`) and open the file at the line
    (`openFile`). The tree (`TreeRows.tsx`) adds, renames and deletes
    with `files.change` → `files.changed` (`FileChange`): New file / New
    folder in the bar (top) or on a folder's row, rename and delete on
    every row (hover or focus; F2 and Delete), names typed in place
    (Enter keeps, Escape or blur drops; a name may hold `/`). The server
    (`createInFolder`, `renameInFolder`, `deleteInFolder` in files.ts)
    keeps every path inside the folder by the real path of its nearest
    existing folder, refuses `.git`, makes missing folders, never
    overwrites (a change of case alone is allowed) and clears the list
    cache (`forgetFiles`). Delete asks first and goes to the system's
    trash (`trash.ts`: SHFileOperation with FOF_ALLOWUNDO and no UI
    through PowerShell, path in `MUGEN_TRASH`; `/usr/bin/trash` or
    Finder on macOS; `gio trash`, `kioclient`, `trash-put` on Linux).
    With none (`NoTrash` → `noTrash`) the tab asks again and sends
    `permanent`. Drafts follow a rename and go with a delete
    (`moveDrafts`, `dropDrafts`); empty folders made here stay in the
    tree (`buildTree`'s second argument) since git lists only files; a
    new file opens for editing. A file is read with `file.read`
    (`readFolderFile`: realpath must stay in the folder, 1 MB cap, no binary)
    and shown in `design/CodeView.tsx` (CodeMirror 6, language from
    `@codemirror/language-data`, colors from `--code-*` tokens). The
    editor and xterm are lazy chunks. Edit (the pencil) makes it editable;
    Ctrl+S or Save sends `file.write` (`writeFolderFile`: the file must
    already exist inside the folder by its realpath, not under `.git`, be
    UTF-8 now and stay under 1 MB; a file that isn't UTF-8 is shown with
    `readOnly` and never written). `file.content` carries a `version` (a
    hash of the bytes) and a save names it, so a file that changed on disk
    since (an agent's edit) answers `conflict` and the tab offers Overwrite
    or Discard. Saves keep the file's line endings (`withEol`). Unsaved
    edits are drafts (`drafts.ts`, per folder and file), kept in
    localStorage as `mugen.draft.<cwd>\n<path>` with their base text and
    version, so a reload or restart brings them back and the conflict
    check still holds. They are written at most every 500 ms while typing
    and on `pagehide`; one the storage refuses stays in memory and the
    tab says it will be lost (`draftKept`); drafts not edited for 30 days
    are dropped on load (`loadDrafts`, which tests call with their own
    storage). A dot marks them on the tab, the tree and the path. A save asks for git
    status again. The file shown lives on the tab
    (`path`, `line`, and `seq`, which each request bumps so the same file
    is read again).
  - Transcript links (`filePaths.ts`): `folderPath` turns a mentioned path
    (absolute in any case on Windows, agy's `/C:/...`, `./x`, `x:12`,
    `x#L12`) into one inside the thread's folder, else null (`..`, other
    folders, web addresses). Markdown links to paths, read and edit tool
    rows (an arrow on hover; Claude's Read `offset` gives the line) and
    diff headers open the file with `openFile`. Inline code becomes a
    link only when it names a listed file (`mentionedFile`; a bare name
    only when one file has it), from `files.list`, fetched again after
    each turn. Links to local pages open in a Browser tab, other web
    links in a new window (the system browser in the desktop app).
    `urlTransform` passes hrefs through untouched; only `Link` decides
    what an address does.
  - Terminal (`terminal.ts`): the user's shell (PowerShell on Windows, the
    login shell elsewhere) through node-pty, one per terminal tab
    (`thread:<id>:<n>`), at most 12. On Windows it uses node-pty's
    `conpty.dll` (`useConptyDll`): the default route's `kill()` forks a
    helper whose IPC answer `node --watch` garbles, which crashed the dev
    server. A shell outlives the page: closing the page
    only detaches it; reopening sends `terminal.open` again and gets the
    last 256 KB of output replayed (`replayFor`). It ends when its tab is
    closed (`terminal.close`), on its own exit, with the thread
    (`closeWhere("thread:<id>:")`) or with the server.
    xterm takes its colors from `--term-*` tokens and follows the theme, and
    lets Mugen's side-panel shortcuts (Ctrl+`, Ctrl+Shift+`, Ctrl+Shift+F)
    pass through instead of sending control bytes.
    Local addresses it prints (`localUrls`, `urls.ts`) offer "Open in
    Browser", which fills an empty browser tab or adds one.
  - Browser: in the desktop app an Electron `<webview>` in its own session
    (`persist:mugen-browser`); `main.ts` (`guardWebviews`) strips preload
    and Node from it, allows only http(s) and opens its new windows in the
    same view. In a browser tab it is an iframe, which many sites refuse.
    Typed addresses go through `normalizeUrl` (a port alone, or with a
    path, means localhost). The tab keeps the typed address and takes the
    page's title as its name; the webview needs `allowpopups` for new
    windows to reach `guardWebviews`.
- Worktrees (`worktree.ts`): `thread.create` with `worktree: true` runs
  `git worktree add -b mugen/<first 8 of id> <path> HEAD`, with the path in
  `<MUGEN_HOME>/worktrees/<repo>-<hash>/<short id>`. `thread.worktree` keeps
  repo, path, branch and base branch; `thread.cwd` is the same subfolder
  inside the worktree (from `rev-parse --show-prefix`), so git, diffs and the
  agent all work there. The UI shows the repo's name (`threadProject`), the
  branch in the composer footer, and offers the chip only when `folder.info`
  says the folder is in a repo (a repo without a commit gets an error on
  create). Deleting the thread
  runs `git worktree remove` without `--force`: a worktree with uncommitted
  changes is kept and the notice says where. The branch is always kept.
  `worktree.merge` (Changes panel) merges the thread's committed work into
  its base branch in the repository's own checkout (`merge --no-ff`), only
  when that checkout is on the base branch and clean; conflicts are undone
  with `merge --abort`. Mugen never pushes. Settings → Worktrees lists every
  `mugen/*` branch in the repos of `worktree_repos` (db.ts), and removes a
  worktree (`--force`) or deletes a branch (`-D`) only when no thread uses it,
  after the UI confirms what would be lost.
- `apps/desktop`: Electron shell. `scripts/build.mjs` bundles the server with
  esbuild into `out/server/index.mjs`, builds the web app into `out/web`,
  renders `out/icon.png` from the favicon (`scripts/icon.cjs`) and builds
  `out/main.cjs`. `main.ts` spawns the server with Electron's binary and
  `ELECTRON_RUN_AS_NODE=1` on port 4871 (fixed, so localStorage keeps its
  origin; a free port if taken), sets `MUGEN_WEB_DIR` (the server then serves
  the web app, `static.ts`) and `MUGEN_SYSTEM_CLAUDE=1`: the installer does not
  ship the SDK's 360 MB Claude Code binary and uses the user's `claude`
  instead. `childEnv()` drops `ELECTRON_RUN_AS_NODE` for agent commands.
  node-pty is left out of the bundle and copied (this platform's binary,
  without `.pdb` files) into `out/server/node_modules/node-pty`. Server and
  web are unpacked from the asar (`asarUnpack`); the log is
  `server.log` in Electron's userData. `--dev` loads Vite on 5180 instead.
  Updates (`updates.ts`, electron-updater): the GitHub provider in
  `electron-builder.yml` (`publish`) reads `latest.yml` from the newest
  release, downloads in the background and installs on restart or quit
  (silent NSIS, same folder). Checks 10 s after start and every 4 h unless
  turned off (`updates.json` in userData). The page gets
  `window.mugenDesktop` (`DesktopBridge` in contracts) from `preload.ts`;
  IPC answers only the window's own page. Settings → About shows the state
  and the sidebar a Restart to update button. Only the installed app
  updates; `MUGEN_UPDATE_CONFIG=<app-update.yml>` points an unpacked build
  at a test feed (a generic provider on localhost), which never installs on
  quit. An unpacked build shares the installed app's userData folder.
- `apps/web`: React + Vite. `useMugen.ts` holds the WebSocket and state.
  - `src/design/`: the design system. `tokens.css` (colors, type, space,
    radius, motion), `base.css`, `components.css` + `components.tsx`
    (Button, IconButton, Input, Field, Switch, Segmented, Badge, Kbd, Spinner,
    Popover, MenuItem, Logo, ProviderMark, DiffView; CodeView in its own
    lazy module). `diff.ts` is the line diff. Catalog page at `#/design`
    (open it by address; the sidebar has no link to it).
  - `src/app/`: workspace screens (Sidebar, Composer, Pickers, Transcript,
    PermissionCard, ChangesPanel, SidePanel and its tabs, ImportScreen; `providers.ts` gives provider
    names and on/off) and `app.css` for their layout.
  - Settings at `#/settings/<section>` (`Settings.tsx` holds the nav and
    Providers; `SettingsPages.tsx` the rest): General, Appearance, Chat,
    Diffs, Providers, Worktrees, Archive, About. Device preferences live in
    localStorage (`prefs.ts`, key `mugen.prefs`); `useApplyPrefs` puts the
    appearance ones on `<html>` as `data-theme`, `data-accent`, `data-size`,
    `data-width`, `data-diff-colors`, `data-diff-wrap`, which `tokens.css`
    reads (the light theme is a token block too). New threads take their
    model, effort and access from the prefs. `notify.ts` shows desktop
    notifications (turn finished, permission asked) only while Mugen is in
    the background. Archive is `thread.archive` (`archived_at` column; a
    running thread can't be archived); archived threads leave the sidebar
    and are restored from Settings → Archive. About asks `server.info`.

## Design rules

- Style only through tokens: no raw colors, sizes or radii outside `tokens.css`
  (provider brand colors are tokens too).
- Reuse a primitive from `design/components.tsx` before writing a new one; add
  new primitives there and show them on the `#/design` page.
- Identity: near-black neutrals without a tint and the `Logo` primitive (one
  unbroken loop, 無限). Two styles (`prefs.style`, `data-style` on `<html>`):
  Winter (default: snow-white accent with dark text, ink in the light theme;
  silver mark; snow and frost on the chat bar) and Night (the same black with
  the wisteria accent and mark). Picking a style sets its accent; the accent
  swatches can still override it. Saved wisteria moved to snow once
  (`mugen.palette` in localStorage). Keep the T3 name, logo and assets out of
  it, and other products' logos too.
- Layout: the sidebar sits on the window background, the main screen is a
  panel set into it (`--bg-panel`). The composer is a shell with the context
  chips (folder, flow, worktree, branch) on top and the message box below:
  attach and model on the left, access and send on the right. The new-thread
  screen shows the mark and a question in the middle and the composer at the
  bottom. In Winter, `Snowfall` (a canvas) falls in a strip above the
  composer and, with `pile`, lands on its top edge as a thin drift that
  settles (`--snow`, `--snow-pile`). The canvas reaches `--snow-corner` (the
  shell's radius) into the shell, so the drift stays on the flat top and
  follows the rounded corners only a little way down. The bar gets frost:
  `Frost` (a still canvas: speckles and needles growing from the right and
  top-right edges, `--frost-crystal`) under the message box's content, plus
  `--frost*` gradients and a brighter top rim. Snow is a switch in Appearance, hides while a card or the
  @-menu sits above the composer, and never runs when the system asks for
  reduced motion. Model and flow pickers open to the right of their trigger.
- Provider marks are the vendors' own logos (`design/marks/*.svg`, from
  LobeHub Icons, MIT), only to show which agent is in use. They are not part
  of Mugen's own identity and keep their own colors. One-color marks
  (Codex, OpenCode, Grok) are stored white and listed in `MONO_LOGOS`, which
  the light theme inverts; Kiro and Muse use LobeHub's color versions.
- Don't show controls that do nothing yet (voice): add them with their
  feature.

## Tests

- `node:test` with `tsx`, no extra test framework. Tests need no agent, no
  network and no sign-in: they cover pure mapping code and use temp folders.
- `test/setup.ts` (loaded with `--import` before every test file) points
  `MUGEN_HOME` and `CLAUDE_CONFIG_DIR` at fresh temp folders, because
  `db.ts` and `importer.ts` read them when they load (`codex.ts` loads
  `db.ts` too). Tests must never open the user's own `~/.mugen`.
- `git.test.ts` makes a temp repo with its own user config, so it runs on CI.
- `.github/workflows/ci.yml`: typecheck, test and web build on Windows and
  Ubuntu (Electron's binary download is skipped there). `release.yml` builds
  the installers (see Releases).

## Releases

- Version in every `package.json` and `MUGEN_VERSION` (contracts).
- `npm run dist` builds the installer for the current OS in
  `apps/desktop/release` (unsigned): `Mugen-Setup-<version>.exe` on Windows,
  `Mugen-<version>-x86_64.AppImage` and `Mugen-<version>-amd64.deb` on Linux.
- To release: bump the version, write `docs/releases/v<version>.md` (no
  checksum section), commit, push, then push the tag `v<version>`.
  `.github/workflows/release.yml` checks that the tag matches the version,
  runs typecheck and tests, builds on Windows and Ubuntu (`xvfb-run` for the
  icon) and opens a draft release with the installers, `.blockmap`,
  `latest.yml`, `latest-linux.yml` and a generated Checksums section. The
  user reviews and publishes the draft. Run the workflow by hand to build
  without a release (artifacts only). The updater of every installed copy
  reads `latest*.yml` from the newest published release. v0.1.0 has no
  updater, so its users download v0.2.0 by hand once.
- Linux: the AppImage updates itself; on Ubuntu 24.04 and newer an AppImage
  can't use Chromium's sandbox and aborts at start unless run with
  `--no-sandbox`, so the `.deb` is the one to recommend there. The build
  renders the icon with `--no-sandbox` on Linux for the same reason. Paths
  are compared with `realpathSync.native` (Windows runners use 8.3 temp names).
  Sign in opens the first terminal found (`x-terminal-emulator`,
  `gnome-terminal`, `konsole`, `xfce4-terminal`, `xterm`; Terminal on macOS,
  `terminalLaunch` in `cli.ts`).
- `.gitattributes` keeps text files LF everywhere.

## Rules

- **Never touch credentials.** Mugen must not read, store or forward Claude,
  Google or OpenAI tokens (never open `~/.codex/auth.json`), and must not offer
  its own Claude.ai login. Claude runs through
  `@anthropic-ai/claude-agent-sdk`, which uses the user's own `claude auth login`
  (or their `ANTHROPIC_API_KEY`). Antigravity runs through the official
  `agy acp`, Codex through the official `codex app-server` with the user's
  `codex login`. Anthropic does not allow third-party apps to offer Claude.ai login.
- The server binds to 127.0.0.1 and checks the WebSocket Origin. Remote access
  needs authentication before it is opened up.
- Dev server uses `node --watch --import tsx`; `tsx watch` hung at startup when
  launched from the Claude preview pane.

## Stages

1. ✅ Server, threads in SQLite, Claude adapter, streaming web UI, resume.
2. ✅ Antigravity adapter: ACP client over `agy acp`, Gemini 4 Neon/Carbon/Hydrogen.
3. ✅ Shared event model for tool calls, permission requests and diffs.
4. ✅ Switch provider mid-thread (hand the transcript over as context), plus a
   Research → Review → Execute mode.
5. ✅ Import Claude Code sessions from `~/.claude/projects/<folder>/<id>.jsonl`.
6. ✅ Approval UI ("ask" mode via `canUseTool`), file diffs, git.
7. ✅ Electron shell, installer, Mugen branding.
8. ✅ OpenCode on a shared ACP adapter.
9. Kiro, Grok Build and Muse Code on the same adapter. Kiro is checked
   with real turns at every access level; Grok Build and Muse Code only
   against the fake agent so far.
