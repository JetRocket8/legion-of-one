# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-27

### Added
- Turn the sand table with the mouse, all the way round. Right drag or Shift moves it, the wheel zooms, and a small button brings the front back.

### Changed
- Sand table: the ground stretches to fill tall, thin panels instead of leaving empty room above and below it. Figures, trees and vehicles keep their shape.
- Timeline bar: the current line leads. In narrow panels it has the full width and up to three lines, and long lines open in full under the pointer. The clock and counts are small.
- Slimmer bars: the rail and the timeline take about a third less room, and the sand table gets it.
- New mission moved from the rail into the Missions panel, since most missions come from the agent you already use.

### Fixed
- Resizing no longer blanks the sand table, and turning between wide and tall is one smooth turn instead of a jump.

## [0.1.2] - 2026-12-27

### Fixed
- Codex CLI: the setup guide now covers trusting the hooks (Codex skips them until you do) and
  closing a mission when you interrupt Codex or quit.
- DeepSeek Harness: `legion doctor --fix` and the update guard put a plugin installed from
  GitHub back with its GitHub address, and no longer write a link to a folder that a pip install does not have.

### Changed
- DeepSeek Harness plugin 0.2.0: it uses the right sidebar built into Harness, so it no longer needs
  dsh-better-sidebar, and installs straight from GitHub with one command. A run that starts while no
  conversation is on screen opens the page when you return to one.
- Codex CLI, tested with version 0.179.0: reading and searching through the shell shows as scout
  work, steps say what kind of command ran, patches name the file. Commands themselves are still
  never sent.

## [0.1.1] - 2026-12-22

### Fixed
- An audit that leaves a must-fix gap open no longer reads "Every criterion holds" on its card or
  "The audit passed" in the timeline.

### Changed
- The README shows a recorded mission as an animation, with new screenshots.

## [0.1.0] - 2026-12-21

### Added
- `legion init` writes a starter `legion.yaml` and `.env` into a folder, so `pipx install legion-of-one` is enough to begin.
- Missions: a strategist plans with acceptance criteria and optional questions, workers from
  different model families run subtasks in dependency stages, an auditor from another family
  checks the result and sends it back once. Failed members are replaced automatically.
- Interfaces: `legion run`, `check`, `replay`, `serve`; HTTP API with server-sent events; an
  OpenAI-compatible `/v1/chat/completions` endpoint with streamed progress.
- `legion mcp`: a Model Context Protocol server over stdio with `run_mission`, `get_status`,
  `answer_question` and `list_missions`. Every mission comes with a live watch link.
- Web view: a 3D sand table with three theatres (snow massif, plain, sea), job-based posts,
  couriers on horse and boat, per-theatre figure kits, a glass HUD with timeline, plan, result and
  squad drawers, moment cards linked to their soldiers, a per-figure dossier with measured stats,
  live questions, a mission composer, phone layout and reduced-motion support.
- Mission logs as JSON lines, replayable in the terminal and on the sand table; `?at=` links to a
  moment.
- Role squads in one `legion.yaml`, tool plugins, daily request caps and stat priors per member.
- Watch other agents: `POST /v1/ingest` and `GET /v1/feed` for work that runs elsewhere; a Claude
  Code plugin (hooks plus the MCP server) and Codex CLI hooks that turn every prompt into a mission;
  a DeepSeek Harness sidebar plugin; `?embed=1&follow=<source>` pages and `LEGION_ORIGINS`.
- `legion service` keeps the server running at login (launchd or systemd) and guards the Harness
  plugin across app updates; `legion doctor` checks and repairs the setup.
- English and Chinese HUD, chosen from the mission's language; event-driven live progress; idle
  figures; the board stops drawing while it is off screen.
