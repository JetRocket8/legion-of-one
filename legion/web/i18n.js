/* Legion of One — the HUD's two languages, English and Simplified Chinese.
 *
 * Which one: ?lang=zh|en wins; otherwise the mission's own task text decides (any CJK character
 * means Chinese); before a mission is known, the browser's language does.
 */

export const CJK = /[㐀-鿿]/;
/** An audit that sends nothing back can still leave a must-fix gap or an unmet criterion. */
const auditOpen = (d) => Boolean(d.high) || (d.criteria || []).some((c) => !c.met);
const forced = (() => { try { const p = new URLSearchParams(location.search).get("lang"); return p === "zh" || p === "en" ? p : null; } catch (e) { return null; } })();
const browser = () => (/^zh/i.test(navigator.language || "") ? "zh" : "en");

export let lang = forced || browser();
export const forcedLang = forced;
/** The language a mission should be shown in: a recorded demo by its id, anything else by its task. */
export function chooseLang({ demo, task } = {}) {
  if (forced) return forced;
  if (demo === "zh" || demo === "en") return demo;
  if (typeof task === "string" && task.trim()) return CJK.test(task) ? "zh" : "en";
  return lang;
}
/** Returns true when the language actually changed. */
export function setLang(l) {
  if (l !== "zh" && l !== "en") return false;
  if (l === lang) return false;
  lang = l;
  return true;
}
export const zh = () => lang === "zh";

// ---------------------------------------------------------------- names
const NAMES_ZH = {
  Judge: "法官", Member: "成员", Juror: "陪审员", Agent: "执行官", Strategist: "参谋", Auditor: "审计",
  Scout: "侦察兵", Analyst: "分析员", Writer: "文书", Engineer: "工兵",
};
const ROLES_ZH = { strategist: "参谋", auditor: "审计", scout: "侦察", analyst: "分析", writer: "文书", engineer: "工兵", juror: "陪审" };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
/** An actor's name as shown: in Chinese mode, mapped by name, else the name itself. */
export function nameOf(name) {
  if (!name) return name;
  if (!zh()) return name;
  const n = String(name);
  return NAMES_ZH[n] || NAMES_ZH[cap(n.toLowerCase())] || n;
}
/** A role id as a word, for actors without a name. */
export function roleWord(role) {
  if (!role) return role;
  return zh() ? ROLES_ZH[role] || role : cap(role);
}
/** A subtask goal as shown. */
export const goalText = (g) => (String(g ?? "").trim() === "回答" ? "回答问题" : g ?? "");
/** In Chinese, a Latin name runs into the next Chinese word with a space. */
export const w = (s) => { s = String(s ?? ""); return s && !CJK.test(s.slice(-1)) ? `${s} ` : s; };

// ---------------------------------------------------------------- strings
const EN = {
  squad: "The squad",
  assembles: "The squad assembles",
  unpacking: "Unpacking the squad",
  mission: "Mission",
  newMission: "New mission",
  // statuses and failures
  status: { accomplished: "Accomplished", delivered_with_gaps: "Delivered with gaps", failed: "Failed", running: "Live" },
  fail: {
    retry_soon: "temporarily unavailable", backoff: "rate-limited", rate_limited: "rate-limited", quota: "out of quota",
    permanent: "no access, or the model is gone", auth: "key rejected", no_fit: "the request does not fit this model",
    money: "a billing problem", timeout: "timed out", local_net: "the local network is down", bad_output: "unusable output",
  },
  callFailed: "the call failed",
  crit: (d, kind) => (d.criteria_total ? `, ${d.criteria_met} of ${d.criteria_total}${kind === "met" ? " criteria met" : " criteria"}` : ""),
  demos: {
    en: { title: "Comparing two free model tiers", note: "Recorded demo, English" },
    zh: { title: "The MIT licence in three sentences", note: "Recorded demo, Chinese" },
  },
  // narration, one line per event
  ev: {
    "mission.started": () => "The squad assembles",
    "plan.started": (R) => `${R} is drawing up the plan`,
    "plan.ready": (R, d) => `Plan ready with ${(d.subtasks || []).length} subtasks`,
    "question.asked": (R, d) => `${R} asks: ${d.text}`,
    "question.answered": (R, d) => `${d.auto ? "No reply, so the default was taken" : "Answered"}: ${d.answer}`,
    "stage.started": (R, d) => `Stage ${d.stage} begins`,
    "subtask.assigned": (R, d) => `${R} takes #${d.subtask}: ${d.goal}`,
    "call.failed": (R, d, why) => `${R} knocked out, ${why}`,
    "subtask.retry.no_tool_use": (R, d) => `${R} handed in #${d.subtask} without checking a source, so it goes back`,
    "subtask.retry": (who, d) => `${who} steps in for #${d.subtask}`,
    "tool.web_search": (R, d) => `${R} searches for ${d.brief}`,
    "tool.fetch_page": (R, d) => `${R} reads ${d.brief}`,
    "tool.other": (R, d) => `${R} runs ${d.tool}: ${d.brief}`,
    "call.done": (R, d) => `${R} answered in ${(+d.seconds || 0).toFixed(1)} s`,
    "subtask.done": (R, d) => (d.seconds != null ? `#${d.subtask} delivered in ${d.seconds} s` : `#${d.subtask} delivered`),
    "subtask.failed": (R, d) => `#${d.subtask} could not be finished; the gap will be reported`,
    "integrate.started": (R) => `${R} is putting it together`,
    "integrate.done": () => "The draft goes to audit",
    "audit.started": (R, d) => `${R} checks the draft${d.round > 1 ? `, round ${d.round}` : ""}`,
    "audit.verdict": (R, d) => (d.sends_back ? `Sent back with ${d.high || 0} serious and ${d.low || 0} minor gaps` : auditOpen(d) ? "The audit closed with gaps open" : "The audit passed"),
    "revise.started": (R, d) => `${R} fixes ${d.problems} problems`,
    "revise.done": () => "Revision ready",
    "budget.exhausted": (R, d) => `The call budget of ${d.max_calls} is used up`,
  },
  // ribbon cards
  card: {
    question: "Question", knocked: "Knocked out", knockedLine: (why) => `${why.replace(/^./, (c) => c.toUpperCase())}; the next model steps in.`,
    knockedDefault: "The call failed",
    delivered: "Delivered", deliveredLine: (d) => `Subtask #${d.subtask} in ${d.seconds} s`,
    sentBack: "Sent back", passed: "Passed", gaps: "Gaps noted",
    gapsLine: (d) => `${d.high || 0} serious and ${d.low || 0} minor gaps`,
    allHold: "Every criterion holds.", someHold: (m, n) => `${m} of ${n} criteria hold.`,
    finished: "Finished", finishedLine: (d, crit) => `${d.calls} calls in ${Math.round(d.seconds)} s${crit}`,
    meta: (who, model) => `${who}, ${model}`,
    aria: (time, word, line) => `${time}, ${word}. ${line}`,
  },
  // transport
  pause: "Pause", play: "Play", pauseTitle: "Pause (Space)", playTitle: "Play (Space)", live: "Live",
  // drawer
  panels: { missions: "Missions", log: "Timeline", plan: "Plan", result: "Result", squad: "Squad" },
  logEmpty: "Nothing has happened yet.",
  planEmpty: "The strategist has not finished the plan yet.",
  objective: "Objective", subtasks: "Subtasks", acceptance: "Acceptance criteria", none: "None.", noneGiven: "None given.",
  subState: { wait: "waiting", work: "working", done: "done", fail: "failed" },
  subTag: (id, role) => `#${id} ${role}`,
  resultEmpty: "The squad is still at work. The deliverable appears here when the mission ends.",
  resultOld: "This log was recorded before results were stored with it.",
  squadHint: "Choose a member, or click a figure on the table twice, for its profile.",
  squadEmpty: "No one has reported for duty.",
  liveH: "Live", recorded: "Recorded", demosH: "Demos",
  noServer: "Could not reach the server.", noMissions: "No missions yet. Press + to send the first.",
  demosHint: "These are recordings. Run <code>legion serve</code> on your machine to send your own missions and replay them here.",
  // question card
  asks: (R) => `${R} asks`, def: "default", otherPh: "Or write your own answer", otherAria: "Your own answer", answer: "Answer",
  qWait: (s) => `If you do not answer, the squad takes the default in ${s} s.`, qTaking: "Taking the default.",
  qAuto: "No reply, so the squad took the default.", qDone: "Answered. The squad carries on.",
  // toasts and errors
  loadFail: "Could not load this mission.", notRunning: "That mission is not running.",
  needToken: "This server needs its access token.",
  sending: "Sending", send: "Send the squad", sendFail: (m) => `The squad could not be sent: ${m}`,
  noGlTitle: "The sand table needs WebGL",
  noGl: "This browser cannot draw it. The timeline, plan, result and squad still follow the mission.",
  // dossier
  axes: { speed: "Speed", reliability: "Reliability", research: "Research", reasoning: "Reasoning", writing: "Writing", thrift: "Thrift" },
  unknown: "unknown", listSep: ", ",
  closeDossier: "Close dossier", power: "power", powerAria: (p) => `Power ${p}`,
  toolRuns: "tool runs", tokens: "tokens in / out", knockedOut: "knocked out", quota: "daily quota",
  dossierAria: (n, m) => `${n}, ${m}`,
  now: {
    tool: (d) => `${d.tool} ${d.brief || ""}`.trim(),
    assigned: (d) => `#${d.subtask} ${d.goal || ""}`,
    handedIn: (d) => `#${d.subtask} handed in`,
    failed: (d) => d.reason || d.kind,
    plan: "Drawing up the battle plan", writing: "Writing the deliverable", auditing: "Auditing the deliverable",
    sentBack: "Sent it back", passed: "Passed it", toAuditor: "Handed the draft to the auditor",
    answered: (d) => `Answered in ${(+d.seconds || 0).toFixed(1)} s`,
    tookOver: (d) => `Took over #${d.subtask}`,
  },
};

const ZH = {
  squad: "小队",
  assembles: "小队集结",
  unpacking: "小队正在就位",
  mission: "任务",
  newMission: "新任务",
  status: { accomplished: "已达成", delivered_with_gaps: "交付但有缺口", failed: "失败", running: "进行中", incomplete: "未完成" },
  fail: {
    retry_soon: "暂时不可用", backoff: "被限流", rate_limited: "被限流", quota: "额度用尽",
    permanent: "没有权限，或模型已下线", auth: "密钥被拒", no_fit: "请求超出这个模型的能力",
    money: "计费出了问题", timeout: "超时", local_net: "本地网络断了", bad_output: "输出无法使用",
  },
  callFailed: "调用失败",
  crit: (d, kind) => (d.criteria_total ? (kind === "met" ? `，${d.criteria_met}/${d.criteria_total} 项标准通过` : `，标准 ${d.criteria_met}/${d.criteria_total}`) : ""),
  demos: {
    en: { title: "比较两家模型的免费额度", note: "录制演示，英文" },
    zh: { title: "三句话讲清 MIT 许可证", note: "录制演示，中文" },
  },
  ev: {
    "mission.started": () => "小队集结",
    "plan.started": (R) => `${w(R)}正在拟定计划`,
    "plan.ready": (R, d) => `计划就绪，共 ${(d.subtasks || []).length} 个子任务`,
    "question.asked": (R, d) => `${w(R)}提问：${d.text}`,
    "question.answered": (R, d) => `${d.auto ? "无人回复，按默认处理" : "已回答"}：${d.answer}`,
    "stage.started": (R, d) => `第 ${d.stage} 阶段开始`,
    "subtask.assigned": (R, d) => `${w(R)}接手第 ${d.subtask} 步：${d.goal}`,
    "call.failed": (R, d, why) => `${w(R)}出局，${why}`,
    "subtask.retry.no_tool_use": (R, d) => `${w(R)}交了第 ${d.subtask} 步，却没查任何来源，被退回重做`,
    "subtask.retry": (who, d) => `${w(who)}接替第 ${d.subtask} 步`,
    "tool.web_search": (R, d) => `${w(R)}搜索：${d.brief}`,
    "tool.fetch_page": (R, d) => `${w(R)}阅读 ${d.brief}`,
    "tool.other": (R, d) => `${w(R)}运行 ${d.tool}：${d.brief}`,
    "call.done": (R, d) => `${w(R)}用 ${(+d.seconds || 0).toFixed(1)} 秒作答`,
    "subtask.done": (R, d) => (d.seconds != null ? `第 ${d.subtask} 步完成，用时 ${d.seconds} 秒` : `第 ${d.subtask} 步完成`),
    "subtask.failed": (R, d) => `第 ${d.subtask} 步没能完成，缺口会写进报告`,
    "integrate.started": (R) => `${w(R)}正在汇总成稿`,
    "integrate.done": () => "初稿送审",
    "audit.started": (R, d) => `${w(R)}审阅初稿${d.round > 1 ? `，第 ${d.round} 轮` : ""}`,
    "audit.verdict": (R, d) => (d.sends_back ? `退回：${d.high || 0} 处严重缺口，${d.low || 0} 处小问题` : auditOpen(d) ? "审计结束，仍有缺口" : "审计通过"),
    "revise.started": (R, d) => `${w(R)}修改 ${d.problems} 处问题`,
    "revise.done": () => "修订稿就绪",
    "budget.exhausted": (R, d) => `${d.max_calls} 次调用的预算已用完`,
  },
  card: {
    question: "提问", knocked: "出局", knockedLine: (why) => `${why}，下一个模型顶上。`,
    knockedDefault: "调用失败",
    delivered: "交付", deliveredLine: (d) => `第 ${d.subtask} 步，用时 ${d.seconds} 秒`,
    sentBack: "退回", passed: "通过", gaps: "留有缺口",
    gapsLine: (d) => `${d.high || 0} 处严重缺口，${d.low || 0} 处小问题`,
    allHold: "每条标准都成立。", someHold: (m, n) => `${n} 条标准里 ${m} 条成立。`,
    finished: "结束", finishedLine: (d, crit) => `${d.calls} 次调用，用时 ${Math.round(d.seconds)} 秒${crit}`,
    meta: (who, model) => `${who}，${model}`,
    aria: (time, word, line) => `${time}，${word}。${line}`,
  },
  pause: "暂停", play: "播放", pauseTitle: "暂停（空格键）", playTitle: "播放（空格键）", live: "实时",
  panels: { missions: "任务", log: "时间线", plan: "计划", result: "结果", squad: "小队" },
  logEmpty: "还没有动静。",
  planEmpty: "参谋还没拟好计划。",
  objective: "目标", subtasks: "子任务", acceptance: "验收标准", none: "无。", noneGiven: "未设定。",
  subState: { wait: "等待", work: "进行中", done: "完成", fail: "失败" },
  subTag: (id, role) => `第 ${id} 步 ${role}`,
  resultEmpty: "小队还在工作。任务结束后，成果会出现在这里。",
  resultOld: "这份记录生成时，还不随记录保存成果。",
  squadHint: "选一位成员，或在沙盘上连点两下人偶，查看它的档案。",
  squadEmpty: "还没有人报到。",
  liveH: "进行中", recorded: "记录", demosH: "演示",
  noServer: "连不上服务器。", noMissions: "还没有任务。按 + 派出第一支小队。",
  demosHint: "这些都是录像。在自己的电脑上运行 <code>legion serve</code>，就能派出任务，并在这里回放。",
  asks: (R) => `${w(R)}提问`, def: "默认", otherPh: "或者写下你自己的回答", otherAria: "你自己的回答", answer: "回答",
  qWait: (s) => `如果你不回答，小队会在 ${s} 秒后采用默认选项。`, qTaking: "正在采用默认选项。",
  qAuto: "无人回复，小队采用了默认选项。", qDone: "已回答，小队继续前进。",
  loadFail: "无法载入这个任务。", notRunning: "这个任务没有在进行。",
  needToken: "这台服务器需要访问令牌。",
  sending: "正在派出", send: "派出小队", sendFail: (m) => `小队没能派出：${m}`,
  noGlTitle: "沙盘需要 WebGL",
  noGl: "这个浏览器画不出沙盘。时间线、计划、结果和小队仍会跟着任务更新。",
  axes: { speed: "速度", reliability: "可靠", research: "调研", reasoning: "推理", writing: "文笔", thrift: "节俭" },
  unknown: "未知", listSep: "，",
  closeDossier: "关闭档案", power: "战力", powerAria: (p) => `战力 ${p}`,
  toolRuns: "工具调用", tokens: "输入 / 输出 token", knockedOut: "出局", quota: "每日额度",
  dossierAria: (n, m) => `${n}，${m}`,
  now: {
    tool: (d) => `${d.tool === "web_search" ? "搜索" : d.tool === "fetch_page" ? "阅读" : d.tool} ${d.brief || ""}`.trim(),
    assigned: (d) => `第 ${d.subtask} 步 ${d.goal || ""}`.trim(),
    handedIn: (d) => `第 ${d.subtask} 步已交`,
    failed: (d) => ZH.fail[d.kind] || d.reason || d.kind,
    plan: "拟定作战计划", writing: "撰写成果", auditing: "审阅成果",
    sentBack: "已退回", passed: "已放行", toAuditor: "初稿已交给审计",
    answered: (d) => `用 ${(+d.seconds || 0).toFixed(1)} 秒作答`,
    tookOver: (d) => `接手第 ${d.subtask} 步`,
  },
};

const STRINGS = { en: EN, zh: ZH };
/** The string table for the current language. */
export const L = () => STRINGS[lang];

// ---------------------------------------------------------------- the static page
const STATIC = {
  en: {
    stage: "The sand table", live: "Live", speed: "Replay speed", fit: "Fit", fitAria: "Fit to about a minute",
    panels: "Panels", missions: "Missions", log: "Timeline", plan: "Plan", result: "Result", squad: "Squad", newMission: "New mission", nowTitle: "Show the timeline", front: "Back to the front",
    qcard: "The squad asks", moments: "Key moments", restart: "Restart", restartTitle: "Restart (Home)",
    unpacking: "Unpacking the squad", calls: "calls", criteria: "criteria", missionTime: "Mission time",
    composerLede: "Say what you need. The strategist plans it, the squad works it, the auditor checks it against your criteria.",
    missionLbl: "Mission", taskPh: "Compare the free tiers of three hosted vector databases",
    acceptLbl: "Acceptance criteria", acceptHint: "(optional, one per line)", acceptPh: "Every price has a source link",
    askMe: "The squad may ask me", cancel: "Cancel", send: "Send the squad", close: "Close",
    offline: "This page is playing a recorded mission. To send your own, install Legion of One (see the README), add a key, then start the server and open the address it prints:",
    tokenTitle: "Access token", unlock: "Unlock",
    tokenLede: "This server is protected. Paste the value of <code>LEGION_TOKEN</code> it was started with. It stays in this browser only.",
    description: "An AI squad behind one API. Watch different models plan, work, audit and deliver on a living sand table.",
  },
  zh: {
    stage: "沙盘", live: "实时", speed: "回放速度", fit: "自动", fitAria: "压缩到约一分钟",
    panels: "面板", missions: "任务", log: "时间线", plan: "计划", result: "结果", squad: "小队", newMission: "新任务", nowTitle: "展开时间线", front: "转回正面",
    qcard: "小队提问", moments: "关键时刻", restart: "从头开始", restartTitle: "从头开始（Home 键）",
    unpacking: "小队正在就位", calls: "次调用", criteria: "达标", missionTime: "任务时间",
    composerLede: "说出你的需要。参谋来定计划，小队分头去做，审计按你的标准逐条把关。",
    missionLbl: "任务", taskPh: "比较三家托管向量数据库的免费额度",
    acceptLbl: "验收标准", acceptHint: "（可选，每行一条）", acceptPh: "每个价格都附上来源链接",
    askMe: "允许小队向我提问", cancel: "取消", send: "派出小队", close: "关闭",
    offline: "这个页面正在播放一段录好的任务。想派出自己的任务，请先安装 Legion of One（见 README），添上密钥，再启动服务器，打开它给出的地址：",
    tokenTitle: "访问令牌", unlock: "解锁",
    tokenLede: "这台服务器设了保护。请粘贴它启动时用的 <code>LEGION_TOKEN</code> 值。令牌只保存在这个浏览器里。",
    description: "一个 API 背后的一支 AI 小队。在一张活的沙盘上，看不同的模型拟定计划、分头干活、审计、交付。",
  },
};
/** Put the current language on every labelled element: data-t (text), data-t-html, data-t-aria, data-t-title, data-t-ph. */
export function applyStatic(root = document) {
  const S = STATIC[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  const get = (k) => S[k] ?? STATIC.en[k] ?? "";
  root.querySelectorAll("[data-t]").forEach((el) => { el.textContent = get(el.dataset.t); });
  root.querySelectorAll("[data-t-html]").forEach((el) => { el.innerHTML = get(el.dataset.tHtml); });
  root.querySelectorAll("[data-t-aria]").forEach((el) => { el.setAttribute("aria-label", get(el.dataset.tAria)); });
  root.querySelectorAll("[data-t-title]").forEach((el) => { el.title = get(el.dataset.tTitle); });
  root.querySelectorAll("[data-t-ph]").forEach((el) => { el.placeholder = get(el.dataset.tPh); });
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.content = get("description");
}
