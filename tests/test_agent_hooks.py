import importlib.util
import json
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "legion_report", Path(__file__).resolve().parent.parent / "integrations" / "claude-code" / "scripts" / "legion_report.py")
R = importlib.util.module_from_spec(spec)
spec.loader.exec_module(R)


class ReporterTest(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.real_post = R.post
        R.post = lambda mid, source, events: self.sent.extend(events) or True

    def tearDown(self):
        R.post = self.real_post

    def ev(self, st, name, **kw):
        R.handle("claude-code", {"session_id": "s", "model": "claude-x", "hook_event_name": name, **kw}, st)

    def test_a_prompt_is_one_mission_until_the_answer(self):
        st = {}
        self.ev(st, "UserPromptSubmit", prompt="fix the build")
        self.ev(st, "PostToolUse", tool_name="Edit", tool_use_id="b", tool_input={"file_path": "/a/b/app.py"}, tool_response="ok")
        self.ev(st, "PreToolUse", tool_name="Edit", tool_use_id="b", tool_input={"file_path": "/a/b/app.py"})   # late: ignored
        self.ev(st, "PreToolUse", tool_name="Bash", tool_use_id="c", tool_input={"command": "TOKEN=abc make", "description": "Build it"})
        self.ev(st, "Stop", last_assistant_message="Fixed.")
        types = [e["type"] for e in self.sent]
        self.assertEqual(types, ["mission.started", "plan.started", "subtask.assigned", "subtask.done", "subtask.assigned",
                                 "subtask.done", "subtask.assigned", "subtask.done", "mission.finished"])
        self.assertEqual(self.sent[0]["data"]["task"], "fix the build")
        goals = [e["data"]["goal"] for e in self.sent if e["type"] == "subtask.assigned"]
        self.assertEqual(goals, ["Edit: app.py", "Bash: Build it", "Write the answer"])
        self.assertNotIn("TOKEN=abc", json.dumps(self.sent))
        self.assertEqual(self.sent[-1]["data"]["status"], "accomplished")
        self.assertEqual(st, {})

    def test_roles_follow_the_tool(self):
        cases = {"Read": "scout", "WebSearch": "scout", "Grep": "scout", "Bash": "engineer", "apply_patch": "engineer",
                 "Edit": "engineer", "TodoWrite": "strategist", "update_plan": "strategist", "mcp__x__thing": "analyst"}
        self.assertEqual({t: R.role_of(t) for t in cases}, cases)

    def test_undescribed_shell_commands_become_fixed_phrases(self):
        cases = {
            "cat shop.py tests/*.py": ("scout", "Read files"),
            "sed -n '1,80p' a.py && git diff": ("scout", "Read files"),
            "rg -n token src | head -20": ("scout", "Search files"),
            "ls missing 2>/dev/null; pwd": ("scout", "Read files"),
            "sed -i.bak 's/a/b/' a.py": ("engineer", "Run a command"),
            "cat a > b": ("engineer", "Run a command"),
            "cat $(rm -rf x)": ("engineer", "Run a command"),
            "find . -name x -delete": ("engineer", "Run a command"),
            "cat a.py; rm a.py": ("engineer", "Run a command"),
            "TOKEN=abc python3 -m unittest discover -s tests": ("engineer", "Run tests"),
            "npm run test": ("engineer", "Run tests"),
            "": ("engineer", "Run a command"),
        }
        self.assertEqual({c: R.shell_step(c) for c in cases}, cases)
        self.assertEqual(R.label("Bash", {"command": "TOKEN=abc cat secret.txt"}), "Bash: Run a command")

    def test_codex_events(self):
        """The shapes Codex CLI 0.179 really sends."""
        st, ev = {}, lambda name, **kw: R.handle("codex", {"session_id": "s", "turn_id": "t", "model": "gpt-x", "hook_event_name": name, **kw}, st)
        patch = "*** Begin Patch\n*** Update File: /a/b/shop.py\n@@\n-secret_old\n+secret_new\n*** Add File: tests/__init__.py\n*** End Patch"
        ev("UserPromptSubmit", prompt="fix it")
        for i, (tool, inp) in enumerate([("Bash", {"command": "cat shop.py"}), ("apply_patch", {"command": patch})]):
            ev("PreToolUse", tool_name=tool, tool_use_id=str(i), tool_input=inp)
            ev("PostToolUse", tool_name=tool, tool_use_id=str(i), tool_input=inp, tool_response="ok")
        ev("PreToolUse", tool_name="Bash", tool_use_id="9", tool_input={"command": "make secret"})
        ev("Interrupt")
        steps = [(e["actor"]["role"], e["data"]["goal"]) for e in self.sent if e["type"] == "subtask.assigned"]
        self.assertEqual(steps, [("scout", "Bash: Read files"), ("engineer", "apply_patch: shop.py and 1 more"),
                                 ("engineer", "Bash: Run a command")])
        self.assertEqual([e["data"]["reason"] for e in self.sent if e["type"] == "subtask.failed"], ["interrupted"])
        self.assertNotIn("secret", json.dumps(self.sent))
        self.assertEqual(self.sent[-1]["data"]["status"], "delivered_with_gaps")

    def test_a_new_prompt_closes_an_unfinished_one(self):
        st = {}
        self.ev(st, "UserPromptSubmit", prompt="one")
        self.ev(st, "UserPromptSubmit", prompt="two")
        finished = [e for e in self.sent if e["type"] == "mission.finished"]
        self.assertEqual([f["data"]["status"] for f in finished], ["delivered_with_gaps"])
        self.assertEqual(self.sent[-2]["data"]["task"], "two")


if __name__ == "__main__":
    unittest.main()
