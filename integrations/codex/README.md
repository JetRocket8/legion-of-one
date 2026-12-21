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
```

Then open <http://127.0.0.1:8788/?follow=codex>. What is sent, and to where, is described in
[the Claude Code plugin's README](../claude-code/README.md#what-leaves-claude-code): the same rules apply.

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
