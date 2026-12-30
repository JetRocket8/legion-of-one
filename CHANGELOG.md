# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] - 2026-12-30

### Added
- Sand table: pinch, move and twist with two fingers; the wheel zooms toward the pointer; `Shift` with the arrows turns the board, `+` and `−` zoom, `0` shows the front.
- Point at the timeline to read the sentence at that moment. Rows of the Timeline panel jump there.
- The last card opens the result, and a first visit gets one short hint on how to turn the board.
- A mission that cannot be loaded says so and offers the list of missions.
- Copy the result with one button.
- Switch between English and Chinese under Missions. The page remembers it.
- Watching several agents: a mission that starts while another is still running waits behind a button, and the page moves on by itself when the first one ends.
- `legion check` names keys you have set but do not use, and says which single key is enough to start.

### Changed
- New light, materials and case: a warm lamp with a soft pool of light, sand with worn roads, rock and snow with real edges, clearer water, a walnut frame. It costs the graphics card no more than before.
- Cards on the right stand nearly upright and can be read: the newest in full, headlines of up to five older ones above it.
- In tall, thin panels soldiers and posts turn to face you, one wide card shows at a time, and a profile rises from below so its soldier stays in view.
- The view you set by hand is kept. Moves start softly and never overshoot, and lines and cards wait their turn instead of flashing past.
- Text on glass is much easier to read over snow and sand.
- Results show numbered lists, tables, code and task lists properly.
- A profile no longer gives a score after a single good moment.
- The squad asks one question at a time and says how many there are. The question survives a reload, and the tab title says that you are being asked.
- Missions you sent yourself come first in the list; what your agents did has its own heading.
- A failed mission says why, on the last card and in the result, and the board no longer celebrates it.
- A recorded demo is labelled as one, and the first visit says how to send your own mission.
- One set of names for the squad in Chinese, on the page, in reports and in the guide.

### Fixed
- Switching missions no longer leaves the previous board in memory, and the page recovers when the graphics driver resets.
- A paused page comes to rest and stops using the graphics card.
- The profile no longer blinks or loses its place while a mission runs, and panels are no longer covered by cards.
- Large squads: every role gets a place on the board.
- When Legion stops or restarts, the page says so, holds the clock and connects again. Before, it went on as if the mission were running.
- `Ctrl+C` stops `legion serve` at once, even while a page is open.
- Access token: `Enter` unlocks, a wrong token is named and not kept, and Cancel is respected.
- `Space` plays and pauses after a click on the timeline, and a quick tap on it always works.
- A page that follows an agent shows the newest mission after a reload, not the one it showed before.
- Typing in another app is no longer interrupted when an embedded page shows a question.
- A mission reported by an agent that went away is closed after a while even when nothing else reports.
- Mission ids use UTC, so the list stays in order when the clock changes.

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
