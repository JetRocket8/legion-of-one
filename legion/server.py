"""HTTP API. Every endpoint is a different rendering of the same mission event stream.

  POST /v1/missions                 start a mission            -> {id, events}
  GET  /v1/missions/{id}/events     SSE stream (Last-Event-ID / ?after= to resume)
  POST /v1/missions/{id}/answer     answer a question the squad asked
  GET  /v1/missions/{id}            status and result
  GET  /v1/roster                   who can report for duty right now
  POST /v1/ingest                   show a mission run by another program (see external.py)
  GET  /v1/feed                     SSE: a line each time a mission starts (ids only); ?once=1 ends
  POST /v1/chat/completions         OpenAI-compatible: model "legion"; progress arrives as
                                    reasoning_content lines starting with "▸ "
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .external import ExternalMission, IngestError, check_batch
from .render import line
from .runtime import Runtime

MODEL_IDS = ("legion", "legion-of-one")
# Pages on this machine may follow the feed, plus dsh-app://app (DeepSeek Harness's own page) and any
# origin listed in LEGION_ORIGINS; nothing else may. A page served by Legion itself needs no entry.
LOOPBACK_ORIGIN = re.compile(r"https?://(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?|dsh-app://app")
WEB_DIR = Path(__file__).resolve().parent / "web"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}


def _text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


def split_conversation(messages: list[dict]) -> tuple[str, str]:
    """(task, context): the last user message is the task; a few earlier user/assistant turns
    are context. System prompts and tool results are dropped — a client's 10k-token agent
    prompt is useless to the squad and would be multiplied by every member."""
    idx = max((i for i, m in enumerate(messages) if m.get("role") == "user"), default=-1)
    if idx < 0:
        return "", ""
    task = _text_of(messages[idx].get("content")).strip()
    ctx, budget = [], 8000
    for m in reversed(messages[:idx]):
        if m.get("role") not in ("user", "assistant"):
            continue
        # Earlier Legion answers carry a long battle log; keep only the deliverable.
        t = _text_of(m.get("content")).split("\n<details>", 1)[0].strip()[:1500]
        if not t:
            continue
        if budget - len(t) < 0 or len(ctx) >= 6:
            break
        budget -= len(t)
        ctx.append(f"{'User' if m['role'] == 'user' else 'Assistant'}: {t}")
    return task, "\n\n".join(reversed(ctx))


def _sse(ev) -> str:
    return f"id: {ev.seq}\nevent: {ev.type}\ndata: {ev.to_json()}\n\n"


def _ends(p: Path) -> tuple[str, str]:
    """The first and the last line of a log, without reading what lies between them."""
    with p.open("rb") as f:
        first = f.readline()
        size, step, tail = f.seek(0, 2), 65536, b""
        while True:
            at = max(0, size - step)
            f.seek(at)
            tail = f.read(size - at).rstrip()
            if at == 0 or b"\n" in tail:
                break
            step *= 4
    return first.decode("utf-8").strip(), tail.rsplit(b"\n", 1)[-1].decode("utf-8").strip()


def create_app(rt: Runtime) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_app):
        sweeper = asyncio.create_task(sweep())
        yield
        sweeper.cancel()
        await rt.aclose()

    app = FastAPI(title="Legion of One", version=__version__, lifespan=lifespan)
    token = os.environ.get("LEGION_TOKEN", "")
    # More app pages that may follow the feed, e.g. LEGION_ORIGINS="myapp://app,http://studio.local:3000"
    extra_origins = {o.strip().rstrip("/") for o in os.environ.get("LEGION_ORIGINS", "").split(",") if o.strip()}
    def close_silent() -> None:
        now = time.monotonic()
        for m in [m for m in rt.missions.values() if getattr(m, "external", False) and m.stale(now)]:
            m.abandon()

    async def sweep() -> None:
        """A mission whose program went away is closed even when nothing else reports."""
        while True:
            await asyncio.sleep(60)
            close_silent()

    background: set[asyncio.Task] = set()
    feed: list[asyncio.Queue] = []

    # A server on this machine answers only to this machine's names. Otherwise a web page could point
    # its own domain at 127.0.0.1 (DNS rebinding) and drive the API from the browser. A server bound
    # to another address is reached by other names; protect that one with LEGION_TOKEN.
    bound = str(rt.cfg.server.get("host", "127.0.0.1"))
    hosts = LOOPBACK_HOSTS | {h.strip().lower() for h in os.environ.get("LEGION_HOSTS", "").split(",") if h.strip()}

    @app.middleware("http")
    async def same_machine(request: Request, call_next):
        if bound in LOOPBACK_HOSTS:
            name = request.headers.get("host", "").lower()
            name = name[:name.index("]") + 1] if name.startswith("[") and "]" in name else name.rsplit(":", 1)[0]
            if name not in hosts:
                return PlainTextResponse("unknown host; add it to LEGION_HOSTS to allow it", status_code=421)
        return await call_next(request)

    def announce(m) -> None:
        item = {"id": m.id, "source": getattr(m, "source", "legion")}
        for q in list(feed):
            q.put_nowait(item)

    def auth(request: Request) -> None:
        if token and request.headers.get("authorization", "") != f"Bearer {token}":
            raise HTTPException(401, "missing or wrong bearer token")

    def mission_or_404(mid: str):
        m = rt.missions.get(mid)
        if m is None:
            raise HTTPException(404, f"no mission {mid}")
        return m

    def start(m) -> None:
        t = asyncio.create_task(m.run())
        background.add(t)
        t.add_done_callback(background.discard)

    @app.get("/health")
    async def health():
        return {"ok": True, "version": __version__, "auth": bool(token)}

    # ---------------------------------------------------------- saved mission logs (replay)

    def logs_dir() -> Path:
        return rt.cfg.data_dir / "missions"

    @app.get("/v1/logs", dependencies=[Depends(auth)])
    async def list_logs(limit: int = 30):
        out = []
        files = sorted(logs_dir().glob("m_*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)
        for p in files[: max(1, min(limit, 200))]:
            try:
                first, last = _ends(p)
                head = json.loads(first) if first else {}
                task = head["data"].get("task", "") if head else ""
                end = json.loads(last) if last else {}
            except (OSError, ValueError, KeyError):
                continue
            out.append({"id": p.stem, "task": task[:160], "started": head.get("ts"),
                        "source": (head.get("data") or {}).get("source") or "legion",
                        "status": end.get("data", {}).get("status") if end.get("type") == "mission.finished"
                        else ("running" if p.stem in rt.missions and rt.missions[p.stem].result is None
                              else "incomplete")})
        return {"logs": out}

    @app.get("/v1/logs/{mid}", dependencies=[Depends(auth)])
    async def get_log(mid: str):
        # Ids come from new_mission_id(); anything else (../, slashes) is refused outright.
        if not re.fullmatch(r"m_[0-9]{8}-[0-9]{6}_[0-9a-f]{6}", mid):
            raise HTTPException(400, "bad mission id")
        p = logs_dir() / f"{mid}.jsonl"
        if not p.is_file():
            raise HTTPException(404, f"no log {mid}")
        return PlainTextResponse(p.read_text(encoding="utf-8"), media_type="application/x-ndjson")

    @app.get("/v1/roster", dependencies=[Depends(auth)])
    async def roster():
        return {"roster": rt.roster()}

    @app.post("/v1/missions", dependencies=[Depends(auth)])
    async def create_mission(body: dict):
        task = str(body.get("task") or "").strip()
        if not task:
            raise HTTPException(400, "task is required")
        acc = body.get("acceptance") or []
        if not isinstance(acc, list):
            raise HTTPException(400, "acceptance must be a list of strings")
        m = rt.new_mission(task, context=str(body.get("context") or ""), acceptance=[str(a) for a in acc],
                           interactive=bool(body.get("interactive", True)))
        start(m)
        announce(m)
        return {"id": m.id, "events": f"/v1/missions/{m.id}/events"}

    @app.get("/v1/missions", dependencies=[Depends(auth)])
    async def list_missions():
        return {"missions": [{"id": mid, "task": m.task[:120], "source": getattr(m, "source", "legion"),
                              "started": m.bus.history[0].ts if m.bus.history else None,
                              "status": m.result.status if m.result else "running"}
                             for mid, m in reversed(rt.missions.items())]}

    @app.get("/v1/missions/{mid}", dependencies=[Depends(auth)])
    async def get_mission(mid: str, tail: int = 0):
        """Status and result. `tail=N` adds the last N events; an unanswered question is listed."""
        m = mission_or_404(mid)
        r = m.result
        hist = m.bus.history
        out = {"id": mid, "task": m.task, "status": r.status if r else "running",
               "events": len(hist), "question": None,
               "result": None if r is None else {"text": r.text, "deliverable": r.deliverable,
                                                 "criteria": r.criteria, "assumptions": r.assumptions,
                                                 "calls": r.calls, "tool_runs": r.tool_runs, "seconds": r.seconds}}
        if r is None:
            answered = {e.data.get("id") for e in hist if e.type == "question.answered"}
            q = next((e.data for e in reversed(hist)
                      if e.type == "question.asked" and e.data.get("id") not in answered), None)
            if q is not None:
                out["question"] = {k: q.get(k) for k in ("id", "text", "options", "default", "allow_other", "timeout_s")}
        if tail > 0:
            out["recent"] = [e.to_dict() for e in hist[-min(tail, 200):]]
        return out

    @app.get("/v1/missions/{mid}/events", dependencies=[Depends(auth)])
    async def events(mid: str, request: Request, after: int = 0):
        m = mission_or_404(mid)
        last = request.headers.get("last-event-id")
        start_after = int(last) if last and last.isdigit() else after
        q = m.bus.subscribe(after_seq=max(0, start_after))

        async def gen():
            try:
                while True:
                    ev = await q.get()
                    if ev is None:
                        yield "event: end\ndata: {}\n\n"
                        return
                    yield _sse(ev)
            finally:
                m.bus.unsubscribe(q)

        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.post("/v1/missions/{mid}/answer", dependencies=[Depends(auth)])
    async def answer(mid: str, body: dict):
        m = mission_or_404(mid)
        if not m.answer(str(body.get("question_id") or ""), str(body.get("answer") or "")):
            raise HTTPException(409, "no open question with that id (already answered or timed out)")
        return {"ok": True}

    # ---------------------------------------------------------- missions run elsewhere

    @app.post("/v1/ingest", dependencies=[Depends(auth)])
    async def ingest(body: dict):
        close_silent()
        try:
            mid, source, events = check_batch(body)
            m = rt.missions.get(mid)
            if m is None:
                if events[0][0] != "mission.started":
                    raise IngestError("the first event of a mission must be mission.started")
                task = str(events[0][2].get("task") or "")
                m = rt.add_mission(ExternalMission(mid, task, source, logs_dir()))
                announce(m)
            elif not getattr(m, "external", False):
                raise IngestError(f"{mid} is a mission Legion runs itself")
            for type_, actor, data in events:
                m.add(type_, actor, data)
        except IngestError as e:
            raise HTTPException(400, str(e))
        return {"ok": True, "id": mid, "events": len(m.bus.history),
                "watch": f"/?mission={mid}"}

    @app.get("/v1/feed")
    async def follow(request: Request, once: bool = False):
        """Ids of missions as they start, for a page that wants to open them. Running ones first.
        `once=1` sends only the running ones and ends (for scripts)."""
        q: asyncio.Queue = asyncio.Queue()
        for m in rt.missions.values():
            if m.result is None:
                q.put_nowait({"id": m.id, "source": getattr(m, "source", "legion")})
        if not once:
            feed.append(q)

        async def gen():
            try:
                yield "retry: 3000\n\n"
                quiet = 0.0
                while True:
                    if once and q.empty():
                        return
                    try:
                        item = await asyncio.wait_for(q.get(), timeout=1)
                    except asyncio.TimeoutError:
                        if await request.is_disconnected():      # the page went away: free the queue now
                            return
                        quiet += 1
                        if quiet >= 15:
                            quiet = 0.0
                            yield ": keepalive\n\n"
                        continue
                    quiet = 0.0
                    yield f"event: mission\ndata: {json.dumps(item)}\n\n"
            finally:
                if q in feed:
                    feed.remove(q)

        headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
        origin = request.headers.get("origin", "")
        if LOOPBACK_ORIGIN.fullmatch(origin) or origin in extra_origins:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Vary"] = "Origin"
        return StreamingResponse(gen(), media_type="text/event-stream", headers=headers)

    # ---------------------------------------------------------- OpenAI-compatible

    @app.get("/v1/models", dependencies=[Depends(auth)])
    async def models():
        return {"object": "list", "data": [{"id": i, "object": "model", "owned_by": "legion"} for i in MODEL_IDS]}

    @app.post("/v1/chat/completions", dependencies=[Depends(auth)])
    async def chat(body: dict):
        model = str(body.get("model") or "legion")
        if model not in MODEL_IDS:
            raise HTTPException(400, f"unknown model {model!r}; use one of {', '.join(MODEL_IDS)}")
        task, context = split_conversation(body.get("messages") or [])
        if not task:
            raise HTTPException(400, "no user message")
        # No interactive channel here: questions are decided by default and stated as assumptions.
        m = rt.new_mission(task, context=context, interactive=False)
        cid = "chatcmpl-" + uuid.uuid4().hex[:24]
        created = int(time.time())

        if not body.get("stream"):
            r = await m.run()
            return JSONResponse({"id": cid, "object": "chat.completion", "created": created, "model": model,
                                 "choices": [{"index": 0, "finish_reason": "stop",
                                              "message": {"role": "assistant", "content": r.text}}],
                                 "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}})

        def chunk(delta: dict, finish: str | None = None) -> str:
            ev = {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model,
                  "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
            return "data: " + json.dumps(ev, ensure_ascii=False) + "\n\n"

        q = m.bus.subscribe()
        start(m)

        async def gen():
            yield chunk({"role": "assistant", "content": ""})
            try:
                while True:
                    ev = await q.get()
                    if ev is None:
                        break
                    text = line(ev.to_dict(), zh=m.zh)
                    if text:
                        # One progress line per event, as reasoning: clients show it as "thinking".
                        yield chunk({"reasoning_content": "".join(f"▸ {ln}\n" for ln in text.splitlines())})
            finally:
                m.bus.unsubscribe(q)
            while m.result is None:
                await asyncio.sleep(0.05)
            yield chunk({"content": m.result.text})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})

    # The web view: plain static files (also deployable on its own, e.g. GitHub Pages, where
    # it replays the bundled demo log). Mounted last so it never shadows an API route.
    if (WEB_DIR / "index.html").is_file():
        app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
    else:
        @app.get("/", include_in_schema=False)
        async def index():
            return PlainTextResponse("Legion of One is running. Use POST /v1/missions or the CLI.")

    return app
