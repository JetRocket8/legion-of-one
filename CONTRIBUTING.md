# Contributing

Thanks for helping. Bug reports, new role squads, tools and fixes are all welcome.

## Set up

```bash
python3 -m venv .venv && .venv/bin/pip install -e .
.venv/bin/python -m unittest discover -s tests -t tests
```

The tests use fake providers and fake tools, so they need no keys and no network. Please keep it
that way: a test that calls a real model or the real web will be flaky for everyone else.

## Before you open a pull request

- Run `bash scripts/release_check.sh`. It runs the tests, checks the web scripts with Node, validates
  the demo logs and looks for keys or files that must never be published.
- Keep changes focused. One pull request, one idea.
- Changes to the web view follow [DESIGN.md](DESIGN.md). Every motion on the board must come from a
  mission event; new colours go into the token blocks, not into components.
- New events go into `legion/events.py` (`EVENT_TYPES`), the text renderer in `legion/render.py`,
  and, if they should show on the board, `legion/web/choreo.js` and `legion/web/app.js`.
- New tools: see `examples/tools/`. Tools must not run code, touch local files or send messages on
  anyone's behalf; there is no sandbox at that layer.

## Never commit

`.env`, `legion.yaml`, anything under `data/`, API keys or tokens, or personal details. The release
check fails if it finds them.

## Licence

By contributing you agree that your work is released under the MIT licence of this project. Only
contribute code, art and text you wrote yourself or that is under a compatible licence, and list
third-party material in `THIRD_PARTY_NOTICES.md`.
