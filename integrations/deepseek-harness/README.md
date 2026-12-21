# dsh-legion

A DeepSeek Harness plugin. When a program that reports to Legion (a model gateway, a coding
agent's hooks) starts a run, the live sand table opens in the right sidebar. A page already open
switches to the newest run. You can also open it yourself: **+** in the sidebar, then **Legion**.

Needs [dsh-better-sidebar](https://www.npmjs.com/package/dsh-better-sidebar) 0.26 or newer, and a
Legion server at http://127.0.0.1:8788 (`legion serve`).

## Install

From the profile folder (for example `~/.dsh/profiles/desktop`):

```bash
pnpm add "dsh-legion@link:/absolute/path/legion-of-one/integrations/deepseek-harness"
```

Then add `"dsh-legion"` to `dsh.profile.bundles` in that folder's `package.json` and restart the app.

Two commands keep it working across app updates: `legion service install` keeps the Legion server
running, and also watches each profile that has the plugin, putting the entry back (with a backup
of `package.json`) if an update drops it. `legion doctor` checks all of this by hand.

## How it works

1. The gateway posts each step as a Legion event to `POST /v1/ingest` (see `legion/external.py`).
2. Legion gives the run a mission id and lists it on `GET /v1/feed`.
3. This plugin listens to the feed and opens `http://127.0.0.1:8788/?embed=1&follow=all` in the
   sidebar. That page shows the newest mission and switches to each new one by itself. To follow
   one source only, run `localStorage.setItem("dsh-legion:follow", "<source>")` once in the app's
   developer console.

The feed carries mission ids only, and only pages served from this machine may read it.

To use another address, run this once in the app's developer console:
`localStorage.setItem("dsh-legion:url", "http://127.0.0.1:8789")`.
