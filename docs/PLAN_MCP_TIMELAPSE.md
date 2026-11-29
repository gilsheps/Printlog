# Implementation plan: local MCP connector, timelapses, retention and the rest of the spec

Source: the spec doc "PrintLog – אפיון קונקטור MCP מקומי ושיוך טיימלפסים" (Claude Docs). This file splits it into
agent tasks. Desktop only (Mac + Windows); the phone build is out of scope unless a task says so.

## Rules every agent brief carries

- Read-only toward the printer: nothing here starts, stops, deletes or changes anything on a printer.
- Generic for every Bambu model: no code that only fits the P2S (the test printer). Name the models a check covered.
- Nothing runs in the background: no tray daemon, no polling, no auto-start. The MCP server is started by Claude
  over stdio and exits with it.
- The Bambu token never leaves the computer: not in a tool result, a log line, a test or a fixture. Tests use fake
  tokens only.
- Never suggest changing printer settings; support cloud and LAN setups as they are.
- Builds run on `buildpc` (`~/.claude/pcbuild/pcbuild.sh`), never on the Mac. No push or tag without Gil's OK.
- New Hebrew UI text goes through `_t` with an English entry in `app/lang-en.json`.
- No links to Claude sessions in commits or PRs.

## Decisions Gil makes before the phase they block

| # | Question | Blocks | Suggested answer |
|---|---|---|---|
| D1 | App name suffix: PrintLog Shelf / Vault / Archive | T9 | **Decided: PrintLog Archive** |
| D2 | Default history retention | T6 | **Decided: a setting with 3 months (default for new installs) / 6 months / 1 year / everything. Existing users start at "everything" on upgrade; shortening asks first, with the number of prints it removes.** |
| D3 | What "encrypted at rest" covers | T6 | **Decided:** only the history file `.shelf/printer-sync.json`, AES-256-GCM, key kept with Electron `safeStorage` in userData (never in the library). Only the main process decrypts; the renderer gets the data over IPC. Covers, models and timelapses stay plain files. Drive keeps not uploading history. An "Export history" button writes an unencrypted JSON/CSV copy for backups and moving computers |
| D4 | How users add the connector to Claude | T1 | **Decided:** a node-type `.mcpb` (double-click to add) plus a "Copy setup" button for manual config |
| D5 | Timelapse folders named by model: copy files, or link | T4 | **Decided:** copy into `<library>/Timelapses/<model>/`, keep the original name |
| D7 | How the connector reads the encrypted history | T1, T6 | **Decided:** while the connector is on, the app keeps an owner-only decrypted copy in userData (`mcp-history.json`); turning it off removes it |
| D6 | Timelapses need the printer on the LAN (cloud has none): OK to state that limit in the UI and the connector? | T3, T4 | **Decided: yes** |

## Phase 0: research (read-only, parallel, no code changes)

Each returns a short report with evidence (file, line, real response shape with values redacted).

- **R1 – cloud data.** Agent: Explore / general-purpose.
  - How far back `my/tasks` really goes (the "90 days" claim comes from another project's README). Use the mock and
    the code; a live check only with Gil present, never with his token in a test.
  - Whether the per-print 3MF from the cloud (`bambu-cloud.js` `f3mf`) is the sliced file, and whether it opens for
    editing in Bambu Studio.
  - Which slice fields exist in real 3MFs (`src/parse.js` today), including filament cost if Bambu Studio stores it,
    across several models' files, not only P2S.
  - What a print sent from SD card or LAN-only looks like (no cloud record?).
- **R2 – timelapses.** Agent: general-purpose.
  - Where each model family keeps timelapses (`app/timelapse.js` reads `/timelapse`, `/sdcard/timelapse` over FTPS)
    and the file-name formats (X1, P1, A1, H2, P2S).
  - Time base: the name's time vs the print's start/end in history (time zones, printer clock).
  - What the current matcher does with no match or two matches.
- **R3 – MCP packaging.** Agent: claude-code-guide + general-purpose.
  - Running a stdio MCP server from the packaged Electron app (`ELECTRON_RUN_AS_NODE` with the app binary, or a
    bundled Node script) on Mac and Windows, signed builds included.
  - Claude Desktop extension (`.mcpb`) format, and the manual `claude_desktop_config.json` entry.
  - The MCP SDK version to use and its size.

Output of phase 0: answers to the spec's open questions, written back into the spec doc, and any change to T1–T9.

### Phase 0 findings (2026-11-29)

**R1 – cloud data**
- History window: not verified. The code pages `my/tasks` with offset (up to 10k) and keeps records locally for good
  (cap 8000). Gil's oldest print is 86 days before the first sync, which fits "~90 days" but may just be when the
  printer arrived. Public sources are user claims only.
- The cloud 3MF on real data always came by the MakerWorld route: it is the published profile (editable in
  Studio, no gcode), not the user's own slice. The cloud-project route has never run on real data (untested).
  The real sliced file (`.gcode.3mf`) comes only from the printer's storage.
- Slice fields checked on files for A1, A1 mini, P1P, P1S, P2S, X1C, X2D, H2S, H2C. `project_settings.config` has
  layer height, infill, supports, bed type, nozzle (two entries on H2C/X2D), filament type/colour, flush matrix.
  `slice_info.config` has time/weight per plate only in Studio 1.x files; Studio 2.x files have none. No print cost
  anywhere; `filament_cost[]` is a profile price per kg, often junk (500). Purge grams: only in a sliced file (to
  check on a real `.gcode.3mf`).
- 90 of 171 cloud records are `lan_file`: LAN prints from Studio to a cloud-bound printer do reach cloud history.
  True LAN-only mode has no cloud history (Bambu wiki); those users only get the thin live records.

**R2 – timelapses**
- Stored under `/timelapse` on SD (FTPS 990, user `bblp`); H2 models record to a USB drive, exact FTPS path not
  verified (`/usb/timelapse`?). Bambu Cloud has no timelapses at all: they exist only for printers reachable on the LAN.
- Names `video_YYYY-MM-DD_HH-MM-SS.mp4` in the printer's own clock, which users report wrong (China time zone,
  frozen date in LAN-only mode, H2 stuck in 2025). Start vs end of recording: not verified.
- Today's `matchPrint` (timelapse.js:29-38) picks the print whose start is nearest within ±20 min, ignores `end`,
  guesses among several, skips prints that already have a video, and retries unmatched videos every 30 min forever.
  It does not meet the spec rule.
- Cloud start/end are UTC and reliable; live (LAN) records have the printer-clock start and a possibly late end.

**R3 – MCP packaging** (tested: a bundled server runs with `ELECTRON_RUN_AS_NODE=1 <app binary>` over stdio)
- One esbuild-bundled `mcp-server.js` (~0.9 MB) from `@modelcontextprotocol/sdk` 1.32.x + zod as devDependencies;
  the app's runtime dependencies don't change. Shipped via `extraResources` (outside app.asar).
- Node mode never runs `main.js`: no window, no tray, no single-instance clash with an open app.
- The server needs no token: on enable, the app writes a small `mcp.json` (library path only) under userData; the
  server never opens `config.json`. All 4 tools carry `readOnlyHint: true, destructiveHint: false,
  idempotentHint: true, openWorldHint: false`, and the guarantee comes from the code (no write paths).
- D4 recommendation: a node-type `.mcpb` (Claude Desktop runs it with its own Node, independent of where PrintLog is
  installed) + a "Copy setup" button with the manual JSON (`execPath` + `ELECTRON_RUN_AS_NODE`). Windows: test
  stdio with the GUI-subsystem `PrintLog.exe` on buildpc.

### Task changes from phase 0

- **T1**: source in `app/mcp/`, esbuild step in `build.mjs`, reads only `mcp.json` + `.shelf` data, refuses when the
  switch is off; unit test that no output carries token fields.
- **T2**: on enable write `mcp.json`; `extraResources` for the server; `.mcpb` via `@anthropic-ai/mcpb` (dev, built
  on buildpc); "Copy setup" button; stdio test on Windows.
- **T3**: match on the whole window (`start − ~10 min ≤ t ≤ end + ~10 min`, same printer); exactly one hit links,
  zero or several → unmatched with a reason; keep already-linked prints as candidates; store unmatched videos instead
  of retrying forever; prefer the cloud twin's times over a live record's; no automatic clock shifting, but report
  "printer clock likely off by N h" when a whole-hour shift gives one hit; add `/usb/timelapse`, list every folder.
  Tests: none, several, linked neighbour, DST, clock +8 h, window edges.
- **T4**: unmatched list with printer, time, reason and a manual "link to print" picker (the only path for wrong
  clocks); per-model folders named by the print's model (design) name.
- **T5**: open order: the library's project file → the printer's `.gcode.3mf` (real slice, Studio shows it as a
  preview) → the MakerWorld 3MF labelled "original MakerWorld profile". The cloud-project route stays behind a
  clear message until tested.
- **T7**: settings for the fail/success comparison from the printer's `.gcode.3mf`, else cloud task fields — not from
  the MakerWorld profile. Time and grams from the cloud task (`costTime`, `weight`). Ignore `filament_cost` (cost
  stays user prices only). Read `plate_N.json` and two-nozzle arrays (H2C, X2D). Purge grams after checking a real
  sliced file with Gil present; sliced fixtures from several models in the tests.

## Phase 1: implementation (parallel where files don't overlap; worktree per agent)

| Task | What | Files it owns | Agent | Depends on |
|---|---|---|---|---|
| T1 | MCP server: stdio, read-only, 4 tools (list prints, print details, list timelapses, get timelapse path) reading the local `.shelf` data; no network listener; token never returned | new `app/mcp/` | general-purpose | R3, D4 |
| T2 | Connector switch in Settings (off by default), setup instructions, `.mcpb` build step | `app/main.js` (settings IPC only), `package.json`, `electron-builder` config | general-purpose | T1 |
| T3 | Timelapse matching: one print whose time window holds the video, same printer, small tolerance; zero or several → "unmatched", never a guess | `app/timelapse.js`, `test/unit/timelapse.test.js` | general-purpose | R2 |
| T4 | Timelapses in the UI: video on the print, an "unmatched" list, per-model folder (D5) | `src/app.js` (timelapse parts), `app/lang-en.json` | general-purpose | T3, D5 |
| T5 | Open the print's file in Bambu Studio: the library's project file first, the cloud 3MF as fallback, a clear message when there is none | `app/main.js` (one IPC), `src/app.js` (button) | general-purpose | R1; after T4 in `src/app.js` |
| T6 | History retention setting + encryption of the history records with a key in the OS keychain (`safeStorage`) | `app/engine.js` storage, `src/store.js` | general-purpose | D2, D3 |
| T7 | Slice data and cost from the 3MF: settings for fail/success comparison, filament per colour incl. purge, estimated vs actual time; cost from the file when stored, else the user's price marked "estimated" | `src/parse.js`, `app/cost.js`, `src/stats.js` | general-purpose | R1 |
| T8 | Duplicate detection in the file library (same content hash, different names or folders) | `src/store.js` (after T6), `src/app.js` view | general-purpose | after T6 |
| T9 | App name suffix in the store listing, GitHub description, installer product name; icon label stays "PrintLog" | `package.json` build fields, listing text | Claude (main session) | D1 |

`src/app.js` is touched by T4, T5 and T8: they run one after another, or in worktrees merged in that order.

## Phase 2: tests and review

- **unit-tester**: unit tests for T1 (each tool, token never in output), T3 (match, none, several, time zones), T6
  (retention cut, encrypted round trip, wrong key), T7 (fields from real fixture 3MFs of several models), T8.
- **ui-tester**: Playwright for T4, T5, T8 screens (phone/tablet/desktop, he/en, light/dark); `test:desktop` gains
  checks for the connector switch and the Bambu Studio button.
- **Review agent** (`/code-review`, `/security-review` for T1, T2, T6): token handling, read-only guarantee, no
  network listener, no background process.

## Phase 3: release

`pre-push` gate (`npm run check`, `test:desktop`, `test:ui`, `test:live`), Windows build on `buildpc`, the
release-check skill (Mac + homeassistantpc install and Refresh), then tag `v<x.y.z>` with Gil's OK.

## Order at a glance

1. Gil answers D1–D5 (D4/D5 can wait for phase 0's findings).
2. R1, R2, R3 in parallel.
3. T1 → T2; in parallel T3 → T4 → T5; T6 → T8; T7; T9.
4. Tests and review, then release.
