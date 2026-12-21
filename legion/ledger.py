"""Cooldowns and per-provider concurrency gates (in memory, per process)."""
from __future__ import annotations

import asyncio
import datetime as dt
import time
from contextlib import asynccontextmanager

from .config import Config, Member


class Ledger:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._cool: dict[str, tuple[float, str]] = {}   # key (provider or provider:model) -> (until, reason)
        self._gates: dict[str, asyncio.Semaphore] = {}
        self._quota: dict[str, tuple[str, int]] = {}    # provider -> (UTC day, successful requests)

    # ---- cooldowns ----
    def cool(self, key: str, seconds: int, reason: str) -> None:
        if seconds <= 0:
            return
        until = time.monotonic() + seconds
        prev = self._cool.get(key)
        if not prev or prev[0] < until:
            self._cool[key] = (until, reason)

    def cooling(self, m: Member) -> str | None:
        """Reason if this member (or its whole provider) is cooling down, else None."""
        now = time.monotonic()
        for key in (m.provider, m.key):
            v = self._cool.get(key)
            if v and v[0] > now:
                return v[1]
        return None

    def snapshot(self) -> dict[str, dict]:
        now = time.monotonic()
        return {k: {"seconds_left": int(u - now), "reason": r} for k, (u, r) in self._cool.items() if u > now}

    # ---- daily quota (successful requests, in memory, UTC day) ----
    def record_success(self, provider: str, *, today: str | None = None) -> dict | None:
        """Count one successful request. Returns {used, limit} when the provider has a cap."""
        day = today or dt.datetime.now(dt.timezone.utc).date().isoformat()
        prev = self._quota.get(provider)
        used = (prev[1] if prev and prev[0] == day else 0) + 1
        self._quota[provider] = (day, used)
        p = self.cfg.providers.get(provider)
        if p is None or not p.daily_requests:
            return None
        return {"used": used, "limit": int(p.daily_requests)}

    # ---- concurrency ----
    def _gate(self, provider: str) -> asyncio.Semaphore | None:
        p = self.cfg.providers.get(provider)
        if not p or not p.max_concurrency:
            return None
        if provider not in self._gates:
            self._gates[provider] = asyncio.Semaphore(int(p.max_concurrency))
        return self._gates[provider]

    @asynccontextmanager
    async def slot(self, provider: str):
        gate = self._gate(provider)
        if gate is None:
            yield
            return
        async with gate:
            yield
