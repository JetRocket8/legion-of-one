import asyncio
import unittest

from legion import tools
from legion.config import ConfigError, load_config, load_env
from legion.crew import family
from legion.config import Member
from legion.guard import Err, check_quality, classify, parse_json
from legion.upstream import STATUS_NETWORK, Result

from fakes import config_dict, make_config


class GuardTest(unittest.TestCase):
    def test_same_429_different_codes(self):
        fast = classify(Result(False, 429, error_body='{"error":{"code":"1302","message":"账户已达到速率限制"}}'))
        broke = classify(Result(False, 429, error_body='{"error":{"code":"1113","message":"余额不足或无可用资源包"}}'))
        self.assertEqual(fast.err, Err.BACKOFF)
        self.assertEqual(broke.err, Err.QUOTA)

    def test_permanent_problem_disguised_as_429(self):
        v = classify(Result(False, 429, error_body="free models are not available to this account"))
        self.assertEqual(v.err, Err.PERMANENT)

    def test_concurrency_disguised_as_quota(self):
        v = classify(Result(False, 429, error_body="You have reached the limit of the free model quota"))
        self.assertEqual(v.err, Err.RETRY_SOON)
        self.assertLessEqual(v.cooldown_s, 15)

    def test_request_too_large_is_no_fit_without_cooldown(self):
        v = classify(Result(False, 413, error_body="Request too large"))
        self.assertEqual(v.err, Err.NO_FIT)
        self.assertEqual(v.scope, "request")
        v = classify(Result(False, 404, error_body="No endpoints found that support tool use"))
        self.assertEqual(v.err, Err.NO_FIT)

    def test_local_network_is_not_the_models_fault(self):
        v = classify(Result(False, STATUS_NETWORK, error_body="ConnectError: [Errno 8] nodename nor servname"))
        self.assertEqual(v.err, Err.LOCAL_NET)
        self.assertEqual(v.cooldown_s, 0)

    def test_gemini_retry_hint(self):
        v = classify(Result(False, 429, error_body='{"error":{"message":"Please retry in 12.5s."}}'))
        self.assertEqual(v.err, Err.RETRY_SOON)
        self.assertEqual(v.cooldown_s, 14)

    def test_quality_gate(self):
        burned = Result(True, 200, "", reasoning="...", usage={"completion_tokens": 1000})
        self.assertTrue(check_quality(burned, 1000).retry_bigger)
        self.assertFalse(check_quality(Result(True, 200, "Unknown."), 1000).ok)
        self.assertTrue(check_quality(Result(True, 200, "fine"), 1000).ok)

    def test_parse_json_tolerates_fences_and_prose(self):
        self.assertEqual(parse_json('```json\n{"a": 1}\n```'), {"a": 1})
        self.assertEqual(parse_json('Here you go: {"a": 2} hope it helps'), {"a": 2})
        self.assertIsNone(parse_json("[1, 2]"))


class ConfigTest(unittest.TestCase):
    def test_member_split_keeps_free_suffix(self):
        cfg = make_config()
        m = cfg.roles["scout"].members[0]
        self.assertEqual((m.provider, m.model), ("p2", "org/gemini-scout:free"))

    def test_missing_key_means_unavailable(self):
        cfg = make_config(env={"K1": "x"})
        self.assertTrue(cfg.providers["p1"].available)
        self.assertFalse(cfg.providers["p2"].available)

    def test_unknown_provider_is_an_error(self):
        d = config_dict(strategist={"members": ["nope:model"]})
        with self.assertRaises(ConfigError):
            load_config(data=d, env={})

    def test_reserved_role_names(self):
        d = config_dict()
        d["roles"]["auditor"] = {"members": []}
        with self.assertRaises(ConfigError):
            load_config(data=d, env={})

    def test_example_config_loads(self):
        from pathlib import Path
        cfg = load_config(Path(__file__).parent.parent / "legion.example.yaml", env={})
        self.assertIn("scout", cfg.roles)
        self.assertEqual(cfg.providers["modelscope"].max_concurrency, 1)

    def test_role_templates_load(self):
        import yaml
        from pathlib import Path
        root = Path(__file__).parent.parent
        base = yaml.safe_load((root / "legion.example.yaml").read_text())
        for tpl in (root / "examples" / "roles").glob("*.yaml"):
            data = dict(base, roles=yaml.safe_load(tpl.read_text())["roles"])
            cfg = load_config(data=data, env={})
            self.assertTrue(cfg.roles, tpl.name)

    def test_plugin_registers_tool(self):
        from pathlib import Path
        root = Path(__file__).parent.parent
        tools.load_plugins(["examples/tools/fx_rate.py"], root)
        self.assertIn("fx_rate", tools.REGISTRY)
        self.assertTrue(tools.REGISTRY["fx_rate"].verified)

    def test_daily_requests_and_member_stats(self):
        d = config_dict()
        d["providers"]["p1"]["daily_requests"] = 15
        d["strategist"]["members"] = [{"model": "p1:org/deepseek-chat", "stats": {"reasoning": 80, "speed": 70}}]
        cfg = load_config(data=d, env={"K1": "x", "K2": "y"})
        self.assertEqual(cfg.providers["p1"].daily_requests, 15)
        self.assertIsNone(cfg.providers["p2"].daily_requests)
        self.assertEqual(cfg.strategist.members[0].stats, {"reasoning": 80, "speed": 70})
        d["roles"]["scout"]["members"] = [{"model": "p2:org/gemini-scout:free", "stats": {"research": 140}}]
        with self.assertRaises(ConfigError):
            load_config(data=d, env={})

    def test_env_parser(self):
        import tempfile, os
        with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False) as f:
            f.write("A=1   # comment\nB='two words'\n# skip\nexport C=3\nD=\nE=     # https://example.com/keys\n")
        env = load_env(f.name)
        os.unlink(f.name)
        self.assertEqual(env, {"A": "1", "B": "two words", "C": "3", "D": "", "E": ""})


class FamilyTest(unittest.TestCase):
    def test_families(self):
        self.assertEqual(family(Member("openrouter", "openai/gpt-oss-120b:free")), "GPT-OSS")
        self.assertEqual(family(Member("modelscope", "Qwen/Qwen3.8-27B")), "Qwen")
        self.assertEqual(family(Member("x", "unknown-model")), "x")
        self.assertEqual(family(Member("x", "unknown-model", family_override="Mine")), "Mine")


class ToolsTest(unittest.TestCase):
    def test_calculator_is_safe_and_exact(self):
        out = asyncio.run(tools.run("calculator", {"expression": "(1.0125**24 - 1) * 100"}))
        self.assertTrue(out.startswith("(1.0125**24 - 1) * 100 = 34.7"))
        self.assertIn("[error]", asyncio.run(tools.run("calculator", {"expression": "__import__('os')"})))

    def test_fetch_page_refuses_local_addresses(self):
        out = asyncio.run(tools.run("fetch_page", {"url": "http://127.0.0.1:8788/v1/roster"}))
        self.assertIn("[refused]", out)

    def test_unknown_tool(self):
        self.assertIn("no tool named", asyncio.run(tools.run("rm_rf", {})))

    def test_search_relevance_ignores_url_noise(self):
        junk = [{"title": "Reykjavik quiz", "snippet": "capital of Iceland", "url": "https://quiz.com/a"},
                {"title": "European capitals", "snippet": "trivia", "url": "https://trivia.com/b"}]
        good = [{"title": "Rate limits - GroqDocs", "snippet": "rate limits per model",
                 "url": "https://console.groq.com/docs/rate-limits"}]
        q = "site:console.groq.com/docs rate-limits"
        self.assertFalse(tools._relevant(q, junk))
        self.assertTrue(tools._relevant(q, good))


if __name__ == "__main__":
    unittest.main()
