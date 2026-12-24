"""Testes das tarefas de desenvolvimento."""

import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

from scripts.scons_tasks import TASKS, commands_for, execute_task


class SconsTasksTest(unittest.TestCase):
    def test_commands_cover_all_tasks(self):
        for task in TASKS:
            if task not in ("help", "clean"):
                self.assertTrue(commands_for(task), task)

    def test_install_and_update(self):
        self.assertEqual(commands_for("install")[0][:3], ("bun", "install", "--frozen-lockfile"))
        self.assertEqual(commands_for("update"), [("bun", "update")])
        self.assertEqual(commands_for("update", latest=True), [("bun", "update", "--latest")])

    def test_dev_and_start_forward_bot_command(self):
        self.assertEqual(commands_for("dev"), [("bun", "run", "i18n"), ("bun", "src/cli.ts", "panel")])
        self.assertEqual(commands_for("dev", bot_command="serve"), [("bun", "run", "i18n"), ("bun", "src/cli.ts", "serve")])
        self.assertEqual(commands_for("dev", bot_command="chat"), [("bun", "run", "i18n"), ("bun", "src/cli.ts", "chat")])
        self.assertEqual(commands_for("start"), [("node", "dist/cli.js", "serve")])
        with self.assertRaises(ValueError):
            commands_for("dev", bot_command="unknown")

    def test_ci_stops_on_failure(self):
        with patch("scripts.scons_tasks.shutil.which", return_value="/bin/bun"), \
             patch("scripts.scons_tasks.subprocess.run") as run:
            run.return_value.returncode = 7
            self.assertEqual(execute_task("ci", "."), 7)
            self.assertEqual(run.call_count, 1)

    def test_clean_only_removes_generated_directories(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("dist", ".vectora-build", "data"):
                (root / name).mkdir()
                (root / name / "file").write_text("test")
            self.assertEqual(execute_task("clean", root), 0)
            self.assertFalse((root / "dist").exists())
            self.assertFalse((root / ".vectora-build").exists())
            self.assertTrue((root / "data" / "file").exists())


if __name__ == "__main__":
    unittest.main()
