"""Crew: who can report for duty, and how a member is called (budget, tool loop, failures)."""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any

from . import tools as armory
from .config import Config, Member, Role
from .events import Actor, EventBus
from .guard import Err, check_quality, classify
from .ledger import Ledger
from .upstream import Upstream

# Model families. The auditor must come from a different family than the strategist,
# and parallel workers are spread across families: otherwise one base model just
# agrees with itself twice. Order matters ("gpt-oss" before "gpt").
FAMILIES = [("qwen", "Qwen"), ("qwq", "Qwen"), ("deepseek", "DeepSeek"), ("nemotron", "Nemotron"),
            ("gemini", "Gemini"), ("gemma", "Gemma"), ("glm", "GLM"), ("ernie", "ERNIE"),
            ("mistral", "Mistral"), ("mixtral", "Mistral"), ("codestral", "Mistral"),
            ("command", "Cohere"), ("north", "Cohere"), ("llama", "Llama"), ("gpt-oss", "GPT-OSS"),
            ("gpt", "GPT"), ("claude", "Claude"), ("kimi", "Kimi"), ("moonshot", "Kimi"),
            ("minimax", "MiniMax"), ("grok", "Grok"), ("hunyuan", "Hunyuan"), ("doubao", "Doubao"),
            ("internlm", "Intern"), ("intern", "Intern"), ("sensenova", "SenseNova"),
            ("particle", "Particle"), ("ling", "Ling"), ("dots", "dots"), ("flint", "Flint")]


def family(m: Member) -> str:
    if m.family_override:
        return m.family_override
    mid = m.model.lower()
    for kw, fam in FAMILIES:
        if kw in mid:
            return fam
    return m.provider          # unknown model: treat each provider as its own family


def short_model(m: Member) -> str:
    s = m.model.rsplit("/", 1)[-1]
    return s[:-len(":free")] if s.endswith(":free") else s


def actor(role: Role, m: Member | None = None) -> Actor:
    if m is None:
        return Actor(role.id, role.name)
    return Actor(role.id, role.name, short_model(m), m.provider, family(m))


def _brief_args(args: Any) -> str:
    try:
        d = args if isinstance(args, dict) else json.loads(args or "{}")
        v = d.get("query") or d.get("url") or d.get("expression") or ""
        return str(v or json.dumps(d, ensure_ascii=False))[:60]
    except Exception:  # noqa: BLE001
        return str(args)[:60]


class Crew:
    def __init__(self, cfg: Config, bus: EventBus, upstream: Upstream, ledger: Ledger):
        self.cfg, self.bus, self.up, self.ledger = cfg, bus, upstream, ledger
        b = cfg.budget
        self.max_calls = int(b["max_calls"])
        self.max_tools = int(b["max_tool_runs"])
        self.min_max_tokens = int(b.get("min_max_tokens", 1000))
        self.calls = 0
        self.tool_runs = 0
        self.sources: list[str] = []
        self.verified: list[str] = []      # authoritative tool output, handed to integrate/audit separately
        self._budget_announced = False
        # Most recent failure kind per subtask. Per subtask, not global: parallel subtasks
        # would otherwise report each other's failure as the reason they switched members.
        self._last_fail: dict[Any, str] = {}

    # ------------------------------------------------------------ roster

    def available(self, members: list[Member], *, exclude: set[str] | None = None,
                  exclude_family: str | None = None) -> list[Member]:
        out = []
        for m in members:
            p = self.cfg.provider_of(m)
            if p is None or not p.available:
                continue
            if exclude and m.key in exclude:
                continue
            if exclude_family and family(m) == exclude_family:
                continue
            if self.ledger.cooling(m):
                continue
            out.append(m)
        return out

    def last_fail(self, subtask: Any) -> str | None:
        return self._last_fail.get(subtask)

    def single_concurrency(self, m: Member) -> bool:
        p = self.cfg.provider_of(m)
        return bool(p and p.max_concurrency == 1)

    # ------------------------------------------------------------ calling

    def _fail(self, role: Role, m: Member, kind: str, reason: str, subtask: Any = None) -> None:
        self._last_fail[subtask] = kind
        data = {"kind": kind, "reason": reason[:160]}
        if subtask is not None:
            data["subtask"] = subtask
        self.bus.emit("call.failed", actor(role, m), **data)

    async def call(self, role: Role, m: Member, messages: list[dict], *, tools: list[str] | None = None,
                   max_tokens: int = 2500, timeout: float = 120, max_tool_rounds: int = 3,
                   subtask: Any = None) -> str | None:
        p = self.cfg.provider_of(m)
        assert p is not None
        msgs = list(messages)
        rounds = 0
        bigger_tried = False
        while True:
            if self.calls >= self.max_calls:
                self._last_fail[subtask] = "budget"
                if not self._budget_announced:
                    self._budget_announced = True
                    self.bus.emit("budget.exhausted", None, calls=self.calls, max_calls=self.max_calls)
                return None
            self.calls += 1
            body: dict[str, Any] = {"messages": msgs, "max_tokens": max_tokens}
            use_tools = bool(tools) and rounds < max_tool_rounds and self.tool_runs < self.max_tools
            if use_tools:
                body["tools"] = armory.specs(tools or [])

            # Wait for the provider's concurrency slot OUTSIDE the time limit; then give the
            # call its own overall limit. httpx's timeout is the gap between two reads, so an
            # upstream that keeps sending keep-alives never times out by itself (one model
            # was measured dragging on for 301 s).
            async with self.ledger.slot(m.provider):
                try:
                    res = await asyncio.wait_for(
                        self.up.chat(p, m, body, min_max_tokens=self.min_max_tokens, timeout=timeout),
                        timeout=timeout + 10)
                except asyncio.TimeoutError:
                    self.ledger.cool(m.key, 120, "timeout")
                    self._fail(role, m, "timeout", f"no answer within {timeout:.0f}s", subtask)
                    return None

            if not res.ok:
                v = classify(res)
                if v.err == Err.BACKOFF:
                    for i in range(v.max_retry):
                        await asyncio.sleep(v.retry_after_s * (i + 1))
                        async with self.ledger.slot(m.provider):
                            res = await self.up.chat(p, m, body, min_max_tokens=self.min_max_tokens,
                                                     timeout=timeout)
                        if res.ok:
                            break
                        v = classify(res)
                        if v.err != Err.BACKOFF:
                            break
                    if not res.ok and v.err == Err.BACKOFF:
                        v.err, v.cooldown_s = Err.RETRY_SOON, 30
                if not res.ok:
                    if v.scope == "provider":
                        self.ledger.cool(m.provider, v.cooldown_s, v.reason)
                    elif v.scope == "model":
                        self.ledger.cool(m.key, v.cooldown_s, v.reason)
                    self._fail(role, m, str(v.err), v.reason, subtask)
                    return None

            requested = max(int(body["max_tokens"]), self.min_max_tokens)
            q = check_quality(res, requested, expect_tools=use_tools)
            if not q.ok:
                if q.retry_bigger and not bigger_tried:
                    # Reasoning ate the budget: same model, more room (a different model won't help).
                    bigger_tried = True
                    max_tokens = min(max(max_tokens, requested) * 2, 16000)
                    continue
                self.ledger.cool(m.key, q.cooldown_s, q.reason)
                self._fail(role, m, "bad_output", q.reason, subtask)
                return None

            usage = res.usage or {}
            done: dict[str, Any] = {
                "seconds": round(res.latency_s, 2),
                "prompt_tokens": int(usage.get("prompt_tokens") or 0),
                "completion_tokens": int(usage.get("completion_tokens") or 0),
            }
            if subtask is not None:
                done["subtask"] = subtask
            quota = self.ledger.record_success(m.provider)
            if quota is not None:
                done["quota"] = quota
            self.bus.emit("call.done", actor(role, m), **done)

            if res.tool_calls and use_tools:
                rounds += 1
                # Keep the raw tool_calls: Gemini needs its thought_signature echoed back.
                msgs.append({"role": "assistant", "content": res.content or "", "tool_calls": res.tool_calls})
                for tc in res.tool_calls[:3]:
                    fn = tc.get("function") or {}
                    name, args = fn.get("name", ""), fn.get("arguments", "{}")
                    data = {"tool": name, "brief": _brief_args(args)}
                    if subtask is not None:
                        data["subtask"] = subtask
                    self.bus.emit("subtask.tool_call", actor(role, m), **data)
                    self.tool_runs += 1
                    out = await armory.run(name, args)
                    if name == "fetch_page" and not out.startswith("["):
                        # Only pages actually read. Search result lists are full of links
                        # nobody opened (and search engines sometimes return junk).
                        self.sources += re.findall(r"https?://[^\s)）\]]+", out)[:1]
                    t = armory.REGISTRY.get(name)
                    if t and t.verified and not out.startswith("["):
                        self.verified.append(out[:800])
                    msgs.append({"role": "tool", "tool_call_id": tc.get("id") or "call_1", "content": out})
                for tc in res.tool_calls[3:]:
                    msgs.append({"role": "tool", "tool_call_id": tc.get("id") or "call_x",
                                 "content": "[not run] at most 3 tool calls per round"})
                continue
            if res.tool_calls and not use_tools:
                # Out of tool rounds but still asking for tools: tell it to wrap up.
                msgs.append({"role": "assistant", "content": res.content or ""})
                msgs.append({"role": "user", "content": "No tool calls left. Give your final answer now "
                                                        "using what you already have."})
                tools = None
                continue
            return res.content.strip() or None
