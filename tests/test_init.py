import io
import os
import socket
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from legion.cli import _busy, main

ROOT = Path(__file__).resolve().parent.parent


class InitTest(unittest.TestCase):
    def test_init_writes_starters_and_keeps_existing_files(self):
        with tempfile.TemporaryDirectory() as d:
            with redirect_stdout(io.StringIO()):
                self.assertEqual(main(["init", d]), 0)
            self.assertTrue((Path(d) / "legion.yaml").is_file())
            env = Path(d) / ".env"
            self.assertEqual(env.stat().st_mode & 0o777, 0o600)
            env.write_text("GROQ_API_KEY=mine\n")
            with redirect_stdout(io.StringIO()) as out:
                main(["init", d])
            self.assertIn("kept", out.getvalue())
            self.assertEqual(env.read_text(), "GROQ_API_KEY=mine\n")

    def test_check_names_a_key_nobody_uses_and_the_keys_that_do(self):
        clean = {k: v for k, v in os.environ.items() if not k.endswith(("_API_KEY", "_API_TOKEN"))}
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, clean, clear=True):
            with redirect_stdout(io.StringIO()):
                main(["init", d])
            (Path(d) / ".env").write_text("GROQ_API_KEY=mine\n")
            with redirect_stdout(io.StringIO()) as out:
                self.assertEqual(main(["-c", str(Path(d) / "legion.yaml"), "check"]), 1)
        self.assertIn("GROQ_API_KEY is set, but legion.yaml does not use groq", out.getvalue())
        self.assertIn("OPENROUTER_API_KEY or MODELSCOPE_API_TOKEN alone is enough", out.getvalue())
        self.assertNotIn("mine", out.getvalue())

    def test_serve_says_so_when_the_port_is_taken(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0)); s.listen()
            port = s.getsockname()[1]
            self.assertIn(f"Port {port} is used by another program", _busy("127.0.0.1", port))
        self.assertIsNone(_busy("127.0.0.1", port))

    def test_packaged_starters_match_the_repo_examples(self):
        tpl = ROOT / "legion" / "templates"
        self.assertEqual((tpl / "config.yaml").read_text(), (ROOT / "legion.example.yaml").read_text())
        self.assertEqual((tpl / "env").read_text(), (ROOT / ".env.example").read_text())


if __name__ == "__main__":
    unittest.main()
