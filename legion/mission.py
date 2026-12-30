"""A mission: plan -> (ask) -> staged parallel work -> integrate -> audit -> revise once -> deliver.

"Finished running" is not "done": the strategist writes acceptance criteria up front, the
auditor judges each one, and the delivery says which were met.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import re
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

from .config import Config, Member, Role
from .crew import Crew, actor, family, short_model
from .events import EventBus
from .guard import parse_json
from .ledger import Ledger
from .upstream import Upstream

ACCOMPLISHED, WITH_GAPS, FAILED = "accomplished", "delivered_with_gaps", "failed"

PLAN_SYS = """You are the Strategist of a small AI squad. Break the user's task into 2-{max_sub} subtasks \
that can be worked on independently, and assign each one to a role:
{catalog}
Rules:
- A subtask that needs current facts (prices, rates, policies, news, today's date, product specs) must \
go to a role with web tools, with "needs_web": true.
- List dependencies in "depends_on" (ids of subtasks whose results are needed first).
- Do NOT create an "integrate" or "summarize" subtask: you will integrate everything yourself at the end.
- Make every goal concrete enough to start on immediately.
- "acceptance": {acceptance_rule}
- "questions": only if a key ambiguity would send the whole squad in the wrong direction, ask at most \
{max_q} multiple-choice question(s), each with 2-4 options and a sensible "default" taken from the \
options. Otherwise use [].
Reply with JSON only:
{{"understanding": "one sentence restating the goal", "acceptance": ["..."], \
"questions": [{{"id": "q1", "text": "...", "options": ["...", "..."], "default": "..."}}], \
"subtasks": [{{"id": 1, "role": "<role id>", "goal": "...", "needs_web": false, "depends_on": []}}]}}"""

WORKER_SYS = """You are the {name} of a small AI squad. Your duty: {duty}
Do ONLY the subtask assigned to you, not the whole task. Lead with the conclusion and keep it \
structured. Every number or fact must carry its source link and date; if you can't find something, \
say it was not found — never invent. Reply in the same language as the task. At most 800 words."""

INTEGRATE_SYS = """You are the Strategist of a small AI squad. The subtasks are done; integrate them \
into the final deliverable for the user (Markdown).
- Open with the conclusion or recommendation.
- Organise by logic, not by subtask.
- Use only facts and numbers that appear in the subtask results, keeping their sources and dates.
- If subtasks contradict each other on a number, say so and say which one you use.
- State risks and assumptions explicitly.
- Make sure the deliverable satisfies these acceptance criteria:
{criteria}
- End with a "Sources" section listing every cited link.
Reply in the same language as the task."""

AUDIT_SYS = """You are the Auditor of a small AI squad. Check the strategist's final deliverable.
First judge each acceptance criterion:
{criteria}
Then check: (a) does it actually answer the task (nothing missing, nothing off-topic); (b) are numbers \
consistent with each other and with the subtask results; (c) does every key number have a source and \
date; (d) are important risks or assumptions missing; (e) by your own knowledge, is any rule, rate or \
deadline clearly outdated or wrong (if unsure, mark it low and say it needs checking).
Data marked as fetched live from official tools is verified; do not treat it as unsourced.
Reply with JSON only:
{{"criteria": [{{"id": 1, "met": true, "note": "evidence or what is missing"}}], \
"issues": [{{"severity": "high", "problem": "...", "fix": "..."}}]}}
severity is "high" (must fix) or "low" (nice to fix). No issues -> "issues": []."""

REVISE_SYS = """You are the Strategist of a small AI squad. The auditor found problems with your \
deliverable. Fix every point and output the complete new version (Markdown) without describing the \
changes. Drop or mark as "unverified" any number without a reliable source; data fetched live from \
official tools is verified and may be cited normally. Reply in the same language as the task."""

NO_TOOL_NUDGE = ("You did not use any tool, so the above was written from memory. Use your tools to "
                 "actually check it, then rewrite it with a source link and date for every fact.")


def new_mission_id() -> str:
    """The time in it is UTC, so every page can show it in the reader's own time."""
    return f"m_{dt.datetime.now(dt.timezone.utc):%Y%m%d-%H%M%S}_{secrets.token_hex(3)}"


def _zh(text: str) -> bool:
    return bool(re.search(r"[一-鿿]", text or ""))


@dataclass
class Question:
    id: str
    text: str
    options: list[str]
    default: str
    allow_other: bool = True


@dataclass
class MissionResult:
    id: str
    status: str
    text: str                       # deliverable + status header + battle log (Markdown)
    deliverable: str                # deliverable only
    criteria: list[dict] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    calls: int = 0
    tool_runs: int = 0
    seconds: float = 0.0


def _stages(subtasks: list[dict]) -> list[list[dict]]:
    """Topological layers by depends_on; cycles or unknown ids are treated as no dependency."""
    ids = {s["id"] for s in subtasks}
    done: set = set()
    stages, rest = [], list(subtasks)
    while rest:
        ready = [s for s in rest if all(d in done or d not in ids for d in s["depends_on"])]
        if not ready:
            ready = rest[:]
        stages.append(ready)
        done |= {s["id"] for s in ready}
        rest = [s for s in rest if s not in ready]
    return stages


class Mission:
    def __init__(self, cfg: Config, upstream: Upstream, ledger: Ledger, task: str, *,
                 context: str = "", acceptance: list[str] | None = None, interactive: bool = False,
                 mission_id: str | None = None, log: bool = True):
        self.cfg, self.task, self.context = cfg, task.strip(), context.strip()
        self.user_acceptance = [a.strip() for a in acceptance or [] if a and a.strip()]
        self.interactive = interactive
        self.id = mission_id or new_mission_id()
        self.bus = EventBus(self.id, cfg.data_dir / "missions" if log else None)
        self.crew = Crew(cfg, self.bus, upstream, ledger)
        self._answers: dict[str, asyncio.Future] = {}
        self.result: MissionResult | None = None
        self.zh = _zh(self.task)

    # ------------------------------------------------------------ questions

    def answer(self, question_id: str, value: str) -> bool:
        fut = self._answers.get(question_id)
        if fut is None or fut.done():
            return False
        fut.set_result(str(value))
        return True

    async def _ask(self, qs: list[Question], strategist: Member) -> tuple[list[str], list[str]]:
        qconf = self.cfg.questions
        wait = self.interactive and qconf.get("on_timeout") == "wait"
        timeout = None if wait else float(qconf.get("timeout_s", 60))
        loop = asyncio.get_running_loop()
        clar, assumed = [], []
        here = self.interactive                 # one unanswered question means nobody is there: the rest take their defaults
        for n, q in enumerate(qs, 1):
            fut = self._answers[q.id] = loop.create_future()
            self.bus.emit("question.asked", actor(self.cfg.strategist, strategist), id=q.id, text=q.text,
                          options=q.options, default=q.default, allow_other=q.allow_other,
                          timeout_s=timeout, on_timeout="wait" if wait else "decide",
                          interactive=here, number=n, of=len(qs))
            ans, auto = q.default, True
            if here:
                try:
                    ans, auto = await asyncio.wait_for(fut, timeout), False
                except asyncio.TimeoutError:
                    here = False
            self.bus.emit("question.answered", actor(self.cfg.strategist, strategist), id=q.id,
                          answer=ans, auto=auto, interactive=self.interactive)
            note = " (assumed by the squad: the user did not answer)" if auto else ""
            clar.append(f"Q: {q.text}\nA: {ans}{note}")
            if auto:
                assumed.append(f"{q.text} → {ans}")
        return clar, assumed

    # ------------------------------------------------------------ helpers

    def _staffed_roles(self) -> dict[str, Role]:
        return {rid: r for rid, r in self.cfg.roles.items() if self.crew.available(r.members)}

    def roster(self) -> list[dict]:
        out = []
        for r in [self.cfg.strategist, self.cfg.auditor, *self.cfg.roles.values()]:
            ready = self.crew.available(r.members)
            entries = []
            for m in ready:
                entry = {"model": short_model(m), "provider": m.provider, "family": family(m)}
                if m.stats:
                    entry["stats"] = dict(m.stats)
                entries.append(entry)
            out.append({"role": r.id, "name": r.name, "avatar": r.avatar, "color": r.color,
                        "ready": entries, "total": len(r.members)})
        return out

    def _normalise_plan(self, plan: dict, staffed: dict[str, Role]) -> list[dict]:
        web_role = next((rid for rid, r in staffed.items() if "web_search" in r.tools), None)
        fallback = "analyst" if "analyst" in staffed else next(iter(staffed))
        subs, seen = [], set()
        for i, st in enumerate((plan.get("subtasks") or [])[: int(self.cfg.budget["max_subtasks"])], 1):
            if not isinstance(st, dict) or not str(st.get("goal") or "").strip():
                continue
            sid = st.get("id", i)
            sid = sid if isinstance(sid, (int, str)) and sid not in seen else f"s{i}"
            seen.add(sid)
            role = st.get("role") if st.get("role") in staffed else fallback
            if st.get("needs_web") and web_role and "web_search" not in staffed[role].tools:
                role = web_role
            deps = st.get("depends_on") or []
            subs.append({"id": sid, "role": role, "goal": str(st["goal"]).strip()[:500],
                         "depends_on": [d for d in deps if isinstance(d, (int, str))] if isinstance(deps, list) else []})
        return subs

    def _questions(self, plan: dict) -> list[Question]:
        q = self.cfg.questions
        if not q.get("enabled", True):
            return []
        out = []
        for i, raw in enumerate((plan.get("questions") or [])[: int(q.get("max", 2))], 1):
            if not isinstance(raw, dict):
                continue
            opts = [str(o).strip() for o in raw.get("options") or [] if str(o).strip()][:4]
            text = str(raw.get("text") or "").strip()
            if len(opts) < 2 or not text:
                continue
            default = str(raw.get("default") or "").strip()
            out.append(Question(str(raw.get("id") or f"q{i}"), text[:300], opts,
                                default if default in opts else opts[0]))
        return out

    # ------------------------------------------------------------ run

    async def run(self) -> MissionResult:
        t0 = time.monotonic()
        try:
            self.result = await self._run(t0)
        except Exception as e:  # noqa: BLE001 — a crash must still end the stream cleanly
            self.result = self._finish(t0, FAILED, f"Mission crashed: {type(e).__name__}: {e}", "", [], [], [])
        finally:
            self.bus.close()
        return self.result

    async def _run(self, t0: float) -> MissionResult:
        cfg, crew, bus = self.cfg, self.crew, self.bus
        S, A = cfg.strategist, cfg.auditor
        bus.emit("mission.started", None, task=self.task[:300], acceptance_given=bool(self.user_acceptance),
                 interactive=self.interactive, roster=self.roster())

        staffed = self._staffed_roles()
        if not staffed:
            return self._finish(t0, FAILED, self._t("还没有模型能上岗。请在 .env 里填一把密钥，再运行 legion check 确认；"
                                                     "如果是从网页派出的任务，还要重新启动 legion serve。",
                                                     "No model can work yet. Put a key in .env and run legion check; "
                                                     "if you sent this from the page, also restart legion serve."), "", [], [], [])

        # ---- strategist: battle plan ----
        catalog = "\n".join(f"- {rid} ({r.name}): {r.duty}" + (f" [tools: {', '.join(r.tools)}]" if r.tools else "")
                            for rid, r in staffed.items())
        if self.user_acceptance:
            acc_rule = "the user already gave acceptance criteria; copy them unchanged: " + \
                       "; ".join(self.user_acceptance)
        else:
            acc_rule = ("2-4 checkable criteria that a successful final deliverable must meet "
                        "(specific to this task, in the task's language).")
        q_max = int(cfg.questions.get("max", 2)) if cfg.questions.get("enabled", True) else 0
        plan_sys = PLAN_SYS.format(max_sub=cfg.budget["max_subtasks"], catalog=catalog,
                                   acceptance_rule=acc_rule, max_q=q_max)
        base = (f"[Conversation context]\n{self.context}\n\n" if self.context else "") + f"[Task]\n{self.task}"

        plan, strategist, subtasks = None, None, []
        for s in crew.available(S.members)[:3]:
            bus.emit("plan.started", actor(S, s))
            text = await crew.call(S, s, [{"role": "system", "content": plan_sys},
                                          {"role": "user", "content": base}], max_tokens=3000, timeout=120)
            plan = parse_json(text)
            subtasks = self._normalise_plan(plan or {}, staffed)
            if subtasks:
                strategist = s
                break
            if text:
                bus.emit("call.failed", actor(S, s), kind="bad_output", reason="battle plan was not valid JSON")
        if strategist is None or plan is None:
            return self._finish(t0, FAILED, self._t("参谋全部缺席（被限流，或输出格式不对），请稍后再试。",
                                                     "Every strategist was unavailable (rate limits or bad "
                                                     "output). Try again later."), "", [], [], [])

        criteria_text = self.user_acceptance or [str(c).strip() for c in plan.get("acceptance") or []
                                                 if str(c).strip()][:4]
        if not criteria_text:
            criteria_text = [self._t("直接回答任务要求，关键事实带来源和日期",
                                     "Directly answers the task, with sources and dates for key facts")]
        criteria = [{"id": i, "text": c[:300]} for i, c in enumerate(criteria_text, 1)]
        questions = self._questions(plan)
        bus.emit("plan.ready", actor(S, strategist), understanding=str(plan.get("understanding") or "")[:300],
                 acceptance=criteria, subtasks=subtasks, questions=len(questions))

        assumptions: list[str] = []
        if questions:
            clar, assumptions = await self._ask(questions, strategist)
            base += "\n\n[Clarifications]\n" + "\n\n".join(clar)

        # ---- staged parallel execution ----
        results: dict[Any, str] = {}
        who: dict[Any, Member] = {}
        budget_t = float(cfg.budget["worker_timeout_s"])

        async def run_one(st: dict, pool: list[Member]):
            role = cfg.roles[st["role"]]
            deps = "\n\n".join(f"[Result of subtask {d}]\n{results[d][:3000]}"
                               for d in st["depends_on"] if d in results)
            user = f"{base}\n\n[Your subtask {st['id']}]\n{st['goal']}" + (f"\n\n{deps}" if deps else "")
            msgs = [{"role": "system", "content": WORKER_SYS.format(name=role.name, duty=role.duty or role.name)},
                    {"role": "user", "content": user}]
            started = time.monotonic()
            for n, m in enumerate(pool):
                if n > 0:
                    bus.emit("subtask.retry", actor(role, m), subtask=st["id"],
                             reason=crew.last_fail(st["id"]) or "next_member")
                before = crew.tool_runs
                rounds = 4 if role.must_use_tools else 2
                text = await crew.call(role, m, msgs, tools=role.tools or None, max_tokens=2500,
                                       timeout=budget_t, max_tool_rounds=rounds, subtask=st["id"])
                if text and role.must_use_tools and role.tools and crew.tool_runs == before:
                    # Handed in without using a single tool = written from memory (measured: a scout
                    # "finished" in 3 s with a tax table recalled from memory). Send it back once.
                    bus.emit("subtask.retry", actor(role, m), subtask=st["id"], reason="no_tool_use")
                    text = await crew.call(role, m, msgs + [{"role": "assistant", "content": text},
                                                            {"role": "user", "content": NO_TOOL_NUDGE}],
                                           tools=role.tools, max_tokens=2500, timeout=budget_t,
                                           max_tool_rounds=rounds, subtask=st["id"]) or text
                if text:
                    bus.emit("subtask.done", actor(role, m), subtask=st["id"], chars=len(text),
                             seconds=round(time.monotonic() - started, 1))
                    return st["id"], m, text
            bus.emit("subtask.failed", actor(role), subtask=st["id"], reason=crew.last_fail(st["id"]) or "no_member")
            return st["id"], None, None

        for i, stage in enumerate(_stages(subtasks), 1):
            bus.emit("stage.started", None, stage=i, subtasks=[s["id"] for s in stage])
            busy: set[str] = set()
            busy_single: set[str] = set()      # single-concurrency providers already used in this stage
            jobs = []
            for st in stage:
                role = cfg.roles[st["role"]]
                pool = [m for m in crew.available(role.members) if m.provider not in busy_single]
                # Spread the stage over different members; fall back to repeats if needed.
                pool = [m for m in pool if m.key not in busy] + [m for m in pool if m.key in busy]
                if not pool:
                    bus.emit("subtask.failed", actor(role), subtask=st["id"], reason="no_member")
                    continue
                first = pool[0]
                busy.add(first.key)
                if crew.single_concurrency(first):
                    busy_single.add(first.provider)
                    pool = [first] + [m for m in pool[1:] if m.provider != first.provider]
                bus.emit("subtask.assigned", actor(role, first), subtask=st["id"], goal=st["goal"], stage=i)
                jobs.append(run_one(st, pool[:3]))
            for sid, m, text in await asyncio.gather(*jobs):
                if text:
                    results[sid], who[sid] = text, m
        if not results:
            return self._finish(t0, FAILED, self._t("子任务全部失败（限流或超时），请稍后再试。",
                                                     "Every subtask failed (rate limits or timeouts). "
                                                     "Try again later."), "", criteria, assumptions, subtasks)

        # ---- strategist: integrate ----
        work = "\n\n".join(f"### Subtask {st['id']} ({cfg.roles[st['role']].name}): {st['goal']}\n"
                           + (results[st["id"]][:4000] if st["id"] in results else "(not completed)")
                           for st in subtasks)
        verified = ""
        if crew.verified:
            verified = ("\n\n[Data fetched live from official tools — verified, cite it normally]\n"
                        + "\n---\n".join(dict.fromkeys(crew.verified)))
        material = f"{base}\n\n[Subtask results]\n\n{work}{verified}"
        crit_lines = "\n".join(f"{c['id']}. {c['text']}" for c in criteria)
        integ = [{"role": "system", "content": INTEGRATE_SYS.format(criteria=crit_lines)},
                 {"role": "user", "content": material}]
        bus.emit("integrate.started", actor(S, strategist))
        draft = await crew.call(S, strategist, integ, max_tokens=4000, timeout=150)
        if not draft:
            for s in crew.available(S.members, exclude={strategist.key})[:2]:
                bus.emit("integrate.started", actor(S, s))
                draft = await crew.call(S, s, integ, max_tokens=4000, timeout=150)
                if draft:
                    strategist = s
                    break
        if not draft:
            fallback = self._t("整合失败，以下是各子任务的原始结果：\n\n", "Integration failed. Raw subtask results:\n\n") + work
            return self._finish(t0, FAILED, fallback, fallback, criteria, assumptions, subtasks, who=who)
        bus.emit("integrate.done", actor(S, strategist), chars=len(draft))

        # ---- auditor (different family) -> revise at most once -> re-check ----
        strat_fam = family(strategist)
        auditors = crew.available(A.members, exclude_family=strat_fam)
        same_family = False
        if not auditors:
            auditors = crew.available(A.members, exclude={strategist.key}) or crew.available(A.members)
            same_family = bool(auditors)
        audit_sys = AUDIT_SYS.format(criteria=crit_lines)
        audit_note, revised_unchecked = None, False
        final_crit: list[dict] | None = None
        open_issues: list[dict] = []

        async def audit(a: Member, rnd: int) -> tuple[list[dict], list[dict]] | None:
            bus.emit("audit.started", actor(A, a), round=rnd, same_family=same_family)
            # Reasoning models reading a long deliverable need room: 2000 tokens came back empty.
            v = parse_json(await crew.call(A, a, [{"role": "system", "content": audit_sys},
                                                  {"role": "user", "content": f"{material}\n\n[Strategist's "
                                                                              f"final deliverable]\n{draft}"}],
                                           max_tokens=5000, timeout=150))
            if v is None:
                return None
            by_id = {str(c.get("id")): c for c in v.get("criteria") or [] if isinstance(c, dict)}
            judged = []
            for c in criteria:
                j = by_id.get(str(c["id"]), {})
                judged.append({**c, "met": bool(j.get("met")) if j else False,
                               "note": str(j.get("note") or ("not judged" if not j else ""))[:300]})
            issues = [i for i in v.get("issues") or [] if isinstance(i, dict)]
            return judged, issues

        for a in auditors[:2]:
            r1 = await audit(a, 1)
            if r1 is None:
                continue
            judged, issues = r1
            high = [i for i in issues if i.get("severity") == "high"]
            unmet = [c for c in judged if not c["met"]]
            send_back = bool(high or unmet)
            bus.emit("audit.verdict", actor(A, a), round=1, criteria=judged, high=len(high),
                     low=len(issues) - len(high), sends_back=send_back, same_family=same_family)
            audit_note = f"{short_model(a)} ({a.provider})" + (" — same family as the strategist" if same_family else "")
            final_crit, open_issues = judged, high
            if send_back:
                fixes = "\n".join(f"- [{i.get('severity')}] {i.get('problem')} -> {i.get('fix')}" for i in issues)
                fixes += "".join(f"\n- [criterion {c['id']} not met] {c['text']}: {c['note']}" for c in unmet)
                bus.emit("revise.started", actor(S, strategist), problems=len(high) + len(unmet))
                revised = await crew.call(S, strategist, [
                    {"role": "system", "content": REVISE_SYS},
                    {"role": "user", "content": f"{material}\n\n[Your deliverable]\n{draft}\n\n[Audit]\n{fixes}"}],
                    max_tokens=4000, timeout=150)
                if revised:
                    draft = revised
                    bus.emit("revise.done", actor(S, strategist), chars=len(draft))
                    r2 = await audit(a, 2)
                    if r2 is None:
                        revised_unchecked = True
                    else:
                        judged2, issues2 = r2
                        high2 = [i for i in issues2 if i.get("severity") == "high"]
                        bus.emit("audit.verdict", actor(A, a), round=2, criteria=judged2, high=len(high2),
                                 low=len(issues2) - len(high2), sends_back=False, same_family=same_family)
                        final_crit, open_issues = judged2, high2
            break

        # Accomplished only if the LAST audit saw every criterion met and nothing must-fix left.
        ok = (final_crit is not None and not revised_unchecked and not open_issues
              and all(c["met"] for c in final_crit))
        return self._finish(t0, ACCOMPLISHED if ok else WITH_GAPS, draft, draft, final_crit or criteria,
                            assumptions, subtasks, who=who, strategist=strategist, audit_note=audit_note,
                            audited=final_crit is not None, revised_unchecked=revised_unchecked,
                            open_issues=[str(i.get("problem") or "")[:300] for i in open_issues])

    # ------------------------------------------------------------ delivery

    def _t(self, zh: str, en: str) -> str:
        return zh if self.zh else en

    def _finish(self, t0: float, status: str, body: str, deliverable: str, criteria: list[dict],
                assumptions: list[str], subtasks: list[dict], *, who: dict | None = None,
                strategist: Member | None = None, audit_note: str | None = None, audited: bool = False,
                revised_unchecked: bool = False, open_issues: list[str] | None = None) -> MissionResult:
        secs = time.monotonic() - t0
        crew, t = self.crew, self._t
        judged = [c for c in criteria if "met" in c]
        met = sum(1 for c in judged if c["met"])
        label = {ACCOMPLISHED: t("✅ 已达成", "✅ Accomplished"),
                 WITH_GAPS: t("⚠️ 已交付，有缺口", "⚠️ Delivered with gaps"),
                 FAILED: t("❌ 未完成", "❌ Failed")}[status]
        head = f"> **{label}**"
        if judged:
            head += t(f"，验收标准 {met}/{len(judged)} 通过", f", {met}/{len(judged)} acceptance criteria met")
        elif status != FAILED and not audited:
            head += t("，未经审计（没有可用的审计）", ", not audited (no auditor available)")
        if revised_unchecked:
            head += t("，已按审计意见修订，但修订版未复核", ", revised after the audit; the revision was not re-checked")
        parts = [head, "", body.strip()]
        gaps = [c for c in judged if not c["met"]]
        if gaps and status != FAILED:
            parts += ["", t("**未达成的验收标准**", "**Criteria not met**")]
            parts += [f"- {c['text']}" + (f" — {c['note']}" if c.get("note") else "") for c in gaps]
        if open_issues and status != FAILED:
            parts += ["", t("**审计认为必须改、但仍未解决的问题**", "**Must-fix problems the auditor still sees**")]
            parts += [f"- {p}" for p in open_issues]
        if assumptions:
            parts += ["", t("**小队替你做的假设**（你没有回答这些问题）",
                            "**Assumptions the squad made for you** (you did not answer these)") if self.interactive else
                      t("**小队替你做的假设**（这次没有开启提问）",
                        "**Assumptions the squad made for you** (questions were switched off)")]
            parts += [f"- {a}" for a in assumptions]
        log = ["", "<details>", t("<summary>作战记录</summary>", "<summary>Battle log</summary>"), ""]
        if strategist:
            log.append(t("- 参谋：", "- Strategist: ") + f"{short_model(strategist)} ({strategist.provider})")
        log.append(t("- 审计：", "- Audit: ") + (audit_note or t("未审计", "not audited")))
        for st in subtasks:
            m = (who or {}).get(st["id"])
            role = self.cfg.roles.get(st["role"])
            log.append(f"- #{st['id']} {role.name if role else st['role']} "
                       f"({short_model(m) + ', ' + m.provider if m else t('未完成', 'not completed')}): {st['goal']}")
        if crew.sources:
            log += ["", t("侦察兵读过的网页：", "Pages the scouts read:")]
            log += [f"- {u}" for u in list(dict.fromkeys(crew.sources))[:15]]
        log += ["", t(f"{crew.calls} 次模型调用，{crew.tool_runs} 次工具，{secs:.0f} 秒",
                      f"{crew.calls} model calls, {crew.tool_runs} tool runs, {secs:.0f} s"),
                f"mission `{self.id}`", "", "</details>"]
        text = "\n".join(parts + log)
        # The deliverable travels with the last event so a replayed log can show the result too.
        self.bus.emit("mission.finished", None, status=status, criteria_met=met, criteria_total=len(judged),
                      calls=crew.calls, tool_runs=crew.tool_runs, seconds=round(secs, 1), text=text)
        return MissionResult(self.id, status, text, deliverable, judged or criteria, assumptions,
                             crew.calls, crew.tool_runs, round(secs, 1))
