"""Events -> one human-readable line. Used by the CLI, `legion replay` and the
OpenAI-compatible progress lines, so all text views tell the same story."""
from __future__ import annotations

from typing import Any

RETRY_REASON = {
    "no_tool_use": ("没有查证就交卷，退回去查", "handed in without checking anything — sent back"),
    "rate_limited": ("被限流，换人", "rate limited — next member"),
    "retry_soon": ("暂时不可用，换人", "temporarily unavailable — next member"),
    "quota": ("额度用完，换人", "out of quota — next member"),
    "timeout": ("超时，换人", "timed out — next member"),
    "bad_output": ("输出不合格，换人", "unusable output — next member"),
    "permanent": ("没有权限或模型已下架，换人", "no access or model gone — next member"),
    "auth": ("key 无效，换人", "key rejected — next member"),
    "no_fit": ("这次请求塞不进它，换人", "request doesn't fit this model — next member"),
    "budget": ("调用预算用完", "call budget used up"),
}
FAIL_KIND = {
    "retry_soon": ("暂时不可用", "temporarily unavailable"), "backoff": ("被限流", "rate limited"),
    "quota": ("额度用完", "out of quota"), "permanent": ("没有权限或已下架", "no access / gone"),
    "auth": ("key 被拒绝", "key rejected"), "no_fit": ("请求塞不进它", "request doesn't fit"),
    "money": ("余额问题", "billing problem"), "timeout": ("超时", "timed out"),
    "local_net": ("本机断网", "local network down"), "bad_output": ("输出不合格", "unusable output"),
}
STATUS = {"accomplished": ("已达成", "accomplished"), "delivered_with_gaps": ("已交付，有缺口", "delivered with gaps"),
          "failed": ("未完成", "failed")}


def _who(ev: dict) -> str:
    a = ev.get("actor") or {}
    if not a:
        return ""
    return f"{a.get('name', '')} ({a['model']})" if a.get("model") else a.get("name", "")


def line(ev: dict[str, Any], zh: bool = False) -> str | None:
    t, d, who = ev.get("type"), ev.get("data") or {}, _who(ev)
    L = (lambda z, e: z if zh else e)
    if t == "mission.started":
        ready = sum(1 for r in d.get("roster") or [] if r.get("ready"))
        return L(f"军团集合：{ready} 个角色有人到岗", f"Legion assembles: {ready} roles staffed")
    if t == "plan.started":
        return L(f"{who} 正在拆解任务…", f"{who} is drawing up the battle plan…")
    if t == "plan.ready":
        out = [L(f"作战图：{d.get('understanding', '')}", f"Battle plan: {d.get('understanding', '')}")]
        out += [f"  #{s['id']} {s['role']}: {s['goal'][:80]}" for s in d.get("subtasks") or []]
        out += [L(f"  验收 {c['id']}：{c['text'][:80]}", f"  accept {c['id']}: {c['text'][:80]}")
                for c in d.get("acceptance") or []]
        return "\n".join(out)
    if t == "question.asked":
        opts = " / ".join(d.get("options") or [])
        return L(f"{who} 举手提问：{d.get('text')}（{opts}；默认 {d.get('default')}）",
                 f"{who} raises a hand: {d.get('text')} ({opts}; default {d.get('default')})")
    if t == "question.answered":
        off = d.get("interactive") is False
        z = ("（没有开启提问，小队自行决定）" if off else "（超时，小队自行决定）") if d.get("auto") else ""
        e = (" (questions are off, so the squad decided)" if off else " (no reply, so the squad decided)") if d.get("auto") else ""
        return L(f"  回答：{d.get('answer')}{z}", f"  answer: {d.get('answer')}{e}")
    if t == "stage.started":
        ids = ", ".join(f"#{i}" for i in d.get("subtasks") or [])
        return L(f"第 {d.get('stage')} 阶段：{ids}", f"Stage {d.get('stage')}: {ids}")
    if t == "subtask.assigned":
        return L(f"#{d.get('subtask')} 派给 {who}：{str(d.get('goal'))[:70]}",
                 f"#{d.get('subtask')} -> {who}: {str(d.get('goal'))[:70]}")
    if t == "subtask.tool_call":
        return L(f"{who} 使用 {d.get('tool')}：{d.get('brief')}", f"{who} uses {d.get('tool')}: {d.get('brief')}")
    if t == "subtask.retry":
        z, e = RETRY_REASON.get(str(d.get("reason")), (str(d.get("reason")), str(d.get("reason"))))
        return f"#{d.get('subtask')} {who}: " + L(z, e)
    if t == "subtask.done":
        return L(f"#{d.get('subtask')} 完成：{who}，{d.get('seconds')} 秒",
                 f"#{d.get('subtask')} done by {who} in {d.get('seconds')} s")
    if t == "subtask.failed":
        return L(f"#{d.get('subtask')} 失败，整合时会注明缺这一块", f"#{d.get('subtask')} failed — the gap will be noted")
    if t == "call.failed":
        z, e = FAIL_KIND.get(str(d.get("kind")), (str(d.get("kind")), str(d.get("kind"))))
        return f"{who}: " + L(z, e)
    if t == "call.done":
        return None
    if t == "integrate.started":
        return L(f"{who} 正在整合…", f"{who} is integrating…")
    if t == "integrate.done":
        return None
    if t == "audit.started":
        extra = L("（复核）", " (re-check)") if d.get("round") == 2 else ""
        same = L("（与参谋同家族）", " (same family as the strategist)") if d.get("same_family") else ""
        return L(f"{who} 正在审计{extra}{same}…", f"{who} is auditing{extra}{same}…")
    if t == "audit.verdict":
        crit = d.get("criteria") or []
        met = sum(1 for c in crit if c.get("met"))
        s = L(f"审计：验收 {met}/{len(crit)} 通过，{d.get('high', 0)} 处必须改",
              f"Audit: {met}/{len(crit)} criteria met, {d.get('high', 0)} must-fix")
        return s + (L(" → 退回参谋", " -> sent back") if d.get("sends_back") else "")
    if t == "revise.started":
        return L(f"{who} 按审计意见修订…", f"{who} is revising…")
    if t == "revise.done":
        return None
    if t == "budget.exhausted":
        return L(f"调用预算 {d.get('max_calls')} 次已用完", f"Call budget of {d.get('max_calls')} used up")
    if t == "mission.finished":
        z, e = STATUS.get(str(d.get("status")), (d.get("status"), d.get("status")))
        return L(f"收队：{z}，{d.get('calls')} 次调用，{d.get('tool_runs')} 次工具，{d.get('seconds')} 秒",
                 f"Mission over: {e}, {d.get('calls')} calls, {d.get('tool_runs')} tool runs, {d.get('seconds')} s")
    return None
