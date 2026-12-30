"""Missions that run somewhere else and are only shown here.

Another program that orchestrates models (for example an OpenAI-compatible gateway with its own
squad) can post its progress as Legion events to `POST /v1/ingest`. Legion gives each one a
live mission id, so the sand table, the SSE stream, the replay log and `legion mcp` all work
for it exactly as for a mission Legion ran itself. Nothing is sent to any model from here.

Each posted event is `{"type": ..., "actor": {...} | null, "data": {...}}`; Legion adds the
sequence number and timestamp. The first event of a mission must be `mission.started`, the last
`mission.finished`. A mission that stops reporting for `STALE_S` seconds is closed as failed.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from .events import EVENT_TYPES, Actor, EventBus
from .mission import MissionResult

MISSION_ID = re.compile(r"m_[0-9]{8}-[0-9]{6}_[0-9a-f]{6}")
SOURCE = re.compile(r"[A-Za-z0-9 ._-]{1,40}")
ACTOR_FIELDS = ("role", "name", "model", "provider", "family")
STALE_S = 30 * 60
MAX_DATA = 64_000
MAX_FINAL = 400_000
STATUSES = {"accomplished", "delivered_with_gaps", "failed"}


class IngestError(ValueError):
    pass


def _zh(text: str) -> bool:
    return bool(re.search(r"[一-鿿]", text or ""))


class ExternalMission:
    """Duck-types the parts of `Mission` the server reads: id, task, zh, bus, result, answer()."""

    external = True

    def __init__(self, mid: str, task: str, source: str, log_dir: Path | None):
        self.id, self.task, self.source = mid, task, source
        self.zh = _zh(task)
        self.bus = EventBus(mid, log_dir)
        self.result: MissionResult | None = None
        self.started = self.touched = time.monotonic()

    def answer(self, question_id: str, text: str) -> bool:
        return False                      # the squad runs elsewhere; it cannot be answered here

    def add(self, type_: str, actor: dict | None, data: dict) -> None:
        if self.result is not None:
            raise IngestError(f"mission {self.id} has already finished")
        a = None
        if actor:
            a = Actor(**{k: str(actor.get(k) or "")[:120] for k in ACTOR_FIELDS})
            if not a.role:
                raise IngestError("actor.role is required")
        if type_ == "mission.started":
            data = {**data, "source": self.source}      # the log remembers where the mission came from
        self.bus.emit(type_, a, **data)
        self.touched = time.monotonic()
        if type_ == "mission.finished":
            self._finish(data)

    def _finish(self, data: dict) -> None:
        status = data.get("status") if data.get("status") in STATUSES else "failed"
        text = str(data.get("text") or "")
        crit = next((e.data.get("criteria") for e in reversed(self.bus.history)
                     if e.type == "audit.verdict" and isinstance(e.data.get("criteria"), list)), [])
        self.result = MissionResult(self.id, status, text, text, crit, [],
                                    int(data.get("calls") or 0), int(data.get("tool_runs") or 0),
                                    float(data.get("seconds") or round(time.monotonic() - self.started, 1)))
        self.bus.close()

    def stale(self, now: float) -> bool:
        return self.result is None and now - self.touched > STALE_S

    def abandon(self) -> None:
        msg = "运行这个任务的程序没有再传来消息。" if self.zh else "The program running this mission stopped reporting."
        self.add("mission.finished", None, {"status": "failed", "criteria_met": 0, "criteria_total": 0,
                                            "calls": 0, "tool_runs": 0,
                                            "seconds": round(time.monotonic() - self.started, 1), "text": msg})


def check_event(ev: Any) -> tuple[str, dict | None, dict]:
    if not isinstance(ev, dict):
        raise IngestError("each event must be an object")
    type_ = ev.get("type")
    if type_ not in EVENT_TYPES:
        raise IngestError(f"unknown event type {type_!r}")
    actor = ev.get("actor")
    if actor is not None and not isinstance(actor, dict):
        raise IngestError("actor must be an object or null")
    data = ev.get("data") or {}
    if not isinstance(data, dict):
        raise IngestError("data must be an object")
    size = len(json.dumps(data, ensure_ascii=False))
    if size > (MAX_FINAL if type_ == "mission.finished" else MAX_DATA):
        raise IngestError(f"{type_} data is too large ({size} characters)")
    return type_, actor, data


def check_batch(body: Any) -> tuple[str, str, list[tuple[str, dict | None, dict]]]:
    if not isinstance(body, dict):
        raise IngestError("body must be an object")
    mid = str(body.get("mission") or "")
    if not MISSION_ID.fullmatch(mid):
        raise IngestError("mission must look like m_YYYYMMDD-HHMMSS_xxxxxx")
    source = str(body.get("source") or "external")
    if not SOURCE.fullmatch(source):
        raise IngestError("source must be 1 to 40 letters, digits, spaces, dots, dashes or underscores")
    events = body.get("events")
    if not isinstance(events, list) or not events or len(events) > 500:
        raise IngestError("events must be a list of 1 to 500 events")
    return mid, source, [check_event(e) for e in events]
