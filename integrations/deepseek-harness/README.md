# dsh-legion

![The Legion sand table](https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/hero.jpg)

A DeepSeek Harness plugin. When a program that reports to Legion (a model gateway, a coding
agent's hooks) starts a run, the live sand table opens in the right sidebar. A page already open
switches to the newest run. You can also open it yourself: **+** in the sidebar, then **Legion**.

在 DeepSeek Harness 右侧栏实时显示 agent 的工作过程：任务一开始，3D 沙盘自动弹出。

## Install

**1. The plugin.** It draws its page through
[dsh-better-sidebar](https://www.npmjs.com/package/dsh-better-sidebar) (0.26 or newer), which Harness
does not install for you. Without it, nothing appears. Add both:

```bash
dsh plugin --profile web add dsh-better-sidebar "github:JetRocket8/legion-of-one#path:/integrations/deepseek-harness"
```

Use the name of your own profile in place of `web`; the desktop app's is `desktop`. Then restart
Harness. The plugin installs from this repository, so your computer needs git. It is not on npm: keep
the full address.

**2. The Legion server** (Python 3.10 or newer), which the plugin reads from at
http://127.0.0.1:8788:

```bash
pipx install legion-of-one
legion init my-legion && cd my-legion
legion serve
```

Watching other agents needs no API key. To send work to Legion's own squad, put a key in `.env`.

**3. Something to watch.** Connect a program that reports to Legion:
[Claude Code](https://github.com/JetRocket8/legion-of-one/tree/main/integrations/claude-code),
[Codex CLI](https://github.com/JetRocket8/legion-of-one/tree/main/integrations/codex), or your own
through [`POST /v1/ingest`](https://github.com/JetRocket8/legion-of-one#readme). Harness's own
conversations are not reported by this plugin.

安装：上面第一条命令要同时装两个包，只装 `dsh-legion` 不会显示任何内容；插件直接从 GitHub 安装，没有发布到 npm，所以电脑上要有 git，地址要写完整；再启动 Legion 服务。只观看其他 agent 干活不需要 API key。

### From a source checkout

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
