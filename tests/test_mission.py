import asyncio
import datetime as dt
import json
import time
import unittest

import httpx

from legion.crew import Crew
from legion.events import EventBus, load_jsonl
from legion.ledger import Ledger
from legion.mission import ACCOMPLISHED, FAILED, WITH_GAPS, Mission, new_mission_id
from legion.render import line
from legion.upstream import Upstream

from fakes import PLAN, FakeProvider, audit_reply, config_dict, install_fake_tools, make_config, msg


class MissionTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.restore = install_fake_tools()
        self.fake = FakeProvider()

    def tearDown(self):
        self.restore()

    async def run_mission(self, cfg=None, **kw):
        cfg = cfg or make_config()
        up = Upstream(httpx.MockTransport(self.fake))
        m = Mission(cfg, up, Ledger(cfg), kw.pop("task", "Compare A and B"), **kw)
        r = await m.run()
        await up.aclose()
        return m, r

    @staticmethod
    def types(m):
        return [e.type for e in m.bus.history]

    async def test_happy_path_is_accomplished_and_logged(self):
        m, r = await self.run_mission()
        self.assertEqual(r.status, ACCOMPLISHED)
        self.assertIn("FINAL DRAFT", r.text)
        self.assertIn("2/2", r.text)
        t = self.types(m)
        for needed in ("mission.started", "plan.ready", "stage.started", "subtask.assigned",
                       "subtask.tool_call", "subtask.done", "integrate.started", "audit.verdict",
                       "mission.finished"):
            self.assertIn(needed, t)
        self.assertEqual(t[0], "mission.started")
        self.assertEqual(t[-1], "mission.finished")
        # analyst depends on scout -> two stages, in order
        stages = [e.data["subtasks"] for e in m.bus.history if e.type == "stage.started"]
        self.assertEqual(stages, [[1], [2]])
        # replayable log on disk, same events
        logged = load_jsonl(m.bus.log_path)
        self.assertEqual([e["type"] for e in logged], t)
        # auditor came from a different family than the strategist
        audit = next(e for e in m.bus.history if e.type == "audit.started")
        self.assertEqual(audit.actor.family, "Qwen")
        self.assertFalse(audit.data["same_family"])

    async def test_events_never_contain_keys_or_prompts(self):
        m, _ = await self.run_mission()
        blob = "\n".join(e.to_json() for e in m.bus.history)
        self.assertNotIn("You are the", blob)
        self.assertNotIn('"x"', blob.replace(' ', ''))   # the fake API key value

    async def test_scout_without_tools_is_sent_back(self):
        def scout(b, n):
            if n == 1:
                return msg("Recalled from memory, no sources")
            from fakes import has_tool_result, tool_call
            return msg("Checked (https://example.com)") if has_tool_result(b) \
                else msg("", tool_call("web_search", {"query": "x"}))
        self.fake.script["worker:scout"] = scout
        m, r = await self.run_mission()
        retries = [e for e in m.bus.history if e.type == "subtask.retry"]
        self.assertTrue(any(e.data["reason"] == "no_tool_use" for e in retries))
        self.assertTrue(any(e.type == "subtask.tool_call" for e in m.bus.history))
        self.assertEqual(r.status, ACCOMPLISHED)

    async def test_unmet_criterion_is_revised_and_rechecked(self):
        self.fake.script["audit"] = lambda b, n: audit_reply([True, False]) if n == 1 else audit_reply([True, True])
        m, r = await self.run_mission()
        t = self.types(m)
        self.assertIn("revise.started", t)
        rounds = [e.data["round"] for e in m.bus.history if e.type == "audit.verdict"]
        self.assertEqual(rounds, [1, 2])
        self.assertEqual(r.status, ACCOMPLISHED)
        self.assertIn("REVISED DRAFT", r.text)

    async def test_still_unmet_after_revision_is_delivered_with_gaps(self):
        self.fake.script["audit"] = lambda b, n: audit_reply([True, False])
        m, r = await self.run_mission()
        self.assertEqual(r.status, WITH_GAPS)
        self.assertIn("Criteria not met", r.text)
        self.assertIn("Cites sources", r.text)

    async def test_high_issue_left_after_recheck_is_a_gap(self):
        self.fake.script["audit"] = lambda b, n: audit_reply([True, True], high=1)
        m, r = await self.run_mission()
        self.assertEqual(r.status, WITH_GAPS)
        self.assertIn("2/2 acceptance criteria met", r.text)     # issues are not counted as criteria
        self.assertIn("Must-fix problems the auditor still sees", r.text)

    async def test_battle_log_lists_only_pages_actually_read(self):
        m, r = await self.run_mission()
        self.assertNotIn("Pages the scouts read", r.text)      # the fake scout only searched

    async def test_no_auditor_means_unaudited_gaps(self):
        cfg = make_config(config_dict(auditor={"members": []}))
        m, r = await self.run_mission(cfg)
        self.assertEqual(r.status, WITH_GAPS)
        self.assertIn("not audited", r.text)

    async def test_same_family_auditor_is_flagged(self):
        cfg = make_config(config_dict(auditor={"members": ["p1:org/deepseek-other"]}))
        m, r = await self.run_mission(cfg)
        audit = next(e for e in m.bus.history if e.type == "audit.started")
        self.assertTrue(audit.data["same_family"])
        self.assertIn("same family", r.text)

    async def test_all_workers_rate_limited_fails_cleanly(self):
        busy = lambda b, n: (429, {"error": {"message": "temporarily rate-limited upstream"}})
        self.fake.script["worker:scout"] = busy
        self.fake.script["worker:analyst"] = busy
        m, r = await self.run_mission()
        self.assertEqual(r.status, FAILED)
        kinds = {e.data["kind"] for e in m.bus.history if e.type == "call.failed"}
        self.assertIn("retry_soon", kinds)
        self.assertEqual(self.types(m)[-1], "mission.finished")

    async def test_failed_scout_switches_member(self):
        self.fake.script["worker:scout"] = lambda b, n: (
            (429, {"error": {"message": "temporarily rate-limited"}}) if b["model"] == "org/gemini-scout:free"
            else (msg("ok (https://example.com)") if any(x.get("role") == "tool" for x in b["messages"])
                  else msg("", [{"id": "c", "type": "function",
                                 "function": {"name": "web_search", "arguments": "{}"}}])))
        m, r = await self.run_mission()
        retry = next(e for e in m.bus.history if e.type == "subtask.retry")
        self.assertEqual(retry.actor.model, "llama-backup")
        self.assertEqual(r.status, ACCOMPLISHED)

    async def test_question_times_out_and_default_is_stated(self):
        plan = dict(PLAN, questions=[{"id": "q1", "text": "Which market?", "options": ["China", "Japan"],
                                      "default": "Japan"}])
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(plan))
        m, r = await self.run_mission(interactive=True)
        ans = next(e for e in m.bus.history if e.type == "question.answered")
        self.assertTrue(ans.data["auto"])
        self.assertEqual(ans.data["answer"], "Japan")
        self.assertIn("Which market? → Japan", r.text)
        # workers saw the clarification
        worker = next(c for c in self.fake.calls if c[0] == "worker:analyst")
        self.assertIn("assumed by the squad", worker[2]["messages"][1]["content"])

    async def test_question_answered_by_user(self):
        plan = dict(PLAN, questions=[{"id": "q1", "text": "Which market?", "options": ["China", "Japan"],
                                      "default": "Japan"}])
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(plan))
        cfg = make_config(config_dict(questions={"enabled": True, "max": 2, "timeout_s": 5}))
        up = Upstream(httpx.MockTransport(self.fake))
        m = Mission(cfg, up, Ledger(cfg), "Compare A and B", interactive=True)
        q = m.bus.subscribe()
        task = asyncio.create_task(m.run())
        while True:
            ev = await q.get()
            if ev.type == "question.asked":
                self.assertTrue(m.answer("q1", "China"))
                break
        r = await task
        await up.aclose()
        ans = next(e for e in m.bus.history if e.type == "question.answered")
        self.assertFalse(ans.data["auto"])
        self.assertNotIn("Assumptions", r.text)

    TWO = [{"id": "q1", "text": "Which market?", "options": ["China", "Brazil"], "default": "Brazil"},
           {"id": "q2", "text": "How long?", "options": ["Short", "Long"], "default": "Short"}]

    async def test_two_questions_are_asked_one_after_the_other(self):
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(dict(PLAN, questions=self.TWO)))
        cfg = make_config(config_dict(questions={"enabled": True, "max": 2, "timeout_s": 5}))
        up = Upstream(httpx.MockTransport(self.fake))
        m = Mission(cfg, up, Ledger(cfg), "Compare A and B", interactive=True)
        q = m.bus.subscribe()
        started = time.monotonic()
        task = asyncio.create_task(m.run())
        while (ev := await q.get()) is not None:
            if ev.type == "question.asked":
                self.assertEqual((ev.data["number"], ev.data["of"]), (int(ev.data["id"][1]), 2))
                self.assertTrue(m.answer(ev.data["id"], {"q1": "China", "q2": "Long"}[ev.data["id"]]))
        r = await task
        await up.aclose()
        self.assertLess(time.monotonic() - started, 4)          # nobody waits for the countdown
        order = [(e.type, e.data["id"]) for e in m.bus.history if e.type.startswith("question.")]
        self.assertEqual(order, [("question.asked", "q1"), ("question.answered", "q1"),
                                 ("question.asked", "q2"), ("question.answered", "q2")])
        self.assertEqual([e.data["answer"] for e in m.bus.history if e.type == "question.answered"], ["China", "Long"])
        self.assertNotIn("Assumptions", r.text)

    async def test_one_unanswered_question_settles_the_rest(self):
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(dict(PLAN, questions=self.TWO)))
        cfg = make_config(config_dict(questions={"enabled": True, "max": 2, "timeout_s": 0.4}))
        started = time.monotonic()
        m, r = await self.run_mission(cfg, interactive=True)
        self.assertLess(time.monotonic() - started, 0.8)        # one countdown, not two
        self.assertIn("How long? → Short", r.text)
        self.assertIn("you did not answer these", r.text)

    async def test_switched_off_questions_do_not_blame_the_user(self):
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(dict(PLAN, questions=self.TWO)))
        m, r = await self.run_mission(interactive=False)
        self.assertIn("questions were switched off", r.text)
        self.assertNotIn("did not answer", r.text)

    def test_mission_ids_carry_utc(self):
        stamp = dt.datetime.strptime(new_mission_id()[2:17], "%Y%m%d-%H%M%S").replace(tzinfo=dt.timezone.utc)
        self.assertLess(abs((dt.datetime.now(dt.timezone.utc) - stamp).total_seconds()), 5)

    async def test_non_interactive_never_waits(self):
        plan = dict(PLAN, questions=[{"id": "q1", "text": "Which?", "options": ["a", "b"], "default": "b"}])
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(plan))
        cfg = make_config(config_dict(questions={"enabled": True, "timeout_s": 999}))
        m, r = await asyncio.wait_for(self.run_mission(cfg, interactive=False), 10)
        self.assertIn("Which? → b", r.text)

    async def test_budget_exhausted_is_announced(self):
        cfg = make_config(config_dict(budget={"max_calls": 3}))
        m, r = await self.run_mission(cfg)
        self.assertIn("budget.exhausted", self.types(m))
        self.assertLessEqual(r.calls, 3)

    async def test_reasoning_burned_budget_retries_bigger(self):
        def analyst(b, n):
            if n == 1:
                return msg("", usage={"completion_tokens": b["max_tokens"],
                                      "completion_tokens_details": {"reasoning_tokens": b["max_tokens"]}},
                           reasoning="thinking...")
            return msg("Comparison done.")
        self.fake.script["worker:analyst"] = analyst
        m, r = await self.run_mission()
        sizes = [c[2]["max_tokens"] for c in self.fake.calls if c[0] == "worker:analyst"]
        self.assertEqual(len(sizes), 2)
        self.assertGreater(sizes[1], sizes[0])
        self.assertEqual(r.status, ACCOMPLISHED)

    async def test_bad_plan_json_tries_next_strategist(self):
        cfg = make_config(config_dict(strategist={"members": ["p1:org/deepseek-chat", "p2:org/mistral-plan"]}))
        self.fake.script["plan"] = lambda b, n: msg("not json") if b["model"] == "org/deepseek-chat" \
            else msg(json.dumps(PLAN))
        m, r = await self.run_mission(cfg)
        ready = next(e for e in m.bus.history if e.type == "plan.ready")
        self.assertEqual(ready.actor.model, "mistral-plan")

    async def test_unknown_role_and_needs_web_are_normalised(self):
        plan = dict(PLAN, subtasks=[{"id": 1, "role": "wizard", "goal": "look it up", "needs_web": True}])
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(plan))
        m, r = await self.run_mission()
        ready = next(e for e in m.bus.history if e.type == "plan.ready")
        self.assertEqual(ready.data["subtasks"][0]["role"], "scout")

    async def test_chinese_task_gets_chinese_labels(self):
        m, r = await self.run_mission(task="对比 A 和 B")
        self.assertIn("已达成", r.text)
        self.assertIn("作战记录", r.text)


class CallDoneTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.restore = install_fake_tools()
        self.fake = FakeProvider()

    def tearDown(self):
        self.restore()

    def _crew(self, cfg):
        up = Upstream(httpx.MockTransport(self.fake))
        bus = EventBus("m_test", None)
        return Crew(cfg, bus, up, Ledger(cfg)), bus, up

    async def test_call_done_carries_tokens_seconds_and_subtask(self):
        cfg = make_config()
        role = cfg.roles["analyst"]
        member = role.members[0]
        self.fake.script["worker:analyst"] = lambda b, n: msg(
            "Comparison done.", usage={"prompt_tokens": 12, "completion_tokens": 34})
        crew, bus, up = self._crew(cfg)
        try:
            text = await crew.call(role, member, [
                {"role": "system", "content": "You are the Analyst of a small AI squad."},
                {"role": "user", "content": "compare"},
            ], subtask=2)
        finally:
            await up.aclose()
        self.assertEqual(text, "Comparison done.")
        done = [e for e in bus.history if e.type == "call.done"]
        self.assertEqual(len(done), 1)
        self.assertEqual(done[0].actor.model, "llama-analyst")
        self.assertEqual(done[0].data["prompt_tokens"], 12)
        self.assertEqual(done[0].data["completion_tokens"], 34)
        self.assertEqual(done[0].data["subtask"], 2)
        self.assertGreaterEqual(done[0].data["seconds"], 0)
        self.assertNotIn("quota", done[0].data)
        self.assertIsNone(line(done[0].to_dict()))

    async def test_each_tool_round_emits_call_done(self):
        cfg = make_config()
        role = cfg.roles["scout"]
        member = role.members[0]
        crew, bus, up = self._crew(cfg)
        try:
            text = await crew.call(role, member, [
                {"role": "system", "content": "You are the Scout of a small AI squad."},
                {"role": "user", "content": "find facts"},
            ], tools=["web_search"], subtask=1)
        finally:
            await up.aclose()
        self.assertIn("example.com", text or "")
        done = [e for e in bus.history if e.type == "call.done"]
        self.assertGreaterEqual(len(done), 2)
        self.assertTrue(all(e.data["subtask"] == 1 for e in done))
        self.assertTrue(all(e.data["completion_tokens"] == 20 for e in done))
        self.assertTrue(any(e.type == "subtask.tool_call" for e in bus.history))

    async def test_quota_counts_per_provider_and_day(self):
        raw = config_dict()
        raw["providers"]["p1"]["daily_requests"] = 10
        cfg = make_config(raw)
        role = cfg.roles["analyst"]
        member = role.members[0]
        crew, bus, up = self._crew(cfg)
        msgs = [
            {"role": "system", "content": "You are the Analyst of a small AI squad."},
            {"role": "user", "content": "compare"},
        ]
        try:
            await crew.call(role, member, msgs)
            await crew.call(role, member, msgs)
        finally:
            await up.aclose()
        quotas = [e.data["quota"] for e in bus.history if e.type == "call.done"]
        self.assertEqual(quotas, [{"used": 1, "limit": 10}, {"used": 2, "limit": 10}])
        # a provider with no cap still counts, but the event carries no quota key
        led = Ledger(cfg)
        self.assertIsNone(led.record_success("p2", today="2026-12-01"))
        self.assertEqual(led.record_success("p1", today="2026-12-01"), {"used": 1, "limit": 10})
        self.assertEqual(led.record_success("p1", today="2026-12-01")["used"], 2)
        self.assertEqual(led.record_success("p1", today="2026-12-02"), {"used": 1, "limit": 10})

    async def test_failed_call_does_not_emit_call_done(self):
        cfg = make_config()
        role = cfg.roles["analyst"]
        self.fake.script["worker:analyst"] = lambda b, n: (429, {"error": {"message": "temporarily rate-limited upstream"}})
        crew, bus, up = self._crew(cfg)
        try:
            text = await crew.call(role, role.members[0], [
                {"role": "system", "content": "You are the Analyst of a small AI squad."},
                {"role": "user", "content": "compare"},
            ])
        finally:
            await up.aclose()
        self.assertIsNone(text)
        self.assertFalse(any(e.type == "call.done" for e in bus.history))
        self.assertTrue(any(e.type == "call.failed" for e in bus.history))

    async def test_stats_priors_reach_the_roster(self):
        raw = config_dict()
        raw["roles"]["analyst"]["members"] = [{
            "model": "p1:org/llama-analyst",
            "stats": {"speed": 10, "reliability": 20, "research": 30,
                      "reasoning": 40, "writing": 50, "thrift": 60},
        }]
        cfg = make_config(raw)
        up = Upstream(httpx.MockTransport(self.fake))
        try:
            mission = Mission(cfg, up, Ledger(cfg), "Compare A and B", log=False)
            roster = mission.roster()
        finally:
            await up.aclose()
        analyst = next(r for r in roster if r["role"] == "analyst")
        self.assertEqual(analyst["ready"][0]["stats"],
                         {"speed": 10, "reliability": 20, "research": 30,
                          "reasoning": 40, "writing": 50, "thrift": 60})
        scout = next(r for r in roster if r["role"] == "scout")
        self.assertTrue(scout["ready"])
        self.assertNotIn("stats", scout["ready"][0])
        self.assertEqual(mission.bus.history, [])
        mission.bus.emit("mission.started", None, roster=roster)
        sent = next(r for r in mission.bus.history[-1].data["roster"] if r["role"] == "analyst")
        self.assertEqual(sent["ready"][0]["stats"]["thrift"], 60)


if __name__ == "__main__":
    unittest.main()
