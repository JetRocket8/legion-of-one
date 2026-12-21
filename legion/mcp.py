"""`legion mcp`: Legion of One as a Model Context Protocol server over stdio.

An MCP client (Claude Desktop, Claude Code, Cursor, ...) gets four tools:

    run_mission       send the squad; returns a watch URL for the live sand table
    get_status        progress lines, an open question, and the result when done
    answer_question   answer the squad's question (only for missions started with ask=true)
    list_missions     what is running and what was recorded

The tools talk to Legion's own HTTP API. By default `legion mcp` starts that API in-process
(same host and port as `legion serve`, or a free port when that one is taken), or reuses a
Legion server that already answers there. `--url` points it at any other Legion server.

Protocol: JSON-RPC 2.0, one message per line on stdin/stdout. Nothing else is ever written to
stdout; diagnostics go to stderr. No MCP SDK is needed.
"""
from __future__ import annotations

import asyncio
import json
import os
import socket
import sys
import threading
from typing import Any

import httpx

from . import __version__
from .render import line

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
MAX_WAIT = 600

INSTRUCTIONS = (
    "Legion of One runs a squad of different AI models on a task: a strategist plans it, workers "
    "research and write in parallel, and an auditor from another model family checks the result "
    "against acceptance criteria. Missions take from one to several minutes. Call run_mission, "
    "share its watch_url with the user so they can watch the squad live, then call get_status "
    "(optionally with wait_seconds) until the status is no longer 'running'."
)

TOOLS: list[dict[str, Any]] = [
    {
        "name": "run_mission",
        "title": "Send the squad on a mission",
        "description": (
            "Start a Legion of One mission: several AI models plan, research, write and audit a task "
            "together. Returns at once with the mission id and a watch_url that shows the squad working "
            "live on a 3D sand table (give that link to the user). Use get_status to follow it. "
            "Set wait_seconds to block until it finishes or the wait runs out."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "task": {"type": "string", "description": "What the squad should do, in plain language."},
                "acceptance": {"type": "array", "items": {"type": "string"},
                               "description": "Optional acceptance criteria the auditor will check. "
                                              "Without them the strategist writes 2 to 4."},
                "context": {"type": "string", "description": "Optional background the squad should know."},
                "ask": {"type": "boolean", "default": False,
                        "description": "Let the strategist ask up to two multiple-choice questions first. "
                                       "Answer them with answer_question or on the watch page; unanswered "
                                       "ones fall back to a default."},
                "wait_seconds": {"type": "integer", "minimum": 0, "maximum": MAX_WAIT, "default": 0,
                                 "description": "Wait up to this long for the result before returning."},
            },
            "required": ["task"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
    },
    {
        "name": "get_status",
        "title": "Check on a mission",
        "description": (
            "Status of a mission: running, accomplished, delivered_with_gaps or failed. While it runs you "
            "get the latest progress lines and any open question; when it ends, the full deliverable and "
            "which acceptance criteria were met."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "mission_id": {"type": "string"},
                "wait_seconds": {"type": "integer", "minimum": 0, "maximum": MAX_WAIT, "default": 0,
                                 "description": "Wait up to this long for the mission to finish."},
            },
            "required": ["mission_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "answer_question",
        "title": "Answer the squad's question",
        "description": "Answer the open question of a running mission (see get_status). Use one of the "
                       "offered options, or your own words when the question allows it.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "mission_id": {"type": "string"},
                "question_id": {"type": "string"},
                "answer": {"type": "string"},
            },
            "required": ["mission_id", "question_id", "answer"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "list_missions",
        "title": "List missions",
        "description": "Missions running now and the most recent recorded ones, each with a watch_url.",
        "inputSchema": {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10}},
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
]


class ToolError(Exception):
    """A tool failed in a way the model should read (returned with isError: true)."""


def _zh(text: str) -> bool:
    return any("一" <= ch <= "鿿" for ch in text or "")


class LegionMCP:
    """The protocol and the tools. `client` is an httpx.AsyncClient pointed at a Legion server;
    `watch_base` is the address a person opens in a browser (the same server, usually)."""

    def __init__(self, client: httpx.AsyncClient, watch_base: str, *, poll: float = 2.0):
        self.client = client
        self.watch_base = watch_base.rstrip("/")
        self.poll = poll
        self.protocol = PROTOCOL_VERSIONS[0]

    # ------------------------------------------------------------ JSON-RPC

    async def handle(self, msg: Any) -> dict | None:
        """One incoming message -> one response (None for notifications)."""
        if not isinstance(msg, dict):
            return _error(None, -32600, "invalid request")
        if "id" not in msg or "method" not in msg:   # a notification, or a reply to us: never answered
            return None
        mid, method, params = msg["id"], msg["method"], msg.get("params") or {}
        if msg.get("jsonrpc") != "2.0" or not isinstance(method, str) or not isinstance(params, dict):
            return _error(mid, -32600, "invalid request")
        try:
            if method == "initialize":
                want = params.get("protocolVersion")
                self.protocol = want if want in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
                result = {"protocolVersion": self.protocol,
                          "capabilities": {"tools": {"listChanged": False}},
                          "serverInfo": {"name": "legion-of-one", "title": "Legion of One", "version": __version__},
                          "instructions": INSTRUCTIONS}
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": TOOLS}
            elif method == "tools/call":
                result = await self.call(params.get("name"), params.get("arguments") or {})
            else:
                return _error(mid, -32601, f"method not found: {method}")
        except _BadParams as e:
            return _error(mid, -32602, str(e))
        return {"jsonrpc": "2.0", "id": mid, "result": result}

    async def call(self, name: Any, args: dict) -> dict:
        tools = {"run_mission": self.run_mission, "get_status": self.get_status,
                 "answer_question": self.answer_question, "list_missions": self.list_missions}
        fn = tools.get(name)
        if fn is None:
            raise _BadParams(f"unknown tool: {name}")
        if not isinstance(args, dict):
            raise _BadParams("arguments must be an object")
        try:
            text, data = await fn(**_check_args(name, args))
        except ToolError as e:
            return {"content": [{"type": "text", "text": str(e)}], "isError": True}
        except httpx.HTTPError as e:
            return {"content": [{"type": "text", "text": f"Could not reach the Legion server at {self.watch_base}: {e}"}],
                    "isError": True}
        out = {"content": [{"type": "text", "text": text}], "isError": False}
        if self.protocol >= "2025-06-18":
            out["structuredContent"] = data
        return out

    # ------------------------------------------------------------ tools

    def watch_url(self, mission_id: str) -> str:
        return f"{self.watch_base}/?mission={mission_id}"

    async def _api(self, method: str, path: str, **kw) -> Any:
        r = await self.client.request(method, path, **kw)
        if r.status_code == 404:
            raise ToolError("No such mission on this server (missions are kept in memory until the server restarts; "
                            "recorded ones are listed by list_missions).")
        if r.status_code == 401:
            raise ToolError("The Legion server wants an access token: set LEGION_TOKEN for `legion mcp`.")
        if r.status_code >= 400:
            try:
                detail = r.json().get("detail")
            except ValueError:
                detail = r.text[:300]
            raise ToolError(f"The Legion server refused: {detail}")
        return r.json()

    async def run_mission(self, task: str, acceptance: list[str] | None = None, context: str = "",
                          ask: bool = False, wait_seconds: int = 0) -> tuple[str, dict]:
        if not task.strip():
            raise ToolError("task is empty")
        made = await self._api("POST", "/v1/missions", json={
            "task": task, "acceptance": acceptance or [], "context": context, "interactive": bool(ask)})
        mid = made["id"]
        if wait_seconds > 0:
            text, data = await self.get_status(mid, wait_seconds)
            return text, data
        url = self.watch_url(mid)
        data = {"mission_id": mid, "status": "running", "watch_url": url}
        text = (f"Mission {mid} is under way.\nWatch it live: {url}\n"
                f"Call get_status with mission_id \"{mid}\" to follow it (missions usually take 1 to 5 minutes).")
        return text, data

    async def get_status(self, mission_id: str, wait_seconds: int = 0) -> tuple[str, dict]:
        loop = asyncio.get_running_loop()
        end = loop.time() + max(0, min(MAX_WAIT, wait_seconds))
        while True:
            info = await self._api("GET", f"/v1/missions/{mission_id}", params={"tail": 40})
            if info["status"] != "running" or info.get("question") or loop.time() >= end:
                break
            await asyncio.sleep(min(self.poll, max(0.05, end - loop.time())))
        zh = _zh(info.get("task", ""))
        url = self.watch_url(mission_id)
        data: dict[str, Any] = {"mission_id": mission_id, "status": info["status"], "watch_url": url,
                                "task": info.get("task", "")}
        if info["status"] == "running":
            progress = [t for t in (line(e, zh=zh) for e in info.get("recent", [])) if t][-8:]
            data["progress"] = progress
            data["question"] = info.get("question")
            text = [f"Mission {mission_id} is still running.", f"Watch it live: {url}"]
            if progress:
                text += ["", "Latest:"] + [f"- {p.splitlines()[0]}" for p in progress]
            q = info.get("question")
            if q:
                text += ["", f"The squad asks (question_id \"{q['id']}\"): {q['text']}"]
                if q.get("options"):
                    text += [f"Options: {', '.join(q['options'])}" + (f" (default: {q['default']})" if q.get("default") else "")]
                text += ["Answer with answer_question, or let it fall back to the default."]
            return "\n".join(text), data
        r = info.get("result") or {}
        crit = r.get("criteria") or []
        data.update({"result": r.get("text", ""), "deliverable": r.get("deliverable", ""), "criteria": crit,
                     "assumptions": r.get("assumptions") or [], "calls": r.get("calls"),
                     "tool_runs": r.get("tool_runs"), "seconds": r.get("seconds")})
        return r.get("text") or f"Mission {mission_id} ended: {info['status']}.", data

    async def answer_question(self, mission_id: str, question_id: str, answer: str) -> tuple[str, dict]:
        r = await self.client.post(f"/v1/missions/{mission_id}/answer",
                                   json={"question_id": question_id, "answer": answer})
        if r.status_code == 409:
            raise ToolError("That question is no longer open (it was answered or timed out).")
        if r.status_code >= 400:
            await self._api("GET", f"/v1/missions/{mission_id}")     # turns 404/401 into a readable error
            raise ToolError(f"The Legion server refused the answer ({r.status_code}).")
        return f"Answered. The squad carries on: {self.watch_url(mission_id)}", {"ok": True}

    async def list_missions(self, limit: int = 10) -> tuple[str, dict]:
        live = (await self._api("GET", "/v1/missions")).get("missions", [])
        logs = (await self._api("GET", "/v1/logs", params={"limit": limit})).get("logs", [])
        running = [m for m in live if m.get("status") == "running"]
        seen = {m["id"] for m in running}
        recorded = [lg for lg in logs if lg["id"] not in seen][:limit]
        for m in running + recorded:
            m["watch_url"] = self.watch_url(m["id"]) if m in running else f"{self.watch_base}/?log={m['id']}"
        text = []
        if running:
            text += ["Running:"] + [f"- {m['id']}  {m['task'][:80]}  {m['watch_url']}" for m in running]
        if recorded:
            text += (["", "Recorded:"] if text else ["Recorded:"]) + [
                f"- {m['id']}  [{m.get('status') or 'incomplete'}]  {m['task'][:80]}" for m in recorded]
        return "\n".join(text) or "No missions yet.", {"running": running, "recorded": recorded}


class _BadParams(Exception):
    pass


def _error(mid: Any, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": code, "message": message}}


def _check_args(name: str, args: dict) -> dict:
    """Light validation against the tool's own schema: required keys, known keys, basic types."""
    schema = next(t for t in TOOLS if t["name"] == name)["inputSchema"]
    props = schema["properties"]
    for k in schema.get("required", []):
        if k not in args:
            raise _BadParams(f"{name}: missing '{k}'")
    out = {}
    for k, v in args.items():
        if k not in props:
            raise _BadParams(f"{name}: unknown argument '{k}'")
        typ = props[k]["type"]
        ok = {"string": isinstance(v, str), "boolean": isinstance(v, bool),
              "integer": isinstance(v, int) and not isinstance(v, bool),
              "array": isinstance(v, list) and all(isinstance(x, str) for x in v)}[typ]
        if not ok:
            raise _BadParams(f"{name}: '{k}' must be {'a list of strings' if typ == 'array' else 'a ' + typ}")
        if typ == "integer":
            v = max(props[k].get("minimum", v), min(props[k].get("maximum", v), v))
        out[k] = v
    return out


# ------------------------------------------------------------------ stdio transport

def _free_port(host: str) -> int:
    with socket.socket() as s:
        s.bind((host, 0))
        return s.getsockname()[1]


def _port_open(host: str, port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex((host, port)) == 0


def _start_server(rt, host: str, port: int) -> str:
    """Run the HTTP API (and the sand table) in a daemon thread; returns its base URL."""
    import uvicorn
    from .server import create_app
    if _port_open(host, port):
        port = _free_port(host)
    server = uvicorn.Server(uvicorn.Config(create_app(rt), host=host, port=port, log_level="warning",
                                           access_log=False, lifespan="on"))
    threading.Thread(target=server.run, name="legion-http", daemon=True).start()
    for _ in range(200):
        if server.started:
            break
        threading.Event().wait(0.05)
    else:
        raise RuntimeError("the Legion HTTP server did not start")
    shown = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    return f"http://{shown}:{port}"


async def _existing(url: str, headers: dict) -> bool:
    try:
        async with httpx.AsyncClient(timeout=1.5) as c:
            r = await c.get(f"{url}/health", headers=headers)
            return r.status_code == 200 and r.json().get("ok") is True
    except (httpx.HTTPError, ValueError):
        return False


async def serve_stdio(*, url: str | None = None, config: str | None = None,
                      host: str | None = None, port: int | None = None) -> int:
    log = lambda m: print(f"legion mcp: {m}", file=sys.stderr, flush=True)  # noqa: E731
    token = os.environ.get("LEGION_TOKEN", "")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if not url:
        from .config import ConfigError
        from .runtime import Runtime
        try:
            rt = Runtime.from_path(config)
        except ConfigError as e:
            log(f"config error: {e}")
            return 2
        h = host or rt.cfg.server["host"]
        p = port or int(rt.cfg.server["port"])
        shown = "127.0.0.1" if h in ("0.0.0.0", "::", "") else h
        if await _existing(f"http://{shown}:{p}", headers):
            url = f"http://{shown}:{p}"
            log(f"using the Legion server already running at {url}")
        else:
            url = _start_server(rt, h, p)
            log(f"sand table and API on {url}")
    url = url.rstrip("/")
    loop = asyncio.get_running_loop()
    inbox: asyncio.Queue = asyncio.Queue()

    def reader() -> None:
        for raw in sys.stdin.buffer:
            loop.call_soon_threadsafe(inbox.put_nowait, raw)
        loop.call_soon_threadsafe(inbox.put_nowait, None)

    threading.Thread(target=reader, name="mcp-stdin", daemon=True).start()
    out_lock = asyncio.Lock()
    running: dict[Any, asyncio.Task] = {}
    tasks: set[asyncio.Task] = set()

    async def send(obj: dict) -> None:
        async with out_lock:
            sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
            sys.stdout.flush()

    async with httpx.AsyncClient(base_url=url, headers=headers, timeout=httpx.Timeout(30.0)) as client:
        mcp = LegionMCP(client, url)

        async def work(msg: Any) -> None:
            try:
                reply = await mcp.handle(msg)
            except asyncio.CancelledError:
                return
            except Exception as e:  # noqa: BLE001  never let one call take the server down
                log(f"internal error: {e!r}")
                reply = _error(msg.get("id") if isinstance(msg, dict) else None, -32603, "internal error")
            finally:
                if isinstance(msg, dict):
                    running.pop(msg.get("id"), None)
            if reply is not None:
                await send(reply)

        while True:
            raw = await inbox.get()
            if raw is None:
                break
            raw = raw.strip()
            if not raw:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                await send(_error(None, -32700, "parse error"))
                continue
            for one in (msg if isinstance(msg, list) else [msg]):
                if isinstance(one, dict) and one.get("method") == "notifications/cancelled":
                    t = running.get((one.get("params") or {}).get("requestId"))
                    if t:
                        t.cancel()
                    continue
                t = asyncio.create_task(work(one))
                tasks.add(t)
                t.add_done_callback(tasks.discard)
                if isinstance(one, dict) and "id" in one:
                    running[one["id"]] = t
        # stdin closed: finish what was asked (bounded), then leave
        pending = [t for t in tasks if not t.done()]
        if pending:
            await asyncio.wait(pending, timeout=MAX_WAIT)
    return 0
