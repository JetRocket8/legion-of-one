# Legion of One

[简体中文](README.zh-CN.md)

**An AI squad behind one API.** A strategist model splits your task, scouts and analysts from
*different* model families work in parallel, and an auditor from yet another family checks the
result against acceptance criteria and sends it back if it falls short. You watch every step live
on a 3D sand table. It runs on free tiers with your own keys.

![A recorded mission on the sand table: a scout is knocked out and another steps in, results travel by courier, the table is turned all the way round, the auditor sends the draft back, and the squad delivers with one gap noted](https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/demo.gif)

Use it from the command line, over HTTP, as an OpenAI-compatible model, or as an **MCP server**
inside Claude, Cursor and other agents.

## Quick start

Python 3.10 or newer.

```bash
pipx install legion-of-one         # or: pip install legion-of-one
mkdir legion && cd legion
legion init                        # writes legion.yaml and .env here
# put at least one API key in .env, then:
legion check                       # who can report for duty
legion run "Compare the free tiers of Groq and OpenRouter for a hobby project"
```

Run `legion` commands from this folder: that is where it reads `legion.yaml` and `.env` and keeps
mission logs. To work on Legion itself, clone the repository and `pip install -e .` instead.

The deliverable goes to stdout and progress to stderr, so `legion run "…" > report.md` works.

To watch missions, start the server and open the address it prints (http://127.0.0.1:8788 by
default). Open **Missions** (the list icon) and press **New mission**, or pick a recording there.

```bash
legion serve
```

To keep it running, starting at login and coming back if it stops (launchd on macOS, systemd on
Linux), and to check the whole setup:

```bash
legion service install     # legion service uninstall removes it
legion doctor              # config, server, service, DeepSeek Harness plugin
```

## What a mission does

1. **Plan.** The strategist writes a battle plan and 2 to 4 acceptance criteria, and may ask you up
   to two multiple-choice questions. Unanswered ones fall back to a default, which the result states
   as an assumption.
2. **Work.** Subtasks run in dependency stages, in parallel. A scout that hands in without using a
   tool is sent back: that answer was written from memory. A model that fails (rate limit, timeout,
   bad output) is replaced by the next member of its role.
3. **Integrate.** The strategist merges the results, keeping sources and dates.
4. **Audit.** An auditor from a different model family judges every criterion. Failures go back
   for one revision, then a re-check.
5. **Deliver.** One of `accomplished`, `delivered_with_gaps` or `failed`, with the unmet criteria
   listed. Finishing a run is not the same as getting it done.

## The sand table

The squad works on a diorama with three theatres: scouts and engineers on ledges in the snow
mountains, analysts aboard a warship, the strategist and writers on the plain. Work travels between
posts by courier. Questions, knock-outs, deliveries, the audit verdict and the finish become cards
on the right, each tied to the soldier it is about.

![A writer on the plain hands in: the card is tied to the soldier, earlier moments stack on the right](https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/hero.jpg)

- Drag to turn the board all the way round. The wheel or two fingers zoom, right drag or `Shift` with a
  drag moves it, and a double click beside the figures shows the front again.
- Click a card to fly to its soldier. Click a soldier twice, or pick one under **Squad**, for its
  dossier: a radar of six measured stats, tokens, tool runs and what it is doing now.
- The rail on the left opens **Missions**, **Plan** (when the mission has one), **Result** and **Squad**.
  Click the line of narration at the bottom for the full **Timeline**.
- Keys: `Space` play or pause, `←` `→` previous or next moment, `Home` restart, `Esc` close, `Shift` with
  the arrows turns the board, `+` `−` zoom, `0` shows the front.
- The page speaks English or Chinese: it follows your browser, and **Missions** has a switch at the bottom.
- Links: `?mission=<id>` follows a live mission, `?log=<id>` replays a recorded one,
  `?demo=en` or `?demo=zh` plays a demo, `&at=<seconds>` opens paused at that moment.

<img src="https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/phone.jpg" alt="The same mission on a phone" width="300">

## Use it from Claude, Cursor and other MCP clients

`legion mcp` speaks the Model Context Protocol over stdio. It starts the HTTP server and the sand
table in the background, so every mission it runs comes with a link you can open to watch the
squad. If a Legion server is already running on the configured port, it uses that one.

| Tool | What it does |
|---|---|
| `run_mission` | Send the squad. Returns the mission id and a `watch_url` at once, or waits with `wait_seconds`. |
| `get_status` | Progress lines and any open question while it runs; the deliverable and criteria when done. |
| `answer_question` | Answer the squad's question (missions started with `ask: true`). |
| `list_missions` | Running and recorded missions, each with a link. |

**Claude Code**

```bash
claude mcp add legion -- /absolute/path/legion-of-one/.venv/bin/legion -c /absolute/path/legion-of-one/legion.yaml mcp
```

**Claude Desktop** (`claude_desktop_config.json`) and **Cursor** (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "legion": {
      "command": "/absolute/path/legion-of-one/.venv/bin/legion",
      "args": ["-c", "/absolute/path/legion-of-one/legion.yaml", "mcp"]
    }
  }
}
```

`.env` and `data/` are read from the folder that holds `legion.yaml`. Options: `--url` to use a
Legion server elsewhere, `--host` and `--port` for the built-in one. If that server sets
`LEGION_TOKEN`, give `legion mcp` the same variable.

## HTTP and OpenAI-compatible API

| | |
|---|---|
| CLI | `legion run`, `legion check`, `legion replay <id>`, `legion serve`, `legion mcp`, `legion service`, `legion doctor` |
| Missions | `POST /v1/missions`, `GET /v1/missions/{id}`, `GET /v1/missions/{id}/events` (SSE), `POST /v1/missions/{id}/answer` |
| Logs | `GET /v1/logs`, `GET /v1/logs/{id}` (JSON lines) |
| OpenAI-compatible | `POST /v1/chat/completions` with `model: "legion"`; progress streams as `reasoning_content` |

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8788/v1", api_key="unused-unless-LEGION_TOKEN-is-set")
reply = client.chat.completions.create(
    model="legion",
    messages=[{"role": "user", "content": "Summarise the MIT licence in three sentences"}],
)
print(reply.choices[0].message.content)
```

Every interface tells the same event stream. Each mission is written to
`data/missions/<id>.jsonl` and can be replayed in the terminal or on the sand table.

## Watch Claude Code, Codex and other agents work

- **Claude Code:** `/plugin marketplace add JetRocket8/legion-of-one`, then `/plugin install legion@legion-of-one`.
  Every prompt becomes a mission: reading and searching is a scout, editing and the shell an
  engineer, the answer the delivery. See [integrations/claude-code](integrations/claude-code/README.md).
- **Codex CLI:** the same reporter, wired through Codex's hooks. See [integrations/codex](integrations/codex/README.md).
- **DeepSeek Harness:** a sidebar plugin. See [integrations/deepseek-harness](integrations/deepseek-harness/README.md).

Only tool names and short labels are reported, never shell commands or file contents, and only to
the Legion server on your machine.

### Any other app

Legion can draw work that runs somewhere else. Any desktop agent, gateway or script can do this.
1. **Report.** Post the run as Legion events to `POST /v1/ingest` with a `source` name (see
   `legion/external.py` for the format). Nothing is sent to any model.
2. **Show.** Open `http://127.0.0.1:8788/?embed=1&follow=<source>` in the app's side panel, a web view or
   a browser tab. The page shows that source's newest mission and switches to each new one by itself. If the
   one on screen is still running, the new one waits behind a button.
   `follow=all` follows every source. `embed=1` (or being inside an iframe) hides "New mission".
3. **Pop up (optional).** An app with a plugin API can listen to `GET /v1/feed`, which sends one line per
   new mission, and open its panel then. Pages served by `127.0.0.1` / `localhost` may read the feed. To
   allow an app's own page, list its origin: `LEGION_ORIGINS="myapp://app"`.
   `integrations/deepseek-harness` is a worked example.

## Make it yours

Roles live in one file, `legion.yaml`: names, duties, tools and which models fill each role.
`examples/roles/` has marketing and engineering squads, and `examples/tools/` shows how to add a
tool of your own as a plugin.

- `daily_requests` on a provider caps successful calls per UTC day; the dossier shows used / limit.
- `stats:` on a member (speed, reliability, research, reasoning, writing, thrift, each 0 to 100)
  seeds the dossier until the mission has measured that axis.
- `server: {host, port}` sets where `legion serve` and `legion mcp` listen.

## Security

- The server binds to `127.0.0.1` by default. If you expose it, set `LEGION_TOKEN`; every API call
  then needs `Authorization: Bearer <token>` and the web view asks for it once.
- Keys stay in your `.env` and are sent only to the providers you configured. Mission text goes to
  those providers; scouts also send search queries to a search engine (Tavily when you set its key)
  and fetch public web pages.
- Mission logs can contain your task text and model output. They live in `data/`, which is
  git-ignored.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Free tiers and your responsibility

Free models change often. Everyone uses their own keys and must follow each provider's terms; this
project ships no shared keys and does not pool or rotate accounts. Results are model output:
review them before you rely on them.

## Development

```bash
.venv/bin/python -m unittest discover -s tests -t tests
bash scripts/release_check.sh      # tests, syntax, demo logs, secret and file checks
```

The design spec for the web view is [DESIGN.md](DESIGN.md). Contributions are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, which allows commercial use. See [LICENSE](LICENSE). Bundled third-party code and fonts are
listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
