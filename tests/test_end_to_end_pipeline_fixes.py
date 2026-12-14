"""End-to-end tests verifying:
- Fix #1: Unified Gemini ListModels discovery, stable Flash priority, 404/429/400 recovery,
  and shared integration across forensic_engine + media_fetcher.
- Fix #2: Workflow YAML validity, PYTHONPATH, requirements ordering, manual approval gate halt
  (should_render=false / halted=true), slug & pillar handoff in cloud_director,
  supabase_sync helpers (cleanup-hunt, create-from-meta, resolve-latest-ready),
  and UUID / FK resilience in save_critic_council_report.
"""

from __future__ import annotations

import argparse
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
import forensic_engine  # noqa: E402
import media_fetcher  # noqa: E402
import supabase_sync  # noqa: E402
from engine.core.gemini_models import (  # noqa: E402
    call_gemini_generate_content,
    clear_model_cache,
    discover_gemini_models,
)
from engine.editorial.anti_cliche_memory import (  # noqa: E402
    AntiClicheMemory,
    FactSeed,
    SupabaseEditorialClient,
)
from engine.editorial.pitch_court import (  # noqa: E402
    ApprovalGateResult,
    PitchScoreBreakdown,
    RejectedAlternative,
    WinningPitch,
)


class _JsonResp:
    def __init__(self, payload: object) -> None:
        self._data = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def read(self) -> bytes:
        return self._data

    def __enter__(self) -> "_JsonResp":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        return False


def _http_err(url: str, code: int, msg: str, body: dict | str) -> urllib.error.HTTPError:
    raw = json.dumps(body).encode("utf-8") if isinstance(body, dict) else str(body).encode("utf-8")
    return urllib.error.HTTPError(url=url, code=code, msg=msg, hdrs=None, fp=io.BytesIO(raw))


class TestEndToEndPipelineFixes(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()
        media_fetcher._CACHED_VISION_MODEL = None

    def tearDown(self) -> None:
        clear_model_cache()
        media_fetcher._CACHED_VISION_MODEL = None

    def test_render_video_yml_valid_and_aligned(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        data = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
        self.assertIsInstance(data, dict)

        # PyYAML parses unquoted `on:` as boolean True
        on_block = data.get("on") if "on" in data else data.get(True)
        self.assertIsInstance(on_block, dict)
        self.assertNotIn("push", on_block)
        wd = on_block["workflow_dispatch"]
        inputs = wd["inputs"]
        self.assertLessEqual(len(inputs), 10)
        self.assertEqual(inputs["episode_id"].get("required"), False)
        for key in (
            "episode_id",
            "mode",
            "child_episode_ids",
            "blueprint",
            "pillar_tag",
            "approval_mode",
            "enable_script_critic",
            "enable_code_guard",
            "enable_visual_critic",
            "hunt_only",
        ):
            self.assertIn(key, inputs)
        self.assertEqual(inputs["hunt_only"].get("default"), "false")

        wf_env = data.get("env") or {}
        self.assertEqual(wf_env.get("PYTHONPATH"), "${{ github.workspace }}")

        jobs = data["jobs"]
        for py_job in ("generate-script", "extract-shorts", "forensic-analytics", "render"):
            job_env = jobs[py_job].get("env") or {}
            self.assertEqual(job_env.get("PYTHONPATH"), "${{ github.workspace }}")
            step_runs = "\n".join(str(s.get("run") or "") for s in jobs[py_job]["steps"])
            self.assertIn("pip install -r requirements.txt", step_runs)

        gen_job = jobs["generate-script"]
        self.assertGreaterEqual(int(gen_job["timeout-minutes"]), 12)
        gen_outputs = gen_job["outputs"]
        self.assertIn("should_render", gen_outputs)
        self.assertIn("episode_id", gen_outputs)
        self.assertIn("slug", gen_outputs)

        render_job = jobs["render"]
        self.assertIn("generate-script", render_job["needs"])
        self.assertIn("should_render == 'true'", str(render_job["if"]))
        self.assertNotIn("github.event_name == 'push'", str(render_job["if"]))
        render_steps_text = "\n".join(str(s.get("run") or "") for s in render_job["steps"])
        self.assertIn("--fallback-cover-url", render_steps_text)
        self.assertIn('--cover "out/${SLUG}-cover.png"', render_steps_text)

    def test_unified_gemini_ranking_and_404_429_400_recovery(self) -> None:
        list_payload = {
            "models": [
                {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent", "generateContent"]},
                {"name": "models/deep-research-pro-preview-12-2025", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3-flash-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemma-3-27b-it", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        calls: list[dict[str, object]] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "/v1beta/models?" in url:
                return _JsonResp(list_payload)
            body = json.loads(req.data.decode("utf-8"))
            calls.append({"url": url, "body": body})
            if "/gemini-3.5-flash:" in url:
                raise _http_err(url, 404, "Not Found", {"error": {"message": "retired"}})
            if "/gemini-3-flash-preview:" in url:
                raise _http_err(url, 429, "Quota exceeded", {"error": {"message": "rate limit"}})
            if "/gemini-2.5-pro:" in url:
                # Simulate developer/systemInstruction not enabled -> retry without systemInstruction
                if "systemInstruction" in body:
                    raise _http_err(url, 400, "Bad Request", {"error": {"message": "Developer instruction is not enabled"}})
                return _JsonResp(
                    {"candidates": [{"content": {"parts": [{"text": json.dumps({"ok": True, "recovered": True})}]}}]}
                )
            raise AssertionError(f"Unexpected Gemini call: {url}")

        stdout_buf = io.StringIO()
        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("sys.stdout", stdout_buf),
        ):
            ranked = discover_gemini_models("AIzaSecretKeyXYZ987")
            self.assertEqual(ranked[0], "gemini-3.5-flash")
            self.assertLess(ranked.index("gemini-3.5-flash"), ranked.index("gemini-3-flash-preview"))
            self.assertLess(ranked.index("gemini-3-flash-preview"), ranked.index("gemini-2.5-pro"))
            self.assertLess(ranked.index("gemini-2.5-pro"), ranked.index("gemini-2.5-flash"))
            self.assertEqual(ranked[-1], "gemma-3-27b-it")
            self.assertTrue(all("models/" not in m for m in ranked))

            out = call_gemini_generate_content(
                api_key="AIzaSecretKeyXYZ987",
                parts=[{"text": "Hello"}],
                system_prompt="Return JSON",
                log_prefix="[pitch-court]",
            )

        self.assertEqual(out, {"ok": True, "recovered": True})
        logs = stdout_buf.getvalue()
        self.assertIn("[gemini]", logs)
        self.assertNotIn("AIzaSecretKeyXYZ987", logs)
        # Verify final successful call folded system prompt cleanly and dropped systemInstruction
        self.assertNotIn("systemInstruction", calls[-1]["body"])

    def test_forensic_and_media_fetcher_use_unified_gemini_models(self) -> None:
        list_payload = {
            "models": [
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "/v1beta/models?" in url:
                return _JsonResp(list_payload)
            if "/gemini-2.5-flash:" in url:
                raise _http_err(url, 404, "Not Found", {"error": {"message": "404 flash"}})
            if "/gemini-2.5-pro:" in url:
                return _JsonResp(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {
                                            "text": json.dumps(
                                                {
                                                    "relevant": True,
                                                    "has_human_or_statue": True,
                                                    "reason": "portrait clear",
                                                }
                                            )
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                )
            raise AssertionError(f"Unexpected URL: {url}")

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res_forensic = forensic_engine.call_gemini_parts_json(
                [{"text": "analyze"}], "AIzaSecretForensic123"
            )
            self.assertEqual(res_forensic["reason"], "portrait clear")

            ok, reason = media_fetcher.verify_image_relevance_with_gemini(
                b"\x89PNG\r\n\x1a\nfake-bytes",
                "Socrates statue",
                "كان سقراط يطرح سؤالاً واحداً",
                True,
                "AIzaSecretForensic123",
            )
            self.assertTrue(ok)
            self.assertEqual(reason, "portrait clear")

    def test_cloud_director_manual_approval_gate_halts_with_should_render_false(self) -> None:
        rejected_alts = [
            RejectedAlternative(
                angle_id=f"alt_{idx}",
                title=f"فكرة بديلة {idx}",
                story_source="دراسة نفسية مساعدة في التسعير",
                angle=f"زاوية تفسر تأثير الاختيار الرقم {idx} على القرار اليومي",
                hook_3s="كيف يتغير تقييم الإنسان للمنتج في ثوانٍ؟",
                outro_question="هل تلاحظ ذلك عند التسوق؟",
                thumbnail_concept=None,
                story_realism=7.0,
                counterintuitive_shock=6.8,
                hook_3s_strength=7.1,
                court_score=7.0,
                elimination_reason="أقل صدمة من الفائز رقم 1",
            )
            for idx in range(1, 5)
        ]
        winning_pitch = WinningPitch(
            blueprint="athar_tiktok_ar",
            pillar_tag="rare_cases",
            title="لماذا يشتري الناس الأغلى دائماً؟",
            thumbnail_concept="وهم السعر",
            story_source="تجربة جامعة ستانفورد في التسعير السلوكي (2008)",
            angle="السعر يغيّر إدراك المتعة داخل الدماغ قبل التذوق",
            hook_3s="في تجربة علمية غريبة دفع المشاركون ضعف السعر لنفس المنتج تماماً",
            outro_question="هل سبق أن اشتريت شيئاً فقط لأن سعره مرتفع؟",
            court_score=9.4,
            court_reasoning="قصة موثقة وتكسر التوقع البديهي",
            winner_scores=PitchScoreBreakdown(
                story_realism=9.5,
                counterintuitive_shock=9.5,
                hook_3s_strength=9.2,
            ),
            rejected_alternatives=rejected_alts,
        )
        gate_res = ApprovalGateResult(
            status="pending_approval",
            halted=True,
            approval_mode="manual",
            pitch=winning_pitch,
            pitch_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            reason="Saved winning pitch as 'pending_approval'; pipeline halted awaiting human decision.",
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            ep_file = Path(tmpdir) / "episode.json"
            out_meta = Path(tmpdir) / "director-meta.json"
            ep_file.write_text(
                json.dumps(
                    {
                        "id": "ep-hunt-1",
                        "slug": "athar-hunt-test",
                        "user_prompt": "autopilot",
                        "platform": "tiktok",
                        "target_duration_sec": 30,
                        "auto_generated": True,
                        "script_json": {"pillar_tag": "rare_cases", "scenes": []},
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            seeds = [
                FactSeed(
                    title="Behavioral pricing paradox",
                    verified_summary="Higher wine price tags significantly increased subjective brain pleasure ratings in 2008 fMRI trials.",
                    source_url="https://en.wikipedia.org/wiki/Behavioral_economics",
                    source_provider="wikipedia",
                    year_or_figure="2008",
                    pillar_tag="rare_cases",
                )
            ]

            with (
                mock.patch.dict(os.environ, {"GEMINI_API_KEY": "AIzaMockKey", "APPROVAL_MODE": "manual"}),
                mock.patch.object(cloud_director, "fetch_studio_settings_from_supabase", return_value={}),
                mock.patch.object(cloud_director, "fetch_learning_context_from_supabase", return_value=("", [])),
                mock.patch.object(cloud_director, "hunt_rare_facts", return_value=seeds),
                mock.patch.object(AntiClicheMemory, "filter_fact_seeds", return_value=(seeds, [])),
                mock.patch.object(cloud_director, "run_pitch_court_and_gate", return_value=gate_res),
                mock.patch.object(cloud_director, "call_gemini_flash", side_effect=AssertionError("Must halt before script generation")),
                mock.patch.object(
                    sys,
                    "argv",
                    ["cloud_director.py", "--episode-file", str(ep_file), "--out-meta", str(out_meta)],
                ),
            ):
                cloud_director.main()

            written = json.loads(out_meta.read_text(encoding="utf-8"))
            self.assertEqual(written["halted"], True)
            self.assertEqual(written["should_render"], False)
            self.assertEqual(written["status"], "pending_approval")
            self.assertEqual(written["pitch_id"], "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
            self.assertEqual(written["slug"], "athar-hunt-test")

    def test_cloud_director_approved_episode_preserves_pitch_pillar_and_sets_should_render_true(self) -> None:
        raw_script = {
            "theme": "obsidian",
            "title": "تأثير السعر على الدماغ",
            "cover_headline": "وهم السعر المرتفع",
            "hook_text": "لماذا تذوق الناس نفس القهوة بطعمين مختلفين؟",
            "caption": "تفاصيل التجربة السلوكية في إدراك القيمة",
            "pinned_comment": "ما أغرب منتج اقتنعت بجودته بسبب سعره؟",
            "book_title_ar": "اقتصاديات السلوك",
            "book_title_en": "Behavioral Economics",
            "author": "دانيال كانمان",
            "scenes": [
                {"id": f"s{i}", "narration": f"في هذه التجربة النفسية الغريبة رقم {i} لاحظ الباحثون تغيراً واضحاً جداً.", "visual_search_query_en": f"classic psychology experiment scene {i}", "durationSec": 3.8}
                for i in range(1, 8)
            ],
        }
        # Guarantee ~70 words and closing question ending with ؟
        raw_script["scenes"][-1]["narration"] = "فهل تدفع ثمن الجودة حقاً أم ثمن التوقع الذي زرعه السعر في عقلك؟"

        fake_council_report = mock.MagicMock()
        fake_council_report.passed = True
        fake_council_report.script_critic = {"issues": []}
        fake_council_report.code_guard = {"violations_found": []}
        fake_council_report.to_dict.return_value = {"overall_passed": True}

        with tempfile.TemporaryDirectory() as tmpdir:
            ep_file = Path(tmpdir) / "approved-ep.json"
            out_script = Path(tmpdir) / "out" / "script.json"
            out_meta = Path(tmpdir) / "director-meta.json"
            ep_file.write_text(
                json.dumps(
                    {
                        "id": "ep-approved-77",
                        "slug": "athar-price-effect",
                        "user_prompt": "تأثير السعر على إدراك الدماغ",
                        "platform": "tiktok",
                        "target_duration_sec": 30,
                        "auto_generated": False,
                        "script_json": {
                            "blueprint_id": "athar_tiktok_ar",
                            "pillar_tag": "money_psychology",
                            "pitch_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                            "outro_question": "هل يخدعك السعر المرتفع دائماً؟",
                            "scenes": [],
                        },
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            with (
                mock.patch.dict(os.environ, {"GEMINI_API_KEY": "AIzaMockKey"}),
                mock.patch.object(cloud_director, "fetch_studio_settings_from_supabase", return_value={}),
                mock.patch.object(cloud_director, "fetch_learning_context_from_supabase", return_value=("", [])),
                mock.patch.object(cloud_director, "allocate_next_episode_number", return_value=77),
                mock.patch.object(cloud_director, "call_gemini_flash", return_value=raw_script),
                mock.patch.object(cloud_director, "run_analyst_jury", return_value=None),
                mock.patch.object(cloud_director, "auto_tashkeel_scenes", side_effect=lambda sc, _k: sc),
                mock.patch.object(cloud_director.CriticCouncil, "run", side_effect=lambda sj, **_kw: (fake_council_report, sj)),
                mock.patch.object(cloud_director, "write_episode_workspace", return_value=None),
                mock.patch.object(cloud_director, "write_post_kit", return_value=None),
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "cloud_director.py",
                        "--episode-file",
                        str(ep_file),
                        "--out-script",
                        str(out_script),
                        "--out-meta",
                        str(out_meta),
                    ],
                ),
            ):
                cloud_director.main()

            meta_out = json.loads(out_meta.read_text(encoding="utf-8"))
            self.assertEqual(meta_out["halted"], False)
            self.assertEqual(meta_out["should_render"], True)
            self.assertEqual(meta_out["slug"], "athar-price-effect")
            self.assertEqual(meta_out["episode_id"], "ep-approved-77")
            self.assertEqual(meta_out["pitch_id"], "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
            self.assertEqual(meta_out["pillar_tag"], "money_psychology")
            self.assertEqual(meta_out["title"], "تأثير السعر على الدماغ")
            self.assertIn("التجربة السلوكية", meta_out["description"])
            self.assertEqual(meta_out["blueprint_id"], "athar_tiktok_ar")
            self.assertEqual(meta_out["episode_number"], 77)
            self.assertEqual(len(meta_out["storyboard"]), 7)

    def test_supabase_sync_helpers_and_critic_report_fk_resilience(self) -> None:
        # 1. cleanup-hunt deletes empty drafting trigger but preserves populated rows
        calls: list[tuple[str, str, object]] = []

        def fake_rest(method, url, key, body=None):
            calls.append((method, url, body))
            if method == "GET" and "ep-empty" in url:
                return [{"id": "ep-empty", "status": "drafting", "script_json": {"scenes": []}}]
            if method == "GET" and "ep-full" in url:
                return [{"id": "ep-full", "status": "script_ready", "script_json": {"scenes": [{"id": "s1"}]}}]
            if method == "DELETE":
                return []
            if method == "POST" and url.endswith("/rest/v1/episodes"):
                return [{"id": "new-ep-id", "slug": "created-slug"}]
            if method == "GET" and "status=eq.script_ready" in url:
                return [
                    {"id": "older-empty", "slug": "old-slug", "script_json": {"scenes": []}},
                    {"id": "ready-1", "slug": "ready-slug-1", "script_json": {"scenes": [{"id": "s1"}]}},
                ]
            return []

        with (
            mock.patch.dict(
                os.environ,
                {"SUPABASE_URL": "https://mock.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "svc-key"},
            ),
            mock.patch.object(supabase_sync, "supabase_rest_request", side_effect=fake_rest),
        ):
            supabase_sync.cmd_cleanup_hunt(argparse.Namespace(episode_id="ep-empty"))
            self.assertTrue(any(m == "DELETE" and "ep-empty" in u for m, u, _ in calls))

            calls.clear()
            supabase_sync.cmd_cleanup_hunt(argparse.Namespace(episode_id="ep-full"))
            self.assertFalse(any(m == "DELETE" for m, _u, _b in calls))

            with tempfile.TemporaryDirectory() as tmpdir:
                meta_f = Path(tmpdir) / "meta.json"
                out_f = Path(tmpdir) / "out.json"
                meta_f.write_text(
                    json.dumps(
                        {
                            "halted": False,
                            "slug": "created-slug",
                            "user_prompt": "موضوع تجريبي",
                            "platform": "tiktok",
                            "target_duration_sec": 30,
                            "title": "عنوان",
                            "script_json": {"scenes": [{"id": "s1"}]},
                            "contact_sheet_url": "https://cdn/sheet.png",
                        }
                    ),
                    encoding="utf-8",
                )
                supabase_sync.cmd_create_from_meta(
                    argparse.Namespace(meta_file=str(meta_f), status="script_ready", out_json=str(out_f))
                )
                created = json.loads(out_f.read_text(encoding="utf-8"))
                self.assertEqual(created, {"id": "new-ep-id", "slug": "created-slug"})

                resolved_f = Path(tmpdir) / "resolved.json"
                supabase_sync.cmd_resolve_latest_ready(argparse.Namespace(out_json=str(resolved_f)))
                resolved = json.loads(resolved_f.read_text(encoding="utf-8"))
                self.assertEqual(resolved, {"id": "ready-1", "slug": "ready-slug-1"})

        # 2. SupabaseEditorialClient.save_critic_council_report handles invalid pitch_id & 23503 FK retry
        client = SupabaseEditorialClient(supabase_url="https://mock.supabase.co", service_role_key="svc-key")
        saved_bodies: list[dict] = []

        def fake_client_req(method, path, *, json_body=None, **kwargs):
            saved_bodies.append(dict(json_body or {}))
            if json_body and json_body.get("pitch_id") == "not-a-uuid":
                raise RuntimeError("22P02 invalid input syntax for type uuid")
            if json_body and json_body.get("pitch_id") == "cccccccc-cccc-4ccc-8ccc-cccccccccccc":
                raise RuntimeError("23503 foreign key violation on pitch_id")
            return [{"id": "report-1", **(json_body or {})}]

        with mock.patch.object(client, "request", side_effect=fake_client_req):
            # Non-UUID string hitting Postgres 22P02 retries cleanly with pitch_id=None
            r1 = client.save_critic_council_report({"pitch_id": "not-a-uuid", "overall_passed": True})
            self.assertEqual(r1["pitch_id"], None)
            # Valid UUID hitting FK error retries cleanly with pitch_id=None
            r2 = client.save_critic_council_report(
                {"pitch_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "overall_passed": True}
            )
            self.assertEqual(r2["pitch_id"], None)

    def test_supabase_sync_upload_persists_archive_fields_and_strips_only_unknown_column(self) -> None:
        patch_bodies: list[dict] = []

        def fake_rest(method, url, key, body=None):
            if method == "PATCH":
                patch_bodies.append(dict(body or {}))
                if body and "blueprint_id" in body:
                    raise RuntimeError("Supabase REST PATCH failed (400): Could not find the 'blueprint_id' column of 'episodes' in the schema cache")
                if body and "episode_number" in body:
                    raise RuntimeError("Supabase REST PATCH failed (400): Could not find the 'episode_number' column of 'episodes' in the schema cache")
                return [{"id": "ep-yt-1", **body}]
            return []

        with tempfile.TemporaryDirectory() as tmpdir:
            script_path = Path(tmpdir) / "script.json"
            script_path.write_text(
                json.dumps(
                    {
                        "slug": "athar-yt-99",
                        "platform": "youtube",
                        "blueprint_id": "athar_youtube_ar",
                        "title": "لغز التفاوض الصامت",
                        "file_number": 99,
                        "contact_sheet_url": "https://cdn.example.com/sheet-99.png",
                        "scenes": [{"id": "Scene01"}],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.dict(
                    os.environ,
                    {"SUPABASE_URL": "https://mock.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "svc-key"},
                ),
                mock.patch.object(supabase_sync, "supabase_rest_request", side_effect=fake_rest),
                mock.patch.object(
                    supabase_sync,
                    "get_episode_workspace",
                    return_value={"root": Path(tmpdir)},
                ),
            ):
                supabase_sync.cmd_upload(
                    argparse.Namespace(
                        episode_id="ep-yt-1",
                        slug="athar-yt-99",
                        video="",
                        video_url="https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-yt-99/athar-yt-99.mp4",
                        cover="",
                        cover_a="",
                        cover_b="",
                        cover_url="https://cdn.example.com/cover-99.png",
                        script=str(script_path),
                        theme="power",
                        actual_duration_sec=285.5,
                    )
                )

        self.assertGreaterEqual(len(patch_bodies), 3)
        final_patch = patch_bodies[-1]
        self.assertEqual(final_patch["status"], "completed")
        self.assertEqual(final_patch["platform"], "youtube")
        self.assertEqual(final_patch["title"], "لغز التفاوض الصامت")
        self.assertEqual(final_patch["file_number"], 99)
        self.assertEqual(final_patch["contact_sheet_url"], "https://cdn.example.com/sheet-99.png")
        self.assertEqual(final_patch["thumbnail_url"], "https://cdn.example.com/cover-99.png")
        self.assertEqual(final_patch["cover_url"], "https://cdn.example.com/cover-99.png")
        self.assertIn("لغز التفاوض الصامت", final_patch["description"])
        self.assertIn("لغز التفاوض الصامت", final_patch["caption"])
        self.assertEqual(final_patch["storyboard"], [{"id": "Scene01"}])
        self.assertIn("athar-yt-99.mp4", final_patch["video_url"])
        self.assertNotIn("blueprint_id", final_patch)
        self.assertNotIn("episode_number", final_patch)

    def test_cloud_director_generates_description_and_supabase_sync_upload_falls_back_cleanly(self) -> None:
        desc = cloud_director.ensure_episode_description(
            "#أثر #تطوير_الذات",
            title="لماذا يشتري الناس الأغلى؟",
            book_title_ar="اقتصاديات السلوك",
            scenes=[{"displayText": "في تجربة شهيرة دفع المشاركون ضعف السعر لنفس القهوة."}],
        )
        self.assertIn("في تجربة شهيرة", desc)
        self.assertIn("اقتصاديات السلوك", desc)
        self.assertIn("#أثر", desc)

        patch_bodies: list[dict] = []

        def fake_rest(method, url, key, body=None):
            if method == "PATCH":
                patch_bodies.append(dict(body or {}))
                for missing_col in ("thumbnail_url", "description", "storyboard", "blueprint_id", "episode_number"):
                    if body and missing_col in body:
                        raise RuntimeError(
                            f"Supabase REST PATCH failed (400): Could not find the '{missing_col}' column of 'episodes' in the schema cache"
                        )
                return [{"id": "ep-fb-1", **body}]
            return []

        with tempfile.TemporaryDirectory() as tmpdir:
            cover_file = Path(tmpdir) / "cover.png"
            cover_file.write_bytes(b"\x89PNG\r\n\x1a\nfake-cover")
            script_path = Path(tmpdir) / "script.json"
            script_path.write_text(
                json.dumps(
                    {
                        "slug": "athar-tt-fb",
                        "platform": "tiktok",
                        "blueprint_id": "athar_tiktok_ar",
                        "title": "تجربة السعر الغالي",
                        "publish_kit": {
                            "title": "تجربة السعر الغالي",
                            "caption": "وصف الحلقة الجاهز للنشر #أثر #علم_النفس",
                            "pinned_comment": "ما رأيك؟",
                        },
                        "scenes": [{"id": "Scene01", "displayText": "المشهد الأول"}],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.dict(
                    os.environ,
                    {"SUPABASE_URL": "https://mock.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "svc-key"},
                ),
                mock.patch.object(supabase_sync, "supabase_rest_request", side_effect=fake_rest),
                mock.patch.object(supabase_sync, "upload_storage_file", side_effect=RuntimeError("Storage 503")),
                mock.patch.object(supabase_sync, "get_episode_workspace", return_value={"root": Path(tmpdir)}),
            ):
                supabase_sync.cmd_upload(
                    argparse.Namespace(
                        episode_id="ep-fb-1",
                        slug="athar-tt-fb",
                        video="",
                        video_url="https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-fb/athar-tt-fb.mp4",
                        cover=str(cover_file),
                        cover_a="",
                        cover_b="",
                        cover_url="",
                        fallback_cover_url="https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-fb/athar-tt-fb-cover.png",
                        script=str(script_path),
                        theme="power",
                        actual_duration_sec=30.5,
                    )
                )

        final_patch = patch_bodies[-1]
        self.assertEqual(final_patch["status"], "completed")
        self.assertEqual(final_patch["title"], "تجربة السعر الغالي")
        self.assertEqual(final_patch["caption"], "وصف الحلقة الجاهز للنشر #أثر #علم_النفس")
        self.assertIn("athar-tt-fb-cover.png", final_patch["cover_url"])
        self.assertIn("athar-tt-fb.mp4", final_patch["video_url"])
        self.assertEqual(final_patch["script_json"]["thumbnail_url"], final_patch["cover_url"])
        self.assertEqual(final_patch["script_json"]["description"], "وصف الحلقة الجاهز للنشر #أثر #علم_النفس")


if __name__ == "__main__":
    unittest.main()
