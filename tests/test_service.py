import json
import tempfile
import unittest
from pathlib import Path

from legion import service


def profile(root: Path, deps=None, bundles=None) -> Path:
    p = root / "desktop"
    p.mkdir()
    pkg = {"name": "x", "dependencies": deps or {"dsh-better-sidebar": "0.28.2"},
           "dsh": {"profile": {"bundles": bundles or ["dshmarket", "dsh-better-sidebar"]}}}
    (p / "package.json").write_text(json.dumps(pkg, indent=2))
    return p


class HarnessPluginTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.plugin = self.root / "plugin"
        self.plugin.mkdir()
        (self.plugin / "package.json").write_text('{"name": "dsh-legion"}')

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_dropped_plugin_is_put_back_with_a_backup(self):
        p = profile(self.root)
        self.assertFalse(service.dsh_wants(p))
        done = service.dsh_fix(p, self.plugin)
        self.assertEqual(done, ["dependency", "bundle", "link"])
        pkg = json.loads((p / "package.json").read_text())
        self.assertEqual(pkg["dependencies"]["dsh-legion"], f"link:{self.plugin}")
        self.assertEqual(pkg["dsh"]["profile"]["bundles"], ["dshmarket", "dsh-legion", "dsh-better-sidebar"])
        self.assertTrue((p / "node_modules" / "dsh-legion" / "package.json").is_file())
        self.assertEqual(len(list(p.glob("package.json.bak-legion-*"))), 1)
        self.assertEqual(service.dsh_fix(p, self.plugin), [])     # nothing left to do, nothing touched
        self.assertEqual(len(list(p.glob("package.json.bak-legion-*"))), 1)

    def test_only_the_missing_piece_is_added(self):
        p = profile(self.root, bundles=["dsh-legion", "dsh-better-sidebar"])
        self.assertTrue(service.dsh_wants(p))
        self.assertEqual(service.dsh_fix(p, self.plugin), ["dependency", "link"])

    def test_a_downloaded_plugin_is_put_back_from_github(self):
        p = profile(self.root)
        copy = p / "node_modules" / ".pnpm" / "dsh-legion@https+++codeload" / "node_modules" / "dsh-legion"
        copy.mkdir(parents=True)
        (copy / "package.json").write_text('{"name": "dsh-legion", "version": "0.1.0"}')
        (p / "node_modules" / "dsh-legion").symlink_to(copy)
        for plugin in (self.plugin, self.root / "no-checkout"):
            (p / "package.json").write_text(json.dumps({"dependencies": {}, "dsh": {"profile": {"bundles": []}}}))
            self.assertEqual(service.dsh_fix(p, plugin), ["dependency", "bundle"])
            self.assertEqual(json.loads((p / "package.json").read_text())["dependencies"], {"dsh-legion": service.PLUGIN_SOURCE})

    def test_the_plugin_source_is_this_repository(self):
        pkg = json.loads((service.PLUGIN_DIR / "package.json").read_text(encoding="utf-8"))
        repo = pkg["repository"]
        owner_repo = repo["url"].removeprefix("git+https://github.com/").removesuffix(".git")
        self.assertEqual(service.PLUGIN_SOURCE, f"github:{owner_repo}#path:/{repo['directory']}")
        self.assertEqual(pkg["name"], service.PLUGIN)

    def test_without_a_checkout_a_removed_plugin_stays_removed(self):
        p = profile(self.root)
        before = (p / "package.json").read_text()
        self.assertEqual(service.dsh_fix(p, self.root / "no-checkout"), [])
        self.assertEqual((p / "package.json").read_text(), before)

    def test_the_service_runs_this_python_and_this_config(self):
        cfg = self.root / "legion.yaml"
        d = service.launchd_plist(cfg, 8788)
        self.assertEqual(d["ProgramArguments"][1:], ["-m", "legion.cli", "-c", str(cfg), "serve", "--port", "8788"])
        self.assertTrue(d["KeepAlive"] and d["RunAtLoad"])
        g = service.guard_plist([self.root / "desktop"], cfg)
        self.assertEqual(g["WatchPaths"], [str(self.root / "desktop" / "package.json")])
        self.assertIn("--fix", g["ProgramArguments"])
        self.assertIn("ExecStart=", service.systemd_unit(cfg, None))


if __name__ == "__main__":
    unittest.main()
