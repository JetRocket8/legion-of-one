"""The armory: tools the squad runs itself.

- A tool = an OpenAI tool definition + an async function. `specs()` is what the model
  sees, `run()` executes. Tools never raise: failures come back as text so the model
  can try another way.
- Output is plain text, capped at MAX_RESULT_CHARS so one search can't flood the context.
- `verified=True` marks tools whose output is authoritative (calculator, clock, official
  APIs). That output is handed to the strategist and auditor separately — otherwise they
  tend to mark even official numbers as "unverified".
- Add your own: see examples/tools/. Deliberately absent: running code, touching local
  files, sending messages — there is no sandbox at this layer.

The keyless multi-engine search relay follows the approach of dsh-free-search
(MIT License); see THIRD_PARTY_NOTICES.md.
"""
from __future__ import annotations

import ast
import asyncio
import base64
import datetime as dt
import html as htmllib
import importlib.util
import ipaddress
import json
import math
import operator
import os
import re
import socket
import urllib.parse
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable

import httpx

MAX_RESULT_CHARS = 6000
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/128.0 Safari/537.36")


@dataclass
class Tool:
    name: str
    description: str
    parameters: dict
    run: Callable[[dict], Awaitable[str]]
    verified: bool = False


REGISTRY: dict[str, Tool] = {}


def tool(name: str, description: str, parameters: dict, *, verified: bool = False):
    def deco(fn):
        REGISTRY[name] = Tool(name, description, parameters, fn, verified)
        return fn
    return deco


def specs(names: list[str]) -> list[dict]:
    return [{"type": "function", "function": {"name": t.name, "description": t.description,
                                              "parameters": t.parameters}}
            for n in names if (t := REGISTRY.get(n))]


async def run(name: str, arguments: str | dict | None) -> str:
    t = REGISTRY.get(name)
    if t is None:
        return f"[error] no tool named {name}. Available: {', '.join(REGISTRY)}"
    try:
        args = arguments if isinstance(arguments, dict) else json.loads(arguments or "{}")
    except Exception:  # noqa: BLE001
        return f"[error] arguments are not valid JSON: {str(arguments)[:200]}"
    try:
        out = await asyncio.wait_for(t.run(args), timeout=45)
    except asyncio.TimeoutError:
        return f"[error] {name} timed out (45s)"
    except Exception as e:  # noqa: BLE001
        return f"[error] {name} failed: {type(e).__name__}: {str(e)[:200]}"
    return out if len(out) <= MAX_RESULT_CHARS else out[:MAX_RESULT_CHARS] + "\n…(truncated)"


def load_plugins(paths: list[str], base: Path | None = None) -> list[str]:
    """Import plugin files; each registers tools with @tool. Returns loaded paths."""
    loaded = []
    for p in paths:
        path = Path(p)
        if not path.is_absolute() and base is not None:
            path = base / path
        spec = importlib.util.spec_from_file_location(f"legion_plugin_{path.stem}", path)
        if spec is None or spec.loader is None:
            raise ImportError(f"cannot load plugin {path}")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        loaded.append(str(path))
    return loaded


# ===================================================================== web_search

def _strip(s: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def _bing_url(href: str) -> str:
    href = htmllib.unescape(href)
    if not re.match(r"^https?://(www\.)?bing\.com/ck/a", href, re.I):
        return href
    u = urllib.parse.parse_qs(urllib.parse.urlparse(href).query).get("u", [""])[0]
    if not u:
        return href
    b64 = u[2:] if u.startswith("a1") else u
    try:
        dec = base64.urlsafe_b64decode(b64 + "=" * (-len(b64) % 4)).decode("utf-8", "ignore")
        return dec if dec.startswith("http") else href
    except Exception:  # noqa: BLE001
        return href


def _ddg_url(href: str) -> str | None:
    href = htmllib.unescape(href or "")
    if href.startswith("//"):
        href = "https:" + href
    q = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
    if "uddg" in q:
        return q["uddg"][0]
    if "duckduckgo.com/y.js" in href:        # ad redirect
        return None
    return href if href.startswith("http") else None


_NOT_EVIDENCE = {"site", "com", "www", "org", "net", "http", "https", "html", "the", "and", "for",
                 "with", "what", "how", "docs", "2024", "2025", "2026", "2027"}


def _relevant(query: str, results: list[dict]) -> bool:
    """Bing sometimes returns an unrelated cached page when it finds nothing; detect by word
    overlap. Tokens like "com" or "site" match every result, so they don't count as evidence
    (a query with "console.groq.com" once let a page of Reykjavik quizzes through)."""
    toks = set()
    for run_ in re.findall(r"[一-鿿]+", query):
        toks.update(run_[i:i + 2] for i in range(max(1, len(run_) - 1)))
    toks.update(w for w in re.split(r"[^a-z0-9]+", query.lower()) if len(w) >= 3 and w not in _NOT_EVIDENCE)
    if not toks:
        return True
    hits = [r for r in results
            if any(t in f"{r.get('title','')} {r.get('snippet','')} {r.get('url','')}".lower() for t in toks)]
    return len(hits) * 2 >= len(results)     # most results must be about the query


async def _tavily(c: httpx.AsyncClient, q: str, n: int) -> list[dict]:
    key = os.environ.get("TAVILY_API_KEY", "")
    if not key:
        return []
    r = await c.post("https://api.tavily.com/search", json={"query": q, "max_results": n},
                     headers={"Authorization": f"Bearer {key}"})
    r.raise_for_status()
    return [{"title": x.get("title", ""), "url": x.get("url", ""), "snippet": (x.get("content") or "")[:300]}
            for x in r.json().get("results", [])]


async def _bing(c: httpx.AsyncClient, q: str, n: int) -> list[dict]:
    r = await c.get("https://www.bing.com/search", params={"q": q})
    out = []
    for block in re.findall(r'<li class="b_algo"[\s\S]*?</li>', r.text):
        href = re.search(r'<a[^>]*href="(https?://[^"]+)"', block)
        title = re.search(r"<h2[^>]*>[\s\S]*?<a[^>]*>(.*?)</a>", block)
        snip = re.search(r"<p[^>]*>([\s\S]*?)</p>", block)
        if href:
            out.append({"url": _bing_url(href.group(1)), "title": _strip(title.group(1)) if title else "",
                        "snippet": _strip(snip.group(1)) if snip else ""})
    return out if _relevant(q, out) else []


async def _ddg_html(c: httpx.AsyncClient, q: str, n: int) -> list[dict]:
    r = await c.post("https://html.duckduckgo.com/html/", data={"q": q})
    out = []
    for block in re.findall(r'<div class="result results_links[\s\S]*?</div>\s*</div>\s*</div>', r.text):
        a = re.search(r'<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>(.*?)</a>', block)
        snip = re.search(r'<a[^>]*class="result__snippet"[^>]*>(.*?)</a>', block)
        url = _ddg_url(a.group(1)) if a else None
        if url:
            out.append({"url": url, "title": _strip(a.group(2)), "snippet": _strip(snip.group(1)) if snip else ""})
    return out


async def _ddg_lite(c: httpx.AsyncClient, q: str, n: int) -> list[dict]:
    r = await c.post("https://lite.duckduckgo.com/lite/", data={"q": q})
    links = re.findall(r"<a[^>]*class=['\"]result-link['\"][^>]*>[\s\S]*?</a>", r.text)
    snips = re.findall(r"class=['\"]result-snippet['\"][^>]*>([\s\S]*?)</td>", r.text)
    out = []
    for i, tag in enumerate(links):
        href = re.search(r'href="([^"]*)"', tag)
        url = _ddg_url(href.group(1)) if href else None
        if url:
            out.append({"url": url, "title": _strip(tag), "snippet": _strip(snips[i]) if i < len(snips) else ""})
    return out


SEARXNG = ["https://searx.be", "https://priv.au", "https://search.inetol.net", "https://paulgo.io"]


async def _searxng(c: httpx.AsyncClient, q: str, n: int) -> list[dict]:
    for base in SEARXNG:
        try:
            r = await c.get(f"{base}/search", params={"q": q, "format": "json"},
                            headers={"Accept": "application/json"}, timeout=8)
            if r.status_code == 200:
                res = [{"url": x.get("url", ""), "title": x.get("title", ""), "snippet": x.get("content", "")}
                       for x in r.json().get("results", [])]
                if res:
                    return res
        except Exception:  # noqa: BLE001
            continue
    return []


ENGINES = [("tavily", _tavily), ("bing", _bing), ("duckduckgo", _ddg_html),
           ("duckduckgo-lite", _ddg_lite), ("searxng", _searxng)]


@tool("web_search",
      "Search the web for current information. Returns titles, URLs and snippets. "
      "Use fetch_page afterwards to read a promising result in full.",
      {"type": "object", "properties": {
          "query": {"type": "string", "description": "search query"},
          "max_results": {"type": "integer", "description": "1-10, default 6"}},
       "required": ["query"]})
async def web_search(args: dict) -> str:
    q = str(args.get("query") or "").strip()
    if not q:
        return "[error] empty query"
    n = max(1, min(int(args.get("max_results") or 6), 10))
    tried = []
    async with httpx.AsyncClient(timeout=12, follow_redirects=True,
                                 headers={"User-Agent": UA, "Accept-Language": "en;q=0.9,zh-CN;q=0.8"}) as c:
        for name, fn in ENGINES:
            try:
                res = await fn(c, q, n)
            except Exception as e:  # noqa: BLE001
                tried.append(f"{name}:{type(e).__name__}")
                continue
            seen, uniq = set(), []
            for r in res:
                if r["url"] and r["url"] not in seen:
                    seen.add(r["url"])
                    uniq.append(r)
            if uniq:
                lines = [f"Search '{q}' (engine: {name}{'; failed before: ' + ', '.join(tried) if tried else ''})"]
                for i, r in enumerate(uniq[:n], 1):
                    lines.append(f"{i}. {r['title']}\n   {r['url']}\n   {r['snippet'][:280]}")
                return "\n".join(lines)
            tried.append(f"{name}:0")
    return f"[no results] every engine came back empty: {', '.join(tried)}"


# ===================================================================== fetch_page

def _public_host(host: str) -> bool:
    """Public addresses only: the squad runs on your machine and must not read local or
    intranet services on a model's behalf (SSRF)."""
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified):
            return False
    return True


def _html_to_text(h: str) -> tuple[str, str]:
    title = re.search(r"<title[^>]*>([\s\S]*?)</title>", h, re.I)
    h = re.sub(r"<(script|style|noscript|svg|nav|footer|header)[\s\S]*?</\1>", " ", h, flags=re.I)
    h = re.sub(r"<br\s*/?>|</p>|</div>|</li>|</h[1-6]>|</tr>", "\n", h, flags=re.I)
    text = htmllib.unescape(re.sub(r"<[^>]+>", " ", h))
    text = "\n".join(re.sub(r"[ \t\r\f\v]+", " ", ln).strip() for ln in text.splitlines())
    return (_strip(title.group(1)) if title else ""), re.sub(r"\n{3,}", "\n\n", text).strip()


@tool("fetch_page", "Fetch a public web page and return its readable text.",
      {"type": "object", "properties": {
          "url": {"type": "string"},
          "max_chars": {"type": "integer", "description": "default 5000, max 6000"}},
       "required": ["url"]})
async def fetch_page(args: dict) -> str:
    url = str(args.get("url") or "").strip()
    limit = max(500, min(int(args.get("max_chars") or 5000), MAX_RESULT_CHARS))
    async with httpx.AsyncClient(timeout=15, follow_redirects=False, headers={"User-Agent": UA}) as c:
        for _ in range(4):                       # follow redirects by hand, checking every hop
            p = urllib.parse.urlparse(url)
            if p.scheme not in ("http", "https") or not p.hostname:
                return f"[error] only public http/https URLs: {url}"
            if not await asyncio.to_thread(_public_host, p.hostname):
                return f"[refused] {p.hostname} is not a public address"
            r = await c.get(url)
            if r.is_redirect and r.headers.get("location"):
                url = urllib.parse.urljoin(url, r.headers["location"])
                continue
            break
        else:
            return "[error] too many redirects"
        if r.status_code != 200:
            return f"[error] HTTP {r.status_code}: {url}"
        ctype = r.headers.get("content-type", "")
        body = r.text[:2_000_000]
        if "html" in ctype:
            title, text = _html_to_text(body)
        elif "json" in ctype or "text" in ctype:
            title, text = "", body
        else:
            return f"[unsupported] content type {ctype}"
    head = f"{title}\n{url}\n\n" if title else f"{url}\n\n"
    return head + text[:limit]


# ===================================================================== calculator

_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow,
        ast.USub: operator.neg, ast.UAdd: operator.pos}
_FUNCS = {"sqrt": math.sqrt, "log": math.log, "log10": math.log10, "exp": math.exp, "abs": abs,
          "round": round, "min": min, "max": max, "pow": pow, "floor": math.floor, "ceil": math.ceil}


def _eval(node):
    if isinstance(node, ast.Expression):
        return _eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        left, right = _eval(node.left), _eval(node.right)
        if isinstance(node.op, ast.Pow) and (abs(right) > 1000 or abs(left) > 1e12):
            raise ValueError("exponent or base too large")
        return _OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval(node.operand))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS:
        return _FUNCS[node.func.id](*[_eval(a) for a in node.args])
    if isinstance(node, ast.Name) and node.id in ("pi", "e"):
        return getattr(math, node.id)
    raise ValueError("only numbers, + - * / // % **, parentheses and sqrt/log/exp/round/... are supported")


@tool("calculator",
      "Evaluate an arithmetic expression exactly, e.g. '(1.0125**24 - 1) * 100'. Supports + - * / // % **, "
      "parentheses, sqrt, log, log10, exp, round, abs, min, max, floor, ceil, pi, e.",
      {"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]},
      verified=True)
async def calculator(args: dict) -> str:
    expr = str(args.get("expression") or "").replace("^", "**").replace("×", "*").replace("÷", "/")
    if len(expr) > 300:
        return "[error] expression too long"
    try:
        val = _eval(ast.parse(expr, mode="eval"))
    except Exception as e:  # noqa: BLE001
        return f"[error] cannot evaluate {expr!r}: {e}"
    return f"{expr} = {val}"


# ===================================================================== now

@tool("now", "Current date and time (UTC and the machine's local time zone). Models don't know today's date.",
      {"type": "object", "properties": {}}, verified=True)
async def now(args: dict) -> str:
    t = dt.datetime.now(dt.timezone.utc)
    local = t.astimezone()
    return (f"UTC {t:%Y-%m-%d %H:%M} ({t:%A}); local {local:%Y-%m-%d %H:%M} "
            f"{local.tzname() or ''} ({local:%A})")
