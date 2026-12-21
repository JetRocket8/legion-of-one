"""legion run | check | replay | serve | mcp

Progress goes to stderr and the deliverable to stdout, so `legion run "..." > report.md` works.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import threading
import time
from pathlib import Path

from .config import ConfigError
from .events import load_jsonl
from .render import line


def _err(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def _runtime(path: str | None):
    from .runtime import Runtime
    try:
        return Runtime.from_path(path)
    except ConfigError as e:
        _err(f"config error: {e}")
        sys.exit(2)


# ------------------------------------------------------------------ run

async def _run(args) -> int:
    rt = _runtime(args.config)
    interactive = sys.stdin.isatty() and not args.no_ask
    m = rt.new_mission(args.task, context=args.context or "", acceptance=args.accept or [],
                       interactive=interactive)
    q = m.bus.subscribe()
    task = asyncio.create_task(m.run())
    loop = asyncio.get_running_loop()

    def ask(ev: dict) -> None:
        d = ev["data"]
        opts = d.get("options") or []
        for i, o in enumerate(opts, 1):
            _err(f"    {i}) {o}")
        hint = f"    1-{len(opts)} or your own answer"
        if d.get("timeout_s"):
            hint += f" (Enter = default; {int(d['timeout_s'])}s)"
        _err(hint + ":")

        def read() -> None:      # daemon thread: an unanswered prompt must not block exit
            try:
                raw = sys.stdin.readline().strip()
            except Exception:  # noqa: BLE001
                return
            ans = opts[int(raw) - 1] if raw.isdigit() and 1 <= int(raw) <= len(opts) else (raw or d.get("default"))
            loop.call_soon_threadsafe(m.answer, d["id"], ans)

        threading.Thread(target=read, daemon=True).start()

    while True:
        ev = await q.get()
        if ev is None:
            break
        d = ev.to_dict()
        if args.json:
            _err(ev.to_json())
        elif not args.quiet:
            text = line(d, zh=m.zh)
            if text:
                _err("".join(f"▸ {ln}\n" for ln in text.splitlines()).rstrip("\n"))
        if ev.type == "question.asked" and interactive:
            ask(d)
    result = await task
    await rt.aclose()
    print(result.text)
    if getattr(m.bus, "log_path", None):
        _err(f"\nreplay: legion replay {m.bus.log_path}")
    return 0 if result.status != "failed" else 1


# ------------------------------------------------------------------ check

def _check(args) -> int:
    rt = _runtime(args.config)
    cfg = rt.cfg
    print(f"config: {cfg.source}")
    print("\nproviders:")
    for p in cfg.providers.values():
        state = "ready" if p.available else f"missing key {p.api_key_env}"
        print(f"  {p.name:<12} {state:<34} {p.base_url}")
    print("\nroster:")
    ok = True
    roster = rt.roster()
    for r in roster:
        ready = r["ready"]
        names = ", ".join(f"{x['model']} [{x['family']}]" for x in ready) or "-"
        print(f"  {r['name']:<12} {len(ready)}/{r['total']}  {names}")
        if r["role"] == "strategist" and not ready:
            ok = False
    s = next(r for r in roster if r["role"] == "strategist")
    a = next(r for r in roster if r["role"] == "auditor")
    if s["ready"] and a["ready"]:
        lead = s["ready"][0]["family"]
        if all(x["family"] == lead for x in a["ready"]):
            print(f"\n  ! every available auditor is the same family as the strategist ({lead}): "
                  "audits will be marked 'same family'. Add another provider for a real cross-check.")
    elif not a["ready"]:
        print("\n  ! no auditor available: missions will be delivered unaudited.")
    if not any(r["ready"] for r in roster if r["role"] not in ("strategist", "auditor")):
        ok = False
        print("\n  ! no worker role has an available member.")
    if not s["ready"]:
        print("\n  ! no strategist available: missions cannot start.")
    print("\n" + ("ready for duty." if ok else "not ready: add keys to .env or members to legion.yaml."))
    return 0 if ok else 1


# ------------------------------------------------------------------ replay

def _replay(args) -> int:
    path = Path(args.log)
    if not path.is_file():
        guess = Path("data/missions") / f"{args.log}.jsonl"
        if not guess.is_file():
            _err(f"no such log: {args.log}")
            return 2
        path = guess
    events = load_jsonl(path)
    zh = any("一" <= ch <= "鿿" for ch in ((events[0].get("data") or {}).get("task") or "")) if events else False
    prev = None
    for ev in events:
        if args.speed > 0 and prev is not None:
            from datetime import datetime
            gap = (datetime.fromisoformat(ev["ts"].replace("Z", "+00:00"))
                   - datetime.fromisoformat(prev.replace("Z", "+00:00"))).total_seconds()
            time.sleep(min(max(gap, 0) / args.speed, 3))
        prev = ev["ts"]
        if args.json:
            print(json.dumps(ev, ensure_ascii=False))
        else:
            text = line(ev, zh=zh)
            if text:
                print("".join(f"▸ {ln}\n" for ln in text.splitlines()).rstrip("\n"))
    return 0


# ------------------------------------------------------------------ serve

def _serve(args) -> int:
    import uvicorn
    from .server import create_app
    rt = _runtime(args.config)
    host = args.host or rt.cfg.server["host"]
    port = args.port or int(rt.cfg.server["port"])
    _err(f"Legion of One on http://{host}:{port}  (OpenAI-compatible model: legion)")
    uvicorn.run(create_app(rt), host=host, port=port, log_level="warning")
    return 0


# ------------------------------------------------------------------ service

def _service(args) -> int:
    from pathlib import Path

    from . import service
    if args.action == "status":
        print(service.service_state())
        return 0
    try:
        lines = (service.uninstall() if args.action == "uninstall"
                 else service.install(Path(args.config or "legion.yaml"), args.port, guard=not args.no_guard))
    except RuntimeError as e:
        _err(str(e))
        return 1
    for ln in lines:
        print(ln)
    return 0


# ------------------------------------------------------------------ mcp

def _mcp(args) -> int:
    from .mcp import serve_stdio
    try:
        return asyncio.run(serve_stdio(url=args.url, config=args.config, host=args.host, port=args.port))
    except KeyboardInterrupt:
        return 0


def _init(folder: Path) -> int:
    """Copy the starter config and key file into `folder`. Never overwrites."""
    from importlib.resources import files
    folder.mkdir(parents=True, exist_ok=True)
    tpl = files("legion") / "templates"
    for name, target in (("config.yaml", "legion.yaml"), ("env", ".env")):
        dest = folder / target
        if dest.exists():
            print(f"kept   {dest} (already there)")
            continue
        dest.write_text((tpl / name).read_text(encoding="utf-8"), encoding="utf-8")
        if target == ".env":
            dest.chmod(0o600)
        print(f"wrote  {dest}")
    where = "" if folder.resolve() == Path.cwd().resolve() else f"cd {folder} && "
    print(f"\nNext: put at least one API key in {folder / '.env'}, then run\n  {where}legion check")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="legion", description="Legion of One — an AI squad in one API")
    ap.add_argument("-c", "--config", help="path to legion.yaml (default: ./legion.yaml)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="send the squad on a mission")
    r.add_argument("task")
    r.add_argument("--context", help="background the squad should know")
    r.add_argument("--accept", action="append", metavar="CRITERION",
                   help="acceptance criterion (repeatable); otherwise the strategist writes them")
    r.add_argument("--no-ask", action="store_true", help="never wait for answers; the squad decides")
    r.add_argument("--quiet", action="store_true", help="no progress lines")
    r.add_argument("--json", action="store_true", help="print raw events (JSON lines) to stderr")

    i = sub.add_parser("init", help="write a starter legion.yaml and .env into a folder")
    i.add_argument("dir", nargs="?", default=".", help="folder to set up (default: this one)")

    sub.add_parser("check", help="who can report for duty with the current keys")

    p = sub.add_parser("replay", help="replay a mission log")
    p.add_argument("log", help="path to data/missions/<id>.jsonl or the mission id")
    p.add_argument("--speed", type=float, default=0, help="replay at N x real time (0 = instant)")
    p.add_argument("--json", action="store_true")

    s = sub.add_parser("serve", help="start the HTTP API")
    s.add_argument("--host")
    s.add_argument("--port", type=int)

    mc = sub.add_parser("mcp", help="run as an MCP server on stdio (for Claude, Cursor and other MCP clients)")
    mc.add_argument("--url", help="use this Legion server instead of starting one, e.g. http://127.0.0.1:8788")
    mc.add_argument("--host", help="host for the built-in server (default: server.host in legion.yaml)")
    mc.add_argument("--port", type=int, help="port for the built-in server (default: server.port in legion.yaml)")

    sv = sub.add_parser("service", help="keep `legion serve` running in the background (starts at login)")
    sv.add_argument("action", choices=["install", "uninstall", "status"])
    sv.add_argument("--port", type=int, help="port for the server (default: server.port in legion.yaml)")
    sv.add_argument("--no-guard", action="store_true", help="do not watch DeepSeek Harness profiles for a dropped plugin")

    d = sub.add_parser("doctor", help="check the config, the server, the service and the DeepSeek Harness plugin")
    d.add_argument("--fix", action="store_true", help="put a missing Harness plugin entry back")
    d.add_argument("--quiet", action="store_true", help="print only problems and repairs")
    d.add_argument("--dsh-profile", action="append", metavar="DIR", help="Harness profile folder to check (repeatable)")

    args = ap.parse_args(argv)
    if args.cmd == "init":
        return _init(Path(args.dir))
    if args.cmd == "service":
        return _service(args)
    if args.cmd == "doctor":
        from .service import doctor
        return doctor(args.config, args.fix, args.quiet, args.dsh_profile)
    if args.cmd == "run":
        return asyncio.run(_run(args))
    if args.cmd == "check":
        return _check(args)
    if args.cmd == "replay":
        return _replay(args)
    if args.cmd == "mcp":
        return _mcp(args)
    return _serve(args)


if __name__ == "__main__":
    sys.exit(main())
