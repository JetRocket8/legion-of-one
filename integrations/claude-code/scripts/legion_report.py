#!/usr/bin/env python3
"""Report a coding agent's work to Legion of One, one hook event at a time.

Used as a command hook by Claude Code (this plugin) and by Codex CLI (see integrations/codex).
Each run reads one hook event as JSON on stdin and posts Legion events to POST /v1/ingest:

    UserPromptSubmit   a new mission; the prompt is its task
    PreToolUse         a step starts; the tool picks the figure (search: scout, edit/shell: engineer, ...)
    PostToolUse        the step is done (PostToolUseFailure: it failed)
    Stop               the answer is written; the mission is finished
    Interrupt          the user stopped Codex; the mission is closed (Codex only)
    SessionEnd         anything still open is closed

Only the tool name and a short label leave the agent (a file's base name, a search pattern, a
shell command's own description or a fixed phrase such as "Read files"; never the command
itself or file contents), and only to the
Legion server on this machine. The script never prints, never blocks the agent for long, and
exits 0 even when Legion is not running.

Settings (environment): LEGION_URL (default http://127.0.0.1:8788), LEGION_TOKEN when the server
has one, LEGION_HOOKS=0 to turn reporting off, LEGION_HOOKS_DEBUG=1 to print errors.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

try:
    import fcntl
except ImportError:                        # Windows: hooks there run one at a time anyway
    fcntl = None

URL = os.environ.get("LEGION_URL", "http://127.0.0.1:8788").rstrip("/")
STATE = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "legion-of-one" / "hooks"
ROLES = (("strategist", "Strategist"), ("scout", "Scout"), ("analyst", "Analyst"),
         ("engineer", "Engineer"), ("writer", "Writer"))
NAME = dict(ROLES)
PLAN = ("todo", "task", "agent", "plan", "skill")
SCOUT = ("read", "grep", "glob", "search", "fetch", "ls", "list", "find", "browse", "web")
ENGINEER = ("bash", "shell", "exec", "write", "edit", "patch", "notebook", "apply", "run", "command")
FAMILY = {"claude-code": ("anthropic", "Claude"), "codex": ("openai", "GPT")}


# Codex does nearly everything through the shell and does not describe its commands, so a command is
# sorted into one of a few fixed phrases. The phrase is sent, never any part of the command.
LOOK = {"cat", "head", "tail", "less", "nl", "wc", "ls", "tree", "stat", "file", "pwd", "du", "sort", "uniq", "cut", "sed", "cd"}
SEEK = {"rg", "grep", "find", "fd"}
GIT_LOOK = {"status", "log", "diff", "show", "blame", "ls-files", "grep"}
TESTS = re.compile(r"\b(pytest|unittest|jest|vitest|rspec|phpunit|tox|ctest)\b|\b(npm|pnpm|yarn|bun|cargo|go|make|mvn|gradle|dotnet|swift)\s+(run\s+)?test\b")
PATCHED = re.compile(r"^\*\*\* (?:Add|Update|Delete) File: (.+)$", re.M)


def shell_step(command: str) -> tuple[str, str]:
    """(role, phrase) for a shell command that came without a description."""
    looking = seeking = False
    if not re.search(r"[<>`]|\$\(", re.sub(r"2>&1|2>\s*/dev/null", "", command)):
        for part in re.split(r"&&|\|\||[;|\n]", command):
            words = part.split()
            if not words:
                continue
            prog, args = os.path.basename(words[0]), words[1:]
            writes = (prog == "sed" and any(a.startswith(("-i", "--in-place")) for a in args)
                      or prog in ("find", "fd") and any(a in ("-delete", "-exec", "-execdir", "-ok", "-x", "-X", "--exec", "--exec-batch") for a in args))
            if writes or not (prog in LOOK or prog in SEEK or prog == "git" and args[:1] and args[0] in GIT_LOOK):
                looking = False
                break
            looking, seeking = True, seeking or prog in SEEK
    if looking:
        return "scout", "Search files" if seeking else "Read files"
    return "engineer", "Run tests" if TESTS.search(command) else "Run a command"


def bare_shell(tool: str, inp: dict) -> bool:
    return tool == "Bash" and isinstance(inp.get("command"), str) and not isinstance(inp.get("description"), str)


def role_of(tool: str, inp: dict | None = None) -> str:
    if inp and bare_shell(tool, inp):
        return shell_step(inp["command"])[0]
    t = tool.lower().split("__")[-1]
    if any(k in t for k in PLAN):
        return "strategist"
    if any(k in t for k in ENGINEER):
        return "engineer"
    if any(k in t for k in SCOUT):
        return "scout"
    return "analyst"


def label(tool: str, inp: dict) -> str:
    """The tool's name and a short, harmless hint of what it is doing."""
    hint = ""
    if bare_shell(tool, inp):
        return f"Bash: {shell_step(inp['command'])[1]}"
    if tool == "apply_patch" and isinstance(inp.get("command"), str):
        files = [Path(f.strip()).name for f in PATCHED.findall(inp["command"])]
        more = f" and {len(files) - 1} more" if len(files) > 1 else ""
        return f"apply_patch: {files[0]}{more}"[:80] if files else "apply_patch"
    for k in ("file_path", "path", "notebook_path"):
        if isinstance(inp.get(k), str):
            hint = Path(inp[k]).name
            break
    else:
        if isinstance(inp.get("description"), str):
            hint = inp["description"]
        elif isinstance(inp.get("url"), str):
            hint = urlparse(inp["url"]).netloc
        elif isinstance(inp.get("query"), str):
            hint = inp["query"]
        elif isinstance(inp.get("pattern"), str):
            hint = inp["pattern"]
    name = tool.split("__")[-1] if tool.startswith("mcp__") else tool
    return f"{name}: {hint}"[:80] if hint else name[:80]


def new_id() -> str:
    return time.strftime("m_%Y%m%d-%H%M%S_", time.gmtime()) + f"{random.randrange(1 << 24):06x}"


def post(mid: str, source: str, events: list[dict]) -> bool:
    body = json.dumps({"mission": mid, "source": source, "events": events}).encode()
    req = urllib.request.Request(URL + "/v1/ingest", body, {"Content-Type": "application/json"})
    if os.environ.get("LEGION_TOKEN"):
        req.add_header("Authorization", "Bearer " + os.environ["LEGION_TOKEN"])
    try:
        with urllib.request.urlopen(req, timeout=2) as r:
            return r.status == 200
    except (urllib.error.URLError, OSError, ValueError):
        return False


class Turn:
    """One user message and everything the agent does until it answers, as one Legion mission."""

    def __init__(self, source: str, ev: dict, st: dict):
        self.source, self.ev, self.st = source, ev, st
        provider, family = FAMILY.get(source, ("", ""))
        self.model = str(ev.get("model") or st.get("model") or {"claude-code": "Claude Code", "codex": "Codex"}.get(source, source))
        self.provider, self.family = provider, family

    def actor(self, role: str) -> dict:
        return {"role": role, "name": NAME[role], "model": self.model, "provider": self.provider, "family": self.family}

    def send(self, *events: dict) -> None:
        if self.st.get("mid") and self.st.get("ok"):
            self.st["ok"] = post(self.st["mid"], self.source, list(events))

    def begin(self, task: str) -> None:
        roster = [{"role": r, "name": n, "avatar": r, "total": 1,
                   "ready": [{"model": self.model, "provider": self.provider, "family": self.family}]} for r, n in ROLES]
        self.st.clear()
        self.st.update({"mid": new_id(), "t0": time.time(), "step": 0, "open": {}, "seen": [], "tools": 0,
                        "model": self.model, "ok": True})
        self.send({"type": "mission.started", "actor": None,
                   "data": {"task": task[:300] or "(no prompt text)", "acceptance_given": False, "interactive": False,
                            "roster": roster}},
                  {"type": "plan.started", "actor": self.actor("strategist"), "data": {}})

    def assigned(self, key: str, tool: str, inp: dict) -> dict:
        self.st["step"] += 1
        step = {"n": self.st["step"], "role": role_of(tool, inp), "t0": time.time()}
        self.st["open"][key] = step
        self.send({"type": "subtask.assigned", "actor": self.actor(step["role"]),
                   "data": {"subtask": step["n"], "goal": label(tool, inp)}})
        return step

    def done(self, key: str, tool: str, inp: dict, failed: str | None = None, chars: int = 0) -> None:
        if key not in self.st["open"]:          # the end arrived first (hooks run in parallel)
            self.assigned(key, tool, inp)
        step = self.st["open"].pop(key)
        self.st["seen"] = (self.st["seen"] + [key])[-200:]
        self.st["tools"] += 1
        secs = round(time.time() - step["t0"], 1)
        a = self.actor(step["role"])
        if failed is None:
            self.send({"type": "subtask.done", "actor": a, "data": {"subtask": step["n"], "seconds": secs, "chars": chars}})
        else:
            self.send({"type": "subtask.failed", "actor": a, "data": {"subtask": step["n"], "reason": failed[:200]}})

    def finish(self, status: str, text: str) -> None:
        for key in list(self.st["open"]):
            self.done(key, "", {}, failed=None if status == "accomplished" else "interrupted")
        if text:
            self.st["step"] += 1
            w = self.actor("writer")
            self.send({"type": "subtask.assigned", "actor": w, "data": {"subtask": self.st["step"], "goal": "Write the answer"}},
                      {"type": "subtask.done", "actor": w, "data": {"subtask": self.st["step"], "seconds": 0, "chars": len(text)}})
        self.send({"type": "mission.finished", "actor": None,
                   "data": {"status": status, "criteria_met": 0, "criteria_total": 0, "calls": self.st["step"],
                            "tool_runs": self.st["tools"], "seconds": round(time.time() - self.st["t0"], 1),
                            "text": text[:200_000]}})
        self.st.clear()


def handle(source: str, ev: dict, st: dict) -> None:
    t = Turn(source, ev, st)
    name = ev.get("hook_event_name", "")
    tool, inp = str(ev.get("tool_name") or ""), ev.get("tool_input") if isinstance(ev.get("tool_input"), dict) else {}
    key = str(ev.get("tool_use_id") or f"{tool}:{st.get('step', 0)}")
    if name == "UserPromptSubmit":
        if st.get("mid"):
            t.finish("delivered_with_gaps", "")
        t.begin(str(ev.get("prompt") or ""))
    elif name in ("PreToolUse", "PostToolUse", "PostToolUseFailure"):
        if not st.get("mid"):
            t.begin("(continuing an earlier request)")
        if key in st.get("seen", []):
            return
        if name == "PreToolUse":
            if key not in st["open"]:
                t.assigned(key, tool, inp)
        elif name == "PostToolUse":
            t.done(key, tool, inp, chars=len(json.dumps(ev.get("tool_response"), default=str)) if ev.get("tool_response") is not None else 0)
        else:
            t.done(key, tool, inp, failed=str(ev.get("error") or "failed"))
    elif name in ("Stop", "Interrupt", "SessionEnd") and st.get("mid"):
        t.finish("accomplished" if name == "Stop" else "delivered_with_gaps", str(ev.get("last_assistant_message") or ""))


def main() -> int:
    if os.environ.get("LEGION_HOOKS") == "0":
        return 0
    source = (sys.argv[1] if len(sys.argv) > 1 else "agent")[:40]
    try:
        ev = json.loads(sys.stdin.read() or "{}")
        sid = hashlib.sha1(f"{source}|{ev.get('session_id', '')}".encode()).hexdigest()[:16]
        STATE.mkdir(parents=True, exist_ok=True)
        if random.random() < 0.02:         # now and then, forget sessions idle for a week
            for f in STATE.iterdir():
                if time.time() - f.stat().st_mtime > 7 * 86400:
                    f.unlink(missing_ok=True)
        path = STATE / f"{sid}.json"
        with open(STATE / f"{sid}.lock", "w") as lock:
            if fcntl:
                fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                st = json.loads(path.read_text()) if path.exists() else {}
            except ValueError:
                st = {}
            handle(source, ev, st)
            if st:
                path.write_text(json.dumps(st))
            elif path.exists():
                path.unlink()
    except Exception:                      # never get in the agent's way
        if os.environ.get("LEGION_HOOKS_DEBUG"):
            import traceback
            traceback.print_exc()
    return 0


if __name__ == "__main__":
    sys.exit(main())
