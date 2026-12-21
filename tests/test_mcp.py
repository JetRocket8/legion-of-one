import asyncio
import json
import subprocess
import sys
import unittest
from pathlib import Path

import httpx

from legion.mcp import PROTOCOL_VERSIONS, TOOLS, LegionMCP
from legion.runtime import Runtime
from legion.server import create_app

from fakes import PLAN, FakeProvider, config_dict, install_fake_tools, make_config, msg

ROOT = Path(__file__).resolve().parents[1]


def rpc(method, params=None, mid=1):
    m = {"jsonrpc": "2.0", "id": mid, "method": method}
    if params is not None:
        m["params"] = params
    return m


class McpTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.restore = install_fake_tools()
        self.fake = FakeProvider()
        self.rt = Runtime(make_config(config_dict(questions={"enabled": True, "max": 2, "timeout_s": 5})),
                          transport=httpx.MockTransport(self.fake))
        self.http = httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(self.rt)), base_url="http://127.0.0.1:8788")
        self.mcp = LegionMCP(self.http, "http://127.0.0.1:8788", poll=0.02)

    async def asyncTearDown(self):
        await self.http.aclose()
        await self.rt.aclose()
        self.restore()

    async def call(self, name, args):
        r = await self.mcp.handle(rpc("tools/call", {"name": name, "arguments": args}))
        return r["result"]

    async def test_initialize_negotiates_the_protocol(self):
        r = await self.mcp.handle(rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                                     "clientInfo": {"name": "t", "version": "1"}}))
        self.assertEqual(r["result"]["protocolVersion"], "2025-03-26")
        self.assertIn("tools", r["result"]["capabilities"])
        self.assertEqual(r["result"]["serverInfo"]["name"], "legion-of-one")
        r = await self.mcp.handle(rpc("initialize", {"protocolVersion": "1999-01-01"}))
        self.assertEqual(r["result"]["protocolVersion"], PROTOCOL_VERSIONS[0])

    async def test_tools_are_listed_with_schemas(self):
        r = await self.mcp.handle(rpc("tools/list"))
        names = [t["name"] for t in r["result"]["tools"]]
        self.assertEqual(names, ["run_mission", "get_status", "answer_question", "list_missions"])
        for t in r["result"]["tools"]:
            self.assertEqual(t["inputSchema"]["type"], "object")
            self.assertTrue(t["description"])

    async def test_protocol_errors(self):
        self.assertIsNone(await self.mcp.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.assertEqual((await self.mcp.handle(rpc("nope")))["error"]["code"], -32601)
        self.assertEqual((await self.mcp.handle(rpc("tools/call", {"name": "nope"})))["error"]["code"], -32602)
        bad = await self.mcp.handle(rpc("tools/call", {"name": "run_mission", "arguments": {}}))
        self.assertEqual(bad["error"]["code"], -32602)
        bad = await self.mcp.handle(rpc("tools/call", {"name": "run_mission", "arguments": {"task": 3}}))
        self.assertEqual(bad["error"]["code"], -32602)
        self.assertEqual((await self.mcp.handle(rpc("ping")))["result"], {})

    async def test_run_then_follow_to_the_result(self):
        r = await self.call("run_mission", {"task": "Compare A and B"})
        self.assertFalse(r["isError"])
        mid = r["structuredContent"]["mission_id"]
        self.assertEqual(r["structuredContent"]["watch_url"], f"http://127.0.0.1:8788/?mission={mid}")
        self.assertIn("Watch it live", r["content"][0]["text"])
        s = await self.call("get_status", {"mission_id": mid, "wait_seconds": 30})
        self.assertEqual(s["structuredContent"]["status"], "accomplished")
        self.assertIn("FINAL DRAFT", s["content"][0]["text"])
        self.assertTrue(all(c["met"] for c in s["structuredContent"]["criteria"]))

    async def test_run_with_wait_returns_the_deliverable(self):
        r = await self.call("run_mission", {"task": "Compare A and B", "acceptance": ["Has a table"], "wait_seconds": 30})
        self.assertEqual(r["structuredContent"]["status"], "accomplished")
        self.assertIn("FINAL DRAFT", r["content"][0]["text"])

    async def test_running_status_shows_progress(self):
        mid = (await self.call("run_mission", {"task": "Compare A and B"}))["structuredContent"]["mission_id"]
        s = await self.call("get_status", {"mission_id": mid})
        self.assertIn(s["structuredContent"]["status"], ("running", "accomplished"))
        if s["structuredContent"]["status"] == "running":
            self.assertIn("watch_url", s["structuredContent"])

    async def test_the_caller_can_answer_the_squads_question(self):
        plan = dict(PLAN, questions=[{"id": "q1", "text": "Which market?", "options": ["China", "Japan"], "default": "Japan"}])
        self.fake.script["plan"] = lambda b, n: msg(json.dumps(plan))
        mid = (await self.call("run_mission", {"task": "Compare A and B", "ask": True}))["structuredContent"]["mission_id"]
        s = await self.call("get_status", {"mission_id": mid, "wait_seconds": 10})
        q = s["structuredContent"]["question"]
        self.assertEqual(q["id"], "q1")
        self.assertIn("Which market?", s["content"][0]["text"])
        a = await self.call("answer_question", {"mission_id": mid, "question_id": "q1", "answer": "China"})
        self.assertFalse(a["isError"])
        again = await self.call("answer_question", {"mission_id": mid, "question_id": "q1", "answer": "China"})
        self.assertTrue(again["isError"])
        done = await self.call("get_status", {"mission_id": mid, "wait_seconds": 30})
        self.assertEqual(done["structuredContent"]["status"], "accomplished")

    async def test_unknown_mission_is_a_tool_error(self):
        r = await self.call("get_status", {"mission_id": "m_20260101-000000_abcdef"})
        self.assertTrue(r["isError"])
        self.assertIn("No such mission", r["content"][0]["text"])

    async def test_list_missions(self):
        mid = (await self.call("run_mission", {"task": "Compare A and B", "wait_seconds": 30}))["structuredContent"]["mission_id"]
        r = await self.call("list_missions", {})
        ids = [m["id"] for m in r["structuredContent"]["recorded"] + r["structuredContent"]["running"]]
        self.assertIn(mid, ids)

    async def test_old_protocol_gets_no_structured_content(self):
        await self.mcp.handle(rpc("initialize", {"protocolVersion": "2024-11-05"}))
        r = await self.call("list_missions", {})
        self.assertNotIn("structuredContent", r)


class McpStdioTest(unittest.TestCase):
    def test_stdio_framing_without_a_server(self):
        """The process speaks newline-delimited JSON-RPC on stdout and nothing else."""
        msgs = [rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}, 1),
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                rpc("tools/list", None, 2),
                rpc("tools/call", {"name": "list_missions", "arguments": {}}, 3)]
        p = subprocess.run([sys.executable, "-m", "legion.cli", "mcp", "--url", "http://127.0.0.1:9"],
                           input="\n".join(json.dumps(m) for m in msgs) + "\nnot json\n",
                           capture_output=True, text=True, timeout=60, cwd=ROOT)
        out = [json.loads(ln) for ln in p.stdout.splitlines()]
        by_id = {o.get("id"): o for o in out}
        self.assertEqual(by_id[1]["result"]["serverInfo"]["name"], "legion-of-one")
        self.assertEqual(len(by_id[2]["result"]["tools"]), len(TOOLS))
        self.assertTrue(by_id[3]["result"]["isError"])            # nothing listens on port 9
        self.assertEqual(by_id[None]["error"]["code"], -32700)
        self.assertEqual(len(out), 4)


if __name__ == "__main__":
    unittest.main()
