"""`legion service` and `legion doctor`.

`legion service install` keeps `legion serve` running in the background: it starts at login and
comes back if it stops. macOS uses a launchd agent, Linux a systemd user unit. A DeepSeek Harness
profile that already has the dsh-legion plugin also gets a small guard: when the app rewrites that
profile (an update, a plugin market install), the guard runs `legion doctor --fix` for it.

`legion doctor` checks the config, the server, the service and the Harness plugin, and with
`--fix` puts a missing plugin entry back (the profile's package.json is backed up first).
"""
from __future__ import annotations

import json
import os
import plistlib
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path

LABEL = "io.github.legion-of-one"
GUARD = LABEL + ".dsh-guard"
PLUGIN = "dsh-legion"
PLUGIN_STORE = ".pnpm"      # pnpm keeps downloaded packages here and links to them
# The plugin is not on npm, so a bare version could fetch a stranger's package of the same name.
PLUGIN_SOURCE = "github:JetRocket8/legion-of-one#path:/integrations/deepseek-harness"
PLUGIN_DIR = Path(__file__).resolve().parent.parent / "integrations" / "deepseek-harness"
DSH_PROFILES = Path.home() / ".dsh" / "profiles"


# ------------------------------------------------------------------ DeepSeek Harness plugin

def dsh_profiles() -> list[Path]:
    """Harness profile folders on this machine (each has a package.json)."""
    if not DSH_PROFILES.is_dir():
        return []
    return sorted(p for p in DSH_PROFILES.iterdir() if (p / "package.json").is_file())


def dsh_status(profile: Path) -> dict:
    """What a profile has of the plugin: the dependency, the bundle entry, the installed folder."""
    try:
        pkg = json.loads((profile / "package.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"readable": False, "dep": False, "bundle": False, "installed": False}
    bundles = ((pkg.get("dsh") or {}).get("profile") or {}).get("bundles") or []
    link = profile / "node_modules" / PLUGIN
    return {"readable": True, "dep": PLUGIN in (pkg.get("dependencies") or {}), "bundle": PLUGIN in bundles,
            "installed": (link / "package.json").is_file()}


def dsh_wants(profile: Path) -> bool:
    """A profile counts as one the user set the plugin up in when any piece of it is there."""
    s = dsh_status(profile)
    return s["dep"] or s["bundle"] or s["installed"]


def dsh_fix(profile: Path, plugin_dir: Path = PLUGIN_DIR) -> list[str]:
    """Put back what is missing. Returns what was changed (empty when nothing was).

    The plugin comes from GitHub or from this source checkout. A downloaded copy is put back with its
    GitHub address; the checkout is linked only where there is one. With neither, there is nothing to
    put back (the plugin was removed on purpose), and a link to a missing folder would break the profile.
    """
    s = dsh_status(profile)
    if not s["readable"]:
        return []
    checkout = (plugin_dir / "package.json").is_file()
    folder = profile / "node_modules" / PLUGIN
    spec = f"link:{plugin_dir}" if checkout else ""
    if s["installed"] and (not folder.is_symlink() or PLUGIN_STORE in folder.resolve().parts):
        spec = PLUGIN_SOURCE
    if not s["dep"] and not spec:
        return []
    done: list[str] = []
    if not (s["dep"] and s["bundle"]):
        path = profile / "package.json"
        raw = path.read_text(encoding="utf-8")
        pkg = json.loads(raw)
        (profile / f"package.json.bak-legion-{time.strftime('%Y%m%d-%H%M%S')}").write_text(raw, encoding="utf-8")
        if not s["dep"]:
            deps = pkg.setdefault("dependencies", {})
            deps[PLUGIN] = spec
            pkg["dependencies"] = dict(sorted(deps.items()))
            done.append("dependency")
        if not s["bundle"]:
            bundles = pkg.setdefault("dsh", {}).setdefault("profile", {}).setdefault("bundles", [])
            at = bundles.index("dsh-better-sidebar") if "dsh-better-sidebar" in bundles else len(bundles)
            bundles.insert(at, PLUGIN)
            done.append("bundle")
        path.write_text(json.dumps(pkg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    linked = str((json.loads((profile / "package.json").read_text(encoding="utf-8")).get("dependencies") or {})
                 .get(PLUGIN, "")).startswith("link:")
    if not s["installed"] and checkout and linked:
        link = folder
        link.parent.mkdir(parents=True, exist_ok=True)
        if link.is_symlink() or link.exists():
            link.unlink()
        link.symlink_to(os.path.relpath(plugin_dir, link.parent))
        done.append("link")
    return done


# ------------------------------------------------------------------ the background service

def _serve_args(config: Path, port: int | None) -> list[str]:
    return [sys.executable, "-m", "legion.cli", "-c", str(config), "serve"] + (["--port", str(port)] if port else [])


def launchd_plist(config: Path, port: int | None) -> dict:
    logs = config.parent / "data" / "logs"
    return {"Label": LABEL, "ProgramArguments": _serve_args(config, port), "WorkingDirectory": str(config.parent),
            "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10,
            "StandardOutPath": str(logs / "legion.log"), "StandardErrorPath": str(logs / "legion.log")}


def guard_plist(profiles: list[Path], config: Path) -> dict:
    args = [sys.executable, "-m", "legion.cli", "-c", str(config), "doctor", "--fix", "--quiet"]
    for p in profiles:
        args += ["--dsh-profile", str(p)]
    return {"Label": GUARD, "ProgramArguments": args, "WorkingDirectory": str(config.parent), "RunAtLoad": True,
            "WatchPaths": [str(p / "package.json") for p in profiles],
            "ThrottleInterval": 20}


def systemd_unit(config: Path, port: int | None) -> str:
    cmd = " ".join(f'"{a}"' if " " in a else a for a in _serve_args(config, port))
    return ("[Unit]\nDescription=Legion of One\n\n[Service]\n"
            f"WorkingDirectory={config.parent}\nExecStart={cmd}\nRestart=always\nRestartSec=5\n\n"
            "[Install]\nWantedBy=default.target\n")


def _agents() -> Path:
    return Path.home() / "Library" / "LaunchAgents"


def _launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["launchctl", *args], capture_output=True, text=True)


def _load(label: str, data: dict) -> None:
    path = _agents() / f"{label}.plist"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as f:
        plistlib.dump(data, f)
    domain = f"gui/{os.getuid()}"
    _launchctl("bootout", f"{domain}/{label}")
    r = _launchctl("bootstrap", domain, str(path))
    if r.returncode != 0:
        raise RuntimeError(f"launchctl bootstrap {label}: {r.stderr.strip() or r.returncode}")


def install(config: Path, port: int | None, guard: bool = True) -> list[str]:
    config = config.resolve()
    if not config.is_file():
        raise RuntimeError(f"no config at {config}")
    (config.parent / "data" / "logs").mkdir(parents=True, exist_ok=True)
    out = []
    system = platform.system()
    if system == "Darwin":
        _load(LABEL, launchd_plist(config, port))
        out.append(f"launchd agent {LABEL}: starts at login, restarts if it stops")
        wanted = [p for p in dsh_profiles() if dsh_wants(p)] if guard else []
        if wanted:
            _load(GUARD, guard_plist(wanted, config))
            out.append("Harness guard: re-adds the plugin if an update drops it (" + ", ".join(p.name for p in wanted) + ")")
    elif system == "Linux" and shutil.which("systemctl"):
        unit = Path.home() / ".config" / "systemd" / "user" / "legion.service"
        unit.parent.mkdir(parents=True, exist_ok=True)
        unit.write_text(systemd_unit(config, port), encoding="utf-8")
        for cmd in (["daemon-reload"], ["enable", "--now", "legion.service"]):
            r = subprocess.run(["systemctl", "--user", *cmd], capture_output=True, text=True)
            if r.returncode != 0:
                raise RuntimeError(f"systemctl --user {' '.join(cmd)}: {r.stderr.strip()}")
        out.append("systemd user unit legion.service: starts at login, restarts if it stops")
    else:
        raise RuntimeError(f"no service manager support on {system}; run `legion serve` from your startup items")
    return out


def uninstall() -> list[str]:
    out = []
    if platform.system() == "Darwin":
        for label in (GUARD, LABEL):
            path = _agents() / f"{label}.plist"
            _launchctl("bootout", f"gui/{os.getuid()}/{label}")
            if path.exists():
                path.unlink()
                out.append(f"removed {label}")
    elif platform.system() == "Linux" and shutil.which("systemctl"):
        subprocess.run(["systemctl", "--user", "disable", "--now", "legion.service"], capture_output=True)
        unit = Path.home() / ".config" / "systemd" / "user" / "legion.service"
        if unit.exists():
            unit.unlink()
            out.append("removed legion.service")
    return out or ["no service was installed"]


def service_state() -> str:
    """'running', 'installed' (but not running), or 'absent'."""
    if platform.system() == "Darwin":
        if not (_agents() / f"{LABEL}.plist").exists():
            return "absent"
        r = _launchctl("print", f"gui/{os.getuid()}/{LABEL}")
        return "running" if r.returncode == 0 and "state = running" in r.stdout else "installed"
    if platform.system() == "Linux" and shutil.which("systemctl"):
        r = subprocess.run(["systemctl", "--user", "is-active", "legion.service"], capture_output=True, text=True)
        if r.stdout.strip() == "active":
            return "running"
        return "installed" if (Path.home() / ".config" / "systemd" / "user" / "legion.service").exists() else "absent"
    return "absent"


# ------------------------------------------------------------------ doctor

def doctor(config: str | None, fix: bool, quiet: bool, profiles: list[str] | None = None) -> int:
    import httpx

    from .config import ConfigError, load_config

    rows: list[tuple[bool | None, str, str]] = []      # None: worth knowing, not a fault
    host, port = "127.0.0.1", 8788
    if not (quiet and profiles):            # the Harness guard only looks at the plugin
        try:
            cfg = load_config(config)
            ready = sum(1 for p in cfg.providers.values() if p.available)
            host, port = cfg.server.get("host", host), int(cfg.server.get("port", port))
            rows.append((ready > 0, "config", f"{cfg.source}, {ready} provider(s) with a key"))
        except ConfigError as e:
            rows.append((False, "config", str(e)))
        url = f"http://{host}:{port}"
        try:
            ok = httpx.get(url + "/health", timeout=2).status_code == 200
            rows.append((ok, "server", f"{url} answers" if ok else f"{url} answers, but not as Legion"))
        except httpx.HTTPError:
            rows.append((False, "server", f"nothing at {url}; start it with `legion serve` or `legion service install`"))
        state = service_state()
        rows.append(({"running": True, "installed": False}.get(state), "service", {"running": "installed and running",
                                                     "installed": "installed, not running (see data/logs/legion.log)",
                                                     "absent": "not installed (optional); `legion service install` keeps the server running"}[state]))
    targets = [Path(p) for p in profiles] if profiles else [p for p in dsh_profiles() if dsh_wants(p)]
    changed = []
    for prof in targets:
        s = dsh_status(prof)
        whole = s["dep"] and s["bundle"] and s["installed"]
        if not whole and fix:
            done = dsh_fix(prof)
            if done:
                changed.append(prof.name)
            s = dsh_status(prof)
            whole = s["dep"] and s["bundle"] and s["installed"]
            rows.append((whole, f"harness:{prof.name}", ("repaired (" + ", ".join(done) + "); restart DeepSeek Harness")
                         if done else "plugin incomplete and could not be repaired"))
        else:
            missing = [k for k in ("dep", "bundle", "installed") if not s[k]]
            rows.append((whole, f"harness:{prof.name}", "plugin in place" if whole
                         else "plugin missing " + ", ".join(missing) + "; run `legion doctor --fix`"))
    if changed and quiet and platform.system() == "Darwin":
        msg = "Legion put its plugin back after an update. Restart DeepSeek Harness to see it."
        subprocess.run(["osascript", "-e", f'display notification "{msg}" with title "Legion of One"'], capture_output=True)
    for ok, name, note in rows:
        if not quiet or ok is False or "repaired" in note:
            print(f"{'note' if ok is None else 'ok  ' if ok else 'FAIL'}  {name:<18} {note}")
    return 0 if all(ok is not False for ok, _, _ in rows) else 1
