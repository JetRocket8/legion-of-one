/* Legion of One — what the squad does on the sand table for each mission event.
 *
 * Pure staging: figures walk, work, fall and salute; couriers ride work between posts.
 * apply(ev, live): live events animate; replayed ones (a seek) land in their end state at once.
 */
import { zh } from "./i18n.js?v=3";

export function createChoreo(table, { roleHex }) {
  let jobs = [];            // { at, fn, f, token }  delayed steps, cancelled when the figure is re-armed
  let waits = [];           // { f, fn, token, seen } steps that run when a figure stops walking
  let instant = false;
  const owners = new Map(); // subtask id -> figure id
  const calm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  /** A small hand-placed lag for the i-th figure in a group beat; none under reduced motion. */
  const lag = (i, ms) => (calm && !calm.matches ? Math.min(i, 7) * ms : 0);

  const arm = (f) => { f._tok = (f._tok || 0) + 1; return f._tok; };
  function later(ms, fn, f) {
    if (instant) { fn(); return; }
    jobs.push({ at: performance.now() + ms, fn, f, token: f ? f._tok : 0 });
  }
  function whenArrived(f, fn) {
    if (instant) { fn(); return; }
    waits = waits.filter((w) => w.f !== f);
    waits.push({ f, fn, token: f._tok, seen: false });
  }
  table.onFrame(() => {
    const now = performance.now();
    const due = jobs.filter((j) => j.at <= now);
    jobs = jobs.filter((j) => j.at > now);
    for (const j of due) if (!j.f || j.f._tok === j.token) j.fn();
    for (const w of [...waits]) {
      if (w.f._tok !== w.token) { waits.splice(waits.indexOf(w), 1); continue; }
      if (!w.seen) { w.seen = true; continue; }
      if (!w.f.moving) { waits.splice(waits.indexOf(w), 1); w.fn(); }
    }
  });

  const P = () => table.posts;
  const fig = (actor) => (actor && actor.model ? table.ensureFigure(actor) : null);
  function refreshActive(post) {
    if (!post) return;
    post.state.active = [...table.figures.values()].some((o) => o.post === post && o.workSlot != null && o.pose !== "knocked");
  }
  function takeSlot(f) {
    const slots = (f.post.parts && f.post.parts.workSlots) || [];
    const used = new Set();
    table.figures.forEach((o) => { if (o !== f && o.post === f.post && o.workSlot != null) used.add(o.workSlot); });
    let i = slots.findIndex((_, k) => !used.has(k));
    if (i < 0) i = 0;
    f.workSlot = i;
    return table.workSpot(f.post, i);
  }
  function settleWork(f) {
    const kit = f.kit || f.info.avatar || f.info.role;
    if (kit === "scout") { f.setPose("look"); f.setProp("bino"); }
    else if (kit === "analyst") { f.setPose("work"); f.setProp("clip"); }
    else if (kit === "engineer") { f.setPose("work"); f.setProp("wrench"); }
    else { f.setPose("work"); f.setProp(null); }
    refreshActive(f.post);
  }
  function goWork(f) {
    const [x, y, z] = takeSlot(f);
    arm(f); f.setCool(false); f.setPose("dash"); f.moveTo(x, y, z);
    refreshActive(f.post);
    whenArrived(f, () => settleWork(f));
  }
  function goHome(f) {
    if (!f.home) return;
    f.workSlot = null; f.setProp(null); arm(f); f.setPose("stand");
    f.moveTo(f.home[0], f.home[1], f.home[2]);
    refreshActive(f.post);
  }
  function toSlot(f, i, pose, prop) {
    if (!f) return;
    const spot = table.workSpot(f.post, i);
    f.workSlot = i; arm(f); f.setCool(false); f.setPose(pose); f.setProp(prop || null);
    f.moveTo(spot[0], spot[1], spot[2]);
    refreshActive(f.post);
  }
  function claim(sub, f) {
    const key = String(sub), prev = owners.get(key);
    owners.set(key, f ? f.id : null);
    if (prev && f && prev !== f.id) { const old = table.figures.get(prev); if (old) goHome(old); }
  }
  /** A courier from one role's post to another's; replayed events skip the ride. */
  function ride(fromRole, toRole, color, onArrive) {
    if (instant) { if (onArrive) onArrive(); return; }
    table.courier(fromRole, toRole, color, onArrive);
  }

  function apply(ev, live) {
    instant = !live;
    const d = ev.data || {}, posts = P(), f = fig(ev.actor);
    switch (ev.type) {
      case "plan.started": toSlot(f, 0, "point", "stick"); break;
      case "plan.ready":
        if (posts.strategist) posts.strategist.state.pins = (d.subtasks || []).map((s) => roleHex(s.role));
        if (f) { f.setPose("stand"); f.setProp(null); f.workSlot = null; refreshActive(f.post); }
        break;
      case "question.asked": if (f) { arm(f); f.setPose("raise"); f.setProp(null); } break;
      case "question.answered": if (f) f.setPose("stand"); break;
      case "subtask.assigned":
        if (f) {
          ride("strategist", f.info.role, roleHex("strategist"));
          claim(d.subtask, f); goWork(f);
        }
        break;
      case "subtask.tool_call":
        if (f) { if (f.workSlot == null) goWork(f); else settleWork(f); }
        break;
      case "subtask.retry":
        if (f) {
          claim(d.subtask, f);
          if (d.reason === "no_tool_use") { arm(f); f.setCool(false); if (f.workSlot == null) goWork(f); else settleWork(f); }
          else goWork(f);
        }
        break;
      case "call.failed":
        if (f) {
          const token = arm(f);
          f.setPose("knocked"); f.setProp(null); refreshActive(f.post);
          later(2400, () => {
            if (f._tok !== token) return;
            f.setCool(true); f.workSlot = null; f.setPose("stand");
            if (f.home) f.moveTo(f.home[0], f.home[1], f.home[2]);
            refreshActive(f.post);
          }, f);
        }
        break;
      case "subtask.done":
        if (f && posts.strategist) {
          arm(f); f.setPose("fist"); f.setProp(null);
          const hq = posts.strategist;
          ride(f.info.role, "strategist", roleHex(f.info.role), () => { hq.state.pile = (hq.state.pile || 0) + 1; });
          later(1600, () => goHome(f), f);
        }
        break;
      case "integrate.started":
      case "revise.started": toSlot(f, 0, "work", null); break;
      case "integrate.done":
      case "revise.done":
        if (posts.strategist && posts.auditor) {
          posts.strategist.state.pile = 0;
          ride("strategist", "auditor", roleHex("strategist"), () => { posts.auditor.state.pile = 3; });
        }
        break;
      case "audit.started": toSlot(f, 0, "work", "stamp"); break;
      case "audit.verdict":
        if (f) f.setPose("slam");
        if (posts.auditor) {
          if (!d.sends_back && !d.high) posts.auditor.state.boomOpen = true;
          if (d.sends_back) later(900, () => ride("auditor", "strategist", roleHex("auditor")));
        }
        break;
      case "mission.finished":
        if (posts.delivery) {
          const from = posts.auditor && posts.auditor.state.pile ? "auditor" : "strategist";
          ride(from, "delivery", roleHex("strategist"), () => { posts.delivery.state.raised = true; });
          let rank = 0;
          table.figures.forEach((x) => {
            arm(x);
            if (x.pose === "knocked") return;
            const wait = lag(rank++, 90);
            x.workSlot = null; x.setProp(null); x.setPose(wait ? "stand" : "salute");
            if (wait) later(wait, () => x.setPose("salute"), x);
            const p = x.group.position; x.place(p.x, p.y, p.z);
          });
          Object.values(posts).forEach(refreshActive);
          const rows = zh()
            ? [`${d.calls} 次调用`, `${d.tool_runs} 次工具`, `${Math.round(d.seconds)} 秒`]
            : [`${d.calls} calls`, `${d.tool_runs} tool runs`, `${Math.round(d.seconds)} s`];
          if (d.criteria_total) rows.push(zh() ? `${d.criteria_met}/${d.criteria_total} 条标准达成` : `${d.criteria_met}/${d.criteria_total} criteria met`);
          table.drawReport(rows, zh() ? "战报" : "Field report");
        }
        break;
      default: break;
    }
    instant = false;
  }

  return {
    apply,
    /** Everyone home; pending steps dropped. Call before replaying from the start. */
    reset() {
      jobs = []; waits = []; owners.clear();
      table.figures.forEach((f) => arm(f));
      table.resetScene();
      table.drawReport([]);
    },
    /** After a replay: walkers land where they were heading. */
    settle() {
      table.figures.forEach((f) => { if (f.moving || f.group.position.distanceTo(f.target) > 0.01) f.place(f.target.x, f.target.y, f.target.z); });
      table.figures.forEach((f) => { if (f.workSlot != null && (f.pose === "dash")) settleWork(f); });
    },
  };
}
