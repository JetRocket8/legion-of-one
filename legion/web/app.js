/* Legion of One — the HUD over the sand table. Every motion on the board comes from a mission event.
 *
 * Sources: a recorded demo, a mission log from the server, or a live mission over SSE.
 * Replays run on a "virtual" clock where long silences are shortened, so a ten-minute mission
 * still reads as a story; the clock on screen always shows real mission time.
 */
import { createTable } from "./table3d.js?v=28";
import { createChoreo } from "./choreo.js?v=8";
import { computeStats, renderDossier, figureId } from "./dossier.js?v=20";
import { lang, readerLang, keepLang, chooseLang, setLang, applyStatic, L, nameOf, roleWord, goalText } from "./i18n.js?v=7";

const $ = (id) => document.getElementById(id);
const css = getComputedStyle(document.documentElement);
const reduceQ = matchMedia("(prefers-reduced-motion: reduce)");
const hoverQ = matchMedia("(hover: hover) and (pointer: fine)");
const narrowQ = matchMedia("(max-width: 760px)");      // the same rule as in hud.css
const isNarrow = () => narrowQ.matches;
const ROLES = new Set(["strategist", "auditor", "scout", "analyst", "writer", "engineer"]);
const roleColor = (role) => css.getPropertyValue(`--role-${ROLES.has(role) ? role : "other"}`).trim() || "#7b8794";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mmss = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const ICON = {
  play: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>',
  met: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17 19 7"/></svg>',
  miss: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg>',
};

const DEMOS = [
  { id: "en", url: "demo/en.jsonl" },
  { id: "zh", url: "demo/zh.jsonl" },
];
const demoTitle = (d) => L().demos[d.id]?.title || d.id, demoNote = (d) => L().demos[d.id]?.note || "";
const status = (k) => L().status[k];
const failWord = (k) => L().fail[k];
/** ", 2 of 3 criteria met", or nothing when the mission had no criteria (e.g. a run without an audit). kind: "met" or "plain". */
const critText = (d, kind) => L().crit(d, kind);
const CAP = 20;          // longest silence a replay keeps, in seconds of mission time
const FIT_SECONDS = 60;  // "Fit" plays a whole mission in about this long

// ---------------------------------------------------------------- words
const roleName = (a) => (a?.name ? nameOf(a.name) : a?.role ? roleWord(a.role) : L().squad);
function text(e) {
  const a = e.actor, d = e.data || {}, R = roleName(a), V = L().ev;
  switch (e.type) {
    case "mission.started": return V["mission.started"](R, isNarrow() ? { task: d.task, kind: src.kind === "demo" ? "demo" : src.kind === "live" || src.ended ? "live" : "log" } : {});      // where there is no title line, the bar names the mission
    case "plan.started": case "plan.ready": case "question.asked": case "question.answered":
    case "stage.started": case "call.done": case "integrate.started":
    case "integrate.done": case "audit.started": case "audit.verdict": case "revise.started": case "revise.done": case "budget.exhausted":
      return V[e.type](R, d);
    case "subtask.assigned": return V["subtask.assigned"](R, { ...d, goal: goalText(d.goal) });
    case "subtask.done": case "subtask.failed": return V[e.type](R, withGoal(d));
    case "call.failed": return V["call.failed"](R, d, failWord(d.kind) || d.kind || L().callFailed);
    case "subtask.retry": return d.reason === "no_tool_use" ? V["subtask.retry.no_tool_use"](R, d) : V["subtask.retry"](a?.model || R, d);
    case "subtask.tool_call": return d.tool === "web_search" ? V["tool.web_search"](R, d) : d.tool === "fetch_page" ? V["tool.fetch_page"](R, d) : (V[`tool.${d.tool}`] || V["tool.other"])(R, d);
    case "mission.finished": return d.status === "failed" ? L().missionFailed : `${status(d.status) || d.status}${critText(d, "met")}`;
    default: return e.type.replace(".", " ");
  }
}
/** What each step was about, so its end can say what was done and not only which number it had. */
const goals = new Map();
const withGoal = (d) => ({ ...d, goal: goalText(goals.get(String(d.subtask))), planned: hasPlan });
/** Why a mission failed: the first plain sentence of its report. */
const reasonOf = (d) => (String(d.text || "").split("\n").map((x) => x.trim()).find((x) => x && !/^(>|#|<|\||[-*_]{3,}|```)/.test(x)) || "").replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
/** The moments that get a card in the ribbon. */
const KEY = {
  "question.asked": (e) => (e.data.interactive === false ? { pose: "stand", word: L().card.assumed, line: L().card.assumedLine(e.data) } : { pose: "raise", word: L().card.question, line: e.data.text }),
  "call.failed": (e) => ({ pose: "knocked", word: L().card.knocked, line: L().card.knockedLine(failWord(e.data.kind) || L().card.knockedDefault) }),
  "subtask.done": (e) => ({ pose: "fist", word: L().card.delivered, line: L().card.deliveredLine(withGoal(e.data)) }),
  "audit.verdict": (e) => {
    const C = L().card, c = e.data.criteria || [], all = c.length > 0 && c.every((x) => x.met);
    const word = e.data.sends_back ? C.sentBack : all && !e.data.high ? C.passed : C.gaps;
    return { pose: "slam", word, heat: e.data.sends_back, line: e.data.sends_back || (all && e.data.high) ? C.gapsLine(e.data) : all ? C.allHold : C.someHold(c.filter((x) => x.met).length, c.length) };
  },
  "mission.finished": (e) => {
    const bad = e.data.status === "failed";
    return { pose: bad ? "stand" : "salute", word: status(e.data.status) || L().card.finished, heat: bad, line: (bad && reasonOf(e.data)) || L().card.finishedLine(e.data, critText(e.data, "plain")) };
  },
};

// ---------------------------------------------------------------- small services
const liveRegion = $("live");
let sayAt = 0, sayTimer = null, sayNext = null;
function announce(s) {
  if (!s) return;
  const wait = 1400 - (performance.now() - sayAt);
  const go = (x) => { liveRegion.textContent = x; sayAt = performance.now(); };
  if (wait <= 0) go(s);
  else { sayNext = s; if (!sayTimer) sayTimer = setTimeout(() => { sayTimer = null; if (sayNext) { go(sayNext); sayNext = null; } }, wait); }
}
const toastEl = $("toast");
let toastTimer = null;
function toast(msg, ms = 3600) {
  toastEl.textContent = msg; toastEl.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove("on"), ms);
}
/** One-time tips: shown until the thing they point at has been done once in this browser. */
const tipKey = (k) => `legion.tip.${k}`, tipsDone = new Set();
function tipSeen(k) { if (tipsDone.has(k)) return true; try { return !!localStorage.getItem(tipKey(k)); } catch (e) { return false; } }
function tipDone(k) { tipsDone.add(k); try { localStorage.setItem(tipKey(k), "1"); } catch (e) { /* storage blocked */ } }
let server = null, token = "", kept = "", asking = null, declined = false;
try { token = kept = localStorage.getItem("legion.token") || ""; } catch (e) { /* storage blocked */ }
/** The token window: one at a time, however many requests are waiting for it. After Cancel only the reader's own next step brings it back. */
function askToken(wrong) {
  if (declined) return Promise.reject(noToken());
  return asking ||= new Promise((done, fail) => {
    const dlg = $("tokenDlg");
    $("tokenInput").value = ""; $("tokenErr").textContent = wrong ? L().wrongToken : "";
    dlg.returnValue = "cancel";
    dlg.addEventListener("close", () => {
      asking = null;
      if (dlg.returnValue === "ok") { token = $("tokenInput").value.trim(); done(); } else { declined = true; fail(noToken()); }
    }, { once: true });
    dlg.showModal();
  });
}
const noToken = () => Object.assign(new Error(L().needToken), { status: 401 });
const mayAsk = () => { declined = false; };
$("tokenDlg").querySelector("[data-close]").addEventListener("click", () => $("tokenDlg").close("cancel"));
async function api(path, opts = {}) {
  for (;;) {
    const used = token, headers = { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) };
    if (used) headers.Authorization = `Bearer ${used}`;
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) { if (used === token) await askToken(!!used); continue; }
    if (used !== kept) { kept = used; try { localStorage.setItem("legion.token", used); } catch (e) { /* ignore */ } }      // kept once it has opened the door
    if (!res.ok) { const err = new Error(`${res.status} ${(await res.text()).slice(0, 200)}`); err.status = res.status; throw err; }
    return res;
  }
}
/** A line cut short (a crash while the log was written) is left out; the rest of the mission still plays. */
const parseJsonl = (s) => s.split("\n").flatMap((l) => { if (!l.trim()) return []; try { const e = JSON.parse(l); return e && e.type ? [{ ...e, data: e.data || {} }] : []; } catch (err) { return []; } });
function hasWebGL() {
  try {
    const c = document.createElement("canvas"), gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_lose_context"); if (ext) ext.loseContext();
    return true;
  } catch (e) { return false; }
}
const webglOk = hasWebGL();
const params = new URLSearchParams(location.search);
/** Shown inside another app (its sidebar, a web view, an iframe): that app starts the missions, so this page sends none. */
const embedded = params.get("embed") === "1" || (() => { try { return window.top !== window; } catch (e) { return true; } })();
document.body.classList.toggle("embed", embedded);
/** ?follow=<source> (or "all"): open the newest mission from that source, and switch to each new one as it starts. */
const FOLLOW = /^[A-Za-z0-9 ._-]{1,40}$/.test(params.get("follow") || "") ? params.get("follow") : null;

// ---------------------------------------------------------------- the board
const stage = $("stage"), ribbon = $("ribbon"), rail = document.querySelector(".rail"), tlBar = document.querySelector(".tl");
let table = null, choreo = null, roster = [];
const priors = new Map();
function roomFor() {
  const vw = innerWidth, vh = innerHeight;
  const r = rail.getBoundingClientRect(), rib = ribbon.getBoundingClientRect();
  // the bar at its resting height: a third line of text grows over the board, it does not push it
  const now = $("now"), rest = parseFloat(getComputedStyle(now).minHeight) || now.offsetHeight;
  const bottom = vh - (tlBar.getBoundingClientRect().top + Math.max(0, now.clientHeight - rest - 8)) + 2;
  return isNarrow() ? { top: r.bottom, bottom, left: 2, right: 2 } : { top: 46, bottom, left: r.right - 24, right: Math.max(0, vw - rib.left - (vw >= 1280 ? 150 : 60)) };
}
function fitBoard() {
  // with room to spare the board glides out from behind an open panel
  if (table) table.setInsets(roomFor(), panel && innerWidth >= 1180 ? panelRight() - rail.getBoundingClientRect().right : 0);
}
const panelRight = () => drawer.offsetLeft + drawer.offsetWidth;
// what sits above the bar on narrow screens follows its height
if (typeof ResizeObserver === "function") new ResizeObserver(() => document.body.style.setProperty("--bar", `${tlBar.offsetHeight}px`)).observe(tlBar);
function unmount() {
  if (table) { try { table.destroy(); } catch (e) { /* gone */ } }
  table = null; choreo = null; focusFig = null; hoverFig = null;
  stage.classList.remove("flat"); stage.setAttribute("role", "img"); stage.replaceChildren();
}
function mount(list) {
  unmount();
  lastNews = performance.now();
  roster = (list || []).map((r) => ({ ...r, color: roleColor(r.role) }));
  shots.clear();
  priors.clear();
  for (const r of roster) for (const m of r.ready || []) if (m.stats) priors.set(`${r.role}|${m.provider}|${m.model}`, m.stats);
  if (!webglOk) { flat(); return; }
  try {
    table = createTable(stage, { roster, onPick: pick, onHover: (f) => { hoverFig = f; }, onLost, insets: roomFor() });
    choreo = createChoreo(table, { roleHex: roleColor });
    stage.querySelectorAll("canvas").forEach((c) => c.setAttribute("aria-hidden", "true"));
    table.onFrame(() => tick(performance.now()));        // the HUD moves on the table's clock, after its camera: tags stay on their soldiers
    fitBoard(); table.overview(); firstTip();
    const board = table, first = [...table.figures.values()][0];      // the first portrait compiles its ink: better now than as the first card rises
    if (first) setTimeout(() => { if (table === board) board.portrait(first, 440); }, 500);
  } catch (e) { console.error(e); unmount(); flat(); }
}
/** The stage without a table: no WebGL here, a mission that could not be opened, or one behind a token. */
function flat(why = "noGl", again = null) {
  stage.classList.add("flat"); stage.dataset.why = why; if (why !== "noGl") callsKnown = false;      // nothing to count
  stage.setAttribute("role", "group");
  if (again) retry = again;
  const T = L(), [head, line, label] = why === "token" ? [T.needToken, T.needTokenLine, T.enterToken] : why === "load" ? [T.loadFail, T.loadFailLine, T.openMissions] : [T.noGlTitle, T.noGl];
  stage.innerHTML = `<div><b>${esc(head)}</b>${esc(line)}${label ? `<br><button class="btn btn-ghost press" type="button">${esc(label)}</button>` : ""}</div>`;
  const b = stage.querySelector("button");
  if (b) b.addEventListener("click", () => { mayAsk(); if (why === "token" && retry) openSource(retry); else if (panel !== "missions") openPanel("missions"); });
}
let retry = null;
/** A mission behind a token nobody gave: say so, and offer to try again. */
function locked(s) {
  following = null; events = []; idx = 0; v = 0; VEND = 0; src = { kind: "none" };
  document.body.classList.remove("is-live"); setTransport(false);
  unmount(); resetDerived(); $("task").textContent = ""; showLine(null, L().needToken); flat("token", s);
}
/** The graphics context is gone for good: lay the table again once, then do without it. */
let glLostAt = -1e9;
function onLost() {
  const again = performance.now() - glLostAt < 60000; glLostAt = performance.now();
  const keep = roster;
  closeDossier(false);
  if (again) { unmount(); flat(); return; }
  mount(keep);
  if (src.kind === "live") { if (choreo) { choreo.reset(); events.slice(0, idx).forEach((e) => choreo.apply(e, false)); choreo.settle(); } }
  else { const at = v; idx = 0; seek(at); }
  setPlaying(playing);
}

// ---------------------------------------------------------------- mission state
let src = { kind: "none" };         // { kind: demo|log|live, id, loop }
let events = [], idx = 0, v = 0, VEND = 0, playing = true, speed = "fit";
let calls = 0, callsKnown = false, plan = null, criteria = [], finished = null, question = null;
const subtasks = new Map(), quotas = new Map();
let ver = { log: 0, plan: 0, result: 0, squad: 0, missions: 0 };
let liveT0 = 0, following = null, nowEv = null, hasPlan = false;
let lastNews = 0, quietFrom = 0, lostAt = null;       // live: when the last event came; the clock's place while the connection is down

function stamp(e, prev) {
  const t0 = Date.parse(events.length ? events[0].ts : e.ts);
  const t = Math.max(prev ? prev.t : 0, (Date.parse(e.ts) - t0) / 1000 || 0);
  e.t = t;
  e.v = src.kind === "live" ? t : prev ? prev.v + Math.min(CAP, t - prev.t) : 0;
  if (e.type === "subtask.assigned") goals.set(String(e.data?.subtask), e.data?.goal);
  progress(e, prev);
}
/** How far the mission has come, 0..1, after event e. A live mission's length is unknown, so the
 *  live bar shows this instead of time: phases set floors (plan, integrate, audit, revise), and the
 *  work in between fills by subtasks delivered. Without a plan (an agent turn, a court) each
 *  delivered step closes a fifth of the remaining gap, so the bar keeps moving but never reaches
 *  the end before the mission does. */
const FLOOR = { "mission.started": 0.02, "plan.started": 0.05, "plan.ready": 0.1, "integrate.started": 0.75, "integrate.done": 0.8,
  "audit.started": 0.85, "audit.verdict": 0.9, "revise.started": 0.92, "revise.done": 0.96, "mission.finished": 1 };
function progress(e, prev) {
  const s = prev && prev.ps ? { ...prev.ps } : { total: 0, done: 0, open: 0, floor: 0 }, d = e.data || {};
  if (e.type === "plan.ready") s.total = (d.subtasks || []).length;
  if (e.type === "subtask.assigned") s.open++;
  if (e.type === "subtask.done" || e.type === "subtask.failed") { s.done++; s.open = Math.max(0, s.open - 1); }
  if (FLOOR[e.type] != null) s.floor = Math.max(s.floor, FLOOR[e.type]);
  const work = s.total ? Math.min(1, (s.done + (s.open ? 0.4 : 0)) / s.total) : 1 - Math.pow(0.8, s.done + (s.open ? 0.4 : 0));
  s.p = s.floor >= 1 ? 1 : Math.max(s.floor, Math.min(0.97, 0.1 + 0.6 * work));
  e.ps = s; e.p = s.p;
}
const rate = () => (speed === "fit" ? Math.max(1, VEND / FIT_SECONDS) : Number(speed));
/** Real mission seconds at virtual time vv. */
function realAt(vv) {
  if (!events.length) return 0;
  let i = Math.max(0, Math.min(events.length - 1, idx - 1));
  while (i > 0 && events[i].v > vv) i--;
  while (i < events.length - 1 && events[i + 1].v <= vv) i++;
  const a = events[i], b = events[i + 1];
  if (!b) return a.t + Math.max(0, vv - a.v);
  const span = b.v - a.v;
  return a.t + (span > 0 ? (vv - a.v) * (b.t - a.t) / span : 0);
}
const lastStrategist = () => { for (let i = Math.min(idx, events.length) - 1; i >= 0; i--) if (events[i].actor?.role === "strategist") return events[i].actor; return events.find((x) => x.actor)?.actor || null; };

function resetDerived() {
  calls = 0; plan = null; criteria = []; finished = null;
  subtasks.clear(); quotas.clear();
  hideQuestion();
  pinned = null; hovered = null; markOn = undefined; nextBeat = 0;
  cards.splice(0).forEach((c) => c.el.remove());
  setCrit("");
  lines.length = 0; showLine(null, L().assembles); nowEv = null;
  badge(false);
  ver.plan++; ver.result++; ver.log++;
}
const setCrit = (s) => { $("s-crit").textContent = s; $("s-crit").parentElement.hidden = !s; };
function showLine(actor, s) {
  const now = $("now"), words = document.createElement("span");
  now.querySelector(".dot").style.setProperty("--rc", roleColor(actor?.role));
  words.textContent = s; now.lastElementChild.replaceWith(words);
}
/** How long a line stays at least. Where the bar alone names the mission, that line stays long enough to be read. */
const stay = (e) => (e.type === "mission.started" && isNarrow() ? 2800 : KEY[e.type] ? 1100 : 450);
/** Events often arrive together. Each line gets a moment on the bar; when they pile up, the lesser ones are skipped. */
const lines = [];
let lineAt = 0, lineFor = 0;
function setNow(e, live) {
  if (!live) { lines.length = 0; nowEv = e; showLine(e.actor || lastStrategist(), text(e)); lineAt = performance.now(); lineFor = stay(e); return; }
  lines.push(e);
  while (lines.length > 3) { const i = lines.findIndex((x) => !KEY[x.type]); lines.splice(i < 0 ? 0 : i, 1); }
}
function stepLines(now) {
  if (!lines.length || now - lineAt < lineFor) return;
  nowEv = lines.shift(); lineAt = now; lineFor = stay(nowEv);
  showLine(nowEv.actor || lastStrategist(), text(nowEv));
}
function flushLines() { if (lines.length) { nowEv = lines[lines.length - 1]; lines.length = 0; showLine(nowEv.actor || lastStrategist(), text(nowEv)); } }
function apply(e, live) {
  const d = e.data || {};
  if (choreo) choreo.apply(e, live);
  const sub = d.subtask != null ? subtasks.get(String(d.subtask)) : null;
  switch (e.type) {
    case "call.done":
      calls++;
      if (d.quota && e.actor?.provider) quotas.set(e.actor.provider, d.quota);
      break;
    case "plan.ready":
      plan = d;
      subtasks.clear();
      (d.subtasks || []).forEach((s) => subtasks.set(String(s.id), { ...s, state: "wait", model: "" }));
      criteria = (d.acceptance || []).map((c) => ({ ...c, met: null }));
      ver.plan++;
      break;
    case "subtask.assigned": case "subtask.retry":
      if (sub) { sub.state = "work"; sub.model = e.actor?.model || sub.model; ver.plan++; }
      break;
    case "subtask.done":
      if (sub) { sub.state = "done"; sub.model = e.actor?.model || sub.model; ver.plan++; }
      break;
    case "subtask.failed":
      if (sub) { sub.state = "fail"; ver.plan++; }
      break;
    case "audit.verdict":
      criteria = (d.criteria || []).map((c) => ({ ...c }));
      if (criteria.length) setCrit(`${criteria.filter((c) => c.met).length}/${criteria.length}`);
      ver.plan++;
      break;
    case "question.asked":
      if (src.kind === "live" && d.interactive && Date.now() < deadline(e)) showQuestion(e);      // also after a reload, while it is still open
      break;
    case "question.answered":
      if (live) answerQuestion(e); else hideQuestion();
      break;
    case "mission.finished":
      finished = d;
      calls = d.calls ?? calls;
      setCrit(d.criteria_total ? `${d.criteria_met}/${d.criteria_total}` : "");
      ver.result++;
      hideQuestion();
      if (live && panel !== "result") badge(true);
      break;
    default: break;
  }
  if (e.type !== "call.done") setNow(e, live);
  if (KEY[e.type]) addCard(e, live);
  if (live && (KEY[e.type] || e.type === "plan.ready")) announce(text(e));
  ver.log++;
  if (openFig && e.actor?.model && (openFig.id === figureId(e.actor) || openFig.info?.provider === e.actor.provider)) dossierDirty = true;
}
function drain(live) {
  let n = 0;
  while (idx < events.length && events[idx].v <= v) { apply(events[idx++], live); n++; }
  return n;
}
function seek(vv) {
  if (src.kind === "live" || !events.length) return;
  vv = Math.max(0, Math.min(VEND, vv));
  // nothing happens between here and there: only the clock moves
  if (idx > 0 && idx <= events.length && events[idx - 1].v <= vv && (idx >= events.length || events[idx].v > vv)) { v = vv; flushLines(); return; }
  const keep = pinned ? pinned.f : null;
  v = vv; idx = 0;
  if (choreo) choreo.reset();
  resetDerived();
  drain(false);
  if (choreo) choreo.settle();
  if (keep) { const c = cards.find((x) => x.f === keep); if (c) { pinned = c; c.el.classList.add("pinned"); } }   // the camera stays with them
  dossierDirty = true;
}
/** Dims the scene, changes it, and lights it again, so a restart or another mission is not a hard cut. */
let veils = 0, rounds = 0;
function veil(change) {
  const mine = ++veils;
  if (reduceQ.matches || !table) { change(); return Promise.resolve(); }
  document.body.classList.add("veil");
  return new Promise((done) => setTimeout(() => {
    try { if (mine === veils) change(); }
    finally { requestAnimationFrame(() => requestAnimationFrame(() => { if (mine === veils) document.body.classList.remove("veil"); done(); })); }
  }, 190));
}
const restart = () => veil(() => { seek(0); setPlaying(true); });
function setTransport(on) { $("play").disabled = !on; $("restart").disabled = !on; }
function setPlaying(p) {
  playing = p;
  const b = $("play");
  b.innerHTML = p ? ICON.pause : ICON.play;
  b.setAttribute("aria-label", p ? L().pause : L().play);
  b.title = p ? L().pauseTitle : L().playTitle;
  if (!p) flushLines();
  if (table) table.rest(!p && src.kind !== "live");      // paused and left alone, the board may come to rest
}

// ---------------------------------------------------------------- language
let curTask = null;
function setTitle(task) {
  if (task !== undefined) curTask = task;
  if (curTask === null) return;
  document.title = `${question && !qDone ? L().asking : (curTask || L().mission).slice(0, 60)} | Legion of One`;
}
/** The title line: the task, and whether this is a recorded demo. */
function setTask(task) {
  const el = $("task"), demo = src.kind === "demo";
  el.textContent = task || ""; el.title = task || "";
  if (demo && task) { const b = document.createElement("b"); b.textContent = L().demo; el.prepend(b); }
}
/** Switch the HUD's language; when it changes, every word on screen is written again. */
function useLang(l) { if (setLang(l)) relabel(); }
function relabel() {
  applyStatic();
  setPlaying(playing);
  const btn = $("sendBtn"); if (btn.disabled) btn.textContent = L().sending;
  if (nowEv) showLine(nowEv.actor || lastStrategist(), text(nowEv));
  else if (events.length) showLine(null, L().assembles);
  setTitle(); setTask($("task").title); labelWatch();
  if (lostAt != null) showLine(null, L().lost);
  if (stage.classList.contains("flat")) flat(stage.dataset.why);
  cards.forEach(wordCard);
  labelQuestion();
  drawerKey = ""; renderDrawer();
  if (openFig) dossierDirty = true;
}

// ---------------------------------------------------------------- loading sources
let loadSeq = 0, pendingAt = null;
function stopFollowing() { if (following) { following.abort(); following = null; } }
function setUrl(params) {
  const u = new URL(location.href);
  ["demo", "log", "mission", "replay"].forEach((k) => u.searchParams.delete(k));
  if (!FOLLOW) Object.entries(params).forEach(([k, val]) => u.searchParams.set(k, val));      // a page that follows shows the newest after a reload
  history.replaceState(null, "", u);
}
function startReplay(list, s) {
  stopFollowing();
  document.body.classList.remove("is-live");
  setTransport(true);
  closeDossier(false);
  src = s; labelWatch();
  goals.clear(); lostAt = null;
  events = []; idx = 0; v = 0;                          // a shorter mission after a longer one starts clean
  for (const e of list) { stamp(e, events[events.length - 1]); events.push(e); }
  VEND = events[events.length - 1].v;
  callsKnown = events.some((e) => e.type === "call.done");
  useLang(chooseLang(s.kind === "demo" ? { demo: s.id } : { task: events[0].data.task }));
  mount(events[0].data.roster || []);
  setTask(events[0].data.task);
  setTitle(events[0].data.task || "");
  hasPlan = events.some((e) => e.type === "plan.ready");
  ver.squad++; ver.missions++;
  rounds = 0;
  setPlaying(!(reduceQ.matches && s.kind === "demo"));   // with reduced motion a demo waits for the play button
  seek(0);
}
async function openSource(s) {
  const mine = ++loadSeq;
  clearTimeout(nextTimer); if (offer === s.id) offerWatch(null);
  try {
    if (s.kind === "live") { await followLive(s.id); return; }
    let list;
    if (s.kind === "demo") {
      const demo = DEMOS.find((x) => x.id === s.id) || DEMOS[0];
      list = parseJsonl(await (await fetch(demo.url, { cache: "no-cache" })).text());
      s = { kind: "demo", id: demo.id, loop: true };
      setUrl(s.id === defaultDemo() ? {} : { demo: s.id });
    } else if (s.kind === "log") {
      list = parseJsonl(await (await api(`/v1/logs/${encodeURIComponent(s.id)}`)).text());
      setUrl({ log: s.id });
    } else if (s.kind === "file") {
      const res = await fetch(s.id, { cache: "no-cache" });
      if (!res.ok) throw new Error(String(res.status));
      list = parseJsonl(await res.text());
    }
    if (mine !== loadSeq) return;
    list = list.slice(Math.max(0, list.findIndex((e) => e.type === "mission.started")));
    if (!list.length || list[0].type !== "mission.started") throw new Error("not a mission log");
    await veil(() => startReplay(list, s));
    if (mine !== loadSeq) return;
    if (pendingAt != null) {             // ?at=<seconds>: open paused at that moment of the mission
      const e = events.find((x) => x.t >= pendingAt);
      seek(e ? e.v : VEND); setPlaying(false); pendingAt = null;
    } else if (s.atEnd) {                // nothing is running: show how the last one ended, not a performance of it
      seek(VEND); setPlaying(false);
      if (s.waiting) showLine(null, L().waiting);
      else if (events[events.length - 1].type !== "mission.finished") showLine(null, L().cut);
    }
  } catch (e) {
    if (e.status !== 401) console.error(e);
    if (mine !== loadSeq) return;
    if (e.status === 401) { if (events.length) toast(L().needToken); else locked(s); return; }
    if (events.length) toast(L().loadFail);
    else { setTransport(false); showLine(null, L().loadFail); flat("load"); }
  }
}
async function followLive(id) {
  stopFollowing();
  const ac = new AbortController(); following = ac;
  closeDossier(false);
  src = { kind: "live", id }; labelWatch();
  if (noneYet) { noneYet = false; hideTip(); tipTimer = null; }                // "no mission yet" is no longer true
  events = []; idx = 0; v = 0; VEND = 0; callsKnown = true; goals.clear();
  lastNews = quietFrom = performance.now(); lostAt = null;
  document.body.classList.add("is-live");
  setTransport(false);
  $("livePill").classList.remove("lost");
  const known = missionsData.live.find((m) => m.id === id);
  if (known && known.task) useLang(chooseLang({ task: known.task }));
  setUrl({ mission: id });
  hasPlan = false;
  refreshMissions();
  let tries = 0, ended = false, gone = false;
  while (!ended && !ac.signal.aborted && tries < 6) {
    try {
      const after = events.length ? events[events.length - 1].seq || 0 : 0;
      const res = await api(`/v1/missions/${encodeURIComponent(id)}/events?after=${after}`, { signal: ac.signal });
      tries = 0; if (after) connection(true);
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut, stale = false;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut); buf = buf.slice(cut + 2);
          let name = "message", data = "";
          block.split("\n").forEach((ln) => { if (ln.startsWith("event:")) name = ln.slice(6).trim(); else if (ln.startsWith("data:")) data += ln.slice(5).trim(); });
          if (name === "end") { ended = true; break; }
          if (data) { connection(true); stale = onLiveEvent(JSON.parse(data)) || stale; }
        }
        if (stale && choreo) choreo.settle();
        if (ended) break;
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      // the server no longer knows it (it was started again): the recording has what happened
      if (e.status === 404) { following = null; document.body.classList.remove("is-live"); setTransport(true); return openSource({ kind: "log", id, atEnd: events.length > 0 }); }
      if (e.status === 401 || e.status === 403) return locked({ kind: "live", id });
    }
    if (!ended && !ac.signal.aborted) { connection(false); tries++; gone = tries >= 6; if (!gone) await new Promise((r) => setTimeout(r, 1500 * tries)); }
  }
  if (!ac.signal.aborted) endLive(gone);
}
/** The line to the server went down or came back: the clock stops and the bar says so. */
function connection(up) {
  if (up === (lostAt == null)) return;
  lostAt = up ? null : v;
  $("livePill").classList.toggle("lost", !up);
  if (!up) { lines.length = 0; showLine(null, L().lost); announce(L().lost); }
  else if (nowEv) showLine(nowEv.actor || lastStrategist(), text(nowEv));
}
/** One event from the stream. Returns true when it was history (applied without animation). */
function onLiveEvent(e) {
  if (events.length && e.seq && e.seq <= (events[events.length - 1].seq || 0)) return false;
  if (e.type === "mission.started" && !events.length) {
    useLang(chooseLang({ task: e.data.task }));
    mount(e.data.roster || []);
    setTask(e.data.task);
    setTitle(e.data.task || "");
    resetDerived();
    liveT0 = Date.parse(e.ts);
    ver.squad++;
  }
  lastNews = quietFrom = performance.now(); if (table) table.rest(false);
  stamp(e, events[events.length - 1]);
  events.push(e);
  VEND = e.v;
  if (e.type === "plan.ready") hasPlan = true;
  const fresh = Date.now() - Date.parse(e.ts) < 6000;
  if (idx === events.length - 1) { apply(e, fresh); idx++; }
  return !fresh;
}
function endLive(gone) {
  following = null; lostAt = null;
  src = { kind: "log", id: src.id, ended: true, gone };
  document.body.classList.remove("is-live");
  setTransport(true);
  refreshMissions();
  const why = gone ? (FOLLOW ? L().goneFollow : L().gone) : L().notRunning;
  if (!events.length) { setTransport(false); showLine(null, why); if (!gone) toast(why); if (!table) flat("load"); return; }
  VEND = events[events.length - 1].v;
  v = VEND;
  setPlaying(false);
  hideQuestion();
  if (gone) { showLine(null, why); announce(why); } else nextUp();
}

// ---------------------------------------------------------------- timeline track
const wrap = $("trackwrap"), fillEl = $("fill"), clockEl = $("clock");
/** Moments the arrow keys step between. */
function moment(e) { return !(e.type === "call.done" || e.type === "stage.started" || (!e.actor && e.type !== "mission.finished" && e.type !== "mission.started")); }
function span() { return src.kind === "live" ? Math.max(1, v) : Math.max(0.001, VEND); }
let scrub = false, scrubX = null, peekX = null;
const timeAtX = (x) => { const r = wrap.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * VEND; };
const seekable = () => src.kind !== "live" && events.length > 0;
wrap.addEventListener("pointerdown", (ev) => {
  if (!seekable()) return;
  scrub = true; wrap.classList.add("held"); wrap.setPointerCapture(ev.pointerId); scrubX = peekX = ev.clientX;
});
wrap.addEventListener("pointermove", (ev) => { if (!seekable()) return; if (scrub) scrubX = ev.clientX; if (scrub || ev.pointerType !== "touch") peekX = ev.clientX; });
const drop = (ev) => { if (scrub && ev.type === "pointerup" && seekable()) seek(timeAtX(ev.clientX)); scrub = false; wrap.classList.remove("held"); if (ev.pointerType === "touch") peekX = null; };
wrap.addEventListener("pointerup", drop); wrap.addEventListener("pointercancel", drop);
wrap.addEventListener("pointerleave", () => { if (!scrub) peekX = null; });
/** The bubble over the bar: the time under the pointer and what happened there. */
const peek = $("peek");
let peeked = -1;
function stepPeek() {
  const on = peekX != null && seekable();
  peek.classList.toggle("on", on);
  if (!on) return;
  const at = timeAtX(peekX), r = wrap.getBoundingClientRect();
  let i = -1; for (let k = 0; k < events.length && events[k].v <= at; k++) if (moment(events[k]) || k === 0) i = k;
  if (i !== peeked) { peeked = i; peek.lastElementChild.textContent = i >= 0 ? text(events[i]) : ""; peek.style.setProperty("--rc", roleColor(events[i]?.actor?.role)); }
  peek.firstElementChild.textContent = mmss(realAt(at));
  const half = peek.offsetWidth / 2 + 8, x = Math.max(half, Math.min(innerWidth - half, Math.max(r.left, Math.min(r.right, peekX)))) - r.left;
  peek.style.transform = `translate(${x.toFixed(1)}px, 0) translateX(-50%)`;
}
/** Jump to the previous / next moment. Pressed again while the mission plays, it walks on from where it last landed. */
let stepAt = 0, stepV = 0, holdTill = 0;
function step(dir) {
  if (!seekable()) return;
  const now = performance.now(), from = now - stepAt < 1500 ? stepV : dir < 0 && playing ? v - Math.max(0.5, rate() * 0.6) : v;
  const vs = events.filter(moment).map((e) => e.v);
  const to = (dir > 0 ? vs.find((x) => x > from + 0.01) : [...vs].reverse().find((x) => x < from - 0.01)) ?? (dir > 0 ? VEND : 0);
  stepAt = now; stepV = to; holdTill = now + 900;        // long enough to read the line before the mission runs on
  seek(to);
}
wrap.addEventListener("keydown", (ev) => {
  if (ev.shiftKey) return;                              // with Shift the arrows turn the board
  if (ev.key === "ArrowRight" || ev.key === "ArrowUp") { ev.preventDefault(); step(1); }
  else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") { ev.preventDefault(); step(-1); }
  else if (ev.key === "Home") { ev.preventDefault(); seek(0); }
  else if (ev.key === "End") { ev.preventDefault(); seek(VEND); }
});

// ---------------------------------------------------------------- transport and speed
$("play").addEventListener("click", togglePlay);
$("restart").addEventListener("click", () => { if (seekable()) restart(); });
function togglePlay() {
  if (src.kind === "live") return;
  if (!playing && v >= VEND - 0.01) { restart(); return; }
  setPlaying(!playing);
}
document.querySelectorAll("#speed button").forEach((b) => b.addEventListener("click", () => {
  speed = b.dataset.speed;
  document.querySelectorAll("#speed button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
}));

// ---------------------------------------------------------------- drawer
const drawer = $("drawer");
let panel = null, drawerKey = "";
const scrolls = {};                                    // each panel remembers where it was read to
const lensFor = (name) => document.querySelector(`[data-panel="${name}"]`);
function badge(on) { lensFor("result").querySelector(".badge").hidden = !on; }
function openPanel(name) {
  if (panel) scrolls[panel] = drawer.scrollTop;
  const was = panel; panel = panel === name ? null : name;
  document.body.classList.toggle("panel-open", !!panel);
  document.querySelectorAll("[data-panel]").forEach((x) => { const on = x.dataset.panel === panel; x.setAttribute("aria-pressed", String(on)); x.setAttribute("aria-expanded", String(on)); });
  drawer.hidden = !panel;
  if (panel === "result") badge(false);
  if (panel === "missions") { mayAsk(); tipDone("start"); refreshMissions(); }
  drawerKey = ""; renderDrawer();
  if (panel) {
    drawer.scrollTop = scrolls[panel] || 0;
    if (panel === "log") followRow(true);
    if (was) { drawer.classList.remove("swap"); void drawer.offsetWidth; drawer.classList.add("swap"); }     // new words fade in, the glass stays
    if (openEl && (isNarrow() || openEl.offsetLeft - panelRight() < 160)) closeDossier(false);
  }
  fitBoard();
  if (focusFig && table && table.following) focusOn(focusFig);
  if (was === "result" && !panel) takeOffer();
}
document.querySelectorAll("[data-panel]").forEach((b) => b.addEventListener("click", () => openPanel(b.dataset.panel)));
function renderDrawer() {
  if (!panel) return;
  const key = panel === "log" ? `log:${ver.log}:${v}` : `${panel}:${ver[panel]}`;
  if (key === drawerKey) return;
  drawerKey = key;
  if (panel === "log" && logSet === events && drawer.querySelector("ol")) { stepLog(); return; }
  const html = { missions: missionsHtml, log: logHtml, plan: planHtml, result: resultHtml, squad: squadHtml }[panel]();
  const top = drawer.scrollTop, at = drawer.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
  drawer.innerHTML = html;
  if (at) { const k = Object.keys(at)[0], b = k && drawer.querySelector(`[data-${k}="${CSS.escape(at[k])}"]`); if (b) b.focus({ preventScroll: true }); }
  if (panel === "plan" || panel === "squad" || panel === "missions") drawer.scrollTop = top;
  drawer.setAttribute("aria-label", L().panels[panel]);
  if (panel === "log") { logSet = events; logRows = events.length; stepLog(); }
}
const dotFor = (role) => `<i class="dot" style="--rc:${roleColor(role)}"></i>`;
// The timeline list: every event of a recorded mission, the ones still to come dimmed; a live one grows at the end.
let logSet = null, logRows = 0, rowNow = null;
const logRow = (e, i) => (e.type === "call.done" ? "" : `<li><button class="pick row" type="button" data-i="${i}"><time>${mmss(e.t)}</time>${dotFor((e.actor || lastStrategist() || {}).role)}<span><b>${esc(text(e))}</b>${e.actor?.model ? `<small>${esc(e.actor.model)}</small>` : ""}</span></button></li>`);
function logHtml() {
  const T = L(); rowNow = null;
  if (!events.length) return `<h2>${T.panels.log}</h2><p class="empty">${T.logEmpty}</p>`;
  return `<h2>${T.panels.log}</h2><ol>${events.map(logRow).join("")}</ol>`;
}
/** Marks the row the mission has come to, and keeps it in sight unless the reader has scrolled elsewhere. */
function stepLog() {
  const ol = drawer.querySelector("ol"); if (!ol) return;
  if (events.length > logRows) { ol.insertAdjacentHTML("beforeend", events.slice(logRows).map((e, k) => logRow(e, logRows + k)).join("")); logRows = events.length; }
  let i = idx - 1; while (i > 0 && events[i].type === "call.done") i--;
  const row = ol.querySelector(`[data-i="${i}"]`);
  if (row === rowNow) return;
  const seen = !rowNow || inSight(rowNow);
  if (rowNow) rowNow.removeAttribute("aria-current");
  rowNow = row; if (row) row.setAttribute("aria-current", "true");
  ol.querySelectorAll(".row").forEach((x) => x.classList.toggle("ahead", Number(x.dataset.i) > i));
  if (seen) followRow(false);
}
function inSight(row) { const r = row.getBoundingClientRect(), d = drawer.getBoundingClientRect(); return r.bottom > d.top + 20 && r.top < d.bottom - 20; }
function followRow(now) {
  if (!rowNow) return;
  const r = rowNow.getBoundingClientRect(), d = drawer.getBoundingClientRect(), y = drawer.scrollTop + r.top - d.top - d.height * 0.45;
  drawer.scrollTo({ top: Math.max(0, y), behavior: now || reduceQ.matches ? "auto" : "smooth" });
}
/** A row was chosen: go to that moment and look at who acted. */
function toRow(i) {
  const e = events[i]; if (!e) return;
  if (seekable()) { setPlaying(false); seek(e.v); }
  const c = cards.find((x) => x.e === e), f = c ? c.f : figureFor(e.actor);
  if (isNarrow()) openPanel(panel);
  if (c) pin(c); else if (f) { pin(null); focusOn(f); }
}
function planHtml() {
  const T = L();
  if (!plan) return `<h2>${T.panels.plan}</h2><p class="empty">${T.planEmpty}</p>`;
  const WORD = T.subState;
  const subs = [...subtasks.values()].map((s) => `<div class="sub">${dotFor(s.role)}<div><b>${esc(goalText(s.goal))}</b><small><span>${esc(T.subTag(s.id, lang === "zh" ? roleWord(s.role) : s.role))}</span><em class="${s.state}">${WORD[s.state] || s.state}</em>${s.model ? `<span>${esc(s.model)}</span>` : ""}</small></div></div>`).join("");
  const crits = criteria.map((c) => {
    const cls = c.met === true ? "met" : c.met === false ? "miss" : "";
    return `<div class="crit ${cls}">${c.met === true ? ICON.met : c.met === false ? ICON.miss : ICON.open}<span>${esc(c.text)}${c.note && c.met === false ? `<small>${esc(c.note)}</small>` : ""}</span></div>`;
  }).join("");
  return `<h2>${T.panels.plan}</h2>${plan.understanding ? `<h3>${T.objective}</h3><p>${esc(plan.understanding)}</p>` : ""}<h3>${T.subtasks}</h3>${subs || `<p class="empty">${T.none}</p>`}<h3>${T.acceptance}</h3>${crits || `<p class="empty">${T.noneGiven}</p>`}`;
}
function resultHtml() {
  const T = L();
  if (!finished) return `<h2>${T.panels.result}</h2><p class="empty">${T.resultEmpty}</p>`;
  const cls = finished.status === "accomplished" ? "ok" : finished.status === "failed" ? "bad" : "gaps";
  const copy = finished.text ? `<button class="copy press" type="button" data-copy>${T.copy}</button>` : "";
  const body = finished.text ? md(finished.text.replace(/^\s*>\s*(\*\*)?\s*(⚠️?|✅|❌)[^\n]*\n+/, "")) : `<p>${T.resultOld}</p>`;
  return `<h2>${T.panels.result}</h2>${copy}<p class="status ${cls}"><i></i>${esc(status(finished.status) || finished.status)}${esc(critText(finished, "met"))}</p><div class="md">${body}</div>`;
}
function squadHtml() {
  const rows = roster.flatMap((r) => (r.ready || []).map((m) => {
    const id = `${r.role}|${m.provider}|${m.model}`;
    return `<li><button class="pick press" type="button" data-fig="${esc(id)}">${dotFor(r.role)}<span><b>${esc(lang === "zh" ? roleName(r) : r.name || r.role)}</b><small>${esc(m.model)}</small></span><span class="st">${esc(m.family || "")}</span></button></li>`;
  })).join("");
  const T = L();
  return `<h2>${T.panels.squad}</h2>${rows ? `<ul class="rows">${rows}</ul><p class="hint">${T.squadHint}</p>` : `<p class="empty">${T.squadEmpty}</p>`}`;
}
/** Puts words on the clipboard; the older way too, since an app that shows this page in a frame may forbid the newer one. */
async function toClipboard(words) {
  try { await navigator.clipboard.writeText(words); return true; } catch (e) { /* not allowed here */ }
  const t = document.createElement("textarea"), back = document.activeElement;
  t.value = words; t.readOnly = true; t.className = "vh"; document.body.append(t); t.select();
  let done = false; try { done = document.execCommand("copy"); } catch (e) { /* nor this */ }
  t.remove(); if (back && back.focus) back.focus({ preventScroll: true });
  return done;
}
/** The deliverable as it was written, without the battle log. Where copying is forbidden altogether, the text is selected instead. */
async function copyResult(b) {
  const words = finished.text.replace(/\s*<details>[\s\S]*?<\/details>\s*/g, "\n").trim() + "\n";
  if (!(await toClipboard(words))) { const g = getSelection(); g.removeAllRanges(); const range = document.createRange(); range.selectNodeContents(drawer.querySelector(".md")); g.addRange(range); toast(L().selected); return; }
  b.textContent = L().copied; announce(L().copied);
  setTimeout(() => { if (b.isConnected) b.textContent = L().copy; }, 2000);
}
drawer.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-new]")) { openComposer(); return; }
  const cb = ev.target.closest("[data-copy]"); if (cb) { copyResult(cb); return; }
  const lb = ev.target.closest("[data-lang]"); if (lb) { keepLang(lb.dataset.lang); useLang(lb.dataset.lang); return; }
  const more = ev.target.closest("[data-more]"); if (more) { shownRows[more.dataset.more] += 20; ver.missions++; renderDrawer(); return; }
  const row = ev.target.closest("[data-i]");
  if (row) { toRow(Number(row.dataset.i)); return; }
  const fb = ev.target.closest("[data-fig]");
  if (fb) { openDossierById(fb.dataset.fig); return; }
  const mb = ev.target.closest("[data-src]");
  if (mb) { mayAsk(); const [kind, ...rest] = mb.dataset.src.split(":"); openSource({ kind, id: rest.join(":") }); if (isNarrow()) openPanel(panel); }
});

// missions: demos, live ones, recorded logs
let missionsData = { live: [], logs: [], error: "" };
const sources = new Map();                             // who runs a mission: "legion", or the agent that reported it
async function refreshMissions() {
  if (!server) return;
  try {
    const [ms, logs] = await Promise.all([api("/v1/missions").then((r) => r.json()), api("/v1/logs?limit=200").then((r) => r.json())]);
    missionsData = { live: (ms.missions || []).filter((m) => m.status === "running"), logs: logs.logs || [], error: "" };
    for (const m of ms.missions || []) sources.set(m.id, m.source);
  } catch (e) { missionsData.error = e.status === 401 ? "needToken" : "noServer"; }
  ver.missions++;
  renderDrawer();
}
function whenOf(x) {
  const m = /^m_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(x.id || "");
  const d = x.started ? new Date(x.started) : m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null;
  if (!d || isNaN(d)) return "";
  return d.toLocaleString(lang === "zh" ? "zh-CN" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
const shownRows = { own: 20, agents: 10 };
function missionsHtml() {
  const cur = `${src.kind}:${src.id}`;
  const row = (key, title, sub, st, stCls = "") => `<li><button class="pick press" type="button" data-src="${esc(key)}" aria-current="${key === cur || (src.kind === "log" && key === `live:${src.id}`)}"><i class="dot" style="--rc:var(--brass)"></i><span><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="st ${stCls}">${esc(st)}</span></button></li>`;
  const T = L();
  let out = `<h2>${T.panels.missions}</h2>`;
  // Most missions come from the agent the user already talks to; sending one from here is the spare way in.
  if (!embedded) out += `<button class="btn btn-ghost new-mission press" type="button" data-new>${T.newMission}</button>`;
  if (server) {
    if (missionsData.live.length) out += `<h3>${T.liveH}</h3><ul class="rows">${missionsData.live.map((m) => row(`live:${m.id}`, m.task || m.id, whenOf(m), T.live, "live")).join("")}</ul>`;
    // an agent makes a mission of every prompt: they stand apart, so the reader's own do not drown in them
    const logs = missionsData.logs.filter((l) => !missionsData.live.some((m) => m.id === l.id)), mine = (l) => !l.source || l.source === "legion";
    const list = (all, k) => `<ul class="rows">${all.slice(0, shownRows[k]).map((l) => row(`log:${l.id}`, l.task || l.id, whenOf(l), status(l.status) || l.status || "")).join("")}</ul>${all.length > shownRows[k] ? `<button class="more press" type="button" data-more="${k}">${T.more}</button>` : ""}`;
    const own = logs.filter(mine), theirs = logs.filter((l) => !mine(l));
    if (own.length || !theirs.length) out += `<h3>${T.recorded}</h3>${own.length ? list(own, "own") : `<p class="empty">${missionsData.error ? T[missionsData.error] : embedded ? T.noMissions : T.noMissionsHere}</p>`}`;
    if (theirs.length) out += `<h3>${T.agentsH}</h3>${list(theirs, "agents")}`;
  }
  out += `<h3>${T.demosH}</h3><ul class="rows">${DEMOS.map((d) => row(`demo:${d.id}`, demoTitle(d), demoNote(d), "")).join("")}</ul>`;
  if (!server) out += `<p class="hint">${T.demosHint}</p>`;
  return `${out}<p class="langs" role="group" aria-label="${T.language}">${[["zh", "中文"], ["en", "English"]].map(([k, name]) => `<button class="press" type="button" lang="${k}" data-lang="${k}" aria-pressed="${k === lang}">${name}</button>`).join("")}</p>`;
}

// the result: a small, safe markdown subset. Everything is escaped first; only the tags written here come out.
const linkTo = (u, t) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;
function inline(s) {
  const kept = [], keep = (h) => `\u0000${kept.push(h) - 1}\u0000`;                 // code and links are set aside, so nothing inside them is styled
  let o = esc(String(s).replace(/\u0000/g, ""));
  o = o.replace(/`([^`]+)`/g, (m, t) => keep(`<code>${t}</code>`));
  o = o.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => keep(linkTo(u, t)));
  o = o.replace(/https?:\/\/[^\s<>()（）「」，。；、！？\u0000]+/g, (u) => { const tail = (u.match(/(?:[.,;:!?]|&quot;|&#39;)+$/) || [""])[0]; const url = u.slice(0, u.length - tail.length); return keep(linkTo(url, url)) + tail; });
  o = o.replace(/&lt;br\s*\/?&gt;/gi, "<br>").replace(/\*\*([^*]+(?:\*[^*]+)*)\*\*/g, "<b>$1</b>").replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, "$1<em>$2</em>").replace(/~~([^~]+)~~/g, "<s>$1</s>");
  for (let i = 0; i < 3 && o.includes("\u0000"); i++) o = o.replace(/\u0000(\d+)\u0000/g, (m, k) => kept[+k]);
  return o;
}
const checkItem = (t) => { const m = /^\[( |x|X)\]\s+(.*)/.exec(t); return m ? `<span class="tick">${m[1] === " " ? ICON.open : ICON.met}</span>${inline(m[2])}` : inline(t); };
function md(src) {
  const out = [];
  let list = null, rows = null, code = null, gap = false;
  const flush = () => {
    if (list) { out.push(`<${list.t}${list.t === "ol" && list.start !== 1 ? ` start="${list.start}"` : ""}>${list.items.map((i) => `<li>${i.map((t, k) => (k ? `<br>${inline(t)}` : checkItem(t))).join("")}</li>`).join("")}</${list.t}>`); list = null; }
    if (rows) {
      const body = rows.filter((r) => !/^\s*\|?\s*:?-{2,}[\s|:-]*$/.test(r));
      const cells = (r) => r.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
      out.push('<div class="tbl"><table>' + body.map((r, i) => "<tr>" + cells(r).map((c) => (i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join("") + "</tr>").join("") + "</table></div>");
      rows = null;
    }
  };
  const item = (t, start, text) => { if (!list || list.t !== t) { flush(); list = { t, start, items: [] }; } list.items.push([text]); };
  for (const raw of String(src || "").split("\n")) {
    const l = raw.trimEnd();
    let m;
    if (code) { if (/^\s*(```|~~~)/.test(l)) { out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); code = null; } else code.push(raw); continue; }
    if (/^\s*(```|~~~)/.test(l)) { flush(); code = []; continue; }
    if (!l.trim()) { if (rows) flush(); gap = true; continue; }                       // a blank line inside a list does not end it
    const after = gap; gap = false;
    if (/^\s*\|.*\|\s*$/.test(l)) { if (list) flush(); (rows = rows || []).push(l); continue; }
    if (rows) flush();
    if (l.trim() === "<details>" || l.trim() === "</details>") { flush(); out.push(l.trim()); continue; }
    if ((m = l.match(/^<summary>(.*)<\/summary>$/))) { flush(); out.push(`<summary>${esc(m[1])}</summary>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push("<hr>"); continue; }
    if ((m = l.match(/^\s*(#{1,6})\s+(.*)/))) { flush(); out.push(`<h3>${inline(m[2])}</h3>`); continue; }
    if ((m = l.match(/^\s*>\s?(.*)/))) { flush(); if (m[1].trim()) out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if ((m = l.match(/^\s*[-*+]\s+(.*)/))) { item("ul", 1, m[1]); continue; }
    if ((m = l.match(/^\s*(\d+)[.)]\s+(.*)/))) { item("ol", +m[1], m[2]); continue; }
    if (list && (/^\s{2,}\S/.test(raw) || !after)) { list.items.at(-1).push(l.trim()); continue; }      // more of the same point
    flush();
    out.push(`<p>${inline(l)}</p>`);
  }
  if (code) out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
  flush();
  return out.join("");
}

// ---------------------------------------------------------------- the question card (live, interactive missions)
const qcard = $("qcard");
let qTimer = null, qSeq = 0, qActor = null, qDone = null;
function hideQuestion() { clearInterval(qTimer); qTimer = null; qcard.hidden = true; qcard.replaceChildren(); question = null; qActor = null; qDone = null; document.body.classList.remove("asking"); setTitle(); }
const whoAsks = (a, d) => L().asks(roleName(a)) + (d && d.of > 1 ? L().qOf(d.number, d.of) : "");
/** The card's own words, in the current language. */
function labelQuestion() {
  if (qcard.hidden) return;
  const T = L();
  const who = qcard.querySelector(".q-who span"); if (who) who.textContent = whoAsks(qActor, question);
  qcard.querySelectorAll(".def").forEach((x) => { x.textContent = T.def; });
  const inp = qcard.querySelector(".other input"); if (inp) { inp.placeholder = T.otherPh; inp.setAttribute("aria-label", T.otherAria); }
  const ob = qcard.querySelector(".other button"); if (ob) ob.textContent = T.answer;
  if (qDone) qcard.querySelector(".q-foot").textContent = qDone === "auto" ? T.qAuto : T.qDone;
}
/** When the squad stops waiting for an answer. */
const deadline = (e) => (e.data.timeout_s ? Date.parse(e.ts) + e.data.timeout_s * 1000 : Infinity);
function showQuestion(e) {
  const d = e.data || {}, mine = ++qSeq;
  hideQuestion(); question = d; qActor = e.actor;
  qcard.innerHTML = `<p class="q-who">${dotFor(e.actor?.role)}<span></span></p><p class="q-text"></p><div class="opts"></div><p class="q-foot"></p>`;
  qcard.querySelector(".q-who span").textContent = whoAsks(e.actor, d);
  qcard.querySelector(".q-text").textContent = d.text || "";
  const opts = qcard.querySelector(".opts"), foot = qcard.querySelector(".q-foot");
  const send = async (answer) => {
    qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = true; });
    try { await api(`/v1/missions/${encodeURIComponent(src.id)}/answer`, { method: "POST", body: JSON.stringify({ question_id: d.id, answer }) }); }
    catch (err) { if (err.status === 409) return; toast(err instanceof TypeError ? L().noServer : String(err.message || err)); qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = false; }); }
  };
  for (const o of d.options || []) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "opt press"; b.dataset.v = o; b.textContent = o;
    if (o === d.default) { const s = document.createElement("span"); s.className = "def"; s.textContent = L().def; b.append(" ", s); }
    b.addEventListener("click", () => send(o));
    opts.appendChild(b);
  }
  if (d.allow_other) {
    const row = document.createElement("form");
    row.className = "other";
    row.innerHTML = `<input class="field" type="text" placeholder="${esc(L().otherPh)}" aria-label="${esc(L().otherAria)}"><button class="btn btn-brass press" type="submit">${esc(L().answer)}</button>`;
    row.addEventListener("submit", (ev) => { ev.preventDefault(); const val = row.querySelector("input").value.trim(); if (val) send(val); });
    qcard.insertBefore(row, foot);
  }
  qcard.hidden = false; document.body.classList.add("asking"); setTitle();
  if (d.timeout_s) {
    const end = deadline(e);
    const tick = () => {
      if (qSeq !== mine) return;
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      foot.textContent = left ? L().qWait(left) : L().qTaking;
      if (!left) { clearInterval(qTimer); qTimer = null; }
    };
    tick(); qTimer = setInterval(tick, 500);
  }
  const first = opts.querySelector("button");
  if (first && !openFig && !embedded && document.hasFocus()) first.focus({ preventScroll: true });      // never takes the keyboard from another app
}
function answerQuestion(e) {
  if (qcard.hidden) return;
  const mine = qSeq, d = e.data || {};
  clearInterval(qTimer); qTimer = null;
  qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = true; if (b.dataset.v === d.answer) b.classList.add("picked"); });
  qDone = d.auto ? "auto" : "yes"; setTitle();
  qcard.querySelector(".q-foot").textContent = d.auto ? L().qAuto : L().qDone;
  setTimeout(() => { if (qSeq === mine) hideQuestion(); }, 2400);
}

// ---------------------------------------------------------------- card ribbon
let nextBeat = 0, hovered = null, pinned = null, hoverFig = null, focusFig = null;
const cards = [];                                   // newest first
const shots = new Map();
function shot(f, pose) {
  const k = `${f.id}|${pose}`;
  if (!shots.has(k)) { try { shots.set(k, f.withPose(pose, () => table.portrait(f, 440, true).toDataURL())); } catch (e) { shots.set(k, null); } }
  return shots.get(k);
}
const figureFor = (a) => (table && a && a.model ? table.figures.get(figureId(a)) || table.ensureFigure(a) : null);
function addCard(e, animate) {
  const k = KEY[e.type](e), a = e.actor || lastStrategist() || {}, f = figureFor(a);
  const el = document.createElement("div");
  el.className = "card"; el.setAttribute("role", "listitem");
  el.style.setProperty("--rc", roleColor(a.role));
  el.innerHTML = `<button class="face" type="button" tabindex="-1" aria-pressed="false"><span class="pf"><img alt=""></span><span class="txt"><span class="word${k.heat ? " heat" : ""}"></span><span class="line"></span><span class="meta"><i class="dot"></i><time>${mmss(e.t)}</time><span></span></span></span></button>`;
  el.querySelector(".meta .dot").style.setProperty("--rc", roleColor(a.role));
  const picture = f && shot(f, k.pose);
  if (picture) el.querySelector("img").src = picture; else el.classList.add("bare");
  const asked = e.type === "question.asked" && !qcard.hidden;          // the question itself stands in front already
  const c = { el, e, a, f, color: roleColor(a.role), born: 0, present: animate && !asked && !reduceQ.matches ? 2200 : 0, cur: null, vel: {} };
  wordCard(c);
  if (c.present) {                                       // one at a time, and at most one waits: the board and its cards stay together
    const t = performance.now();
    for (const x of cards) if (x.present && x.born > t) { x.present = 0; x.born = t; nextBeat = Math.min(nextBeat, t + 1200); }
    c.born = Math.max(t, nextBeat); nextBeat = c.born + 1200; el.style.visibility = "hidden";
  }
  if (hoverQ.matches) { el.addEventListener("pointerenter", () => { hovered = c; }); el.addEventListener("pointerleave", () => { if (hovered === c) hovered = null; }); }
  el.addEventListener("focusin", () => { if (el.matches(":has(:focus-visible)")) hovered = c; }); el.addEventListener("focusout", () => { if (hovered === c) hovered = null; });
  el.addEventListener("click", () => choose(c));
  el.addEventListener("keydown", (ev) => {                 // the deck is one stop for Tab; the arrows walk through it
    const d = ev.key === "ArrowUp" ? 1 : ev.key === "ArrowDown" ? -1 : 0; if (!d) return;
    ev.preventDefault(); ev.stopPropagation(); const n = cards[cards.indexOf(c) + d]; if (n) n.el.firstChild.focus();
  });
  if (cards[0]) cards[0].el.firstChild.tabIndex = -1;
  el.firstChild.tabIndex = 0;
  ribbon.prepend(el); cards.unshift(c);
  while (cards.length > DECK + (c.present ? 1 : 0)) retire(false);      // the oldest leaves as the new one rises, see animateCards
}
const DECK = 6;
function retire(fade) {
  const old = cards.pop();
  if (fade && !reduceQ.matches) { old.el.classList.add("leaving"); old.el.inert = true; setTimeout(() => old.el.remove(), 240); } else old.el.remove();
  if (pinned === old) { pinned = null; if (!openFig && old.f) focusFig = old.f; }
  if (hovered === old) hovered = null;
}
/** A card was clicked: follow its soldier. The last card also opens what the squad delivered. */
function choose(c) {
  if (pinned === c) { pin(null); return; }
  pin(c);
  if (c.e.type === "mission.finished" && panel !== "result") openPanel("result");
}
/** A card's words, in the current language. */
function wordCard(c) {
  const k = KEY[c.e.type](c.e), a = c.a, el = c.el, C = L().card;
  el.querySelector(".word").textContent = k.word;
  el.querySelector(".line").textContent = k.line || "";
  const last = c.e.type === "mission.finished";
  el.querySelector(".meta span").textContent = last ? (c.e.data.status === "failed" ? C.why : C.read) : a.model ? C.meta(roleName(a), a.model) : roleName(a);
  el.classList.toggle("last", last);
  el.firstChild.setAttribute("aria-label", C.aria(mmss(c.e.t), k.word, k.line || ""));
}

// ---------------------------------------------------------------- cards, soldiers and the camera
function freeCentreX() {             // where the middle of the free stage sits, in -1..1, for table.follow
  if (isNarrow()) return 0;
  const left = panel ? panelRight() : rail.getBoundingClientRect().right;
  const right = openEl ? openEl.offsetLeft : ribbon.getBoundingClientRect().left;
  return ((left + Math.max(right, left + 120)) / 2 / innerWidth) * 2 - 1;
}
function focusOn(f) {
  focusFig = f;
  if (!table) return;
  // in a narrow panel the profile is a sheet from below: the soldier stands in the space above it
  const up = isNarrow() && openEl ? 1 - (rail.offsetTop + rail.offsetHeight + openEl.offsetTop) / innerHeight : 0;
  if (f) table.follow(f, isNarrow() ? (up ? 26 : 22) : 19, freeCentreX(), up); else table.release();     // letting go never undoes a view set by hand
}
function pin(c) {
  if (pinned) { pinned.el.classList.remove("pinned"); pinned.el.firstChild.setAttribute("aria-pressed", "false"); }
  pinned = c;
  if (c) { c.el.classList.add("pinned"); c.el.firstChild.setAttribute("aria-pressed", "true"); focusOn(c.f); } else if (!openFig) focusOn(null);
}
function pick(f) {
  if (!f) { closeDossier(false); pin(null); takeOffer(); return; }
  if (openFig || focusFig === f || pinned?.f === f) { openDossier(f); return; }
  const c = cards.find((x) => x.f === f);
  if (c) pin(c); else { pin(null); focusOn(f); }
}
const tetherPath = $("tether-path"), tetherEnd = $("tether-end"), tetherSvg = $("tether"), tag = $("tag");
let linkK = 0, markOn = null, tagFor = null, tagOf = null;
function link(now, dt) {
  if (!table) { tetherSvg.style.opacity = "0"; tag.classList.remove("on"); return; }
  const presenting = cards.find((c) => onShow(c, now));
  const c = openFig || (panel && isNarrow()) ? null : hovered || presenting || pinned;
  const f = c ? c.f : null;
  const markFig = openFig || f || hoverFig || focusFig;
  if (markFig !== markOn) { markOn = markFig; table.mark(markFig, markFig ? roleColor(markFig.info.role) : null); }
  linkK += ((f ? 1 : 0) - linkK) * (1 - Math.exp(-dt * 12));
  tetherSvg.style.opacity = linkK.toFixed(3);
  if (f && c) {
    const r = c.el.getBoundingClientRect(), p = table.figureScreen(f, 1.0), narrow = isNarrow();
    const ax = narrow ? r.left + r.width * 0.3 : r.left + 6, ay = narrow ? r.top + 6 : r.top + r.height / 2, mx = (ax + p.x) / 2;
    tetherPath.setAttribute("d", narrow ? `M${ax},${ay} C${ax},${(ay + p.y) / 2} ${p.x},${(ay + p.y) / 2} ${p.x},${p.y}` : `M${ax},${ay} C${mx},${ay} ${mx},${p.y} ${p.x},${p.y}`);
    tetherEnd.setAttribute("cx", p.x); tetherEnd.setAttribute("cy", p.y); tetherEnd.style.fill = c.color;
  }
  const tf = openFig || (panel && isNarrow()) ? null : hoverFig || (pinned ? pinned.f : focusFig);
  if (tf !== tagFor || tagOf !== focusFig) {
    tagOf = focusFig;
    tagFor = tf;
    if (tf) {
      tag.querySelector("b").innerHTML = `${dotFor(tf.info.role)}<span></span>`;
      tag.querySelector("b span").textContent = tf.info.roleName ? nameOf(tf.info.roleName) : roleName(tf.info);
      tag.querySelector("small").textContent = tf.info.model || "";
    }
    tag.querySelector("em").hidden = !tf || tipSeen("profile") || tf === hoverFig && tf !== focusFig;
    tag.classList.toggle("on", !!tf);
  }
  if (tf) { const p = table.figureScreen(tf, 2.25); tag.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`; }
}
/** A new card stands up in front for a moment, until it has been read or the next one rises. */
const onShow = (c, now) => c.present > 0 && now >= c.born && now - c.born < c.present && !cards.some((x) => x !== c && x.born > c.born && now >= x.born);
// The deck: the newest card stands in front at the bottom, each older one behind it shows its headline above.
// Looking at one slides the cards in front of it down, so it opens without moving itself.
function target(c, i, n, now, H, fit) {
  const T = table ? table.time : now / 1000;
  if (isNarrow()) {
    if (onShow(c, now)) return { x: -(innerWidth - 24 - ribbon.offsetWidth) / 2, y: -innerHeight * 0.17, z: 60, rx: 0, ry: 0, rz: -1.5, s: 1.04, o: 1, w: 0 };
    return { x: 0, y: 8 - i * 7, z: -i * 12, rx: 10, ry: 0, rz: -2, s: 1 - i * 0.03, o: i === 0 ? 1 : 0, w: 0.4 };   // a narrow board keeps one card
  }
  if (onShow(c, now)) return { x: -Math.max(0, Math.min(236, panel ? ribbon.offsetLeft - panelRight() - 56 : 236)), y: H * 0.16, z: 120, rx: 4, ry: -8, rz: -1.5, s: 1.14, o: 1, w: 0.2 };
  const gap = deckGap(H), y = 8 + Math.max(0, n - 1 - i) * gap;
  if (i >= fit && c !== hovered && c !== pinned) return { x: 0, y: 0, z: -i * 9, rx: 13, ry: -5, rz: -1.6, s: 0.94, o: 0, w: 0 };                 // a low window keeps the newest
  const open = hovered || pinned, k = open ? cards.indexOf(open) : -1;
  if (c === open) return { x: -16, y, z: 30, rx: 0, ry: 0, rz: 0, s: 1.02, o: 1, w: 0 };
  const room = k > i ? Math.max(0, Math.min(86, H - 148 - (8 + (n - 1) * gap))) : 0;
  return { x: 5 * Math.sin(i * 0.9 + T * 0.4), y: y + room, z: -i * 9, rx: 13 + 1.5 * Math.sin(T * 0.6 + i * 0.5), ry: -5 + 2 * Math.sin(T * 0.3 + i * 0.7),
    rz: -1.6 + 0.8 * Math.sin(T * 0.4 + i * 0.6), s: 1 - i * 0.012, o: 1, w: 0.6 };
}
const deckGap = (H) => Math.max(30, Math.min(62, (H - 160) / (DECK - 1)));
$("front").addEventListener("click", () => { if (table) table.front(); });
function animateCards(now, dt) {
  if (table) $("front").classList.toggle("on", table.turned);
  const H = ribbon.clientHeight, T = table ? table.time : now / 1000, still = reduceQ.matches, up = cards.filter((c) => now >= c.born), fit = Math.max(1, Math.floor((H - 148) / deckGap(H)) + 1);
  while (up.length > DECK) { up.pop(); retire(true); }
  const n = Math.min(up.length, fit);
  for (const c of cards) if (now < c.born) c.el.style.visibility = "hidden";
  up.forEach((c, i) => {
    const show = onShow(c, now), g = target(c, i, n, now, H, fit);
    if (!c.cur && c.present && c.f && table && !still) {   // rises out of the figure on the table
      const p = table.figureScreen(c.f, 1.3), r = ribbon.getBoundingClientRect();
      c.cur = { x: p.x - r.left - 122, y: p.y - r.top - 70, z: 0, rx: 0, ry: 0, rz: -8, s: 0.3, o: 0, w: 0 };
    }
    // critically damped springs: they start softly and keep their speed when the aim changes on the way
    const w = show ? 11 : c === hovered || c === pinned ? 20 : now - c.born < 3400 && c.present ? 9 : 15;
    if (!c.cur || still) { c.cur = { ...g }; c.vel = {}; }
    else for (const k in g) { const d = c.cur[k] - g[k], u = c.vel[k] || 0, q = (u + w * d) * dt, e = Math.exp(-w * dt); c.cur[k] = g[k] + (d + q) * e; c.vel[k] = (u - w * q) * e; }
    const q = c.cur, breath = still ? 0 : q.w * 2.4 * Math.sin(T * 1.05 + i * 0.5);
    c.el.style.transform = `translate3d(${q.x.toFixed(1)}px, ${(q.y + breath).toFixed(1)}px, ${q.z.toFixed(1)}px) rotateX(${q.rx.toFixed(2)}deg) rotateY(${q.ry.toFixed(2)}deg) rotateZ(${q.rz.toFixed(2)}deg) scale(${q.s.toFixed(3)})`;
    c.el.style.opacity = Math.max(0, Math.min(1, q.o)).toFixed(3);
    c.el.style.visibility = q.o < 0.02 ? "hidden" : "";
    c.el.style.zIndex = String(show ? 100 : 50 - i);
  });
  link(now, dt);
}

// ---------------------------------------------------------------- dossier
let openFig = null, openEl = null, dossierDirty = false, backTo = null;       // backTo: the list the profile was chosen from
function figInfo(id) {
  const [role, provider, ...rest] = id.split("|"), model = rest.join("|");
  const r = roster.find((x) => x.role === role) || {}, m = (r.ready || []).find((x) => x.model === model && x.provider === provider) || {};
  return { id, info: { role, roleName: r.name || role, avatar: r.avatar || role, color: roleColor(role), model, provider, family: m.family || "" } };
}
function openDossierById(id) {
  const base = figInfo(id);
  const f = table ? table.figures.get(id) || table.ensureFigure({ role: base.info.role, provider: base.info.provider, model: base.info.model, name: base.info.roleName, family: base.info.family }) : null;
  openDossier(f || base);
}
function portraitOf(f) {
  if (!table || !f.group) return null;
  try { return table.portrait(f, 720); } catch (e) { return null; }
}
function openDossier(f) {
  if (!f) return;
  const first = openFig !== f;
  const seen = events.slice(0, idx);
  const m = computeStats(seen, f.id, priors.get(f.id) || null);
  if (f.info.provider && quotas.has(f.info.provider)) m.live.quota = quotas.get(f.info.provider);
  let el;
  try { el = renderDossier({ ...f.info, roleName: nameOf(f.info.roleName || roleWord(f.info.role)), family: f.info.family || "", portrait: first || openEl?.lang !== lang ? portraitOf(f) : null, stats: m.stats, samples: m.samples, live: m.live }); }
  catch (e) { console.error(e); return; }
  el.lang = lang;
  dossierDirty = false;
  if (openEl && !first && openEl.lang === el.lang) {     // the same soldier: only what changed is written
    for (const q of [".d-power", ".d-live", ".d-now"]) {
      const a = openEl.querySelector(q), b = el.querySelector(q);
      if (a && b) { if (a.innerHTML !== b.innerHTML) a.replaceChildren(...b.childNodes); }
      else if (b) openEl.querySelector(".d-data").append(b); else if (a) a.remove();
    }
    return;
  }
  const hadFocus = openEl && openEl.contains(document.activeElement), byKey = document.activeElement?.matches?.(":focus-visible");
  el.querySelector(".d-close").addEventListener("click", () => closeDossier(true));
  if (openEl) { openEl.replaceWith(el); el.classList.add("next"); } else document.body.appendChild(el);
  openEl = el; openFig = f;
  document.body.classList.add("dossier-open");
  if (first) {
    if (pinned) { pinned.el.classList.remove("pinned"); pinned = null; }
    tipDone("profile");
    backTo = panel === "squad" && isNarrow() ? panel : null;
    if (panel && (isNarrow() || el.offsetLeft - panelRight() < 160)) openPanel(panel);     // no room for both
    if (table && f.group) focusOn(f);
    if (byKey) el.querySelector(".d-close").focus({ preventScroll: true });
  } else if (hadFocus) el.querySelector(".d-close").focus({ preventScroll: true });
}
function closeDossier(restore) {
  if (!openEl) return;
  const id = openFig?.id, gone = openEl;
  gone.classList.add("gone"); gone.inert = true; setTimeout(() => gone.remove(), reduceQ.matches ? 0 : 170);
  openEl = null; openFig = null;
  document.body.classList.remove("dossier-open");
  focusOn(null);
  const back = backTo; backTo = null;
  if (restore && back && !panel) openPanel(back);
  if (restore) takeOffer();
  if (restore && id) { const b = drawer.querySelector(`[data-fig="${CSS.escape(id)}"]`); if (b) b.focus(); }
}

// ---------------------------------------------------------------- new mission
const composer = $("composer");
function openComposer() {
  $("composerBody").hidden = !server; $("composerOffline").hidden = !!server;
  $("composerLede").hidden = !server;
  $("composerErr").textContent = "";
  composer.showModal();
  if (server) $("taskInput").focus();
}
composer.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => composer.close()));
composer.addEventListener("click", (ev) => { if (ev.target === composer) composer.close(); });
$("missionForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const task = $("taskInput").value.trim();
  if (!task) { $("composerErr").textContent = L().emptyTask; $("taskInput").focus(); return; }
  mayAsk(); $("composerErr").textContent = "";
  const btn = $("sendBtn");
  btn.disabled = true; btn.textContent = L().sending;
  try {
    const acceptance = $("acceptInput").value.split(/[\n;；]/).map((s) => s.trim()).filter(Boolean);
    const r = await (await api("/v1/missions", { method: "POST", body: JSON.stringify({ task, acceptance, interactive: $("askToggle").checked }) })).json();
    composer.close();
    useLang(chooseLang({ task }));
    $("taskInput").value = ""; $("acceptInput").value = "";
    if (panel && (panel !== "missions" || isNarrow())) openPanel(panel);
    openSource({ kind: "live", id: r.id });
  } catch (err) { $("composerErr").textContent = err instanceof TypeError ? L().offlineSend : L().sendFail(err.message || err); }
  btn.disabled = false; btn.textContent = L().send;
});

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (ev) => {
  if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const t = ev.target, typing = t.closest && t.closest("input, textarea, select, dialog, [contenteditable]");
  if (ev.key === "Escape") {
    if (document.querySelector("dialog[open]")) return;
    if (openEl) closeDossier(true);
    else if (pinned || focusFig) { pin(null); focusOn(null); }
    else if (panel) { const p = panel; openPanel(p); lensFor(p).focus(); }
    else if (table && table.turned) table.front();
    return;
  }
  if (typing) return;
  const onButton = t.closest && t.closest("button, summary, [role=slider]");
  if (ev.key === " " && (!onButton || t === wrap)) { ev.preventDefault(); togglePlay(); }
  else if (ev.key === "Home" && !onButton) { ev.preventDefault(); seek(0); }
  else if (table && ev.shiftKey && (ev.key === "ArrowRight" || ev.key === "ArrowLeft")) { ev.preventDefault(); table.turnBy(ev.key === "ArrowRight" ? 0.4 : -0.4); }
  else if (table && (ev.key === "+" || ev.key === "=")) { ev.preventDefault(); table.zoom(0.8); }
  else if (table && (ev.key === "-" || ev.key === "_")) { ev.preventDefault(); table.zoom(1.25); }
  else if (table && ev.key === "0") { ev.preventDefault(); table.front(); }
  else if ((ev.key === "ArrowRight" || ev.key === "ArrowLeft") && !onButton) { ev.preventDefault(); step(ev.key === "ArrowRight" ? 1 : -1); }
});

// A clicked button gives the keyboard back, so Space and the arrows keep driving the mission. Keyboard users keep their place.
addEventListener("click", (ev) => {
  if (!ev.detail) return;
  const b = ev.target.closest && ev.target.closest(".hud button, .card button");
  if (b && !b.closest("dialog, .qcard, .dossier")) b.blur();
});

// ---------------------------------------------------------------- frame loop
let lastInput = -1e9;
for (const k of ["pointerdown", "wheel", "keydown"]) addEventListener(k, () => { lastInput = performance.now(); tipDone("board"); hideTip(); }, { capture: true, passive: true });
addEventListener("pointermove", () => { lastInput = performance.now(); }, { capture: true, passive: true });
/** Someone is reading or looking around: the demo then rests at its end instead of starting over. */
const inUse = (now) => !!(panel || openFig || hovered || pinned || focusFig || scrub || (table && table.turned) || now - lastInput < 12000);
let prev = performance.now();
function tick(now) {
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  if (scrub && scrubX != null) { const at = timeAtX(scrubX); if (Math.abs(at - v) > 1e-6) seek(at); }
  if (src.kind === "live") {
    v = lostAt ?? Math.max(VEND, events.length ? (Date.now() - liveT0) / 1000 : 0);
    if (table && now - lastNews > 60000) { table.rest(true); lastNews = Infinity; }      // a long silence: the board may rest until something happens
  } else if (playing && !scrub && now > holdTill && events.length) {
    v += dt * rate();
    drain(true);
    if (v >= VEND) {
      if (!src.loop || inUse(now) || rounds >= 2) { v = VEND; setPlaying(false); }      // three times through, then the demo rests
      else if (v > VEND + 10 * rate() && !document.body.classList.contains("veil")) { rounds++; restart(); }
    }
  }
  const S = span(), shownV = Math.min(v, src.kind === "live" ? v : VEND);
  const real = src.kind === "live" ? v : realAt(shownV);
  const clockText = mmss(real); if (clockEl.textContent !== clockText) clockEl.textContent = clockText;
  if (src.kind === "live") {                // ease toward the progress of the latest event
    const goal = (events.length ? events[events.length - 1].p || 0 : 0) * 100;
    tick.live = reduceQ.matches ? goal : (tick.live ?? 0) + (goal - (tick.live ?? 0)) * (1 - Math.exp(-4 * dt));
  } else tick.live = null;
  const pct = src.kind === "live" ? tick.live : VEND ? Math.min(100, (shownV / S) * 100) : finished ? 100 : 0;
  const wide = `${pct.toFixed(3)}%`; if (tick.wide !== wide) { tick.wide = wide; fillEl.style.width = wide; }
  if (now - (tick.aria || 0) > 1000) { tick.aria = now; wrap.setAttribute("aria-valuenow", String(Math.round(pct))); wrap.setAttribute("aria-valuetext", mmss(real)); }
  const planLens = lensFor("plan");          // only missions with a plan have one to show
  if (planLens.hidden !== !hasPlan) { planLens.hidden = !hasPlan; if (!hasPlan && panel === "plan") openPanel("plan"); }
  const c = callsKnown || finished ? String(calls) : "", sc = $("s-calls");      // an older log knows its calls only at the end
  if (sc.textContent !== c) { sc.textContent = c; sc.parentElement.hidden = !c; }
  const cw = L().callWord(c), cl = sc.nextElementSibling; if (cl.textContent !== cw) cl.textContent = cw;
  if (dossierDirty && openFig) openDossier(openFig);
  stepLines(now); stepPeek();
  renderDrawer();
  animateCards(now, dt);
}
/** Without a table on screen (no WebGL, a collapsed sidebar) the HUD keeps its own, slower clock. */
function loop() {
  const now = performance.now();
  if (!table || now - prev > 120) tick(now);
  if (table) setTimeout(loop, 160); else requestAnimationFrame(loop);
}
// a hand near the page wakes a resting board
for (const k of ["pointermove", "keydown", "focusin"]) addEventListener(k, () => { if (table) table.wake(); }, { capture: true, passive: true });

addEventListener("resize", () => { fitBoard(); if (focusFig && table && table.following) focusOn(focusFig); });
/** The first visit, once: where to begin, then how the board is handled. Gone at the first touch. */
let tipTimer = null, tipOn = false, noneYet = false;
function firstTip() {
  if (tipTimer || !table) return;
  const T = L(), tips = noneYet ? [["wait", T.waiting]] : [];
  if (server && !embedded && src.kind === "demo" && !tipSeen("start")) tips.push(["start", T.tipStart]);
  if (!tipSeen("board")) tips.push(["board", hoverQ.matches ? T.tipMouse : T.tipTouch]);
  const next = () => {
    const [k, words] = tips.shift() || []; tipOn = !!k; if (!k || panel || openFig) { tipOn = false; return; }
    if (k === "start") tipDone(k);                       // said once is enough; how to turn the board is repeated until it has been done
    toast(words, 6500); tipTimer = setTimeout(next, 7200);
  };
  if (tips.length) tipTimer = setTimeout(next, 2600);
}
function hideTip() { clearTimeout(tipTimer); if (tipOn) { tipOn = false; toastEl.classList.remove("on"); } }

window.__legion = {
  get table() { return table; }, get events() { return events; }, get v() { return v; }, get cards() { return cards; },
  seek, openSource, openDossier: (id) => openDossierById(id),
};

// ---------------------------------------------------------------- boot
const defaultDemo = () => readerLang();
async function boot() {
  applyStatic();
  setPlaying(true);
  try { await Promise.all(["Newsreader", "Hanken Grotesk"].map((f) => document.fonts.load(`16px "${f}"`))); } catch (e) { /* system faces */ }
  try { const h = await fetch("health", { cache: "no-store" }); if (h.ok) { const j = await h.json(); server = j && j.ok ? j : null; } } catch (e) { server = null; }
  loop();
  const q = params;
  const mission = q.get("mission"), log = q.get("log"), demo = q.get("demo"), replay = q.get("replay");
  const ID = /^m_[\w-]+$/;
  const at = Number(q.get("at"));
  if (q.has("at") && Number.isFinite(at) && at >= 0) pendingAt = at;
  if (mission && ID.test(mission) && server) openSource({ kind: "live", id: mission });
  else if (log && ID.test(log) && server) openSource({ kind: "log", id: log });
  else if (replay && /^[\w./-]+\.jsonl$/.test(replay) && !replay.includes("..")) openSource({ kind: "file", id: replay });
  else {
    const latest = FOLLOW && server ? await latestMission().catch(() => null) : null;
    openSource(latest || { kind: "demo", id: DEMOS.some((d) => d.id === demo) ? demo : defaultDemo() });
  }
  if (server) refreshMissions();
  if (FOLLOW && server) followFeed(mission);
}
const followed = (source) => FOLLOW === "all" || source === FOLLOW;
/** The followed source's running mission, else how its newest one ended. */
async function latestMission() {
  const run = (await running())[0];
  if (run) return { kind: "live", id: run.id };
  const last = ((await (await api("/v1/logs?limit=200")).json()).logs || []).find((l) => followed(l.source || "legion"));
  if (last) return { kind: "log", id: last.id, atEnd: true, waiting: true };
  noneYet = true;
  return null;
}
/** Missions of the followed source that run now, newest first. */
async function running() {
  const all = (await (await api("/v1/missions")).json()).missions || [];
  for (const m of all) sources.set(m.id, m.source);
  return all.filter((m) => m.status === "running" && followed(m.source));
}

/** Follow mode: a mission that began while another is still being watched or read waits behind a button. */
let offer = null, nextTimer = null;
const watchBtn = $("watch");
const reading = () => src.kind !== "live" && (panel === "result" || !!openFig);
function labelWatch() { watchBtn.textContent = src.kind === "live" ? L().watchOther : L().watchNew; }
function offerWatch(id) { offer = id; watchBtn.hidden = !id; labelWatch(); if (id) announce(watchBtn.textContent); }
function takeOffer() { if (offer && src.kind !== "live" && !reading()) openSource({ kind: "live", id: offer }); }
watchBtn.addEventListener("click", () => { const id = offer; offerWatch(null); if (id) { if (panel && isNarrow()) openPanel(panel); openSource({ kind: "live", id }); } });
/** The mission on screen has ended: after a look at how it went, on to one that is still running. */
function nextUp() {
  if (!FOLLOW) return;
  labelWatch();
  clearTimeout(nextTimer);
  nextTimer = setTimeout(async () => {
    const run = (await running().catch(() => [])).find((m) => m.id !== src.id);
    if (!run) offerWatch(null); else if (reading()) offerWatch(run.id); else openSource({ kind: "live", id: run.id });
  }, 8000);
}
/** Switch to each new mission from the followed source as it starts, unless the reader is in the middle of something. */
function followFeed(first) {
  const seen = new Set([first, src.id].filter(Boolean));
  const es = new EventSource("v1/feed");
  es.addEventListener("mission", (msg) => {
    let it; try { it = JSON.parse(msg.data); } catch (e) { return; }
    if (!it || !it.id || (seen.has(it.id) && !(src.gone && src.id === it.id)) || !followed(it.source)) return;
    seen.add(it.id); sources.set(it.id, it.source);
    if (src.kind === "live" && src.id === it.id) return;
    // the one on screen still reports. A squad sent by the agent on screen comes first; the agent's own turn is back when it ends
    const sent = it.source === "legion" && sources.has(src.id) && sources.get(src.id) !== "legion";
    const busy = src.kind === "live" && lostAt == null && ((question && !qDone) || performance.now() - quietFrom < 45000) && !sent;
    if (busy || reading()) offerWatch(it.id); else openSource({ kind: "live", id: it.id });
  });
}
boot();
