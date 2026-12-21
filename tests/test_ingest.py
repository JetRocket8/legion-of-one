import json
import unittest

import httpx
from fastapi.testclient import TestClient

from legion.runtime import Runtime
from legion.server import create_app

from fakes import FakeProvider, install_fake_tools, make_config

MID = "m_20261207-120000_abc123"
S = {"role": "strategist", "name": "Judge", "model": "Big-1", "provider": "acme", "family": "Big"}
W = {"role": "analyst", "name": "Member", "model": "Small-2", "provider": "zeta", "family": "Small"}


def started(task="比较 A 和 B"):
    return {"type": "mission.started", "actor": None,
            "data": {"task": task, "acceptance_given": False, "interactive": False,
                     "roster": [{"role": "strategist", "name": "Judge", "avatar": "strategist",
                                 "ready": [{"model": "Big-1", "provider": "acme", "family": "Big"}], "total": 1}]}}


def finished(status="accomplished"):
    return {"type": "mission.finished", "actor": None,
            "data": {"status": status, "criteria_met": 0, "criteria_total": 0, "calls": 3, "tool_runs": 1,
                     "seconds": 12.5, "text": "## 结论\n\nB."}}


class IngestTest(unittest.TestCase):
    def setUp(self):
        self.restore = install_fake_tools()
        self.rt = Runtime(make_config(), transport=httpx.MockTransport(FakeProvider()))
        self.client = TestClient(create_app(self.rt), base_url="http://127.0.0.1")
        self.client.__enter__()

    def tearDown(self):
        for m in self.rt.missions.values():
            m.bus.close()
        self.client.__exit__(None, None, None)
        self.restore()

    def post(self, *events, mid=MID, source="fusion"):
        return self.client.post("/v1/ingest", json={"mission": mid, "source": source, "events": list(events)})

    def test_a_mission_run_elsewhere_plays_like_our_own(self):
        r = self.post(started(), {"type": "plan.started", "actor": S, "data": {}})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["watch"], f"/?mission={MID}")
        s = self.client.get(f"/v1/missions/{MID}").json()
        self.assertEqual(s["status"], "running")
        self.assertEqual(s["task"], "比较 A 和 B")

        self.post({"type": "subtask.assigned", "actor": W, "data": {"subtask": 1, "goal": "看 A", "stage": 1}},
                  {"type": "subtask.done", "actor": W, "data": {"subtask": 1, "chars": 40, "seconds": 3.1}},
                  finished())
        s = self.client.get(f"/v1/missions/{MID}").json()
        self.assertEqual(s["status"], "accomplished")
        self.assertEqual(s["result"]["calls"], 3)
        self.assertIn("结论", s["result"]["text"])

        with self.client.stream("GET", f"/v1/missions/{MID}/events") as r:
            body = "".join(r.iter_text())
        types = [json.loads(ln[6:])["type"] for ln in body.splitlines() if ln.startswith("data: {\"v\"")]
        self.assertEqual(types, ["mission.started", "plan.started", "subtask.assigned", "subtask.done",
                                 "mission.finished"])
        self.assertIn("event: end", body)

        log = self.client.get(f"/v1/logs/{MID}")
        self.assertEqual(log.status_code, 200)
        self.assertEqual(len(log.text.strip().splitlines()), 5)
        listed = {m["id"]: m for m in self.client.get("/v1/logs").json()["logs"]}
        self.assertEqual(listed[MID]["status"], "accomplished")

    def test_bad_batches_are_refused(self):
        self.assertEqual(self.post(started(), mid="../etc").status_code, 400)
        self.assertEqual(self.post(started(), source="a/b").status_code, 400)
        self.assertEqual(self.post({"type": "plan.started", "actor": S, "data": {}}).status_code, 400)
        self.assertEqual(self.post({"type": "made.up", "data": {}}).status_code, 400)
        self.assertEqual(self.post(started(), {"type": "plan.started", "actor": {"name": "x"}}).status_code, 400)
        self.assertEqual(self.client.post("/v1/ingest", json={"mission": MID, "events": []}).status_code, 400)

    def test_nothing_after_the_finish(self):
        self.post(started(), finished())
        self.assertEqual(self.post({"type": "plan.started", "actor": S, "data": {}}).status_code, 400)

    def test_external_missions_cannot_be_answered(self):
        self.post(started())
        r = self.client.post(f"/v1/missions/{MID}/answer", json={"question_id": "q1", "answer": "x"})
        self.assertEqual(r.status_code, 409)

    def test_a_silent_mission_is_closed_as_failed(self):
        self.post(started())
        self.rt.missions[MID].touched -= 3600
        self.post(started(), mid="m_20261207-120001_abc124")
        s = self.client.get(f"/v1/missions/{MID}").json()
        self.assertEqual(s["status"], "failed")

    def test_feed_lists_running_missions_for_local_pages_only(self):
        self.post(started())
        with self.client.stream("GET", "/v1/feed?once=1", headers={"Origin": "http://127.0.0.1:63361"}) as r:
            self.assertEqual(r.headers.get("access-control-allow-origin"), "http://127.0.0.1:63361")
            for ln in r.iter_lines():
                if ln.startswith("data: "):
                    self.assertEqual(json.loads(ln[6:]), {"id": MID, "source": "fusion"})
                    break
        with self.client.stream("GET", "/v1/feed?once=1", headers={"Origin": "dsh-app://app"}) as r:
            self.assertEqual(r.headers.get("access-control-allow-origin"), "dsh-app://app")
        with self.client.stream("GET", "/v1/feed?once=1", headers={"Origin": "https://evil.example"}) as r:
            self.assertIsNone(r.headers.get("access-control-allow-origin"))

    def test_other_host_names_are_refused(self):
        r = self.client.get("/v1/missions", headers={"Host": "attacker.example:8788"})
        self.assertEqual(r.status_code, 421)
        self.assertEqual(self.client.get("/v1/missions", headers={"Host": "localhost:8788"}).status_code, 200)
        self.assertEqual(self.client.get("/health", headers={"Host": "[::1]:8788"}).status_code, 200)

    def test_missions_name_their_source(self):
        self.post(started())
        ms = self.client.get("/v1/missions").json()["missions"]
        self.assertEqual([(m["id"], m["source"]) for m in ms], [(MID, "fusion")])

    def test_more_app_origins_can_be_allowed(self):
        import os
        from unittest import mock
        with mock.patch.dict(os.environ, {"LEGION_ORIGINS": "otherapp://app, http://studio.local:3000/"}):
            app = create_app(self.rt)
        with TestClient(app, base_url="http://127.0.0.1") as c:
            self.post(started())
            for origin in ("otherapp://app", "http://studio.local:3000"):
                with c.stream("GET", "/v1/feed?once=1", headers={"Origin": origin}) as r:
                    self.assertEqual(r.headers.get("access-control-allow-origin"), origin)
            with c.stream("GET", "/v1/feed?once=1", headers={"Origin": "otherapp://evil"}) as r:
                self.assertIsNone(r.headers.get("access-control-allow-origin"))


if __name__ == "__main__":
    unittest.main()
