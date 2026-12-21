"""The event stream: one execution, many renderings.

The mission runner only ever calls `bus.emit(...)`. The web view, the SSE API, the CLI,
the OpenAI-compatible progress lines and the replay log all consume these events — no
entry point is allowed to build its own progress text around the bus.

Events never contain API keys, full prompts or full tool output.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

PROTOCOL_VERSION = 1

EVENT_TYPES = {
    "mission.started", "plan.started", "plan.ready", "question.asked", "question.answered",
    "stage.started", "subtask.assigned", "subtask.tool_call", "subtask.retry", "subtask.done",
    "subtask.failed", "call.failed", "call.done", "integrate.started", "integrate.done", "audit.started",
    "audit.verdict", "revise.started", "revise.done", "budget.exhausted", "mission.finished",
}


@dataclass
class Actor:
    role: str                    # strategist | auditor | <worker role id>
    name: str                    # display name from legion.yaml
    model: str = ""              # short model name
    provider: str = ""
    family: str = ""


@dataclass
class Event:
    v: int
    mission: str
    seq: int
    ts: str
    type: str
    actor: Actor | None = None
    data: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        if self.actor is None:
            d.pop("actor")
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False)


class EventBus:
    """Fan-out to subscribers + full history + optional JSONL log."""

    def __init__(self, mission_id: str, log_dir: Path | None = None):
        self.mission_id = mission_id
        self.history: list[Event] = []
        self._subs: list[asyncio.Queue] = []
        self._closed = False
        self._log = None
        if log_dir is not None:
            log_dir.mkdir(parents=True, exist_ok=True)
            self.log_path = log_dir / f"{mission_id}.jsonl"
            self._log = self.log_path.open("a", encoding="utf-8")

    def emit(self, type_: str, actor: Actor | None = None, **data: Any) -> Event:
        if type_ not in EVENT_TYPES:
            raise ValueError(f"unknown event type {type_!r}")
        ev = Event(PROTOCOL_VERSION, self.mission_id, len(self.history) + 1,
                   dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                   type_, actor, data)
        self.history.append(ev)
        if self._log:
            self._log.write(ev.to_json() + "\n")
            self._log.flush()
        for q in list(self._subs):
            q.put_nowait(ev)
        return ev

    def subscribe(self, after_seq: int = 0) -> asyncio.Queue:
        """Queue pre-filled with history after `after_seq` (SSE Last-Event-ID), then live events.
        A None item marks the end of the stream."""
        q: asyncio.Queue = asyncio.Queue()
        for ev in self.history[after_seq:]:
            q.put_nowait(ev)
        if self._closed:
            q.put_nowait(None)
        else:
            self._subs.append(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        if q in self._subs:
            self._subs.remove(q)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        for q in self._subs:
            q.put_nowait(None)
        self._subs.clear()
        if self._log:
            self._log.close()
            self._log = None


def load_jsonl(path: str | Path) -> list[dict[str, Any]]:
    out = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            out.append(json.loads(line))
    return out
