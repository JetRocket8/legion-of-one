import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from legion.cli import main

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

    def test_packaged_starters_match_the_repo_examples(self):
        tpl = ROOT / "legion" / "templates"
        self.assertEqual((tpl / "legion.yaml").read_text(), (ROOT / "legion.example.yaml").read_text())
        self.assertEqual((tpl / "env").read_text(), (ROOT / ".env.example").read_text())


if __name__ == "__main__":
    unittest.main()
