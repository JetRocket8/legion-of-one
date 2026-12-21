"""Shared process state: config, HTTP client, ledger, live missions."""
from __future__ import annotations

import os
from collections import OrderedDict
from pathlib import Path

import httpx

from . import tools
from .config import Config, load_config, load_env
from .ledger import Ledger
from .mission import Mission
from .upstream import Upstream

MAX_KEPT_MISSIONS = 50


class Runtime:
    def __init__(self, cfg: Config, transport: httpx.AsyncBaseTransport | None = None):
        self.cfg = cfg
        self.upstream = Upstream(transport)
        self.ledger = Ledger(cfg)
        self.missions: "OrderedDict[str, Mission]" = OrderedDict()
        base = cfg.source.parent if cfg.source else Path(".")
        tools.load_plugins(cfg.plugins, base)

    @classmethod
    def from_path(cls, path: str | None = None) -> "Runtime":
        cfg = load_config(path)
        # Tools read optional keys (e.g. TAVILY_API_KEY) from the environment.
        env_file = (cfg.source.parent if cfg.source else Path(".")) / ".env"
        for k, v in load_env(env_file).items():
            if v:
                os.environ.setdefault(k, v)
        return cls(cfg)

    def new_mission(self, task: str, **kw) -> Mission:
        return self.add_mission(Mission(self.cfg, self.upstream, self.ledger, task, **kw))

    def add_mission(self, m):
        """Keep a mission (one of ours, or an ExternalMission) addressable by id."""
        self.missions[m.id] = m
        while len(self.missions) > MAX_KEPT_MISSIONS:
            self.missions.popitem(last=False)
        return m

    def roster(self) -> list[dict]:
        return Mission(self.cfg, self.upstream, self.ledger, "", log=False).roster()

    async def aclose(self) -> None:
        await self.upstream.aclose()
