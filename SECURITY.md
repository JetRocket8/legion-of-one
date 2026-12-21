# Security

## Reporting a vulnerability

Please report security problems privately through this repository's **Security** tab
(**Report a vulnerability**). Do not open a public issue for them.

Include what you found, how to reproduce it and what an attacker could do with it. You will get an
acknowledgement within a week. Fixes are released as soon as they are ready, and reporters are
credited unless they ask not to be.

## Scope and defaults

- `legion serve` and `legion mcp` listen on `127.0.0.1` unless you change `server.host`. Anyone who
  can reach the port can start missions on your keys, so set `LEGION_TOKEN` before exposing it.
- API keys are read from `.env` and sent only to the providers you configure.
- Mission logs in `data/missions/` contain task text and model output. Treat them like the tasks
  you send.
- Model output is untrusted text. The web view renders results with a small, escaping Markdown
  subset and opens links with `rel="noopener noreferrer"`.

## Supported versions

Security fixes go into the latest release.
