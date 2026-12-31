#!/usr/bin/env python3
"""Focused unit tests for ui/evidence_pack.py (stdlib only, no live network)."""

from __future__ import annotations

import hashlib
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ui"))

import evidence_pack as ep  # noqa: E402
import score_converter as sc  # noqa: E402


def _make_fake_tsr(pki_status: int) -> bytes:
    """Build a minimal DER TimeStampResp with PKIStatusInfo.status = pki_status."""
    status_info = ep._der_tlv(0x30, ep._der_int(pki_status))
    return ep._der_tlv(0x30, status_info)


def _create_mock_session(base: Path, *, options_extra: dict | None = None, with_stems: bool = False) -> Path:
    vdir = base / "sess_test_01"
    vdir.mkdir(parents=True, exist_ok=True)
    opts = {
        "caption": "Guofeng ballad, crisp Mandarin female vocal",
        "lyrics": "[Verse]\n青石巷口 细雨叩瓦檐",
        "seed": 123456,
        "steps": 28,
        "sampler": "midpoint",
        "cfg_scale": 1.0,
        "api_key": "sk-should-be-redacted",
        "local_ref": r"C:\Users\alice\Music\secret.wav",
    }
    if options_extra:
        opts.update(options_extra)
    (vdir / "session.json").write_text(
        json.dumps(
            {
                "id": "sess_test_01",
                "order": 1,
                "status": "complete",
                "samples": 48000 * 10,
                "updated": 1767139200.0,
                "elapsed": 42.5,
                "options": opts,
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (vdir / "song.json").write_text(json.dumps({"title": "青石巷口/雨夜"}, ensure_ascii=False), encoding="utf-8")
    (vdir / "lyrics.lrc").write_text("[00:01.00]青石巷口 细雨叩瓦檐\n", encoding="utf-8")
    events = [
        {"event": "status", "status": "running", "t": 1.0},
        {"event": "lm_progress", "step": 1},  # noise, must be filtered out
        {"event": "abc", "text": "X:1\nT:Test\nM:4/4\nL:1/8\nQ:1/4=72\nK:C#m\n% verse\nc2 d2 e4|", "elapsed": 4.0},
        {"event": "abc", "text": "X:1\nT:Test\nM:4/4\nL:1/8\nQ:1/4=72\nK:C#m\n% verse\nc2 d2 e4|f4 g4|", "elapsed": 5.0},
        {"event": "stage_end", "stage": "music", "elapsed": 30.0},
    ]
    (vdir / "events.jsonl").write_text(
        "\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n",
        encoding="utf-8",
    )
    # Finished audio cache: must NOT be bundled, only its SHA-256 recorded.
    (vdir / "studio-cache.wav").write_bytes(b"RIFFmockwavdata1234567890")
    if with_stems:
        sdir = vdir / "studio-stems"
        sdir.mkdir()
        for k in ("vocals", "instrumental", "drums", "bass", "other"):
            (sdir / f"{k}.wav").write_bytes(f"RIFFstem-{k}".encode("utf-8"))
    return vdir


class EvidencePackTests(unittest.TestCase):
    def test_zip_contents_redaction_and_unbundled_audio_fingerprint(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vdir = _create_mock_session(base, with_stems=True)
            dest = base / "downloads"
            expected_wav_sha = hashlib.sha256((vdir / "studio-cache.wav").read_bytes()).hexdigest()

            res = ep.create_evidence_zip(
                vdir,
                dest,
                author="张三",
                lyricist="李四",
                composer="王五",
                include_stems=False,
                include_tsa=False,
            )
            self.assertTrue(res["ok"])
            self.assertFalse(res["has_stems"])
            self.assertTrue(res["has_abc"])
            self.assertTrue(res["has_jianpu"])
            self.assertTrue(res["has_midi"])
            self.assertTrue(res["has_lrc"])
            self.assertEqual(res["tsa_status"], "skipped")
            self.assertEqual(res["filename"], "青石巷口_雨夜-权属证据.zip")

            with zipfile.ZipFile(res["path"], "r") as zf:
                names = set(zf.namelist())
                for req in (
                    "00-权属与创作说明.html",
                    "00-权属与创作说明.txt",
                    "01-创作记录/session-params.json",
                    "01-创作记录/generation-timeline.json",
                    "02-词曲与结构/lyrics.txt",
                    "02-词曲与结构/lyrics.lrc",
                    "02-词曲与结构/score.abc",
                    "02-词曲与结构/score-jianpu.html",
                    "02-词曲与结构/score.mid",
                    "SHA256SUMS.txt",
                ):
                    self.assertIn(req, names)
                # Finished audio and unchecked stems must NOT be bundled.
                self.assertFalse(any(n.endswith(".wav") for n in names))

                params = json.loads(zf.read("01-创作记录/session-params.json").decode("utf-8"))
                self.assertEqual(params["options"]["api_key"], "[REDACTED]")
                self.assertEqual(params["options"]["local_ref"], "[LOCAL_PATH]/secret.wav")

                timeline = json.loads(zf.read("01-创作记录/generation-timeline.json").decode("utf-8"))
                ev_names = [e["event"] for e in timeline]
                self.assertNotIn("lm_progress", ev_names)
                self.assertIn("abc_summary", ev_names)
                abc_sum = next(e for e in timeline if e["event"] == "abc_summary")
                self.assertEqual(abc_sum["chunks"], 2)

                midi_raw = zf.read("02-词曲与结构/score.mid")
                self.assertTrue(midi_raw.startswith(b"MThd"))
                self.assertIn(b"MTrk", midi_raw)
                jp_html = zf.read("02-词曲与结构/score-jianpu.html").decode("utf-8")
                self.assertIn("1=E (C#m)", jp_html)
                self.assertIn("jp-bar", jp_html)

                checksums = zf.read("SHA256SUMS.txt").decode("utf-8")
                self.assertIn(expected_wav_sha, checksums)
                html_doc = zf.read("00-权属与创作说明.html").decode("utf-8")
                self.assertIn(expected_wav_sha, html_doc)
                self.assertIn("window.print()", html_doc)
                txt_doc = zf.read("00-权属与创作说明.txt").decode("utf-8")
                self.assertIn("张三", txt_doc)
                self.assertIn(expected_wav_sha, txt_doc)

    def test_include_stems_and_derived_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vdir = _create_mock_session(base, options_extra={"upload": "ref.mp3"}, with_stems=True)
            res = ep.create_evidence_zip(vdir, base / "dl", include_stems=True)
            self.assertTrue(res["has_stems"])
            self.assertTrue(res["is_derived"])
            self.assertEqual(res["source_mode"], "upload")
            with zipfile.ZipFile(res["path"], "r") as zf:
                names = set(zf.namelist())
                self.assertIn("03-分轨干声/vocals.wav", names)
                self.assertIn("03-分轨干声/instrumental.wav", names)

    def test_rfc3161_request_and_mocked_tsa(self) -> None:
        tsq, digest = ep.build_rfc3161_request(b"hello evidence")
        self.assertEqual(len(digest), 32)
        tag, _, _ = ep._der_read_tlv(tsq, 0)
        self.assertEqual(tag, 0x30)
        self.assertIn(digest, tsq)

        fake_tsr = _make_fake_tsr(0)
        self.assertEqual(ep._parse_tsr_status(fake_tsr), 0)

        class _FakeResp:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, _n=-1):
                return fake_tsr

        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vdir = _create_mock_session(base)
            with mock.patch("urllib.request.urlopen", return_value=_FakeResp()):
                res = ep.create_evidence_zip(vdir, base / "dl", include_tsa=True)
            self.assertEqual(res["tsa_status"], "ok")
            with zipfile.ZipFile(res["path"], "r") as zf:
                names = set(zf.namelist())
                self.assertIn("04-可信时间戳/SHA256SUMS.txt.tsq", names)
                self.assertIn("04-可信时间戳/SHA256SUMS.txt.tsr", names)
                self.assertIn("04-可信时间戳/TSA-验证说明.txt", names)

            with mock.patch("urllib.request.urlopen", side_effect=OSError("offline")):
                res_fail = ep.create_evidence_zip(vdir, base / "dl2", include_tsa=True)
            self.assertTrue(res_fail["ok"])
            self.assertEqual(res_fail["tsa_status"], "failed")
            self.assertIn("offline", res_fail["tsa_error"])


    def test_real_session_abc_to_jianpu_and_midi(self) -> None:
        ev_file = ROOT / "output" / "versions" / "052a21305a754653bfed0968ad4e0738" / "events.jsonl"
        if not ev_file.is_file():
            self.skipTest("Sample real session not present")
        abc = ""
        with open(ev_file, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"abc"' in line:
                    ev = json.loads(line)
                    if ev.get("event") == "abc" and ev.get("text"):
                        abc = ev["text"]
        self.assertTrue(abc)
        sess_file = ev_file.parent / "session.json"
        lyrics = ""
        if sess_file.is_file():
            sess = json.loads(sess_file.read_text(encoding="utf-8"))
            lyrics = (sess.get("options") or {}).get("lyrics") or ""
        jp = sc.abc_to_jianpu_html(abc, title="青石巷口", lyrics=lyrics)
        self.assertIn("1=E (C#m)", jp)
        self.assertIn("4/4", jp)
        self.assertIn("67", jp)
        self.assertIn("jp-sec-title", jp)
        self.assertIn("ed-barnum", jp)
        self.assertIn("ed-lyric", jp)
        self.assertIn("ed-chords", jp)
        self.assertIn("<svg", jp)
        self.assertNotIn("或：", jp)

        frag_b = sc.render_jianpu_fragment(
            sc.parse_abc(abc),
            lyrics=lyrics,
            transpose=2,
            capo=2,
            instrument="ukulele",
            layout="songbook",
        )
        self.assertEqual(frag_b["key_label"], "1=F# (D#m)")
        self.assertIn("sb-line", frag_b["html"])
        self.assertIn("sb-barline", frag_b["html"])
        self.assertIn("sb-lyric", frag_b["html"])
        self.assertIn("sb-chords-box", frag_b["html"])
        self.assertIn("<svg", frag_b["html"])
        midi = sc.abc_to_midi_bytes(abc, title="青石巷口")
        self.assertTrue(midi.startswith(b"MThd"))
        self.assertGreater(len(midi), 200)

    def test_staff_svg_bundling_and_sanitization(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vdir = _create_mock_session(base)
            res = ep.create_evidence_zip(
                vdir,
                base / "dl_ok",
                staff_svg="<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><path d='M0 0'/></svg>",
            )
            self.assertTrue(res["has_staff"])
            with zipfile.ZipFile(res["path"], "r") as zf:
                staff_html = zf.read("02-词曲与结构/score-staff.html").decode("utf-8")
                self.assertIn("<path d='M0 0'/>", staff_html)
                self.assertNotIn("<script>", staff_html)
                self.assertIn("02-词曲与结构/score-staff.html", zf.read("SHA256SUMS.txt").decode("utf-8"))

            res_bad = ep.create_evidence_zip(vdir, base / "dl_bad", staff_svg="not an svg")
            self.assertFalse(res_bad["has_staff"])
            with zipfile.ZipFile(res_bad["path"], "r") as zf:
                self.assertNotIn("02-词曲与结构/score-staff.html", zf.namelist())

            res_multi = ep.create_evidence_zip(
                vdir,
                base / "dl_multi",
                staff_svg="<svg><path d='M1 1'/></svg>\n<svg><path d='M2 2'/></svg>",
            )
            self.assertTrue(res_multi["has_staff"])
            with zipfile.ZipFile(res_multi["path"], "r") as zf:
                staff_html = zf.read("02-词曲与结构/score-staff.html").decode("utf-8")
                self.assertIn("<path d='M1 1'/>", staff_html)
                self.assertIn("<path d='M2 2'/>", staff_html)
                self.assertIn("break-inside:avoid", staff_html)

            res_mixed = ep.create_evidence_zip(vdir, base / "dl_mixed", staff_svg="<svg></svg><div>bad</div>")
            self.assertFalse(res_mixed["has_staff"])

    def _make_session(
        self,
        base: Path,
        sid: str,
        title: str,
        *,
        options: dict | None = None,
        sidecar: dict | None = None,
        with_events: bool = False,
    ) -> Path:
        vdir = base / sid
        vdir.mkdir(parents=True, exist_ok=True)
        (vdir / "session.json").write_text(
            json.dumps(
                {
                    "id": sid,
                    "status": "complete",
                    "samples": 48000 * 5,
                    "updated": 1767139200.0,
                    "elapsed": 12.0,
                    "options": options or {},
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (vdir / "song.json").write_text(json.dumps({"title": title}, ensure_ascii=False), encoding="utf-8")
        (vdir / "studio-cache.wav").write_bytes(f"RIFF-{sid}".encode("utf-8"))
        if sidecar is not None:
            (vdir / ep.LINEAGE_SIDECAR).write_text(json.dumps(sidecar, ensure_ascii=False), encoding="utf-8")
        if with_events:
            (vdir / "events.jsonl").write_text(
                json.dumps({"event": "stage_end", "stage": "music", "elapsed": 10.0}) + "\n",
                encoding="utf-8",
            )
        return vdir

    def test_self_cover_lineage_bundles_origin_evidence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            self._make_session(
                base,
                "sess_orig_01",
                "青石巷口原曲",
                options={"lyrics": "[Verse]\n原版歌词", "seed": 42, "bpm": 80},
                with_events=True,
            )
            cover_dir = self._make_session(
                base,
                "sess_cov_02",
                "青石巷口改词版",
                options={"lyrics": "[Verse]\n新改歌词", "reference_id": "sess_orig_01", "score": "X:1\nK:C\nc4|"},
            )
            res = ep.create_evidence_zip(cover_dir, base / "dl", author="张三")
            self.assertEqual(res["source_mode"], "self_cover")
            self.assertFalse(res["is_derived"])
            self.assertTrue(res["self_derived"])
            self.assertEqual(res["root_id"], "sess_orig_01")

            with zipfile.ZipFile(res["path"], "r") as zf:
                names = set(zf.namelist())
                for req in (
                    "01-创作记录/lineage-chain.json",
                    "01-创作记录/origin-session-params.json",
                    "01-创作记录/origin-generation-timeline.json",
                    "02-词曲与结构/origin-lyrics.txt",
                ):
                    self.assertIn(req, names)
                checksums = zf.read("SHA256SUMS.txt").decode("utf-8")
                self.assertIn("01-创作记录/lineage-chain.json", checksums)
                self.assertIn("01-创作记录/origin-session-params.json", checksums)
                self.assertIn("01-创作记录/origin-generation-timeline.json", checksums)
                self.assertIn("02-词曲与结构/origin-lyrics.txt", checksums)
                html_doc = zf.read("00-权属与创作说明.html").decode("utf-8")
                txt_doc = zf.read("00-权属与创作说明.txt").decode("utf-8")
                self.assertIn("青石巷口原曲", html_doc)
                self.assertIn("青石巷口原曲", txt_doc)
                self.assertNotIn("来源风险提示", html_doc)
                self.assertNotIn("来源与合规风险提示", txt_doc)

    def test_multihop_sidecar_and_repaired_lineage(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            self._make_session(base, "sess_root_01", "原创根曲", options={"lyrics": "root"}, with_events=True)
            self._make_session(
                base,
                "sess_mid_02",
                "改词版",
                options={"score": "X:1\nK:C\nd4|"},
                sidecar={"reference_id": "sess_root_01", "reference_title": "原创根曲"},
            )
            leaf_dir = self._make_session(
                base,
                "sess_rep_03",
                "重绘版",
                options={"repaired_from": "sess_mid_02"},
            )
            prov = ep.resolve_provenance(leaf_dir)
            self.assertEqual(prov["source_mode"], "self_repaired")
            self.assertFalse(prov["is_derived"])
            self.assertTrue(prov["self_derived"])
            self.assertEqual([a["session_id"] for a in prov["ancestors"]], ["sess_root_01", "sess_mid_02"])

    def test_upload_rooted_chain_stays_derived(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            self._make_session(base, "sess_up_01", "外部音频", options={"upload": "ext.mp3"})
            cov_dir = self._make_session(base, "sess_cov_02", "翻唱版", options={"reference_id": "sess_up_01"})
            prov = ep.resolve_provenance(cov_dir)
            self.assertEqual(prov["source_mode"], "cover")
            self.assertTrue(prov["is_derived"])
            self.assertFalse(prov["self_derived"])

    def test_broken_parent_and_cycle_stay_derived(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            missing_dir = self._make_session(base, "sess_miss_01", "缺失父曲", options={"reference_id": "sess_gone_99"})
            prov_miss = ep.resolve_provenance(missing_dir)
            self.assertEqual(prov_miss["source_mode"], "cover")
            self.assertTrue(prov_miss["is_derived"])
            self.assertFalse(prov_miss["self_derived"])

            cyc_a = self._make_session(base, "sess_cyc_a", "环A", options={"reference_id": "sess_cyc_b"})
            self._make_session(base, "sess_cyc_b", "环B", options={"reference_id": "sess_cyc_a"})
            prov_cyc = ep.resolve_provenance(cyc_a)
            self.assertEqual(prov_cyc["source_mode"], "cover")
            self.assertTrue(prov_cyc["is_derived"])
            self.assertFalse(prov_cyc["self_derived"])


if __name__ == "__main__":
    unittest.main()
