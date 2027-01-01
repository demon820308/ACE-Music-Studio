#!/usr/bin/env python3
"""Unit tests for Stage 3B Ollama unload, LM Studio preset, and /api/info capability enrichment."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ui"))

import llm_assistant
import server


class TestOllamaUnloadAndLmStudio(unittest.TestCase):
    def test_lmstudio_preset_and_save(self):
        self.assertIn("lmstudio", llm_assistant.PROVIDERS)
        self.assertEqual(llm_assistant.DEFAULT_URLS["lmstudio"], "http://127.0.0.1:1234/v1")
        with tempfile.TemporaryDirectory() as td:
            cfg = llm_assistant.save_profile(
                Path(td),
                {"provider": "lmstudio", "name": "Local LM", "model": "qwen2.5-7b-instruct", "apiKey": ""},
            )
            self.assertEqual(len(cfg["profiles"]), 1)
            prof = cfg["profiles"][0]
            self.assertEqual(prof["provider"], "lmstudio")
            self.assertEqual(prof["baseUrl"], "http://127.0.0.1:1234/v1")
            self.assertFalse(prof["hasApiKey"])

    def test_unload_ollama_request_construction(self):
        captured = {}

        def fake_http_json(url, method="GET", headers=None, body=None, timeout=45):
            captured.update(url=url, method=method, headers=headers, body=body, timeout=timeout)
            return {"done": True}

        with mock.patch.object(llm_assistant, "_http_json", side_effect=fake_http_json):
            res = llm_assistant.unload_ollama_model(
                {"provider": "ollama", "baseUrl": "http://127.0.0.1:11434/v1/", "model": "qwen2.5:7b"},
                timeout=10.0,
            )

        self.assertTrue(res["ok"])
        self.assertFalse(res["skipped"])
        self.assertEqual(captured["url"], "http://127.0.0.1:11434/api/generate")
        self.assertEqual(captured["method"], "POST")
        self.assertEqual(captured["body"], {"model": "qwen2.5:7b", "keep_alive": 0})
        self.assertLessEqual(captured["timeout"], 3.0)

    def test_unload_skips_non_ollama_and_missing_profile(self):
        with mock.patch.object(llm_assistant, "_http_json") as http_mock:
            for prof in (
                None,
                {"provider": "openai", "baseUrl": "https://api.openai.com/v1", "model": "gpt-4o-mini"},
                {"provider": "lmstudio", "baseUrl": "http://127.0.0.1:1234/v1", "model": "qwen"},
            ):
                res = llm_assistant.unload_ollama_model(prof)
                self.assertTrue(res["ok"])
                self.assertTrue(res["skipped"])
            http_mock.assert_not_called()

    def test_unload_failure_degrades_gracefully(self):
        with mock.patch.object(llm_assistant, "_http_json", side_effect=RuntimeError("connection refused")):
            res = llm_assistant.unload_ollama_model(
                {"provider": "ollama", "baseUrl": "http://127.0.0.1:11434/v1", "model": "llama3:8b"},
            )
        self.assertFalse(res["ok"])
        self.assertFalse(res["skipped"])
        self.assertIn("connection refused", res["error"])

    def test_ollama_root_url_case_insensitive(self):
        self.assertEqual(llm_assistant._ollama_root_url("http://localhost:11434/V1/"), "http://localhost:11434")
        self.assertEqual(llm_assistant._ollama_root_url("http://localhost:11434"), "http://localhost:11434")

    def test_server_info_capability_enrichment(self):
        old_info = server._derive_info_capabilities({"model": "flash"}, "0.4.2")
        self.assertEqual(old_info["engine_version"], "0.4.2")
        self.assertFalse(old_info["capabilities"]["cover_speed"])
        self.assertFalse(old_info["capabilities"]["score_instrumental"])
        self.assertFalse(old_info["capabilities"]["voice_style_refs"])

        new_info = server._derive_info_capabilities({"model": "flash"}, "0.4.4")
        self.assertTrue(new_info["capabilities"]["cover_speed"])
        self.assertTrue(new_info["capabilities"]["score_instrumental"])
        self.assertTrue(new_info["capabilities"]["voice_style_refs"])

        yue2_info = server._derive_info_capabilities({"model": "yue2"}, "0.4.4")
        self.assertFalse(yue2_info["capabilities"]["voice_style_refs"])

        explicit = {"model": "flash", "capabilities": {"cover_speed": True, "score_instrumental": False, "voice_style_refs": False}}
        server._derive_info_capabilities(explicit, "0.4.2")
        self.assertTrue(explicit["capabilities"]["cover_speed"])
        self.assertFalse(explicit["capabilities"]["voice_style_refs"])
        self.assertTrue(explicit["capabilities"]["plan_fields"])
        self.assertTrue(explicit["capabilities"]["theory_fields"])
        self.assertEqual(explicit["capabilities"]["duration_max"], 600)

        self.assertTrue(old_info["capabilities"]["plan_fields"])
        self.assertTrue(old_info["capabilities"]["streaming"])
        self.assertTrue(old_info["capabilities"]["reference"])
        self.assertTrue(old_info["capabilities"]["hissyfilter"])
        self.assertTrue(old_info["capabilities"]["retake"])
        self.assertFalse(old_info["capabilities"]["yue2_cot"])

        self.assertFalse(yue2_info["capabilities"]["plan_fields"])
        self.assertFalse(yue2_info["capabilities"]["theory_fields"])
        self.assertFalse(yue2_info["capabilities"]["streaming"])
        self.assertTrue(yue2_info["capabilities"]["reference"])
        self.assertTrue(yue2_info["capabilities"]["yue2_cot"])
        self.assertEqual(yue2_info["capabilities"]["duration_min"], 1)
        self.assertEqual(yue2_info["capabilities"]["duration_max"], 360)

        step15 = server._derive_info_capabilities({"model": "ace-step-1.5", "streaming": True}, "0.4.4")
        self.assertTrue(step15["capabilities"]["streaming"])
        self.assertTrue(step15["capabilities"]["theory_fields"])
        self.assertFalse(step15["capabilities"]["plan_fields"])

        step10 = server._derive_info_capabilities({"model": "ace-step-1.0"}, "0.4.4")
        self.assertFalse(step10["capabilities"]["reference"])
        self.assertFalse(step10["capabilities"]["theory_fields"])
        self.assertEqual(step10["capabilities"]["duration_max"], 240)

        acpp = server._derive_info_capabilities({"model": "audiocpp", "streaming": False}, "0.4.4")
        self.assertFalse(acpp["capabilities"]["reference"])
        self.assertFalse(acpp["capabilities"]["streaming"])
        self.assertFalse(acpp["capabilities"]["theory_fields"])


if __name__ == "__main__":
    unittest.main()
