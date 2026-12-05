"""A run that names no language uses TRANSCRIPTION_LANGUAGE, and `auto` (detect) when that is unset
(cr-dt-011-p-language-default). The setting takes auto, he or en, as its env-setup-item lists them; any other
value is refused without being repeated. Standard library only: the run itself is replaced, so a bare python3
runs it (cr-dt-011-p-language-default.test.ts)."""
import contextlib
import io
import pathlib
import sys
import unittest
from unittest import mock

SKILL = pathlib.Path(__file__).resolve().parents[2] / "skills" / "transcribing-recordings"
sys.path.insert(0, str(SKILL))
import locations  # noqa: E402
import transcribe_meeting as tm  # noqa: E402


class Setting(unittest.TestCase):
    def test_unset_is_auto_which_detects(self):
        self.assertIsNone(locations.run_language(None, {}))
        self.assertIsNone(locations.run_language(None, {"TRANSCRIPTION_LANGUAGE": ""}))
        self.assertIsNone(locations.run_language(None, {"TRANSCRIPTION_LANGUAGE": "auto"}))

    def test_the_setting_is_the_default(self):
        self.assertEqual(locations.run_language(None, {"TRANSCRIPTION_LANGUAGE": "he"}), "he")
        self.assertEqual(locations.run_language(None, {"TRANSCRIPTION_LANGUAGE": "en"}), "en")

    def test_a_run_that_names_its_language_overrides_the_setting(self):
        self.assertEqual(locations.run_language("en", {"TRANSCRIPTION_LANGUAGE": "he"}), "en")
        self.assertIsNone(locations.run_language("auto", {"TRANSCRIPTION_LANGUAGE": "he"}))

    def test_a_value_outside_the_list_is_refused_without_repeating_it(self):
        for bad in ("xq-synthetic", "He", "EN"):
            with self.assertRaises(SystemExit) as cm:
                locations.run_language(None, {"TRANSCRIPTION_LANGUAGE": bad})
            self.assertIn("TRANSCRIPTION_LANGUAGE is not one of auto, he, en", str(cm.exception))
            self.assertNotIn(bad, str(cm.exception))

    def test_the_list_is_the_items(self):
        item = (SKILL.parents[1] / "env-setup-items" / "transcription-language.env-setup-item.yaml").read_text()
        self.assertIn("values: [auto, he, en]", item)
        self.assertIn("default: auto", item)
        self.assertEqual(locations.LANGUAGES, ("auto", "he", "en"))


class Entry(unittest.TestCase):
    """The command line hands run() the resolved language."""

    def told(self, args, env):
        seen = {}
        with mock.patch.object(tm, "run", lambda *a, **k: seen.update(k)):
            tm.main(["run", "rec.md", "audio.m4a", *args], env)
        return seen["language"]

    def test_no_language_and_no_setting_detects(self):
        self.assertIsNone(self.told([], {}))

    def test_no_language_uses_the_setting(self):
        self.assertEqual(self.told([], {"TRANSCRIPTION_LANGUAGE": "he"}), "he")

    def test_a_named_language_wins(self):
        self.assertEqual(self.told(["--language", "en"], {"TRANSCRIPTION_LANGUAGE": "he"}), "en")

    def test_a_bad_setting_stops_the_run_before_it_starts(self):
        ran = []
        with mock.patch.object(tm, "run", lambda *a, **k: ran.append(k)), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                tm.main(["run", "rec.md", "audio.m4a"], {"TRANSCRIPTION_LANGUAGE": "xq-synthetic"})
        self.assertEqual(ran, [])


if __name__ == "__main__":
    unittest.main()
