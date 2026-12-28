/* Legion of One — the HUD over the sand table. Every motion on the board comes from a mission event.
 *
 * Sources: a recorded demo, a mission log from the server, or a live mission over SSE.
 * Replays run on a "virtual" clock where long silences are shortened, so a ten-minute mission
 * still reads as a story; the clock on screen always shows real mission time.
 */
import { createTable } from "./table3d.js?v=27";
import { createChoreo } from "./choreo.js?v=7";
import { computeStats, renderDossier, figureId } from "./dossier.js?v=19";
import { lang, forcedLang, chooseLang, setLang, applyStatic, L, nameOf, roleWord, goalText } from "./i18n.js?v=6";

const $ = (id) => document.getElementById(id);
const css = getComputedStyle(document.documentElement);
const reduceQ = matchMedia("(prefers-reduced-motion: reduce)");
const hoverQ = matchMedia("(hover: hover) and (pointer: fine)");
const isNarrow = () => innerWidth < 760;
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
    case "mission.started": case "plan.started": case "plan.ready": case "question.asked": case "question.answered":
    case "stage.started": case "call.done": case "subtask.done": case "subtask.failed": case "integrate.started":
    case "integrate.done": case "audit.started": case "audit.verdict": case "revise.started": case "revise.done": case "budget.exhausted":
      return V[e.type](R, d);
    case "subtask.assigned": return V["subtask.assigned"](R, { ...d, goal: goalText(d.goal) });
    case "call.failed": return V["call.failed"](R, d, failWord(d.kind) || d.kind || L().callFailed);
    case "subtask.retry": return d.reason === "no_tool_use" ? V["subtask.retry.no_tool_use"](R, d) : V["subtask.retry"](a?.model || R, d);
    case "subtask.tool_call": return d.tool === "web_search" ? V["tool.web_search"](R, d) : d.tool === "fetch_page" ? V["tool.fetch_page"](R, d) : V["tool.other"](R, d);
    case "mission.finished": return `${status(d.status) || d.status}${critText(d, "met")}`;
    default: return e.type.replace(".", " ");
  }
}
/** The moments that get a card in the ribbon. */
const KEY = {
  "question.asked": (e) => ({ pose: "raise", word: L().card.question, line: e.data.text }),
  "call.failed": (e) => ({ pose: "knocked", word: L().card.knocked, line: L().card.knockedLine(failWord(e.data.kind) || L().card.knockedDefault) }),
  "subtask.done": (e) => ({ pose: "fist", word: L().card.delivered, line: L().card.deliveredLine(e.data) }),
  "audit.verdict": (e) => {
    const C = L().card, c = e.data.criteria || [], all = c.length > 0 && c.every((x) => x.met);
    const word = e.data.sends_back ? C.sentBack : all && !e.data.high ? C.passed : C.gaps;
    return { pose: "slam", word, heat: e.data.sends_back, line: e.data.sends_back || (all && e.data.high) ? C.gapsLine(e.data) : all ? C.allHold : C.someHold(c.filter((x) => x.met).length, c.length) };
  },
  "mission.finished": (e) => ({ pose: "salute", word: status(e.data.status) || L().card.finished, heat: e.data.status === "failed",
    line: L().card.finishedLine(e.data, critText(e.data, "plain")) }),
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
function toast(msg) {
  toastEl.textContent = msg; toastEl.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove("on"), 3600);
}
let server = null, token = "";
try { token = localStorage.getItem("legion.token") || ""; } catch (e) { /* storage blocked */ }
async function api(path, opts = {}, retried = false) {
  const headers = { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401 && !retried) {
    const dlg = $("tokenDlg");
    $("tokenInput").value = "";
    dlg.showModal();
    await new Promise((r) => dlg.addEventListener("close", r, { once: true }));
    if (dlg.returnValue !== "ok") throw new Error(L().needToken);
    token = $("tokenInput").value.trim();
    try { localStorage.setItem("legion.token", token); } catch (e) { /* ignore */ }
    return api(path, opts, true);
  }
  if (!res.ok) { const err = new Error(`${res.status} ${(await res.text()).slice(0, 200)}`); err.status = res.status; throw err; }
  return res;
}
const parseJsonl = (s) => s.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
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
function fitBoard() {
  if (!table) return;
  const vw = innerWidth, vh = innerHeight;
  const r = rail.getBoundingClientRect(), rib = ribbon.getBoundingClientRect();
  // the bar at its resting height: a third line of text grows over the board, it does not push it
  const now = $("now"), rest = parseFloat(getComputedStyle(now).minHeight) || now.offsetHeight;
  const tl = { top: tlBar.getBoundingClientRect().top + Math.max(0, now.clientHeight - rest - 8) };
  table.setInsets(isNarrow()
    ? { top: r.bottom, bottom: vh - tl.top + 2, left: 2, right: 2 }
    : { top: 46, bottom: vh - tl.top + 2, left: r.right - 24, right: Math.max(0, vw - rib.left - (vw >= 1280 ? 170 : 70)) });
}
// what sits above the bar on narrow screens follows its height
if (typeof ResizeObserver === "function") new ResizeObserver(() => document.body.style.setProperty("--bar", `${tlBar.offsetHeight}px`)).observe(tlBar);
function unmount() {
  if (table) { try { table.destroy(); } catch (e) { /* gone */ } }
  table = null; choreo = null;
  stage.classList.remove("flat"); stage.replaceChildren();
}
function mount(list) {
  unmount();
  roster = (list || []).map((r) => ({ ...r, color: roleColor(r.role) }));
  priors.clear();
  for (const r of roster) for (const m of r.ready || []) if (m.stats) priors.set(`${r.role}|${m.provider}|${m.model}`, m.stats);
  if (!webglOk) { flat(); return; }
  try {
    table = createTable(stage, { roster, onPick: pick, onHover: (f) => { hoverFig = f; } });
    choreo = createChoreo(table, { roleHex: roleColor });
    stage.querySelectorAll("canvas").forEach((c) => c.setAttribute("aria-hidden", "true"));
    fitBoard(); table.overview();
  } catch (e) { console.error(e); unmount(); flat(); }
}
function flat() {
  stage.classList.add("flat");
  stage.innerHTML = `<div><b>${esc(L().noGlTitle)}</b>${esc(L().noGl)}</div>`;
}

// ---------------------------------------------------------------- mission state
let src = { kind: "none" };         // { kind: demo|log|live, id, loop }
let events = [], idx = 0, v = 0, VEND = 0, playing = true, speed = "fit";
let calls = 0, callsKnown = false, plan = null, criteria = [], finished = null, question = null;
const subtasks = new Map(), quotas = new Map();
let ver = { log: 0, plan: 0, result: 0, squad: 0, missions: 0 };
let liveT0 = 0, following = null, nowEv = null, hasPlan = false;

function stamp(e, prev) {
  const t0 = Date.parse(events.length ? events[0].ts : e.ts);
  const t = Math.max(prev ? prev.t : 0, (Date.parse(e.ts) - t0) / 1000 || 0);
  e.t = t;
  e.v = src.kind === "live" ? t : prev ? prev.v + Math.min(CAP, t - prev.t) : 0;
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
  pin(null);
  cards.splice(0).forEach((c) => c.el.remove());
  $("s-crit").textContent = "–";
  setNow(null, L().assembles); nowEv = null;
  badge(false);
  ver.plan++; ver.result++; ver.log++;
}
function setNow(actor, s) {
  const now = $("now");
  now.innerHTML = `<i class="dot" style="--rc:${roleColor(actor?.role)}"></i><span></span>`;
  now.lastChild.textContent = s;
}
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
      if (criteria.length) $("s-crit").textContent = `${criteria.filter((c) => c.met).length}/${criteria.length}`;
      ver.plan++;
      break;
    case "question.asked":
      if (live && src.kind === "live" && d.interactive) showQuestion(e);
      break;
    case "question.answered":
      answerQuestion(e);
      break;
    case "mission.finished":
      finished = d;
      if (!callsKnown) calls = d.calls;
      $("s-crit").textContent = d.criteria_total ? `${d.criteria_met}/${d.criteria_total}` : "–";
      ver.result++;
      hideQuestion();
      if (live && panel !== "result") badge(true);
      break;
    default: break;
  }
  if (e.type !== "call.done") { setNow(e.actor || lastStrategist(), text(e)); nowEv = e; }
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
  v = Math.max(0, Math.min(VEND, vv)); idx = 0;
  if (choreo) choreo.reset();
  resetDerived();
  drain(false);
  if (choreo) choreo.settle();
  dossierDirty = true;
}
function setTransport(on) { $("play").disabled = !on; $("restart").disabled = !on; }
function setPlaying(p) {
  playing = p;
  const b = $("play");
  b.innerHTML = p ? ICON.pause : ICON.play;
  b.setAttribute("aria-label", p ? L().pause : L().play);
  b.title = p ? L().pauseTitle : L().playTitle;
}

// ---------------------------------------------------------------- language
let curTask = null;
function setTitle(task) {
  if (task !== undefined) curTask = task;
  if (curTask === null) return;
  document.title = `${(curTask || L().mission).slice(0, 60)} | Legion of One`;
}
/** Switch the HUD's language; when it changes, every word on screen is written again. */
function useLang(l) { if (setLang(l)) relabel(); }
function relabel() {
  applyStatic();
  setPlaying(playing);
  const btn = $("sendBtn"); if (btn.disabled) btn.textContent = L().sending;
  if (nowEv) setNow(nowEv.actor || lastStrategist(), text(nowEv));
  else if (events.length) setNow(null, L().assembles);
  setTitle();
  if (stage.classList.contains("flat")) flat();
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
  Object.entries(params).forEach(([k, val]) => u.searchParams.set(k, val));
  history.replaceState(null, "", u);
}
function startReplay(list, s) {
  if (!list.length || list[0].type !== "mission.started") throw new Error("not a mission log");
  stopFollowing();
  document.body.classList.remove("is-live");
  setTransport(true);
  closeDossier(false);
  src = s;
  events = [];
  for (const e of list) { stamp(e, events[events.length - 1]); events.push(e); }
  VEND = events[events.length - 1].v;
  callsKnown = events.some((e) => e.type === "call.done");
  useLang(chooseLang(s.kind === "demo" ? { demo: s.id } : { task: events[0].data.task }));
  mount(events[0].data.roster || []);
  $("task").textContent = events[0].data.task || "";
  setTitle(events[0].data.task || "");
  hasPlan = events.some((e) => e.type === "plan.ready");
  ver.squad++; ver.missions++;
  setPlaying(true);
  seek(0);
}
async function openSource(s) {
  const mine = ++loadSeq;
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
    startReplay(list, s);
    if (pendingAt != null) {             // ?at=<seconds>: open paused at that moment of the mission
      const e = events.find((x) => x.t >= pendingAt);
      seek(e ? e.v : VEND); setPlaying(false); pendingAt = null;
    }
  } catch (e) {
    console.error(e);
    if (mine === loadSeq) toast(L().loadFail);
  }
}
async function followLive(id) {
  stopFollowing();
  const ac = new AbortController(); following = ac;
  closeDossier(false);
  src = { kind: "live", id };
  events = []; idx = 0; v = 0; VEND = 0; callsKnown = true;
  document.body.classList.add("is-live");
  setTransport(false);
  $("livePill").classList.remove("ended");
  $("livePill").lastChild.textContent = L().live;
  const known = missionsData.live.find((m) => m.id === id);
  if (known && known.task) useLang(chooseLang({ task: known.task }));
  setUrl({ mission: id });
  hasPlan = false;
  let tries = 0, ended = false;
  while (!ended && !ac.signal.aborted && tries < 6) {
    try {
      const after = events.length ? events[events.length - 1].seq || 0 : 0;
      const res = await api(`/v1/missions/${encodeURIComponent(id)}/events?after=${after}`, { signal: ac.signal });
      tries = 0;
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
          if (data) stale = onLiveEvent(JSON.parse(data)) || stale;
        }
        if (stale && choreo) choreo.settle();
        if (ended) break;
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      if (e.status === 404) { following = null; document.body.classList.remove("is-live"); setTransport(true); return openSource({ kind: "log", id }); }
      if (e.status === 401 || e.status === 403) { toast(String(e.message)); break; }
    }
    if (!ended && !ac.signal.aborted) { tries++; await new Promise((r) => setTimeout(r, 1500 * tries)); }
  }
  if (!ac.signal.aborted) endLive();
}
/** One event from the stream. Returns true when it was history (applied without animation). */
function onLiveEvent(e) {
  if (events.length && e.seq && e.seq <= (events[events.length - 1].seq || 0)) return false;
  if (e.type === "mission.started" && !events.length) {
    useLang(chooseLang({ task: e.data.task }));
    mount(e.data.roster || []);
    $("task").textContent = e.data.task || "";
    setTitle(e.data.task || "");
    resetDerived();
    liveT0 = Date.parse(e.ts);
    ver.squad++;
  }
  stamp(e, events[events.length - 1]);
  events.push(e);
  VEND = e.v;
  if (e.type === "plan.ready") hasPlan = true;
  const fresh = Date.now() - Date.parse(e.ts) < 6000;
  if (idx === events.length - 1) { apply(e, fresh); idx++; }
  return !fresh;
}
function endLive() {
  following = null;
  src = { kind: "log", id: src.id, ended: true };
  document.body.classList.remove("is-live");
  setTransport(true);
  if (!events.length) { toast(L().notRunning); return; }
  VEND = events[events.length - 1].v;
  v = VEND;
  setPlaying(false);
  hideQuestion();
  ver.missions++;
}

// ---------------------------------------------------------------- timeline track
const wrap = $("trackwrap"), fillEl = $("fill"), clockEl = $("clock");
/** Moments the arrow keys step between. */
function moment(e) { return !(e.type === "call.done" || e.type === "stage.started" || (!e.actor && e.type !== "mission.finished" && e.type !== "mission.started")); }
function span() { return src.kind === "live" ? Math.max(1, v) : Math.max(0.001, VEND); }
let scrub = false;
const seekToX = (clientX) => { const r = wrap.getBoundingClientRect(); seek(((clientX - r.left) / r.width) * VEND); };
wrap.addEventListener("pointerdown", (ev) => {
  if (src.kind === "live" || !events.length) return;
  scrub = true; wrap.setPointerCapture(ev.pointerId); seekToX(ev.clientX);
});
wrap.addEventListener("pointermove", (ev) => { if (scrub) seekToX(ev.clientX); });
wrap.addEventListener("pointerup", () => { scrub = false; });
wrap.addEventListener("pointercancel", () => { scrub = false; });
/** Jump to the previous / next moment. */
function step(dir) {
  if (src.kind === "live" || !events.length) return;
  const vs = events.filter(moment).map((e) => e.v);
  const target = dir > 0 ? vs.find((x) => x > v + 0.01) : [...vs].reverse().find((x) => x < v - 0.5);
  seek(target ?? (dir > 0 ? VEND : 0));
}
wrap.addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowRight" || ev.key === "ArrowUp") { ev.preventDefault(); step(1); }
  else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") { ev.preventDefault(); step(-1); }
  else if (ev.key === "Home") { ev.preventDefault(); seek(0); }
  else if (ev.key === "End") { ev.preventDefault(); seek(VEND); }
});

// ---------------------------------------------------------------- transport and speed
$("play").addEventListener("click", togglePlay);
$("restart").addEventListener("click", () => { if (src.kind === "live") return; seek(0); setPlaying(true); });
function togglePlay() {
  if (src.kind === "live") return;
  if (!playing && v >= VEND - 0.01) seek(0);
  setPlaying(!playing);
}
document.querySelectorAll("#speed button").forEach((b) => b.addEventListener("click", () => {
  speed = b.dataset.speed;
  document.querySelectorAll("#speed button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
}));

// ---------------------------------------------------------------- drawer
const drawer = $("drawer");
let panel = null, drawerKey = "";
const lensFor = (name) => document.querySelector(`[data-panel="${name}"]`);
function badge(on) { lensFor("result").querySelector(".badge").hidden = !on; }
function openPanel(name) {
  panel = panel === name ? null : name;
  document.querySelectorAll("[data-panel]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.panel === panel)));
  drawer.hidden = !panel;
  if (panel === "result") badge(false);
  if (panel === "missions") refreshMissions();
  drawerKey = ""; renderDrawer();
  if (panel && isNarrow()) closeDossier(false);
}
document.querySelectorAll("[data-panel]").forEach((b) => b.addEventListener("click", () => openPanel(b.dataset.panel)));
function renderDrawer() {
  if (!panel) return;
  const key = `${panel}:${ver[panel === "log" ? "log" : panel]}`;
  if (key === drawerKey) return;
  drawerKey = key;
  const html = { missions: missionsHtml, log: logHtml, plan: planHtml, result: resultHtml, squad: squadHtml }[panel]();
  const top = drawer.scrollTop;
  drawer.innerHTML = html;
  if (panel === "plan" || panel === "squad" || panel === "missions") drawer.scrollTop = top;
  drawer.setAttribute("aria-label", L().panels[panel]);
}
const dotFor = (role) => `<i class="dot" style="--rc:${roleColor(role)}"></i>`;
function logHtml() {
  const seen = events.slice(0, idx).filter((e) => e.type !== "call.done").reverse();
  const T = L();
  if (!seen.length) return `<h2>${T.panels.log}</h2><p class="empty">${T.logEmpty}</p>`;
  return `<h2>${T.panels.log}</h2><ol>${seen.map((e) => `<li class="row"><time>${mmss(e.t)}</time>${dotFor((e.actor || lastStrategist() || {}).role)}<span><b>${esc(text(e))}</b>${e.actor?.model ? `<small>${esc(e.actor.model)}</small>` : ""}</span></li>`).join("")}</ol>`;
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
  const body = finished.text ? md(finished.text) : `<p>${T.resultOld}</p>`;
  return `<h2>${T.panels.result}</h2><p class="status ${cls}"><i></i>${esc(status(finished.status) || finished.status)}${esc(critText(finished, "met"))}</p><div class="md">${body}</div>`;
}
function squadHtml() {
  const rows = roster.flatMap((r) => (r.ready || []).map((m) => {
    const id = `${r.role}|${m.provider}|${m.model}`;
    return `<li><button class="pick press" type="button" data-fig="${esc(id)}">${dotFor(r.role)}<span><b>${esc(lang === "zh" ? roleName(r) : r.name || r.role)}</b><small>${esc(m.model)}</small></span><span class="st">${esc(m.family || "")}</span></button></li>`;
  })).join("");
  const T = L();
  return `<h2>${T.panels.squad}</h2>${rows ? `<ul class="rows">${rows}</ul><p class="hint">${T.squadHint}</p>` : `<p class="empty">${T.squadEmpty}</p>`}`;
}
drawer.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-new]")) { openComposer(); return; }
  const fb = ev.target.closest("[data-fig]");
  if (fb) { openDossierById(fb.dataset.fig); return; }
  const mb = ev.target.closest("[data-src]");
  if (mb) { const [kind, ...rest] = mb.dataset.src.split(":"); openSource({ kind, id: rest.join(":") }); if (isNarrow()) openPanel(panel); }
});

// missions: demos, live ones, recorded logs
let missionsData = { live: [], logs: [], error: false };
async function refreshMissions() {
  if (!server) return;
  try {
    const [ms, logs] = await Promise.all([api("/v1/missions").then((r) => r.json()), api("/v1/logs").then((r) => r.json())]);
    missionsData = { live: (ms.missions || []).filter((m) => m.status === "running"), logs: logs.logs || [], error: false };
  } catch (e) { missionsData.error = true; }
  ver.missions++;
  renderDrawer();
}
function whenOf(id) {
  const m = /^m_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(id || "");
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleString(lang === "zh" ? "zh-CN" : undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function missionsHtml() {
  const cur = `${src.kind}:${src.id}`;
  const row = (key, title, sub, st, stCls = "") => `<li><button class="pick press" type="button" data-src="${esc(key)}" aria-current="${key === cur || (src.kind === "log" && key === `live:${src.id}`)}"><i class="dot" style="--rc:var(--brass)"></i><span><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="st ${stCls}">${esc(st)}</span></button></li>`;
  const T = L();
  let out = `<h2>${T.panels.missions}</h2>`;
  // Most missions come from the agent the user already talks to; sending one from here is the spare way in.
  if (!embedded) out += `<button class="btn btn-ghost new-mission press" type="button" data-new>${T.newMission}</button>`;
  if (server) {
    if (missionsData.live.length) out += `<h3>${T.liveH}</h3><ul class="rows">${missionsData.live.map((m) => row(`live:${m.id}`, m.task || m.id, whenOf(m.id), T.live, "live")).join("")}</ul>`;
    const logs = missionsData.logs.filter((l) => !missionsData.live.some((m) => m.id === l.id));
    out += `<h3>${T.recorded}</h3>${logs.length ? `<ul class="rows">${logs.map((l) => row(`log:${l.id}`, l.task || l.id, whenOf(l.id), status(l.status) || l.status || "")).join("")}</ul>` : `<p class="empty">${missionsData.error ? T.noServer : T.noMissions}</p>`}`;
  }
  out += `<h3>${T.demosH}</h3><ul class="rows">${DEMOS.map((d) => row(`demo:${d.id}`, demoTitle(d), demoNote(d), "")).join("")}</ul>`;
  if (!server) out += `<p class="hint">${T.demosHint}</p>`;
  return out;
}

// the result: a small, safe markdown subset
function inline(s) {
  let o = esc(s);
  o = o.replace(/`([^`]+)`/g, "<code>$1</code>");
  o = o.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  o = o.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  o = o.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g, (m, p, u) => `${p}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  return o;
}
function md(src) {
  const out = [];
  let list = null, rows = null;
  const flush = () => {
    if (list) { out.push(`<${list.t}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.t}>`); list = null; }
    if (rows) {
      const body = rows.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r)), cells = (r) => r.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|");
      out.push("<table>" + body.map((r, i) => "<tr>" + cells(r).map((c) => (i ? `<td>${inline(c.trim())}</td>` : `<th>${inline(c.trim())}</th>`)).join("") + "</tr>").join("") + "</table>");
      rows = null;
    }
  };
  for (const raw of String(src || "").split("\n")) {
    const l = raw.trimEnd();
    let m;
    if (/^\s*\|.*\|\s*$/.test(l)) { if (list) flush(); (rows = rows || []).push(l); continue; }
    if (rows) flush();
    if (l.trim() === "<details>" || l.trim() === "</details>") { flush(); out.push(l.trim()); continue; }
    if ((m = l.match(/^<summary>(.*)<\/summary>$/))) { out.push(`<summary>${esc(m[1])}</summary>`); continue; }
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { flush(); out.push(`<h3>${inline(m[2])}</h3>`); continue; }
    if ((m = l.match(/^>\s?(.*)/))) { flush(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if ((m = l.match(/^\s*[-*]\s+(.*)/))) { if (!list || list.t !== "ul") { flush(); list = { t: "ul", items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (!list || list.t !== "ol") { flush(); list = { t: "ol", items: [] }; } list.items.push(m[1]); continue; }
    flush();
    if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  flush();
  return out.join("");
}

// ---------------------------------------------------------------- the question card (live, interactive missions)
const qcard = $("qcard");
let qTimer = null, qSeq = 0, qActor = null, qDone = null;
function hideQuestion() { clearInterval(qTimer); qTimer = null; qcard.hidden = true; qcard.replaceChildren(); question = null; qActor = null; qDone = null; }
/** The card's own words, in the current language. */
function labelQuestion() {
  if (qcard.hidden) return;
  const T = L();
  const who = qcard.querySelector(".q-who span"); if (who) who.textContent = T.asks(roleName(qActor));
  qcard.querySelectorAll(".def").forEach((x) => { x.textContent = T.def; });
  const inp = qcard.querySelector(".other input"); if (inp) { inp.placeholder = T.otherPh; inp.setAttribute("aria-label", T.otherAria); }
  const ob = qcard.querySelector(".other button"); if (ob) ob.textContent = T.answer;
  if (qDone) qcard.querySelector(".q-foot").textContent = qDone === "auto" ? T.qAuto : T.qDone;
}
function showQuestion(e) {
  const d = e.data || {}, mine = ++qSeq;
  hideQuestion(); question = d; qActor = e.actor;
  qcard.innerHTML = `<p class="q-who">${dotFor(e.actor?.role)}<span></span></p><p class="q-text"></p><div class="opts"></div><p class="q-foot"></p>`;
  qcard.querySelector(".q-who span").textContent = L().asks(roleName(e.actor));
  qcard.querySelector(".q-text").textContent = d.text || "";
  const opts = qcard.querySelector(".opts"), foot = qcard.querySelector(".q-foot");
  const send = async (answer) => {
    qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = true; });
    try { await api(`/v1/missions/${encodeURIComponent(src.id)}/answer`, { method: "POST", body: JSON.stringify({ question_id: d.id, answer }) }); }
    catch (err) { toast(String(err.message || err)); qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = false; }); }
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
  qcard.hidden = false;
  if (d.timeout_s) {
    const end = Date.now() + d.timeout_s * 1000;
    const tick = () => {
      if (qSeq !== mine) return;
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      foot.textContent = left ? L().qWait(left) : L().qTaking;
      if (!left) { clearInterval(qTimer); qTimer = null; }
    };
    tick(); qTimer = setInterval(tick, 500);
  }
  const first = opts.querySelector("button");
  if (first && !openFig) first.focus({ preventScroll: true });
}
function answerQuestion(e) {
  if (qcard.hidden) return;
  const mine = qSeq, d = e.data || {};
  clearInterval(qTimer); qTimer = null;
  qcard.querySelectorAll("button, input").forEach((b) => { b.disabled = true; if (b.dataset.v === d.answer) b.classList.add("picked"); });
  qDone = d.auto ? "auto" : "yes";
  qcard.querySelector(".q-foot").textContent = d.auto ? L().qAuto : L().qDone;
  setTimeout(() => { if (qSeq === mine) hideQuestion(); }, 2400);
}

// ---------------------------------------------------------------- card ribbon
let spread = false, hovered = null, pinned = null, hoverFig = null, focusFig = null;
const cards = [];                                   // newest first
const shots = new Map();
function shot(f, pose) {
  const k = `${f.id}|${pose}`;
  if (!shots.has(k)) { try { shots.set(k, f.withPose(pose, () => table.portrait(f, 220).toDataURL())); } catch (e) { shots.set(k, null); } }
  return shots.get(k);
}
const figureFor = (a) => (table && a && a.model ? table.figures.get(figureId(a)) || table.ensureFigure(a) : null);
function addCard(e, animate) {
  const k = KEY[e.type](e), a = e.actor || lastStrategist() || {}, f = figureFor(a);
  const el = document.createElement("div");
  el.className = "card"; el.tabIndex = 0; el.setAttribute("role", "listitem");
  el.style.setProperty("--rc", roleColor(a.role));
  el.innerHTML = `<div class="face"><div class="pf"><img alt=""></div><div class="txt"><span class="word${k.heat ? " heat" : ""}"></span><p class="line"></p><span class="meta"><i class="dot"></i><time>${mmss(e.t)}</time><span></span></span></div></div>`;
  el.querySelector(".meta .dot").style.setProperty("--rc", roleColor(a.role));
  if (f) { const s = shot(f, k.pose); if (s) el.querySelector("img").src = s; }
  const c = { el, e, a, f, color: roleColor(a.role), born: performance.now(), present: animate && !reduceQ.matches ? 2200 : 0, cur: null };
  wordCard(c);
  if (animate && f && !reduceQ.matches && table) {    // rises out of the figure on the table
    const p = table.figureScreen(f, 1.3), r = ribbon.getBoundingClientRect();
    c.cur = { x: p.x - r.left - 122, y: p.y - r.top - 70, z: 0, rx: 0, ry: 0, rz: -10, s: 0.3, o: 0, w: 0 };
  }
  if (hoverQ.matches) { el.addEventListener("pointerenter", () => { hovered = c; }); el.addEventListener("pointerleave", () => { if (hovered === c) hovered = null; }); }
  el.addEventListener("focus", () => { hovered = c; }); el.addEventListener("blur", () => { if (hovered === c) hovered = null; });
  el.addEventListener("click", () => pin(pinned === c ? null : c));
  el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); pin(pinned === c ? null : c); } });
  ribbon.prepend(el); cards.unshift(c);
  while (cards.length > 10) { const old = cards.pop(); old.el.remove(); if (pinned === old) pin(null); if (hovered === old) hovered = null; }
}
/** A card's words, in the current language. */
function wordCard(c) {
  const k = KEY[c.e.type](c.e), a = c.a, el = c.el, C = L().card;
  el.querySelector(".word").textContent = k.word;
  el.querySelector(".line").textContent = k.line || "";
  el.querySelector(".meta span").textContent = a.model ? C.meta(roleName(a), a.model) : roleName(a);
  el.setAttribute("aria-label", C.aria(mmss(c.e.t), k.word, k.line || ""));
}
ribbon.addEventListener("pointerenter", () => { if (hoverQ.matches) spread = true; });
ribbon.addEventListener("pointerleave", () => { spread = false; });

// ---------------------------------------------------------------- cards, soldiers and the camera
function freeCentreX() {             // where the free stage centre sits, in -1..1, for table.focus
  if (isNarrow()) return 0;
  const r = rail.getBoundingClientRect();
  const right = openEl ? openEl.getBoundingClientRect().left : ribbon.getBoundingClientRect().left;
  return ((r.right + right) / 2 / innerWidth) * 2 - 1;
}
function focusOn(f) {
  focusFig = f;
  if (!table) return;
  if (!f) { table.overview(); return; }
  const p = f.group.position;
  table.focus(p.x, p.z, isNarrow() ? 22 : 19, freeCentreX());
}
function pin(c) {
  if (pinned) pinned.el.classList.remove("pinned");
  pinned = c;
  if (c) { c.el.classList.add("pinned"); focusOn(c.f); } else if (!openFig) focusOn(null);
}
function pick(f) {
  if (!f) { closeDossier(false); pin(null); return; }
  if (openFig || focusFig === f || pinned?.f === f) { openDossier(f); return; }
  const c = cards.find((x) => x.f === f);
  if (c) pin(c); else { pin(null); focusOn(f); }
}
const tetherPath = $("tether-path"), tetherEnd = $("tether-end"), tetherSvg = $("tether"), tag = $("tag");
let linkK = 0, markOn = null, tagFor = null;
function link(now, dt) {
  if (!table) { tetherSvg.style.opacity = "0"; tag.classList.remove("on"); return; }
  const presenting = cards.find((c) => c.present && now - c.born < c.present);
  const c = openFig ? null : hovered || presenting || pinned;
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
  const tf = openFig ? null : hoverFig || (pinned ? pinned.f : focusFig);
  if (tf !== tagFor) {
    tagFor = tf;
    if (tf) {
      tag.querySelector("b").innerHTML = `${dotFor(tf.info.role)}<span></span>`;
      tag.querySelector("b span").textContent = tf.info.roleName ? nameOf(tf.info.roleName) : roleName(tf.info);
      tag.querySelector("small").textContent = tf.info.model || "";
    }
    tag.classList.toggle("on", !!tf);
  }
  if (tf) { const p = table.figureScreen(tf, 2.25); tag.style.left = `${p.x}px`; tag.style.top = `${p.y}px`; }
}
function target(c, i, now, H) {
  const T = now / 1000, narrow = isNarrow(), presenting = c.present && now - c.born < c.present;
  if (presenting) return narrow ? { x: -40, y: -150, z: 120, rx: 0, ry: 0, rz: -2, s: 1, o: 1, w: 0.2 }
                                : { x: -250, y: H * 0.2, z: 140, rx: 6, ry: -10, rz: -2.5, s: 1.16, o: 1, w: 0.2 };
  const slotY = spread ? Math.min(i * 72, H - 140) : (narrow ? 40 - i * 9 : 26 + i * 34);
  if (hovered === c || pinned === c) return { x: -22, y: slotY, z: 90, rx: narrow ? 0 : 18, ry: 0, rz: -3, s: 1.04, o: 1, w: 0.2 };
  const fade = narrow ? (i === 0 ? 1 : 0) : Math.max(0, 1 - Math.max(0, i - 5) * 0.3);   // a narrow board keeps one card
  if (narrow) return { x: i * 2, y: 40 - i * 9, z: -i * 14, rx: 58, ry: 0, rz: -10, s: 1 - i * 0.02, o: fade, w: 0.5 };
  return spread
    ? { x: 6 * Math.sin(i * 0.8 + T * 0.5), y: slotY, z: -i * 8, rx: 34, ry: -4, rz: -5, s: 0.95, o: fade, w: 0.3 }
    : { x: 14 * Math.sin(i * 0.7 + T * 0.45), y: slotY, z: -i * 22,
        rx: 62 + 3 * Math.sin(T * 0.6 + i * 0.5), ry: 7 * Math.sin(T * 0.3 + i * 0.7), rz: -11 + 3 * Math.sin(T * 0.4 + i * 0.6), s: 1 - i * 0.03, o: fade, w: 1 };
}
$("front").addEventListener("click", () => { if (table) table.front(); });
function animateCards(now, dt) {
  if (table && $("front").hidden === table.turned) $("front").hidden = !table.turned;
  const H = ribbon.clientHeight, T = now / 1000, a = 1 - Math.exp(-dt * 8), still = reduceQ.matches;
  cards.forEach((c, i) => {
    const g = target(c, i, now, H);
    if (!c.cur || still) c.cur = { ...g };
    else for (const k in g) c.cur[k] += (g[k] - c.cur[k]) * a;
    const q = c.cur, breath = still ? 0 : q.w * 3 * Math.sin(T * 1.05 + i * 0.5);
    c.el.style.transform = `translate3d(${q.x.toFixed(1)}px, ${(q.y + breath).toFixed(1)}px, ${q.z.toFixed(1)}px) rotateX(${q.rx.toFixed(2)}deg) rotateY(${q.ry.toFixed(2)}deg) rotateZ(${q.rz.toFixed(2)}deg) scale(${q.s.toFixed(3)})`;
    c.el.style.opacity = q.o.toFixed(3);
    c.el.style.visibility = q.o < 0.02 ? "hidden" : "";
    c.el.style.zIndex = String(hovered === c || pinned === c || (c.present && now - c.born < c.present) ? 100 : 50 - i);
  });
  link(now, dt);
}

// ---------------------------------------------------------------- dossier
let openFig = null, openEl = null, dossierDirty = false;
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
  if (!f._shot) { try { f._shot = table.portrait(f, 520); } catch (e) { f._shot = null; } }
  if (!f._shot) return null;
  const c = document.createElement("canvas"); c.width = f._shot.width; c.height = f._shot.height;
  c.getContext("2d").drawImage(f._shot, 0, 0);
  return c;
}
function openDossier(f) {
  if (!f) return;
  const first = openFig !== f;
  const seen = events.slice(0, idx);
  const m = computeStats(seen, f.id, priors.get(f.id) || null);
  if (f.info.provider && quotas.has(f.info.provider)) m.live.quota = quotas.get(f.info.provider);
  let el;
  try { el = renderDossier({ ...f.info, roleName: nameOf(f.info.roleName || roleWord(f.info.role)), family: f.info.family || "", portrait: portraitOf(f), stats: m.stats, samples: m.samples, live: m.live }); }
  catch (e) { console.error(e); return; }
  const hadFocus = openEl && openEl.contains(document.activeElement);
  el.querySelector(".d-close").addEventListener("click", () => closeDossier(true));
  if (openEl) openEl.replaceWith(el); else document.body.appendChild(el);
  openEl = el; openFig = f; dossierDirty = false;
  document.body.classList.add("dossier-open");
  if (first) {
    pin(null);
    if (isNarrow() && panel) openPanel(panel);
    if (table && f.group) focusOn(f);
    el.querySelector(".d-close").focus({ preventScroll: true });
  } else if (hadFocus) el.querySelector(".d-close").focus({ preventScroll: true });
}
function closeDossier(restore) {
  if (!openEl) return;
  const id = openFig?.id;
  openEl.remove(); openEl = null; openFig = null;
  document.body.classList.remove("dossier-open");
  focusOn(null);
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
  if (!task) return;
  const btn = $("sendBtn");
  btn.disabled = true; btn.textContent = L().sending;
  try {
    const acceptance = $("acceptInput").value.split(/[\n;；]/).map((s) => s.trim()).filter(Boolean);
    const r = await (await api("/v1/missions", { method: "POST", body: JSON.stringify({ task, acceptance, interactive: $("askToggle").checked }) })).json();
    composer.close();
    useLang(chooseLang({ task }));
    $("taskInput").value = ""; $("acceptInput").value = "";
    if (panel && panel !== "missions") openPanel(panel);
    openSource({ kind: "live", id: r.id });
  } catch (err) { $("composerErr").textContent = L().sendFail(err.message || err); }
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
    return;
  }
  if (typing) return;
  const onButton = t.closest && t.closest("button, .card, [role=slider]");
  if (ev.key === " " && !onButton) { ev.preventDefault(); togglePlay(); }
  else if (ev.key === "Home" && !onButton) { ev.preventDefault(); seek(0); }
  else if ((ev.key === "ArrowRight" || ev.key === "ArrowLeft") && !onButton) { ev.preventDefault(); step(ev.key === "ArrowRight" ? 1 : -1); }
});

// ---------------------------------------------------------------- frame loop
let prev = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  if (src.kind === "live") {
    v = Math.max(VEND, events.length ? (Date.now() - liveT0) / 1000 : 0);
  } else if (playing && events.length) {
    v += dt * rate();
    drain(true);
    if (v >= VEND) {
      if (src.loop) { if (v > VEND + 6 * rate()) seek(0); }
      else { v = VEND; setPlaying(false); }
    }
  }
  const S = span(), shownV = Math.min(v, src.kind === "live" ? v : VEND);
  const real = src.kind === "live" ? v : realAt(shownV);
  clockEl.textContent = mmss(real);
  if (src.kind === "live") {                // ease toward the progress of the latest event
    const goal = (events.length ? events[events.length - 1].p || 0 : 0) * 100;
    loop.live = reduceQ.matches ? goal : (loop.live ?? 0) + (goal - (loop.live ?? 0)) * (1 - Math.exp(-4 * dt));
  } else loop.live = null;
  const pct = src.kind === "live" ? loop.live : Math.min(100, (shownV / S) * 100);
  fillEl.style.width = `${pct}%`;
  if (now - (loop.aria || 0) > 1000) { loop.aria = now; wrap.setAttribute("aria-valuenow", String(Math.round(pct))); wrap.setAttribute("aria-valuetext", mmss(real)); }
  const planLens = lensFor("plan");          // only missions with a plan have one to show
  if (planLens.hidden !== !hasPlan) { planLens.hidden = !hasPlan; if (!hasPlan && panel === "plan") openPanel("plan"); }
  const c = String(callsKnown || finished ? calls : "–");
  if ($("s-calls").textContent !== c) $("s-calls").textContent = c;
  if (dossierDirty && openFig) openDossier(openFig);
  renderDrawer();
  animateCards(now, dt);
  requestAnimationFrame(loop);
}

addEventListener("resize", () => { fitBoard(); if (openFig && table) focusOn(openFig); else if (pinned) focusOn(pinned.f); });

window.__legion = {
  get table() { return table; }, get events() { return events; }, get v() { return v; }, get cards() { return cards; },
  seek, openSource, openDossier: (id) => openDossierById(id),
};

// ---------------------------------------------------------------- boot
function defaultDemo() { return forcedLang || (/^zh\b/i.test(navigator.language || "") ? "zh" : "en"); }
async function boot() {
  applyStatic();
  setPlaying(true);
  try { await Promise.all(["Newsreader", "Hanken Grotesk"].map((f) => document.fonts.load(`16px "${f}"`))); } catch (e) { /* system faces */ }
  try { const h = await fetch("health", { cache: "no-store" }); if (h.ok) { const j = await h.json(); server = j && j.ok ? j : null; } } catch (e) { server = null; }
  requestAnimationFrame(loop);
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
/** The followed source's running mission, else its newest one, else the newest recorded mission. */
async function latestMission() {
  const ms = ((await (await api("/v1/missions")).json()).missions || []).filter((m) => followed(m.source));
  const run = ms.find((m) => m.status === "running");
  if (run || ms[0]) return { kind: run ? "live" : "log", id: (run || ms[0]).id };
  const logs = (await (await api("/v1/logs?limit=1")).json()).logs || [];
  return logs[0] ? { kind: "log", id: logs[0].id } : null;
}
/** Switch to each new mission from the followed source as it starts. */
function followFeed(first) {
  const seen = new Set([first, src.id].filter(Boolean));
  const es = new EventSource("v1/feed");
  es.addEventListener("mission", (msg) => {
    let it; try { it = JSON.parse(msg.data); } catch (e) { return; }
    if (!it || !it.id || seen.has(it.id) || !followed(it.source)) return;
    seen.add(it.id);
    if (src.kind === "live" && src.id === it.id) return;
    openSource({ kind: "live", id: it.id });
  });
}
boot();
