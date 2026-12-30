import json
import tempfile
import time
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from legion.runtime import Runtime
from legion.server import _ends, create_app, split_conversation

from fakes import FakeProvider, install_fake_tools, make_config


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.restore = install_fake_tools()
        self.fake = FakeProvider()
        self.rt = Runtime(make_config(), transport=httpx.MockTransport(self.fake))
        self.client = TestClient(create_app(self.rt), base_url="http://127.0.0.1")
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.restore()

    def test_chat_completions_non_stream(self):
        r = self.client.post("/v1/chat/completions",
                             json={"model": "legion", "messages": [{"role": "user", "content": "Compare A and B"}]})
        self.assertEqual(r.status_code, 200)
        content = r.json()["choices"][0]["message"]["content"]
        self.assertIn("Accomplished", content)
        self.assertIn("FINAL DRAFT", content)

    def test_chat_completions_stream_has_progress_then_answer(self):
        with self.client.stream("POST", "/v1/chat/completions",
                                json={"model": "legion", "stream": True,
                                      "messages": [{"role": "user", "content": "Compare A and B"}]}) as r:
            lines = [ln for ln in r.iter_lines() if ln.startswith("data: ")]
        self.assertEqual(lines[-1], "data: [DONE]")
        deltas = [json.loads(ln[6:])["choices"][0]["delta"] for ln in lines[:-1]]
        progress = "".join(d.get("reasoning_content", "") for d in deltas)
        answer = "".join(d.get("content", "") for d in deltas)
        self.assertIn("▸ ", progress)
        self.assertIn("Battle plan", progress)
        self.assertIn("FINAL DRAFT", answer)
        # progress comes before the answer
        first_answer = next(i for i, d in enumerate(deltas) if d.get("content"))
        self.assertTrue(any("reasoning_content" in d for d in deltas[:first_answer]))

    def test_unknown_model_rejected(self):
        r = self.client.post("/v1/chat/completions", json={"model": "gpt-4", "messages": [{"role": "user", "content": "x"}]})
        self.assertEqual(r.status_code, 400)

    def test_mission_api_and_sse_replay(self):
        r = self.client.post("/v1/missions", json={"task": "Compare A and B", "interactive": False})
        mid = r.json()["id"]
        for _ in range(100):
            if self.client.get(f"/v1/missions/{mid}").json()["status"] != "running":
                break
            time.sleep(0.05)
        info = self.client.get(f"/v1/missions/{mid}").json()
        self.assertEqual(info["status"], "accomplished")
        with self.client.stream("GET", f"/v1/missions/{mid}/events") as s:
            body = "".join(s.iter_text())
        self.assertIn("event: mission.started", body)
        self.assertTrue(body.rstrip().endswith("event: end\ndata: {}"))
        # resume after event 3 via Last-Event-ID
        with self.client.stream("GET", f"/v1/missions/{mid}/events", headers={"Last-Event-ID": "3"}) as s:
            resumed = "".join(s.iter_text())
        self.assertNotIn("id: 3\n", resumed)
        self.assertIn("id: 4\n", resumed)

    def test_answer_unknown_question_conflicts(self):
        mid = self.client.post("/v1/missions", json={"task": "x", "interactive": False}).json()["id"]
        r = self.client.post(f"/v1/missions/{mid}/answer", json={"question_id": "nope", "answer": "a"})
        self.assertEqual(r.status_code, 409)

    def _finished_mission(self):
        mid = self.client.post("/v1/missions", json={"task": "Compare A and B", "interactive": False}).json()["id"]
        for _ in range(100):
            if self.client.get(f"/v1/missions/{mid}").json()["status"] != "running":
                break
            time.sleep(0.05)
        return mid

    def test_logs_list_and_download(self):
        mid = self._finished_mission()
        logs = self.client.get("/v1/logs").json()["logs"]
        entry = next(l for l in logs if l["id"] == mid)
        self.assertEqual(entry["status"], "accomplished")
        self.assertEqual(entry["task"], "Compare A and B")
        self.assertEqual(entry["source"], "legion")
        body = self.client.get(f"/v1/logs/{mid}").text
        events = [json.loads(l) for l in body.splitlines() if l.strip()]
        self.assertEqual(events[-1]["type"], "mission.finished")
        self.assertIn("FINAL DRAFT", events[-1]["data"]["text"])    # replay can show the result
        self.assertEqual(entry["started"], events[0]["ts"])
        live = next(m for m in self.client.get("/v1/missions").json()["missions"] if m["id"] == mid)
        self.assertEqual(live["started"], events[0]["ts"])

    def test_the_ends_of_a_long_log_are_found_without_reading_it_all(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "m.jsonl"
            for tail in ("x" * 10, "é" * 200_000):
                p.write_text('{"a": 1}\n' + '{"b": 2}\n' * 30_000 + tail + "\n\n", encoding="utf-8")
                self.assertEqual(_ends(p), ('{"a": 1}', tail))
            p.write_text('{"a": 1}\n', encoding="utf-8")
            self.assertEqual(_ends(p), ('{"a": 1}', '{"a": 1}'))
            p.write_text("", encoding="utf-8")
            self.assertEqual(_ends(p), ("", ""))

    def test_log_ids_cannot_escape_the_log_dir(self):
        for bad in ("..%2F..%2Fetc%2Fpasswd", "m_x", "m_20261123-111646_405700.jsonl", "..", "legion.yaml"):
            r = self.client.get(f"/v1/logs/{bad}")
            self.assertIn(r.status_code, (400, 404), bad)

    def test_web_view_is_served(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("Legion of One", r.text)
        self.assertEqual(self.client.get("/app.js").status_code, 200)
        self.assertEqual(self.client.get("/demo/zh.jsonl").status_code, 200)
        self.assertEqual(self.client.get("/health").json()["auth"], False)

    def test_roster(self):
        roster = self.client.get("/v1/roster").json()["roster"]
        self.assertEqual([r["role"] for r in roster][:2], ["strategist", "auditor"])

    def test_split_conversation_drops_system_and_battle_log(self):
        task, ctx = split_conversation([
            {"role": "system", "content": "huge agent prompt"},
            {"role": "user", "content": "first"},
            {"role": "assistant", "content": "answer\n<details>battle log</details>"},
            {"role": "user", "content": "second"}])
        self.assertEqual(task, "second")
        self.assertNotIn("huge", ctx)
        self.assertNotIn("battle log", ctx)
        self.assertIn("answer", ctx)


class AuthTest(unittest.TestCase):
    def test_token_required_when_set(self):
        import os
        os.environ["LEGION_TOKEN"] = "secret"
        try:
            rt = Runtime(make_config(), transport=httpx.MockTransport(FakeProvider()))
            with TestClient(create_app(rt), base_url="http://127.0.0.1") as c:
                self.assertEqual(c.get("/v1/roster").status_code, 401)
                self.assertEqual(c.get("/v1/roster", headers={"Authorization": "Bearer secret"}).status_code, 200)
                self.assertEqual(c.get("/health").status_code, 200)
        finally:
            del os.environ["LEGION_TOKEN"]


if __name__ == "__main__":
    unittest.main()
