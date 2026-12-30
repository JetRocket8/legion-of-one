/* Legion of One — the dossier: one figure's profile on a frosted sheet. DESIGN.md §6.
 * Every number comes from the mission's events. Unknown stays unknown ("—"), never guessed.
 */
import { L, goalText } from "./i18n.js?v=7";

const AXES = [["speed"], ["reliability"], ["research"], ["reasoning"], ["writing"], ["thrift"]];
const axisName = (k) => L().axes[k];
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const figureId = (a) => `${a.role}|${a.provider}|${a.model}`;

/** Measured stats and live numbers for one figure, from the event list so far. */
export function computeStats(events, id, priors = null) {
  const mine = events.filter((e) => e.actor && e.actor.model && figureId(e.actor) === id);
  const of = (t) => mine.filter((e) => e.type === t);
  const done = of("subtask.done"), fails = of("call.failed"), tools = of("subtask.tool_call"), calls = of("call.done");
  const wins = done.length + of("plan.ready").length + of("integrate.done").length + of("audit.verdict").length + of("revise.done").length;
  const tasks = new Set([...of("subtask.assigned"), ...of("subtask.retry"), ...done].map((e) => e.data.subtask)).size;

  const s = {};
  const lat = calls.length ? calls.map((e) => e.data.seconds) : done.map((e) => e.data.seconds);
  if (lat.length) { const avg = lat.reduce((a, b) => a + b, 0) / lat.length; s.speed = clamp(100 * (1 - Math.log(Math.max(1, avg) / 3) / Math.log(150 / 3))); }
  if (wins + fails.length) s.reliability = clamp(100 * wins / (wins + fails.length));
  if (tasks) s.research = clamp(12 + 16 * tools.length / tasks);
  const chars = [...done, ...of("integrate.done"), ...of("revise.done")].map((e) => e.data.chars).filter(Boolean);
  if (chars.length) s.writing = clamp(25 + 75 * Math.min(1, (chars.reduce((a, b) => a + b, 0) / chars.length) / 3000));
  const verdicts = events.filter((e) => e.type === "audit.verdict");
  if (id.startsWith("strategist|") && verdicts.length) {
    const last = verdicts[verdicts.length - 1].data.criteria || [];
    if (last.length) s.reasoning = clamp(100 * last.filter((c) => c.met).length / last.length);
  }
  const tokIn = calls.reduce((a, e) => a + (e.data.prompt_tokens || 0), 0), tokOut = calls.reduce((a, e) => a + (e.data.completion_tokens || 0), 0);
  if (calls.length && tokOut) s.thrift = clamp(100 - 100 * Math.log10(Math.max(1, (tokIn + tokOut) / calls.length) / 300) / Math.log10(30000 / 300));
  for (const [k] of AXES) if (s[k] === undefined && priors && priors[k] !== undefined) s[k] = clamp(priors[k]);

  const said = mine.map((e) => e).reverse().find((e) => nowLine(e));
  return {
    stats: s, samples: wins + fails.length + calls.length,
    live: {
      calls: calls.length || null, tokensIn: calls.length ? tokIn : null, tokensOut: calls.length ? tokOut : null,
      knocked: fails.length, tools: tools.length, quota: null,
      now: said ? nowLine(said) : null,
    },
  };
}

function nowLine(e) {
  const d = e.data || {}, N = L().now;
  switch (e.type) {
    case "subtask.tool_call": return { icon: d.tool === "web_search" ? "search" : d.tool === "fetch_page" ? "page" : "tool", text: N.tool(d) };
    case "subtask.assigned": return { icon: "go", text: N.assigned({ ...d, goal: goalText(d.goal) }) };
    case "subtask.done": return { icon: "done", text: N.handedIn(d) };
    case "call.failed": return { icon: "down", text: N.failed(d) };
    case "plan.started": return { icon: "plan", text: N.plan };
    case "integrate.started": case "revise.started": return { icon: "pen", text: N.writing };
    case "audit.started": return { icon: "lens", text: N.auditing };
    case "audit.verdict": return { icon: d.sends_back ? "down" : "done", text: d.sends_back ? N.sentBack : N.passed };
    case "integrate.done": case "revise.done": return { icon: "done", text: N.toAuditor };
    case "call.done": return { icon: "done", text: N.answered(d) };
    case "subtask.retry": return { icon: "go", text: N.tookOver(d) };
    case "question.asked": return { icon: "plan", text: d.text };
    case "plan.ready": return { icon: "plan", text: N.planned };
    case "question.answered": return { icon: "go", text: N.gotAnswer };
    default: return null;                                // nothing a reader would understand: keep the line before it
  }
}

// ---------------------------------------------------------------- SVG pieces (authored, one stroke weight)
const ICONS = {
  search: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5 20 20"/>',
  page: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 11h6M9 15h6"/>',
  tool: '<path d="M14 6a4 4 0 0 0 5 5l-9 9-3-3 9-9a4 4 0 0 0-2-2z"/>',
  go: '<path d="M5 12h12M12 6l6 6-6 6"/>',
  done: '<path d="M5 12.5 10 17 19 7"/>',
  down: '<path d="M12 4v10M12 18v2"/>',
  plan: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>',
  pen: '<path d="M4 20l4-1 11-11-3-3L5 16z"/>',
  lens: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5 20 20M7.5 10l2 2 3.5-4"/>',
};
export const icon = (name) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.go}</svg>`;

const GLYPHS = {
  strategist: '<path d="M32 16 36 28 48 32 36 36 32 48 28 36 16 32 28 28z"/>',
  auditor: '<circle cx="29" cy="29" r="10"/><path d="M36.5 36.5 46 46"/><path d="M24 29l4 4 7-8"/>',
  scout: '<circle cx="25" cy="34" r="6"/><circle cx="39" cy="34" r="6"/><path d="M25 28V20h14v8"/><path d="M20 16q12-8 24 0"/>',
  analyst: '<path d="M19 46V36M27 46V26M35 46V31M43 46V20"/><path d="M17 46h30"/>',
  writer: '<path d="M22 46 42 18l4 4-20 28z"/><path d="M22 46l-2 4 4-2"/>',
  engineer: '<circle cx="32" cy="32" r="6"/><path d="M32 18v5M32 41v5M18 32h5M41 32h5M22 22l3.5 3.5M38.5 38.5 42 42M22 42l3.5-3.5M38.5 25.5 42 22"/>',
  other: '<path d="M20 38l12-10 12 10M20 28l12-10 12 10"/>',
};
export function emblem(role, avatar, color) {
  const g = GLYPHS[role] || GLYPHS[avatar] || GLYPHS.other;
  return `<svg class="emblem" viewBox="0 0 64 72" aria-hidden="true">
    <path d="M32 2 61 18v36L32 70 3 54V18z" fill="var(--m-ink)"/>
    <path d="M32 8 56 21v30L32 64 8 51V21z" fill="${esc(color)}"/>
    <path d="M32 13 51.5 24v24L32 59 12.5 48V24z" fill="none" stroke="var(--m-ink)" stroke-width="2"/>
    <g fill="none" stroke="var(--m-ink)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 4)">${g}</g>
  </svg>`;
}

export function radar(stats, color, { dashed = false } = {}) {
  const cx = 110, cy = 104, R = 78, n = AXES.length;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v]; };
  const ring = (v) => AXES.map((_, i) => pt(i, v).map((x) => x.toFixed(1)).join(",")).join(" ");
  const known = AXES.map(([k]) => stats[k]);
  const poly = known.map((v, i) => pt(i, (v ?? 0) / 100).map((x) => x.toFixed(1)).join(",")).join(" ");
  const labels = AXES.map(([k], i) => {
    const name = axisName(k), [x, y] = pt(i, 1.24), v = stats[k];
    const anchor = Math.abs(x - cx) < 4 ? "middle" : x > cx ? "start" : "end";
    return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}" class="r-label${v === undefined ? " r-unknown" : ""}">${name}</text>`;
  }).join("");
  const spokes = AXES.map((_, i) => { const [x, y] = pt(i, 1); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }).join("");
  const dots = known.map((v, i) => (v === undefined ? "" : (() => { const [x, y] = pt(i, v / 100); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6"/>`; })())).join("");
  return `<svg class="radar" viewBox="0 0 220 210" role="img" aria-label="${esc(AXES.map(([k]) => `${axisName(k)} ${stats[k] ?? L().unknown}`).join(L().listSep))}">
    <g class="r-grid">${[0.25, 0.5, 0.75, 1].map((v) => `<polygon points="${ring(v)}"/>`).join("")}${spokes}</g>
    <polygon class="r-shape${dashed ? " r-dashed" : ""}" points="${poly}" style="--role:${esc(color)}"/>
    <g class="r-dots">${dots}</g>${labels}
  </svg>`;
}

const fmt = (n) => (n === null || n === undefined ? "—" : n >= 999500 ? `${(n / 1e6).toFixed(2)}M` : n >= 99950 ? `${Math.round(n / 1000)}k` : n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n >= 1000 ? `${(n / 1000).toFixed(2)}k` : esc(n));
const PROVIDERS = { openrouter: "OpenRouter", modelscope: "ModelScope", gemini: "Google Gemini", groq: "Groq", siliconflow: "SiliconFlow", zhipu: "Zhipu", ollama: "Ollama", cerebras: "Cerebras", deepseek: "DeepSeek", openai: "OpenAI" };

/** Build the dossier element. data: {roleName, role, avatar, color, model, provider, family, portrait (canvas), stats, samples, live} */
export function renderDossier(data) {
  const el = document.createElement("article");
  el.className = "dossier";
  el.style.setProperty("--role", data.color);
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "false");
  const T = L();
  el.setAttribute("aria-label", T.dossierAria(data.roleName, data.model));
  const vals = Object.values(data.stats);
  const power = vals.length >= 3 && data.samples >= 3 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;   // no score from a single good moment
  const LV = data.live, now = LV.now;
  el.innerHTML = `
    <div class="d-portrait">
      <div class="d-figure"></div>
      ${emblem(data.role, data.avatar, data.color)}
      <span class="d-family">${esc(data.family)}</span>
    </div>
    <div class="d-data">
      <button class="d-close" type="button" aria-label="${esc(T.closeDossier)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <h2 class="d-name">${esc(data.roleName)}</h2>
      <p class="d-model">${esc(data.model)}</p>
      <p class="d-provider">${esc(PROVIDERS[data.provider] || data.provider)}</p>
      <div class="d-power">
        ${radar(data.stats, data.color, { dashed: data.samples < 3 })}
        ${power === null ? `<p class="d-few">${esc(T.tooFew)}</p>` : `<div class="d-pwr" aria-label="${esc(T.powerAria(power))}"><span class="d-pwr-l">${esc(T.power)}</span><span class="d-pwr-n">${power}</span></div>`}
      </div>
      <dl class="d-live">
        <div><dt>${esc(T.toolRuns)}</dt><dd>${fmt(LV.tools)}</dd></div>
        <div><dt>${esc(T.tokens)}</dt><dd>${fmt(LV.tokensIn)}<small> / ${fmt(LV.tokensOut)}</small></dd></div>
        <div><dt>${esc(T.knockedOut)}</dt><dd class="${LV.knocked ? "d-hot" : ""}">${fmt(LV.knocked)}</dd></div>
        <div><dt>${esc(T.quota)}</dt><dd>${LV.quota && LV.quota.used != null ? `${fmt(LV.quota.used)}<small> / ${fmt(LV.quota.limit)}</small>` : "—"}</dd></div>
      </dl>
      ${now ? `<p class="d-now">${icon(now.icon)}<span>${esc(now.text)}</span></p>` : ""}
    </div>`;
  if (data.portrait) el.querySelector(".d-figure").appendChild(data.portrait);
  return el;
}
