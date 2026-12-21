"""Error classification and the quality gate.

Free tiers fail dishonestly:
- HTTP 200 with empty content (reasoning ate the budget, or the model is broken)
- HTTP 200 whose content is "Unknown." (silent failure)
- a 429 that is really a permanent permission problem, or a "quota exhausted"
  message that is really just a concurrency limit
- a 401 for one model while the same key works for the provider's other models

The rules below were calibrated against real free-tier responses.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from dataclasses import dataclass
from enum import Enum

from .upstream import STATUS_NETWORK, STATUS_TIMEOUT, Result


class Err(str, Enum):
    RETRY_SOON = "retry_soon"      # transient congestion: short cooldown, try another member
    BACKOFF = "backoff"            # transient rate limit: wait a few seconds, retry the SAME model
    QUOTA = "quota"                # periodic quota used up: cool down until the next window
    PERMANENT = "permanent"        # no access / model gone: take it out for a day
    AUTH = "auth"                  # bad or missing credentials
    NO_FIT = "no_fit"              # this request doesn't fit the model (context, TPM, no tool support):
                                   # the model is healthy — skip it for this request, never cool it down
    MONEY = "money"                # real balance problem: stop the provider
    TIMEOUT = "timeout"
    LOCAL_NET = "local_net"        # our own network is down: not the model's fault, no cooldown

    def __str__(self) -> str:
        return self.value


@dataclass
class Verdict:
    ok: bool
    reason: str = ""
    err: Err | None = None
    cooldown_s: int = 0
    scope: str = "model"           # model | provider | request
    retry_bigger: bool = False     # retry the same model with a larger max_tokens
    retry_after_s: float = 0.0
    max_retry: int = 0


# Platform error codes win over text: under the same HTTP 429, Zhipu's 1113 means
# "no credits left" while 1302 means "too fast". Treating 1302 like 1113 would bench a
# whole provider after one burst of parallel requests.
_CODE_RULES: dict[str, dict] = {
    "1113": {"err": Err.QUOTA, "cooldown_s": 86400, "reason": "credits exhausted or plan expired (code 1113)"},
    "1302": {"err": Err.BACKOFF, "retry_after_s": 5.0, "max_retry": 2, "reason": "transient rate limit (code 1302)"},
    "1305": {"err": Err.BACKOFF, "retry_after_s": 5.0, "max_retry": 2, "reason": "transient rate limit (code 1305)"},
    "1210": {"err": Err.PERMANENT, "cooldown_s": 86400, "reason": "invalid parameter for this model (code 1210)"},
}

_NO_FIT = ["request too large", "reduce your message size", "context_length_exceeded",
           "maximum context length", "prompt is too long", "input is too long", "too many tokens",
           "exceeds the context", "context window", "maximum output",
           "support tool", "tool use is not supported", "tools is not supported",
           "does not support tools", "function calling is not supported", "thought_signature"]
_DAILY_EXHAUSTED = ["used up your daily", "daily neuron", "neuron allocation",
                    "today's free-model token quota"]
_FAKE_429_PERMANENT = ["free models are not available to this account",
                       "only available on agentic harnesses",
                       "not available in the current token plan",
                       "is not available on the workers free plan"]
_FAKE_EXHAUSTED_IS_CONCURRENCY = ["reached the limit of the free model quota",
                                  "too many concurrent free requests"]
_TRANSIENT = ["temporarily rate-limited", "high demand", "service_unavailable", "no upstreams available",
              "endpointtpmexceeded", "endpointrpmexceeded", "modelaccountrpmratelimitexceeded",
              "rpm exhausted", "rps exhausted", "insufficient_quota", "账户已达到速率限制",
              "overloaded", "try again"]
_QUOTA = ["exceeded your current quota", "free_quota_exhausted", "daily limit", "rate limit exceeded for"]
_PERMANENT = ["no longer available to new users", "has no provider supported", "model is not found",
              "not found for account", "does not exist", "modelnotopen", "invalidendpointormodel",
              "resourcenotfound", "unsupported model", "invalid_model", "no endpoints found",
              "无可用资源包", "资源包已过期"]
_MONEY = ["balance insufficient", "insufficient balance", "arrears"]
# Only errors that are clearly on OUR side (DNS, no route). Connection refused / TLS
# errors still count as the provider's problem.
_LOCAL_NET = ["nodename nor servname", "name or service not known", "temporary failure in name resolution",
              "network is unreachable", "network is down", "no route to host",
              "[errno 8]", "[errno 50]", "[errno 51]", "[errno 65]"]


def _seconds_until_midnight(tz: str) -> int:
    from zoneinfo import ZoneInfo
    now = dt.datetime.now(ZoneInfo(tz))
    nxt = (now + dt.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return int((nxt - now).total_seconds()) + 60


def extract_code(body: str) -> str | None:
    if not body:
        return None
    try:
        d = json.loads(body)
    except Exception:  # noqa: BLE001
        d = None
    if isinstance(d, dict):
        err = d.get("error") if isinstance(d.get("error"), dict) else d
        for f in ("code", "err_code", "error_code", "sub_code"):
            v = (err or {}).get(f)
            if v is not None and str(v).strip():
                return str(v).strip()
    m = re.search(r'"(?:code|err_code|error_code)"\s*:\s*"?(\d{3,5})"?', body)
    return m.group(1) if m else None


def classify(res: Result) -> Verdict:
    """Map a failed call to a cooldown policy. Status codes alone are not enough."""
    body = (res.error_body or "").lower()
    if res.status == STATUS_TIMEOUT:
        return Verdict(False, "timeout", Err.TIMEOUT, cooldown_s=120)
    if res.status == STATUS_NETWORK:
        if any(p in body for p in _LOCAL_NET):
            return Verdict(False, "local network down", Err.LOCAL_NET, scope="request")
        return Verdict(False, res.error_body[:120], Err.RETRY_SOON, cooldown_s=60)

    code = extract_code(res.error_body)
    if code in _CODE_RULES:
        r = _CODE_RULES[code]
        return Verdict(False, r["reason"], r["err"], cooldown_s=int(r.get("cooldown_s", 0)),
                       retry_after_s=float(r.get("retry_after_s", 0)), max_retry=int(r.get("max_retry", 0)))

    if res.status == 413 or any(p in body for p in _NO_FIT):
        return Verdict(False, "request does not fit this model", Err.NO_FIT, scope="request")
    # Cloudflare's neurons are shared account-wide: one model out = the whole provider out.
    if any(p in body for p in _DAILY_EXHAUSTED):
        return Verdict(False, "daily allocation used up", Err.QUOTA,
                       cooldown_s=_seconds_until_midnight("UTC"), scope="provider")
    for p in _FAKE_429_PERMANENT:
        if p in body:
            return Verdict(False, f"permanent (looks like {res.status}): {p}", Err.PERMANENT, cooldown_s=86400)
    for p in _FAKE_EXHAUSTED_IS_CONCURRENCY:
        if p in body:
            return Verdict(False, "concurrency limit (not quota)", Err.RETRY_SOON, cooldown_s=15)
    if res.status == 402 or any(p in body for p in _MONEY):
        return Verdict(False, "payment required — provider stopped", Err.MONEY, cooldown_s=3600, scope="provider")
    if res.status == 401:
        # Some providers return 401 for a single model the key can't use; don't bench the whole provider.
        return Verdict(False, "unauthorized (check the key / model access)", Err.AUTH, cooldown_s=300)
    for p in _PERMANENT:
        if p in body:
            return Verdict(False, f"permanent: {p}", Err.PERMANENT, cooldown_s=86400)
    if res.status in (403, 404):
        return Verdict(False, f"{res.status} permanent", Err.PERMANENT, cooldown_s=86400)
    if res.status == 429:
        # Gemini's per-day quota resets at midnight US Pacific; its per-minute limit in seconds.
        if "perday" in body:
            return Verdict(False, "daily quota used up", Err.QUOTA,
                           cooldown_s=_seconds_until_midnight("America/Los_Angeles"))
        m = re.search(r"retry in ([0-9.]+)\s*s", body) or re.search(r'"retrydelay":\s*"([0-9.]+)s"', body)
        if m:
            secs = int(float(m.group(1))) + 2
            return Verdict(False, f"rate limited, retry after {secs}s", Err.RETRY_SOON, cooldown_s=min(secs, 600))
    for p in _QUOTA:
        if p in body:
            return Verdict(False, f"quota: {p}", Err.QUOTA, cooldown_s=1800)
    for p in _TRANSIENT:
        if p in body:
            return Verdict(False, f"transient: {p}", Err.RETRY_SOON, cooldown_s=45)
    if res.status == 429:
        return Verdict(False, "rate limited", Err.RETRY_SOON, cooldown_s=60)
    if res.status >= 500:
        return Verdict(False, f"{res.status} upstream error", Err.RETRY_SOON, cooldown_s=45)
    return Verdict(False, f"{res.status}: {res.error_body[:120]}", Err.RETRY_SOON, cooldown_s=60)


# Never ask a model to answer "NONE": the gate below treats it as a silent failure.
_JUNK = {"unknown.", "unknown", "n/a", "none", "null"}


def check_quality(res: Result, requested_max_tokens: int, expect_tools: bool = False) -> Verdict:
    """Decide whether a 200 response is actually a success."""
    if res.tool_calls:
        return Verdict(True)
    content = (res.content or "").strip()
    if not content:
        # Two different kinds of empty: reasoning burned the budget (retry bigger) vs a
        # broken model (a bigger budget won't help).
        burned = res.completion_tokens >= max(1, requested_max_tokens) * 0.9
        if burned and (res.reasoning_tokens > 0 or res.reasoning):
            return Verdict(False, "empty: reasoning used the whole budget", Err.RETRY_SOON, retry_bigger=True)
        if expect_tools:
            return Verdict(False, "no content and no tool calls", Err.RETRY_SOON, cooldown_s=30)
        return Verdict(False, "empty content", Err.RETRY_SOON, cooldown_s=300)
    if content.lower() in _JUNK:
        return Verdict(False, f"junk answer {content!r} (silent failure)", Err.RETRY_SOON, cooldown_s=60)
    return Verdict(True)


def parse_json(text: str | None) -> dict | None:
    """Lenient JSON object extraction (fences and prose around the object are tolerated)."""
    if not text:
        return None
    t = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M).strip()
    try:
        v = json.loads(t)
        return v if isinstance(v, dict) else None
    except Exception:  # noqa: BLE001
        pass
    m = re.search(r"\{.*\}", t, re.S)
    if not m:
        return None
    try:
        v = json.loads(m.group(0))
        return v if isinstance(v, dict) else None
    except Exception:  # noqa: BLE001
        return None
