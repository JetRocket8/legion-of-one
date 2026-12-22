# Legion of One for Codex CLI

Two ways to use Legion from [Codex CLI](https://learn.chatgpt.com/codex):

- **Watch Codex work.** Codex's hooks report each prompt, tool call and answer to Legion, so every
  request plays out on the sand table like a mission.
- **Send work to the squad.** Legion's MCP server gives Codex the `run_mission`, `get_status`,
  `answer_question` and `list_missions` tools.

Install and start Legion first (`pipx install legion-of-one`, then `legion service install`).

## Watch Codex work

The reporter is the same script the Claude Code plugin uses. Point Codex's hooks at it in
`~/.codex/config.toml` (use the absolute path of your checkout):

```toml
[[hooks.UserPromptSubmit]]
[[hooks.UserPromptSubmit.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 5

[[hooks.PreToolUse]]
[[hooks.PreToolUse.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 10
async = true

[[hooks.PostToolUse]]
[[hooks.PostToolUse.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 10
async = true

[[hooks.Stop]]
[[hooks.Stop.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 5

[[hooks.Interrupt]]
[[hooks.Interrupt.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 3

[[hooks.SessionEnd]]
[[hooks.SessionEnd.hooks]]
type = "command"
command = "python3 /path/to/legion-of-one/integrations/claude-code/scripts/legion_report.py codex"
timeout = 3
```

**Trust the hooks.** Codex skips new hooks until you approve them. Start `codex`; when it says hooks
need review, check that the commands are the ones above and choose to trust them. You can also type
`/hooks` at any time and press `t`. Codex asks again if you change a hook's definition.

Then open <http://127.0.0.1:8788/?follow=codex>. What is sent, and to where, is described in
[the Claude Code plugin's README](../claude-code/README.md#what-leaves-claude-code): the same rules apply.

Tested with Codex CLI 0.179.0 (hooks trusted in Codex, tasks run with `codex exec`). Two limits come
from Codex: its built-in web search does not trigger hooks, so those searches do not appear, and a
shell command that fails is reported like one that succeeds.

## Send work to the squad

```bash
codex mcp add legion -- legion mcp
```

or in `~/.codex/config.toml`:

```toml
[mcp_servers.legion]
command = "legion"
args = ["mcp"]
```

Check with `codex mcp list`. Ask Codex to "send this to the Legion squad" and open the watch link
it returns.
