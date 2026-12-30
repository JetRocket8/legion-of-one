# 一人军团（Legion of One）

[English](README.md)

**一个 API 背后的一支 AI 小队。** 参谋模型拆解你的任务；来自**不同模型家族**的侦察兵、分析员并行干活；
再由另一个家族的审计按验收标准检查结果，不合格就退回修改。每一步都在三维沙盘上实时上演。
用你自己的 key，免费额度就能跑。

![沙盘上的一次任务录像：侦察兵被击倒，另一位顶上，传令兵送交成果，沙盘转了一整圈，审计退回初稿，最后交付并注明一处缺口](https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/demo.gif)

可以在命令行里用，用 HTTP 调，当成兼容 OpenAI 的模型接入，也可以作为 **MCP 服务**接进 Claude、Cursor 等智能体。

## 快速开始

需要 Python 3.10 或更新版本。

```bash
pipx install legion-of-one         # 或 pip install legion-of-one
mkdir legion && cd legion
legion init                        # 在这里生成 legion.yaml 和 .env
# 在 .env 里至少填一把 key，然后：
legion check                       # 看看谁能到岗
legion run "对比 Groq 和 OpenRouter 的免费额度，哪个更适合个人项目"
```

`legion` 命令都在这个文件夹里运行：配置、key 和任务录像都在这里。想改 Legion 本身的代码，就克隆仓库后用 `pip install -e .` 安装。

结果输出到 stdout，进度输出到 stderr，所以 `legion run "…" > report.md` 可以直接存成文件。

想看沙盘，就启动服务，打开它打印的地址（默认 http://127.0.0.1:8788）。点左侧的列表图标打开**任务**面板，选**新任务**派出小队，或在那里挑一段录像。

```bash
legion serve
```

想让它常驻后台（开机自启、崩溃后自动重启；macOS 用 launchd，Linux 用 systemd），并一键检查整套环境：

```bash
legion service install     # 用 legion service uninstall 卸载
legion doctor              # 检查配置、服务、后台常驻和 DeepSeek Harness 插件
```

## 一次任务怎么跑

1. **拆解**：参谋写作战图和 2～4 条验收标准，必要时最多问你两个选择题。你没回答的按默认值走，并在结果里写明是小队替你做的假设。
2. **执行**：子任务按依赖分阶段并行。侦察兵不用工具就交卷会被退回，因为那是凭记忆写的。某个模型失败（限流、超时、输出不合格）时，同角色的下一位顶上。
3. **整合**：参谋合并结果，保留来源和日期。
4. **审计**：另一个家族的审计逐条判定验收标准，不合格退回修改一次，再复核。
5. **交付**：结果分三种：`accomplished`（已达成）、`delivered_with_gaps`（有缺口）、`failed`（未完成），并列出没达成的标准。跑完了不等于做成了。

## 沙盘

小队在一座有三个战区的沙盘上干活：侦察兵和工兵在雪山的岩台上，分析员在军舰上，参谋和文书在平原。
工作成果由传令兵在各哨所之间传递。提问、被击倒、交卷、审计结论和收队会变成右侧的卡片，每张卡片都连着它说的那个士兵。

![文书在平原上交卷：卡片连着那个士兵，之前的关键时刻叠在右侧](https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/hero.jpg)

- 按住拖动，沙盘可以转一整圈。滚轮或双指缩放，按住右键或 `Shift` 拖动是平移，在空地上双击转回正面。
- 点卡片，镜头飞到那个士兵。点同一个士兵两次，或在**小队**里选人，打开档案：六项实测能力雷达图、token、工具次数和他此刻在做什么。
- 左侧的竖条打开**任务**、**计划**（任务有计划时才出现）、**结果**和**小队**。点底部那行实况说明，展开完整的**时间线**。
- 快捷键：`Space` 播放或暂停，`←` `→` 上一个或下一个关键时刻，`Home` 从头播放，`Esc` 关闭，`Shift` 加方向键转动沙盘，`+` `−` 缩放，`0` 转回正面。
- 网页有中文和英文两种，默认跟随浏览器，**任务**面板最下面可以切换。
- 链接参数：`?mission=<id>` 跟随进行中的任务，`?log=<id>` 回放录像，`?demo=en` 或 `?demo=zh` 播放演示，`&at=<秒>` 停在某个时刻。

<img src="https://raw.githubusercontent.com/JetRocket8/legion-of-one/main/docs/images/phone.jpg" alt="手机上的同一场任务" width="300">

## 在 Claude、Cursor 等 MCP 客户端里使用

`legion mcp` 通过 stdio 讲 Model Context Protocol。它会在后台启动 HTTP 服务和沙盘，所以每次任务都附带一个观看链接。
如果配置的端口上已经有 Legion 服务在跑，就直接用那一个。

| 工具 | 作用 |
|---|---|
| `run_mission` | 派出小队。立即返回任务 id 和 `watch_url`，或用 `wait_seconds` 等待结果。 |
| `get_status` | 进行中返回最新进度和待回答的问题；结束后返回交付物和验收结果。 |
| `answer_question` | 回答小队的问题（用 `ask: true` 启动的任务）。 |
| `list_missions` | 进行中和已录制的任务，每个都带链接。 |

**Claude Code**

```bash
claude mcp add legion -- /绝对路径/legion-of-one/.venv/bin/legion -c /绝对路径/legion-of-one/legion.yaml mcp
```

**Claude Desktop**（`claude_desktop_config.json`）和 **Cursor**（`.cursor/mcp.json`）

```json
{
  "mcpServers": {
    "legion": {
      "command": "/绝对路径/legion-of-one/.venv/bin/legion",
      "args": ["-c", "/绝对路径/legion-of-one/legion.yaml", "mcp"]
    }
  }
}
```

`.env` 和 `data/` 从 `legion.yaml` 所在的文件夹读取。可选参数：`--url` 使用别处的 Legion 服务，`--host` 和 `--port` 指定内置服务的地址。
如果服务设置了 `LEGION_TOKEN`，也要给 `legion mcp` 设置同一个环境变量。

## 在沙盘上看 Claude Code、Codex 等 agent 干活

- **Claude Code**：`/plugin marketplace add JetRocket8/legion-of-one`，再 `/plugin install legion@legion-of-one`。每条提示词都是一次任务：读文件、搜索是侦察兵，改代码、跑命令是工兵，最终回答是交付。详见 [integrations/claude-code](integrations/claude-code/README.md)。
- **Codex CLI**：同一个上报脚本，接到 Codex 的钩子上。详见 [integrations/codex](integrations/codex/README.md)。
- **DeepSeek Harness**：侧栏插件。详见 [integrations/deepseek-harness](integrations/deepseek-harness/README.md)。
- **其他应用**：把运行过程按 Legion 事件发到 `POST /v1/ingest`，再在应用里打开 `http://127.0.0.1:8788/?embed=1&follow=<来源名>`，新任务开始时会自动切换；正在看的任务还没结束时，新任务会先等在一个按钮后面。详见英文 README 的同名一节。

只上报工具名和简短标签，不会上报命令本身或文件内容，而且只发给你本机的 Legion 服务。

## HTTP 与兼容 OpenAI 的接口

| | |
|---|---|
| 命令行 | `legion run`、`legion check`、`legion replay <id>`、`legion serve`、`legion mcp`、`legion service`、`legion doctor` |
| 任务 | `POST /v1/missions`、`GET /v1/missions/{id}`、`GET /v1/missions/{id}/events`（SSE）、`POST /v1/missions/{id}/answer` |
| 日志 | `GET /v1/logs`、`GET /v1/logs/{id}`（JSON lines） |
| 兼容 OpenAI | `POST /v1/chat/completions`，`model: "legion"`；进度以 `reasoning_content` 流式输出 |

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8788/v1", api_key="没设 LEGION_TOKEN 时随便填")
reply = client.chat.completions.create(
    model="legion",
    messages=[{"role": "user", "content": "用三句话解释 MIT 许可证"}],
)
print(reply.choices[0].message.content)
```

所有接口讲的是同一条事件流。每次任务都会写入 `data/missions/<id>.jsonl`，可以在终端或沙盘上回放。

## 改成你自己的军团

角色全部写在 `legion.yaml` 一个文件里：名字、职责、工具、由哪些模型担任。
`examples/roles/` 里有市场和工程两套模板，`examples/tools/` 演示怎么用插件加自己的工具。

- 供应商上可选 `daily_requests`：每个 UTC 日成功请求的上限，档案里显示已用 / 上限。
- 成员上可选 `stats:`（speed、reliability、research、reasoning、writing、thrift，各 0～100），在这一项还没有实测时，档案用它做先验。
- `server: {host, port}` 设置 `legion serve` 和 `legion mcp` 监听的地址。

## 安全

- 服务默认只监听 `127.0.0.1`。如果要对外开放，请设置 `LEGION_TOKEN`，之后每个 API 请求都要带 `Authorization: Bearer <token>`，网页会提示输入一次。
- key 只保存在你的 `.env` 里，只发给你配置的供应商。任务内容会发给这些供应商；侦察兵还会把搜索词发给搜索引擎（设置了 Tavily key 时用 Tavily），并抓取公开网页。
- 任务日志可能包含你的任务内容和模型输出，保存在已被 git 忽略的 `data/` 里。

发现漏洞请看 [SECURITY.md](SECURITY.md)。

## 关于免费额度和使用责任

免费模型变化很快。每个人用自己的 key，并遵守各平台的条款；本项目不提供共享 key，也不做多账号轮换。
结果是模型生成的，使用前请自行核对。

## 开发

```bash
.venv/bin/python -m unittest discover -s tests -t tests
bash scripts/release_check.sh      # 测试、语法、演示日志、密钥和文件检查
```

网页的设计规范见 [DESIGN.md](DESIGN.md)。欢迎贡献，见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

MIT，允许商用。见 [LICENSE](LICENSE)。随附的第三方代码和字体见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
