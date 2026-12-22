# Legion of One for Claude Code

Every prompt you give Claude Code becomes a mission on the Legion sand table. Each tool call is a
figure at work (reading and searching: scout; editing and shell: engineer; planning: strategist),
and the final answer is the delivery. The plugin also adds Legion's own squad as MCP tools
(`run_mission`, `get_status`, `answer_question`, `list_missions`).

## Install

1. Install and start Legion (see the main README):

   ```bash
   pipx install legion-of-one
   legion service install
   ```

2. In Claude Code:

   ```text
   /plugin marketplace add JetRocket8/legion-of-one
   /plugin install legion@legion-of-one
   ```

3. Open <http://127.0.0.1:8788/?follow=claude-code>, or ask Claude to "open the Legion sand table".

## What leaves Claude Code

Only to the Legion server on your own machine: your prompt (as the mission's title), each tool's
name with a short label (a file's base name, a search pattern, or the description Claude gave a
shell command, or a fixed phrase such as "Read files" when there is none; never the command itself
or any file contents), and Claude's final answer. Set
`LEGION_HOOKS=0` to turn reporting off, `LEGION_URL` for another address and `LEGION_TOKEN` if
the server has one. The hooks never block Claude: tool events are sent in the background, and the
script exits quietly when Legion is not running.
