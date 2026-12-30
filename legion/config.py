"""Load legion.yaml + .env into plain dataclasses.

legion.yaml is the single source of truth for roles: the strategist's role catalog,
each worker's system prompt and tools, and (later) the avatars and colours in the web
view are all read from here. Change a role in one place.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

# Provider presets. Every provider here speaks the OpenAI chat-completions protocol.
# max_concurrency: how many requests the free tier really runs in parallel (measured);
# None means "not a known bottleneck".
PRESETS: dict[str, dict[str, Any]] = {
    "openrouter": {"base_url": "https://openrouter.ai/api/v1", "api_key_env": "OPENROUTER_API_KEY"},
    "groq": {"base_url": "https://api.groq.com/openai/v1", "api_key_env": "GROQ_API_KEY"},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
               "api_key_env": "GEMINI_API_KEY"},
    # ModelScope's free inference runs one request at a time per account; a second
    # parallel request always hits the concurrency wall.
    "modelscope": {"base_url": "https://api-inference.modelscope.cn/v1",
                   "api_key_env": "MODELSCOPE_API_TOKEN", "max_concurrency": 1},
    "siliconflow": {"base_url": "https://api.siliconflow.cn/v1", "api_key_env": "SILICONFLOW_API_KEY"},
    # Zhipu: 4 parallel requests are fine, 8 trigger a transient 429 (code 1302).
    "zhipu": {"base_url": "https://open.bigmodel.cn/api/paas/v4", "api_key_env": "ZHIPU_API_KEY",
              "max_concurrency": 4},
    "cerebras": {"base_url": "https://api.cerebras.ai/v1", "api_key_env": "CEREBRAS_API_KEY"},
    "deepseek": {"base_url": "https://api.deepseek.com/v1", "api_key_env": "DEEPSEEK_API_KEY"},
    "openai": {"base_url": "https://api.openai.com/v1", "api_key_env": "OPENAI_API_KEY"},
    "ollama": {"base_url": "http://127.0.0.1:11434/v1", "api_key_env": None, "max_concurrency": 1},
    "custom": {},
}

DEFAULT_BUDGET = {"max_calls": 30, "max_tool_runs": 12, "worker_timeout_s": 120,
                  "max_subtasks": 6, "min_max_tokens": 1000}
DEFAULT_QUESTIONS = {"enabled": True, "max": 2, "timeout_s": 60, "on_timeout": "decide"}


class ConfigError(ValueError):
    pass


# Dossier axes. A member may carry priors; the web view measures the rest.
STAT_KEYS = ("speed", "reliability", "research", "reasoning", "writing", "thrift")


@dataclass
class Provider:
    name: str
    base_url: str
    api_key: str = ""
    api_key_env: str | None = None
    max_concurrency: int | None = None
    headers: dict[str, str] = field(default_factory=dict)
    daily_requests: int | None = None

    @property
    def available(self) -> bool:
        """A provider is usable when it needs no key, or its key is set."""
        return bool(self.base_url) and (not self.api_key_env or bool(self.api_key))


@dataclass
class Member:
    """One model that can fill a role. key = "provider:model-id"."""
    provider: str
    model: str
    family_override: str | None = None
    max_output: int | None = None
    stats: dict[str, int] | None = None

    @property
    def key(self) -> str:
        return f"{self.provider}:{self.model}"


@dataclass
class Role:
    id: str
    name: str
    duty: str = ""
    tools: list[str] = field(default_factory=list)
    must_use_tools: bool = False
    avatar: str = ""
    color: str = ""
    members: list[Member] = field(default_factory=list)


@dataclass
class Config:
    providers: dict[str, Provider]
    strategist: Role
    auditor: Role
    roles: dict[str, Role]
    budget: dict[str, Any]
    questions: dict[str, Any]
    server: dict[str, Any]
    data_dir: Path
    plugins: list[str]
    source: Path | None = None

    def provider_of(self, m: Member) -> Provider | None:
        return self.providers.get(m.provider)


# ---------------------------------------------------------------- .env

def load_env(path: str | Path = ".env") -> dict[str, str]:
    """Tiny .env reader (KEY=value, # comments, optional quotes). No extra dependency."""
    out: dict[str, str] = {}
    p = Path(path)
    if not p.is_file():
        return out
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip().removeprefix("export ").strip(), v.strip()
        if v[:1] in ("'", '"') and v[-1:] == v[:1] and len(v) >= 2:
            v = v[1:-1]
        else:
            v = "" if v.startswith("#") else re.split(r"\s+#", v, maxsplit=1)[0].strip()
        out[k] = v
    return out


def env_value(name: str | None, env: dict[str, str]) -> str:
    if not name:
        return ""
    return os.environ.get(name) or env.get(name, "")


# ---------------------------------------------------------------- yaml

def _parse_stats(raw: Any, where: str) -> dict[str, int] | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ConfigError(f"{where}: stats must be a mapping")
    out: dict[str, int] = {}
    for k, v in raw.items():
        if k not in STAT_KEYS:
            raise ConfigError(f"{where}: unknown stats key {k!r}")
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= float(v) <= 100:
            raise ConfigError(f"{where}: stats.{k} must be a number from 0 to 100")
        out[str(k)] = int(round(float(v)))
    return out or None


def _parse_member(raw: Any, where: str) -> Member:
    stats = None
    if isinstance(raw, str):
        spec, fam, max_out = raw, None, None
    elif isinstance(raw, dict) and isinstance(raw.get("model"), str):
        spec, fam, max_out = raw["model"], raw.get("family"), raw.get("max_output")
        stats = _parse_stats(raw.get("stats"), where)
    else:
        raise ConfigError(f"{where}: a member must be 'provider:model' or {{model: 'provider:model'}}")
    if ":" not in spec:
        raise ConfigError(f"{where}: member {spec!r} must look like 'provider:model-id'")
    # Split on the FIRST colon only: OpenRouter ids end with ":free".
    provider, model = spec.split(":", 1)
    return Member(provider.strip(), model.strip(), fam, int(max_out) if max_out else None, stats)


def _parse_role(rid: str, raw: dict, default_name: str) -> Role:
    if not isinstance(raw, dict):
        raise ConfigError(f"role {rid!r} must be a mapping")
    members = [_parse_member(m, f"role {rid}") for m in raw.get("members") or []]
    return Role(id=rid, name=str(raw.get("name") or default_name), duty=str(raw.get("duty") or ""),
                tools=[str(t) for t in raw.get("tools") or []],
                must_use_tools=bool(raw.get("must_use_tools", False)),
                avatar=str(raw.get("avatar") or rid), color=str(raw.get("color") or ""),
                members=members)


def _expand(value: Any, env: dict[str, str]) -> Any:
    """${VAR} expansion inside strings (e.g. a Cloudflare account id in base_url)."""
    if isinstance(value, str):
        return re.sub(r"\$\{([A-Z0-9_]+)\}", lambda m: env_value(m.group(1), env), value)
    return value


def load_config(path: str | Path | None = None, env_path: str | Path | None = None,
                data: dict | None = None, env: dict[str, str] | None = None) -> Config:
    """Load from a file path, or from an already-parsed dict (tests)."""
    src: Path | None = None
    if data is None:
        candidates = [Path(path)] if path else [Path("legion.yaml"), Path("legion.example.yaml")]
        src = next((c for c in candidates if c.is_file()), None)
        if src is None:
            raise ConfigError("there is no legion.yaml in this folder. Run `legion init` here, or cd to the folder where you ran it.")
        data = yaml.safe_load(src.read_text(encoding="utf-8")) or {}
    if env is None:
        env = load_env(env_path or (src.parent / ".env" if src else ".env"))

    providers: dict[str, Provider] = {}
    for name, raw in (data.get("providers") or {}).items():
        raw = raw or {}
        preset = PRESETS.get(str(raw.get("preset") or name))
        if preset is None:
            raise ConfigError(f"provider {name!r}: unknown preset {raw.get('preset')!r}; "
                              f"use one of {', '.join(PRESETS)} or preset: custom with base_url")
        merged = {**preset, **{k: v for k, v in raw.items() if k != "preset"}}
        key_env = merged.get("api_key_env")
        limit = merged.get("daily_requests", None)
        if limit is None or limit == "":
            daily = None
        else:
            try:
                daily = int(limit)
            except (TypeError, ValueError):
                raise ConfigError(f"provider {name!r}: daily_requests must be an integer") from None
            if daily < 1:
                raise ConfigError(f"provider {name!r}: daily_requests must be at least 1")
        providers[name] = Provider(
            name=name, base_url=str(_expand(merged.get("base_url") or "", env)).rstrip("/"),
            api_key=env_value(key_env, env), api_key_env=key_env,
            max_concurrency=merged.get("max_concurrency"),
            headers={str(k): str(_expand(v, env)) for k, v in (merged.get("headers") or {}).items()},
            daily_requests=daily)

    roles = {rid: _parse_role(rid, raw, rid) for rid, raw in (data.get("roles") or {}).items()}
    if not roles:
        raise ConfigError("config needs at least one worker role under 'roles'")
    for reserved in ("strategist", "auditor"):
        if reserved in roles:
            raise ConfigError(f"'{reserved}' is a built-in role; configure it at the top level, not under roles")

    strategist = _parse_role("strategist", data.get("strategist") or {}, "Strategist")
    auditor = _parse_role("auditor", data.get("auditor") or {}, "Auditor")
    if not strategist.members:
        raise ConfigError("strategist.members is empty: the squad needs someone to plan and integrate")

    all_members = strategist.members + auditor.members + [m for r in roles.values() for m in r.members]
    for m in all_members:
        if m.provider not in providers:
            raise ConfigError(f"member {m.key!r} uses provider {m.provider!r}, which is not under 'providers'")

    base = src.parent if src else Path(".")
    data_dir = Path(data.get("data_dir") or "data")
    return Config(
        providers=providers, strategist=strategist, auditor=auditor, roles=roles,
        budget={**DEFAULT_BUDGET, **(data.get("budget") or {})},
        questions={**DEFAULT_QUESTIONS, **(data.get("questions") or {})},
        server={"host": "127.0.0.1", "port": 8788, **(data.get("server") or {})},
        data_dir=data_dir if data_dir.is_absolute() else base / data_dir,
        plugins=[str(p) for p in data.get("plugins") or []], source=src)
