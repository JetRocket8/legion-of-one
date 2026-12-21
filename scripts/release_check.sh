#!/usr/bin/env bash
# Run before every push / release. Fails loudly on anything that must not be published.
#
# Personal identifiers (your username, company, email domain...) are read from
# .release-denylist (one case-insensitive pattern per line). That file is gitignored on
# purpose: listing them in a public script would publish them.
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
say() { printf '%s\n' "$*"; }
bad() { say "  ✗ $*"; fail=1; }

# Files that would be published: tracked + new files not ignored.
files=$(git ls-files --cached --others --exclude-standard)

say "1. forbidden files"
for f in $files; do
  case "$f" in
    .env|.env.*|legion.yaml|data/*|*.db|*.sqlite|models.lock*|*.pem|*.key)
      [ "$f" = ".env.example" ] || bad "would publish $f";;
  esac
done

say "2. secrets"
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks detect --no-banner --redact -v >/dev/null 2>&1 || bad "gitleaks found something (run: gitleaks detect -v)"
else
  say "  (gitleaks not installed — using the built-in pattern scan; install gitleaks before a public release)"
fi
pat='(sk-[A-Za-z0-9_-]{20,}|sk-or-v1-[a-f0-9]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|nvapi-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|ms-[0-9a-f]{8}-[0-9a-f]{4}|tvly-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|Bearer [A-Za-z0-9._-]{30,})'
for f in $files; do
  [ -f "$f" ] || continue
  # Report file and line numbers only — never echo the match, it may be a real key.
  if grep -IEq "$pat" "$f" 2>/dev/null; then bad "possible key in $f (line $(grep -IEn "$pat" "$f" | cut -d: -f1 | paste -sd, -))"; fi
done
# Committed history too (once there is history).
if git rev-parse HEAD >/dev/null 2>&1 && git log -p --all | grep -IEq "$pat"; then
  bad "possible key somewhere in git history"
fi

say "3. personal identifiers (.release-denylist)"
if [ -f .release-denylist ]; then
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    case "$p" in \#*) continue;; esac
    for f in $files; do
      [ "$f" = ".release-denylist" ] && continue
      [ -f "$f" ] || continue
      if grep -Iiqn -- "$p" "$f" 2>/dev/null; then bad "'$p' appears in $f"; fi
    done
  done < .release-denylist
else
  say "  (no .release-denylist — create one with your username, company and email domain)"
fi

say "4. web view scripts"
if command -v node >/dev/null 2>&1; then
  for f in legion/web/*.js; do
    tmp=$(mktemp "${TMPDIR:-/tmp}/legion-js.XXXXXX")
    cp "$f" "$tmp.mjs"
    node --check "$tmp.mjs" || bad "syntax error in $f"
    rm -f "$tmp" "$tmp.mjs"
  done
else
  say "  (node not installed — skipped the JavaScript syntax check)"
fi
# every local file the web view links to must ship with it
"${PYTHON:-python3}" - <<'PY' || bad "the web view links to a missing file"
import pathlib, re, sys
web = pathlib.Path("legion/web")
missing = []
for f in [web / "index.html", *web.glob("*.js"), *web.glob("*.css")]:
    text = f.read_text(encoding="utf-8")
    refs = re.findall(r'(?:src|href)="([^"#:]+)"', text) + re.findall(r'from "(\./[^"]+)"', text) \
        + re.findall(r'url\("([^"#:)]+)"\)', text) + re.findall(r'"(demo/[\w.-]+\.jsonl)"', text)
    for r in (x for x in refs if "${" not in x):
        if not (web / r.split("?")[0]).exists():
            missing.append(f"{f.name} -> {r}")
for m in missing:
    print("  missing:", m)
sys.exit(1 if missing else 0)
PY
for f in legion/web/demo/*.jsonl; do
  "${PYTHON:-python3}" -c "import json,sys; [json.loads(l) for l in open(sys.argv[1]) if l.strip()]" "$f" 2>/dev/null || bad "demo log $f is not valid JSON lines"
done

say "5. tests"
py=.venv/bin/python; [ -x "$py" ] || py=python3
if ! "$py" -W ignore -m unittest discover -s tests -t tests >/tmp/legion-release-tests.log 2>&1; then
  bad "tests failed (see /tmp/legion-release-tests.log)"
fi

if [ "$fail" = 0 ]; then say "release check: clean"; else say "release check: FAILED"; fi
exit "$fail"
