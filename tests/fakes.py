"""A scripted fake provider: no network, deterministic missions."""
from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any, Callable

import httpx

from legion import tools
from legion.config import load_config


def msg(content: str = "", tool_calls: list | None = None, usage: dict | None = None,
        reasoning: str = "") -> dict:
    m: dict[str, Any] = {"role": "assistant", "content": content}
    if tool_calls:
        m["tool_calls"] = tool_calls
    if reasoning:
        m["reasoning"] = reasoning
    return {"choices": [{"index": 0, "message": m, "finish_reason": "stop"}],
            "usage": usage or {"completion_tokens": 20}}


def tool_call(name: str, args: dict, cid: str = "call_1") -> list:
    return [{"id": cid, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]


PLAN = {"understanding": "compare two things", "acceptance": ["Has a comparison table", "Cites sources"],
        "questions": [],
        "subtasks": [{"id": 1, "role": "scout", "goal": "find facts", "needs_web": True, "depends_on": []},
                     {"id": 2, "role": "analyst", "goal": "compare", "needs_web": False, "depends_on": [1]}]}


def audit_reply(met: list[bool], high: int = 0) -> dict:
    return msg(json.dumps({"criteria": [{"id": i, "met": v, "note": "ok" if v else "missing"}
                                        for i, v in enumerate(met, 1)],
                           "issues": [{"severity": "high", "problem": "p", "fix": "f"}] * high}))


def phase_of(body: dict) -> str:
    first = body["messages"][0]
    sys_ = first.get("content", "") if first.get("role") == "system" else ""
    if "Break the user's task" in sys_:
        return "plan"
    if "integrate them" in sys_:
        return "integrate"
    if sys_.startswith("You are the Auditor"):
        return "audit"
    if "The auditor found problems" in sys_:
        return "revise"
    if sys_.startswith("You are the "):
        return "worker:" + sys_.split("You are the ", 1)[1].split(" of a small", 1)[0].lower()
    return "other"


def has_tool_result(body: dict) -> bool:
    return any(m.get("role") == "tool" for m in body["messages"])


class FakeProvider:
    def __init__(self):
        self.calls: list[tuple[str, str, dict]] = []
        self.script: dict[str, Callable[[dict, int], Any]] = {
            "plan": lambda b, n: msg(json.dumps(PLAN)),
            "worker:scout": lambda b, n: msg("Fact A (https://example.com, 2026-11-01)") if has_tool_result(b)
            else msg("", tool_call("web_search", {"query": "facts"})),
            "worker:analyst": lambda b, n: msg("Comparison done."),
            "integrate": lambda b, n: msg("FINAL DRAFT | table | Sources: https://example.com"),
            "audit": lambda b, n: audit_reply([True, True]),
            "revise": lambda b, n: msg("REVISED DRAFT"),
        }

    def count(self, phase: str) -> int:
        return sum(1 for c in self.calls if c[0] == phase)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        phase = phase_of(body)
        self.calls.append((phase, body["model"], body))
        n = sum(1 for c in self.calls if c[0] == phase and c[1] == body["model"])
        out = self.script[phase](body, n)
        if isinstance(out, tuple):
            status, payload = out
            return httpx.Response(status, json=payload)
        return httpx.Response(200, json=out)


def config_dict(**over) -> dict:
    d = {
        "providers": {
            "p1": {"preset": "custom", "base_url": "http://p1.test/v1", "api_key_env": "K1"},
            "p2": {"preset": "custom", "base_url": "http://p2.test/v1", "api_key_env": "K2"},
        },
        "strategist": {"members": ["p1:org/deepseek-chat"]},
        "auditor": {"members": ["p2:org/qwen-auditor", "p1:org/deepseek-other"]},
        "roles": {
            "scout": {"name": "Scout", "duty": "search", "tools": ["web_search"], "must_use_tools": True,
                      "members": ["p2:org/gemini-scout:free", "p1:org/llama-backup"]},
            "analyst": {"name": "Analyst", "duty": "reason", "tools": [],
                        "members": ["p1:org/llama-analyst"]},
        },
        "questions": {"enabled": True, "max": 2, "timeout_s": 0.3, "on_timeout": "decide"},
    }
    d.update(over)
    return d


def make_config(data: dict | None = None, env: dict | None = None):
    tmp = Path(tempfile.mkdtemp(prefix="legion-test-"))
    data = dict(data or config_dict())
    data["data_dir"] = str(tmp)
    return load_config(data=data, env=env if env is not None else {"K1": "x", "K2": "y"})


async def fake_search(args: dict) -> str:
    return "1. Example\n   https://example.com\n   snippet"


def install_fake_tools() -> Callable[[], None]:
    """Replace the network tools with offline fakes; returns a restore function."""
    saved = {k: tools.REGISTRY[k] for k in ("web_search", "fetch_page")}
    tools.REGISTRY["web_search"] = tools.Tool("web_search", "fake", {"type": "object", "properties": {}},
                                              fake_search)

    def restore() -> None:
        tools.REGISTRY.update(saved)
    return restore
