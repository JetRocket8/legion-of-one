"""Example plugin: a currency-rate tool. Enable it in legion.yaml:

    plugins:
      - examples/tools/fx_rate.py

then add `fx_rate` to a role's tools. A plugin is any Python file that registers
tools with @tool; `verified=True` marks output from an authoritative source, which the
strategist and auditor then treat as checked data.
"""
import httpx

from legion.tools import tool


@tool("fx_rate", "Latest reference exchange rate between two currencies (ECB data via frankfurter.app).",
      {"type": "object", "properties": {
          "base": {"type": "string", "description": "ISO code, e.g. USD"},
          "quote": {"type": "string", "description": "ISO code, e.g. CNY"}},
       "required": ["base", "quote"]},
      verified=True)
async def fx_rate(args: dict) -> str:
    base, quote = str(args.get("base", "")).upper(), str(args.get("quote", "")).upper()
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get("https://api.frankfurter.app/latest", params={"from": base, "to": quote})
    if r.status_code != 200:
        return f"[error] HTTP {r.status_code} for {base}->{quote}"
    d = r.json()
    rate = (d.get("rates") or {}).get(quote)
    if rate is None:
        return f"[error] no rate for {base}->{quote}"
    return f"1 {base} = {rate} {quote} (ECB reference rate, {d.get('date')}, https://www.frankfurter.app)"
