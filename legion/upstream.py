"""Calling OpenAI-compatible providers.

The adapter is thin because every provider speaks the same protocol. The real work is
in the quirks below — each one was learned from a free tier failing in a non-obvious way.
"""
from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from .config import Member, Provider

# Pseudo status codes for "no HTTP response at all".
STATUS_TIMEOUT = 598
STATUS_NETWORK = 599

_THINK_BLOCK = re.compile(r"<think>.*?</think>\s*", re.DOTALL | re.IGNORECASE)
# Some models wrap JSON in a markdown fence even when asked for raw JSON.
_FENCE = re.compile(r"^\s*```(?:json|JSON)?\s*(.*?)\s*```\s*$", re.DOTALL)
# Gemini 3 requires the thought_signature of earlier tool calls to be echoed back.
# Within one tool loop we keep the raw tool_calls, so the real signature survives;
# this documented placeholder covers history the model did not produce itself.
GEMINI_SIG_PLACEHOLDER = "skip_thought_signature_validator"


@dataclass
class Result:
    ok: bool
    status: int = 0
    content: str = ""
    reasoning: str = ""
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str | None = None
    usage: dict[str, Any] = field(default_factory=dict)
    latency_s: float = 0.0
    error_body: str = ""

    @property
    def completion_tokens(self) -> int:
        return int(self.usage.get("completion_tokens") or 0)

    @property
    def reasoning_tokens(self) -> int:
        d = self.usage.get("completion_tokens_details") or {}
        return int(d.get("reasoning_tokens") or 0)


def clean_content(text: str) -> str:
    if not text:
        return ""
    out = _THINK_BLOCK.sub("", text)
    m = _FENCE.match(out)
    if m:
        out = m.group(1)
    return out.strip()


def prepare_body(provider: Provider, member: Member, body: dict[str, Any], min_max_tokens: int) -> dict:
    """Normalise a request at the trust boundary so one sloppy field can't fail every candidate."""
    body = dict(body)
    body["model"] = member.model
    body.pop("stream", None)

    # 1) Output budget. Reasoning models return EMPTY content when max_tokens is small:
    #    the reasoning eats the whole budget. Clients may send either field name; send
    #    only max_tokens upstream (free tiers disagree on what to do when both arrive).
    want = max(int(body.pop("max_completion_tokens", 0) or 0), int(body.get("max_tokens") or 0))
    budget = max(want or 4000, min_max_tokens)
    if member.max_output:
        budget = min(budget, member.max_output)
    body["max_tokens"] = budget

    msgs = []
    for m in body.get("messages") or []:
        # 2) reasoning_content is a client-side field; Groq rejects it with a 400.
        m = {k: v for k, v in m.items() if k != "reasoning_content"}
        # 3) assistant tool_calls must have the standard shape (Groq / Zhipu are strict).
        if m.get("role") == "assistant" and m.get("tool_calls"):
            fixed = []
            for i, tc in enumerate(m["tool_calls"]):
                fn = tc.get("function") or {"name": tc.get("name"), "arguments": tc.get("arguments")}
                args = fn.get("arguments")
                item = {"id": tc.get("id") or f"call_{i}", "type": "function",
                        "function": {"name": fn.get("name") or "",
                                     "arguments": args if isinstance(args, str)
                                     else json.dumps(args or {}, ensure_ascii=False)}}
                extra = tc.get("extra_content")
                if provider.base_url.startswith("https://generativelanguage.googleapis.com"):
                    google = ((extra or {}).get("google") or {})
                    if not google.get("thought_signature"):
                        extra = {"google": {**google, "thought_signature": GEMINI_SIG_PLACEHOLDER}}
                if extra:
                    item["extra_content"] = extra
                fixed.append(item)
            m["tool_calls"] = fixed
        msgs.append(m)
    body["messages"] = msgs
    return body


def _extract(data: dict[str, Any]) -> tuple[str, str, list[dict[str, Any]], str | None]:
    choice = (data.get("choices") or [{}])[0] or {}
    msg = choice.get("message") or {}
    content = msg.get("content") or ""
    if isinstance(content, list):
        content = " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    # Three different names for the reasoning field have been seen in the wild.
    reasoning = msg.get("reasoning") or msg.get("reasoning_content") or msg.get("reasoning_text") or ""
    return content, reasoning, list(msg.get("tool_calls") or []), choice.get("finish_reason")


class Upstream:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0), transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def chat(self, provider: Provider, member: Member, body: dict[str, Any], *,
                   min_max_tokens: int = 1000, timeout: float = 120.0) -> Result:
        payload = prepare_body(provider, member, body, min_max_tokens)
        headers = {"Content-Type": "application/json", **provider.headers}
        if provider.api_key:
            headers["Authorization"] = f"Bearer {provider.api_key}"
        t0 = time.monotonic()
        try:
            r = await self._client.post(f"{provider.base_url}/chat/completions", json=payload,
                                        headers=headers, timeout=httpx.Timeout(timeout, connect=10.0))
        except httpx.TimeoutException:
            return Result(False, STATUS_TIMEOUT, latency_s=time.monotonic() - t0, error_body="upstream timeout")
        except Exception as e:  # noqa: BLE001 — network failures feed the cooldown logic
            return Result(False, STATUS_NETWORK, latency_s=time.monotonic() - t0,
                          error_body=f"{type(e).__name__}: {e}")
        dt = time.monotonic() - t0
        if r.status_code != 200:
            # Keep 3000 chars: Gemini's quota id (per-minute vs per-day) sits deep in the body.
            return Result(False, r.status_code, latency_s=dt, error_body=r.text[:3000])
        try:
            data = r.json()
        except Exception:  # noqa: BLE001
            return Result(False, r.status_code, latency_s=dt, error_body="non-json body: " + r.text[:300])
        # Some providers put an error inside a 200 response.
        if isinstance(data, dict) and data.get("error") and not data.get("choices"):
            return Result(False, 200, latency_s=dt,
                          error_body=json.dumps(data["error"], ensure_ascii=False)[:1000])
        content, reasoning, tool_calls, finish = _extract(data)
        return Result(True, 200, clean_content(content), reasoning, tool_calls, finish,
                      data.get("usage") or {}, dt)
