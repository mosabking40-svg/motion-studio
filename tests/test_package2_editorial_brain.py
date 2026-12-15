"""Comprehensive verification suite for Package 2: Autonomous Editorial Brain.

Covers:
1. Content Constitution (Fixed Lens, Narrative Formula, 4 Pillar Tags, Anti-Lecture guard)
2. Free Rare-Fact Hunter (Wikipedia REST JSON + arXiv Atom XML + PsycArXiv OSF JSON + retry/User-Agent)
3. Anti-Cliché Memory (editorial_blacklist, Last-15 Episodes story/author/thesis/image_url, atomic next_episode_number)
4. 5-to-1 Pitch Court + Ruthless Critic 3-criterion /10 scoring + 4 rejected_alternatives + athar_youtube_ar <=3-word thumbnail_concept
5. Supabase Approval Gate (`APPROVAL_MODE=manual` halt vs `auto`, + `rejection_note` preference learning)
6. Strict `athar_tiktok_ar` script validation (author ban in audio vs `metadata.author`, 65-85 words, `outro_question`, `وجبة/وجهة` typo trap, card-vs-narration contradictions)
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import sys
import unittest

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.editorial import (  # noqa: E402
    FIXED_EDITORIAL_LENS,
    MANDATORY_NARRATIVE_FORMULA,
    PILLAR_TAGS,
    AntiClicheMemory,
    EpisodeMemoryRecord,
    FactSeed,
    RareFactHunter,
    SupabaseEditorialClient,
    allocate_next_episode_number,
    apply_athar_tiktok_metadata_and_repairs,
    build_constitution_prompt_block,
    count_arabic_narration_words,
    count_script_narration_words,
    get_pillar_definition,
    parse_arxiv_atom_xml,
    parse_psycarxiv_json,
    parse_wikipedia_rest_response,
    repair_arabic_orthography,
    resolve_approval_mode,
    run_pitch_court,
    run_pitch_court_and_gate,
    validate_athar_tiktok_script,
    validate_editorial_angle,
    validate_pillar_tag,
    validate_thumbnail_concept,
)
import cloud_director  # noqa: E402


SAMPLE_WIKIPEDIA_SUMMARY = {
    "type": "standard",
    "title": "Robbers Cave experiment",
    "description": "1954 social psychology field study by Muzafer Sherif",
    "extract": (
        "<p>In 1954, twenty-two boys were divided into two rival groups at Robbers Cave State Park. "
        "Hostility escalated rapidly until superordinate goals forced both groups to cooperate.</p>"
    ),
    "content_urls": {
        "desktop": {"page": "https://en.wikipedia.org/wiki/Robbers_Cave_experiment"}
    },
    "originalimage": {
        "source": "https://upload.wikimedia.org/wikipedia/commons/robbers_cave_1954.jpg"
    },
    "timestamp": "2026-10-01T12:00:00Z",
}

SAMPLE_WIKIPEDIA_SEARCH = {
    "pages": [
        {
            "id": 4412,
            "key": "Choice_blindness",
            "title": "Choice blindness",
            "description": "Cognitive bias documented in 2005",
            "excerpt": "<span class=\"searchmatch\">Choice blindness</span> shows 75% of participants failed to detect switched photos while defending reasons they never held.",
            "thumbnail": {"url": "//upload.wikimedia.org/wikipedia/commons/thumb/choice.jpg"},
        }
    ]
}

SAMPLE_ARXIV_ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query Results</title>
  <entry>
    <id>http://arxiv.org/abs/2409.11223v1</id>
    <published>2024-09-18T14:00:00Z</published>
    <title>Temporal Discounting and Dopamine Prediction Loops in Procrastination</title>
    <summary>Experimental trials across 420 participants demonstrate how immediate micro-rewards hijack prefrontal planning and distort effort perception by 63%.</summary>
    <author><name>Lina Haddad</name></author>
    <link href="https://arxiv.org/abs/2409.11223v1" rel="alternate" type="text/html"/>
    <category term="q-bio.NC"/>
  </entry>
</feed>
"""

SAMPLE_PSYCARXIV_JSON = {
    "data": [
        {
            "id": "9xk4p",
            "attributes": {
                "title": "Scarcity Mindset Shrinks Working Memory Under Financial Stress",
                "description": "Field data from 310 households shows acute cash scarcity imposes a 13-point cognitive bandwidth tax during risky trade-offs.",
                "date_published": "2025-02-11T00:00:00Z",
                "tags": ["money psychology", "scarcity", "decision making"],
            },
            "links": {
                "html": "https://osf.io/preprints/psyarxiv/9xk4p"
            },
        }
    ]
}


def _make_75_word_valid_tiktok_script(*, author_in_narration: bool = False, extra_typo: bool = False) -> dict:
    """Build a valid 7-scene Arabic TikTok script strictly inside 65-85 words."""
    s1 = "في صيف عام أربعة وخمسين بدأت تجربة نفسية غريبة داخل معسكر معزول."
    s2 = "قُسّم اثنان وعشرون فتىً إلى مجموعتين متنافستين دون أي سبب حقيقي للصراع."
    s3 = "خلال أيام تصاعد العداء بسرعة وتحوّل اللعب البريء إلى مواجهات صامتة."
    s4 = (
        "لكن الباحث لاحظ وجبة نظر أخرى قلبت الحسابات كلها."
        if extra_typo
        else "لكن الباحث لاحظ وجهة نظر أخرى قلبت الحسابات كلها."
    )
    s5 = (
        "فقد كشف الباحث مظفر شريف أن الأهداف المشتركة وحدها تكسر التعصب فوراً."
        if author_in_narration
        else "عندما تعطل مصدر المياه واضطر الجميع لإصلاحه معاً اختفى العداء سريعاً."
    )
    s6 = "الدماغ يصنع العدو حين يتنافس ويهدم الحاجز حين يحتاج للنجاة الجماعية."
    s7 = "لو طُلب منك التعاون مع خصمك اليوم فهل تقبل أم ترفض؟"
    scenes = [
        {
            "id": "Scene01",
            "template": "hook",
            "archetype": "hook-card",
            "hookHeadline": "تجربة المعسكر المعزول",
            "narration": s1,
            "narration_tashkeel": s1,
            "displayText": s1,
            "spokenText": s1,
        },
        {
            "id": "Scene02",
            "template": "stat_timeline",
            "archetype": "cutout_story",
            "statData": {"value": 22, "unitLabel": "مشاركاً"},
            "narration": s2,
            "narration_tashkeel": s2,
            "displayText": s2,
            "spokenText": s2,
        },
        {
            "id": "Scene03",
            "template": "cutout_story",
            "archetype": "RealityTensionScene",
            "secondaryText": "تصاعد العداء بلا سبب",
            "narration": s3,
            "narration_tashkeel": s3,
            "displayText": s3,
            "spokenText": s3,
        },
        {
            "id": "Scene04",
            "template": "pause_dossier",
            "archetype": "twist-card",
            "secondaryText": "تحول مفاجئ في المشهد",
            "narration": s4,
            "narration_tashkeel": s4,
            "displayText": s4,
            "spokenText": s4,
        },
        {
            "id": "Scene05",
            "template": "practical",
            "archetype": "PracticalBlueprintScene",
            "steps": ["اكسر العزلة بهدف مشترك", "حوّل الصراع إلى تعاون عملي"],
            "narration": s5,
            "narration_tashkeel": s5,
            "displayText": s5,
            "spokenText": s5,
        },
        {
            "id": "Scene06",
            "template": "cutout_story",
            "archetype": "SplitPhilosophyScene",
            "secondaryText": "آلية الانتماء في الدماغ",
            "narration": s6,
            "narration_tashkeel": s6,
            "displayText": s6,
            "spokenText": s6,
        },
        {
            "id": "Scene07",
            "template": "peak_quote",
            "archetype": "peak_quote",
            "quoteText": s7,
            "narration": s7,
            "narration_tashkeel": s7,
            "displayText": s7,
            "spokenText": s7,
        },
    ]
    return {
        "blueprint_id": "athar_tiktok_ar",
        "platform": "tiktok",
        "metadata": {"author": "مظفر شريف", "pillar_tag": "rare_cases"},
        "outro_question": s7,
        "scenes": scenes,
    }


def _mock_pitch_court_payload(*, yt_bad_thumb: bool = False) -> dict:
    return {
        "winner_angle_id": "A2",
        "court_reasoning": "A2 opens inside a shocking documented anomaly with immediate first-3s tension.",
        "candidates": [
            {
                "angle_id": "A1",
                "title": "خدعة الصمت في المعسكر",
                "thumbnail_concept": "صمت المعسكر الغريب جداً" if yt_bad_thumb else "صمت المعسكر الغريب",
                "story_source": "Robbers Cave 1954 (Muzafer Sherif)",
                "angle": "بدأت تجربة عام 1954 بانقسام حاد ثم كشفت الآلية النفسية وراء الولاء الجمعي.",
                "hook_3s": "كيف صنع الباحثون حرباً بين أطفال خلال 48 ساعة؟",
                "outro_question": "هل كنت ستنحاز للمجموعة أم ترفض؟",
                "scores": {"story_realism": 8.0, "counterintuitive_shock": 7.5, "hook_3s_strength": 7.8},
                "critic_note": "قصة قوية لكن الخطاف أقل حدة من A2.",
            },
            {
                "angle_id": "A2",
                "title": "كيف يصنع العقل عدواً في 48 ساعة",
                "thumbnail_concept": "عدو خلال ساعتين" if not yt_bad_thumb else "أربع كلمات طويلة جداً",
                "story_source": "Robbers Cave 1954 Experiment",
                "angle": "انقسم 22 فتىً في معسكر 1954 إلى معسكرين متناحرين قبل أن يكسر الهدف المشترك الوهم العصبي.",
                "hook_3s": "مجرد اسم مختلف على قميص جعل أصدقاء الأمس أعداء خلال ساعات!",
                "outro_question": "كم عداوة في حياتك صنعها الوهم لا الواقع؟",
                "scores": {"story_realism": 9.4, "counterintuitive_shock": 9.2, "hook_3s_strength": 9.5},
                "critic_note": "الأعلى صدمة والأسرع جذباً في أول 3 ثوانٍ.",
            },
            {
                "angle_id": "A3",
                "title": "وهم الهوية المصطنعة",
                "thumbnail_concept": "وهم الهوية",
                "story_source": "Robbers Cave State Park 1954",
                "angle": "كشفت واقعة سرقة العلم عام 1954 آلية الانحياز للمجموعة في الدماغ البشري.",
                "hook_3s": "لماذا يدافع عقلك عن الغريب بمجرد وضع شارة واحدة؟",
                "outro_question": "هل قرارك لك أم لقبيلتك؟",
                "scores": {"story_realism": 8.2, "counterintuitive_shock": 8.0, "hook_3s_strength": 7.9},
                "critic_note": "متماسكة لكنها أهدأ في الجملة الافتتاحية.",
            },
            {
                "angle_id": "A4",
                "title": "انقلاب الماء المقطوع",
                "thumbnail_concept": "سر الماء",
                "story_source": "Sherif Water Crisis Trial 1954",
                "angle": "توقف إمداد المياه في تجربة 1954 فأنهى عداءً استمر أسابيع عبر هدف مشترك.",
                "hook_3s": "مشكلة واحدة في أنبوب ماء أوقفت حرباً نفسية كاملة!",
                "outro_question": "ما العدو الذي يجمعه بك هدف واحد؟",
                "scores": {"story_realism": 8.5, "counterintuitive_shock": 7.9, "hook_3s_strength": 8.1},
                "critic_note": "مفيدة لكنها تكشف الحل مبكراً.",
            },
            {
                "angle_id": "A5",
                "title": "لغز الشارة الحمراء",
                "thumbnail_concept": "لغز الشارة",
                "story_source": "Minimal Group Field Study",
                "angle": "توزيع عشوائي في غابة عام 1954 فجّر غريزة البقاء القبلية خلال يومين.",
                "hook_3s": "قطعة قماش صغيرة حولت التعاون إلى عدوان صامت!",
                "outro_question": "هل تلاحظ متى تتحكم بك القبيلة؟",
                "scores": {"story_realism": 7.6, "counterintuitive_shock": 7.4, "hook_3s_strength": 7.5},
                "critic_note": "أضعف درامياً من البدائل الأخرى.",
            },
        ],
    }


class TestPackage2EditorialBrain(unittest.TestCase):
    def test_1_constitution_and_all_4_pillars_validated(self) -> None:
        self.assertIn("تشريح الآلية الخفية", FIXED_EDITORIAL_LENS)
        self.assertIn("لغز أو واقعة حقيقية موثّقة", MANDATORY_NARRATIVE_FORMULA)
        self.assertEqual(
            PILLAR_TAGS,
            ("brain_habits", "decision_biases", "rare_cases", "money_psychology"),
        )
        for tag in PILLAR_TAGS:
            self.assertEqual(validate_pillar_tag(tag), tag)
            p = get_pillar_definition(tag)
            self.assertTrue(p.wikipedia_search_queries)
            self.assertTrue(p.arxiv_search_queries)
            self.assertTrue(p.psycarxiv_search_queries)
            block = build_constitution_prompt_block(tag, blueprint_id="athar_tiktok_ar")
            self.assertIn(FIXED_EDITORIAL_LENS, block)
            self.assertIn(tag, block)

        with self.assertRaises(ValueError):
            validate_pillar_tag("unknown_pillar")

        ok_bad, reasons_bad = validate_editorial_angle("يجب عليك أن تطوّر نفسك ولا تستسلم أبداً")
        self.assertFalse(ok_bad)
        self.assertTrue(reasons_bad)

        ok_good, _ = validate_editorial_angle(
            "في تجربة عام 1954 انقسم الأطفال إلى مجموعتين ثم كشف العقل آلية الانحياز."
        )
        self.assertTrue(ok_good)

    def test_2_fact_hunter_real_parsing_and_retry_resilience(self) -> None:
        # 2a) Deterministic parsers on real Wikipedia, arXiv, PsycArXiv payloads
        wiki_summary_seeds = parse_wikipedia_rest_response(SAMPLE_WIKIPEDIA_SUMMARY, "rare_cases")
        self.assertEqual(len(wiki_summary_seeds), 1)
        self.assertEqual(wiki_summary_seeds[0].source_provider, "wikipedia")
        self.assertEqual(wiki_summary_seeds[0].year_or_figure, "1954")
        self.assertNotIn("<p>", wiki_summary_seeds[0].verified_summary)

        wiki_search_seeds = parse_wikipedia_rest_response(SAMPLE_WIKIPEDIA_SEARCH, "decision_biases")
        self.assertEqual(len(wiki_search_seeds), 1)
        self.assertEqual(wiki_search_seeds[0].year_or_figure, "75%")
        self.assertNotIn("<span", wiki_search_seeds[0].verified_summary)

        arxiv_seeds = parse_arxiv_atom_xml(SAMPLE_ARXIV_ATOM, "brain_habits")
        self.assertEqual(len(arxiv_seeds), 1)
        self.assertEqual(arxiv_seeds[0].source_provider, "arxiv")
        self.assertEqual(arxiv_seeds[0].authors, ["Lina Haddad"])
        self.assertEqual(arxiv_seeds[0].year_or_figure, "420 participants")

        psyc_seeds = parse_psycarxiv_json(SAMPLE_PSYCARXIV_JSON, "money_psychology")
        self.assertEqual(len(psyc_seeds), 1)
        self.assertEqual(psyc_seeds[0].source_provider, "psycarxiv")
        self.assertEqual(psyc_seeds[0].pillar_tag, "money_psychology")
        self.assertIn("osf.io/preprints/psyarxiv/9xk4p", psyc_seeds[0].source_url)

        # 2b) Live-style HTTP client test with MockTransport verifying User-Agent + 429 retry/backoff
        seen_headers: list[str] = []
        attempts = {"wiki_search": 0}
        sleep_calls: list[float] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen_headers.append(request.headers.get("User-Agent", ""))
            url_str = str(request.url)
            if "wikipedia.org/w/rest.php/v1/search/page" in url_str:
                attempts["wiki_search"] += 1
                if attempts["wiki_search"] == 1:
                    return httpx.Response(429, headers={"Retry-After": "0.1"}, text="rate limited")
                return httpx.Response(200, json=SAMPLE_WIKIPEDIA_SEARCH)
            if "wikipedia.org/api/rest_v1/page/summary" in url_str:
                return httpx.Response(200, json=SAMPLE_WIKIPEDIA_SUMMARY)
            if "export.arxiv.org" in url_str:
                return httpx.Response(200, text=SAMPLE_ARXIV_ATOM)
            if "api.osf.io/v2/preprints" in url_str:
                return httpx.Response(200, json=SAMPLE_PSYCARXIV_JSON)
            return httpx.Response(404)

        hunter = RareFactHunter(
            timeout_sec=5.0,
            max_retries=3,
            backoff_schedule=(0.01, 0.02),
            transport=httpx.MockTransport(handler),
            sleep_fn=lambda d: sleep_calls.append(d),
        )
        all_seeds = hunter.hunt("decision_biases", per_provider_limit=2)
        self.assertGreaterEqual(len(all_seeds), 3)
        providers = {s.source_provider for s in all_seeds}
        self.assertEqual(providers, {"wikipedia", "arxiv", "psycarxiv"})
        self.assertTrue(all("AtharEditorialEngine" in ua for ua in seen_headers))
        self.assertGreaterEqual(len(sleep_calls), 1)

    def test_3_anti_cliche_blacklist_last15_memory_and_atomic_numbering(self) -> None:
        # 3a) Blocks all 5 mandatory clichés
        mem_empty = AntiClicheMemory(recent_episodes=[])
        for cliche in (
            "قوانين القوة الـ 48",
            "روبرت غرين",
            "ميكافيلي",
            "كريس فوس",
            "نصائح الصمت المعلّبة",
        ):
            chk = mem_empty.check_candidate(title=f"حلقة حول {cliche}", summary="تفاصيل أخرى")
            self.assertTrue(chk.blocked, f"Blacklist failed to block {cliche!r}")
            self.assertTrue(chk.matched_blacklist)

        # 3b) Last-15 episodes memory blocks story/book, author, core thesis, AND used_image_urls
        recent_15 = [
            EpisodeMemoryRecord(
                episode_id=f"ep-{i}",
                title="تجربة سجن ستانفورد النفسية" if i == 0 else f"حلقة قديمة {i}",
                story_or_book="Stanford Prison Experiment" if i == 0 else f"Book {i}",
                person_or_author="Philip Zimbardo" if i == 0 else f"Author {i}",
                core_thesis="السلطة المطلقة تحول الأشخاص العاديين إلى قساة في تجربة سجن ستانفورد" if i == 0 else f"Unique thesis {i}",
                file_number=100 + i,
                image_urls=[f"https://cdn.example.com/img_{i}.jpg?v=1"],
            )
            for i in range(15)
        ]
        # 16th older episode outside window of 15 MUST NOT block
        older_16th = EpisodeMemoryRecord(
            episode_id="ep-16",
            title="تجربة ميلغرام للكهرباء",
            story_or_book="Milgram Obedience Experiment",
            person_or_author="Stanley Milgram",
            core_thesis="الطاعة للسلطة",
            image_urls=["https://cdn.example.com/old_16.jpg"],
        )
        mem = AntiClicheMemory(recent_episodes=[*recent_15, older_16th], episode_window=15)

        self.assertTrue(mem.check_candidate(story_source="Stanford Prison Experiment", summary="anything").blocked)
        self.assertTrue(mem.check_candidate(title="قصة جديدة", author="Philip Zimbardo", summary="anything").blocked)
        self.assertTrue(
            mem.check_candidate(
                title="السلطة المطلقة تحول العاديين إلى قساة في تجربة سجن ستانفورد",
                summary="تحليل سلوكي",
            ).blocked
        )
        self.assertTrue(
            mem.check_candidate(
                title="موضوع جديد كلياً",
                summary="دراسة حديثة في علم الدماغ",
                image_urls=["https://cdn.example.com/img_3.jpg?v=999"],
            ).blocked
        )
        # 16th older image/topic is outside last-15 window -> allowed
        self.assertFalse(
            mem.check_candidate(
                title="تجربة ميلغرام للكهرباء",
                summary="دراسة الطاعة",
                image_urls=["https://cdn.example.com/old_16.jpg"],
            ).blocked
        )

        # 3c) Monotonic next_episode_number via Supabase RPC MockTransport
        seq_counter = {"n": 98}

        def rpc_handler(request: httpx.Request) -> httpx.Response:
            if "/rest/v1/rpc/next_episode_number" in str(request.url):
                seq_counter["n"] += 1
                return httpx.Response(200, json=seq_counter["n"])
            return httpx.Response(404)

        supa = SupabaseEditorialClient(
            "https://demo.supabase.co",
            "service-role-secret",
            transport=httpx.MockTransport(rpc_handler),
        )
        nums = [allocate_next_episode_number(supa) for _ in range(4)]
        self.assertEqual(nums, [99, 100, 101, 102])
        self.assertEqual(len(set(nums)), 4)

    def test_4_pitch_court_5_to_1_and_youtube_thumbnail_limit(self) -> None:
        seed = FactSeed(
            title="Robbers Cave experiment",
            verified_summary="22 boys split into two camps in 1954 developed fierce hostility until shared crisis goals restored cooperation.",
            source_url="https://en.wikipedia.org/wiki/Robbers_Cave_experiment",
            source_provider="wikipedia",
            year_or_figure="1954",
            pillar_tag="rare_cases",
        )
        # TikTok 5-to-1 court
        winner_tt = run_pitch_court(
            [seed],
            blueprint_id="athar_tiktok_ar",
            pillar_tag="rare_cases",
            feedback_rows=[],
            llm_caller=lambda _sys, _usr: _mock_pitch_court_payload(yt_bad_thumb=False),
        )
        self.assertEqual(winner_tt.blueprint, "athar_tiktok_ar")
        self.assertEqual(len(winner_tt.rejected_alternatives), 4)
        self.assertAlmostEqual(winner_tt.court_score, 9.37, places=2)
        self.assertTrue(winner_tt.outro_question.endswith("؟"))
        for alt in winner_tt.rejected_alternatives:
            self.assertLessEqual(alt.court_score, winner_tt.court_score)
            self.assertTrue(alt.elimination_reason)

        # YouTube 5-to-1 court with valid <= 3 words thumbnail_concept
        winner_yt = run_pitch_court(
            [seed],
            blueprint_id="athar_youtube_ar",
            pillar_tag="rare_cases",
            feedback_rows=[],
            llm_caller=lambda _sys, _usr: _mock_pitch_court_payload(yt_bad_thumb=False),
        )
        self.assertEqual(winner_yt.blueprint, "athar_youtube_ar")
        self.assertIsNotNone(winner_yt.thumbnail_concept)
        self.assertLessEqual(len(winner_yt.thumbnail_concept.split()), 3)

        # Reject > 3 words thumbnail_concept programmatically
        with self.assertRaises(ValueError):
            validate_thumbnail_concept("أربع كلمات طويلة جداً", required=True)
        with self.assertRaises(ValueError):
            run_pitch_court(
                [seed],
                blueprint_id="athar_youtube_ar",
                pillar_tag="rare_cases",
                feedback_rows=[],
                llm_caller=lambda _sys, _usr: _mock_pitch_court_payload(yt_bad_thumb=True),
            )

    def test_5_strict_athar_tiktok_ar_script_validator(self) -> None:
        valid_script = _make_75_word_valid_tiktok_script()
        wc = count_script_narration_words(valid_script)
        self.assertTrue(65 <= wc <= 85, f"Expected 65-85 words, got {wc}")
        rep = validate_athar_tiktok_script(valid_script, strict=True)
        self.assertTrue(rep.passed)

        # (a) Reject author name in narration_text while allowing it in metadata.author
        author_leak_script = _make_75_word_valid_tiktok_script(author_in_narration=True)
        with self.assertRaises(ValueError) as ctx_author:
            validate_athar_tiktok_script(author_leak_script, strict=True)
        self.assertIn("metadata.author", str(ctx_author.exception))

        # Repair strips author name cleanly while preserving metadata.author
        repaired = apply_athar_tiktok_metadata_and_repairs(
            json.loads(json.dumps(author_leak_script)),
            author_name="مظفر شريف",
        )
        self.assertEqual(repaired["metadata"]["author"], "مظفر شريف")
        for sc in repaired["scenes"]:
            self.assertNotIn("مظفر شريف", sc["narration"])

        # (b) Enforce accepted word count range 55-105 (while permitting strong 91-word scripts cleanly)
        short_script = _make_75_word_valid_tiktok_script()
        short_script["scenes"] = short_script["scenes"][:3] + [short_script["scenes"][-1]]
        self.assertLess(count_script_narration_words(short_script), 55)
        with self.assertRaises(ValueError):
            validate_athar_tiktok_script(short_script, strict=True)

        # 91-word script (Run #102 observed length) MUST pass cleanly
        ninety_one_word_script = _make_75_word_valid_tiktok_script()
        ninety_one_word_script["scenes"][2]["narration"] += " وتحولت التفاصيل الصغيرة اليومية داخل المخيم المعزول إلى اختبارات حقيقية للانتماء والضغط الجماعي المتصاعد بين الفريقين كل مساء بلا توقف"
        ninety_one_word_script["scenes"][2]["narration_text"] = ninety_one_word_script["scenes"][2]["narration"]
        ninety_one_word_script["scenes"][2]["displayText"] = ninety_one_word_script["scenes"][2]["narration"]
        ninety_one_word_script["scenes"][2]["spokenText"] = ninety_one_word_script["scenes"][2]["narration"]
        ninety_one_word_script["scenes"][2]["narration_tashkeel"] = ninety_one_word_script["scenes"][2]["narration"]
        wc_91 = count_script_narration_words(ninety_one_word_script)
        self.assertTrue(86 <= wc_91 <= 105, f"Expected 86-105 words, got {wc_91}")
        rep_91 = validate_athar_tiktok_script(ninety_one_word_script, strict=True)
        self.assertTrue(rep_91.passed)

        long_script = _make_75_word_valid_tiktok_script()
        long_script["scenes"][2]["narration"] += (
            " كلمة إضافية متكررة لشرح التجربة النفسية بتفصيل طويل جداً يتجاوز الحد الأقصى المسموح به في الدقيقة "
            "الواحدة بشكل واضح ومفرط مع جمل زائدة متكررة لا تضيف معلومة جديدة داخل السرد القصير أبداً إطلاقاً"
        )
        long_script["scenes"][2]["displayText"] = long_script["scenes"][2]["narration"]
        self.assertGreater(count_script_narration_words(long_script), 105)
        with self.assertRaises(ValueError):
            validate_athar_tiktok_script(long_script, strict=True)

        # (c) Reject missing final debate question
        no_q_script = _make_75_word_valid_tiktok_script()
        no_q_script["outro_question"] = "هذه خلاصة الحكاية."
        no_q_script["scenes"][-1]["narration"] = "التعاون المشترك يحل النزاعات دائماً."
        no_q_script["scenes"][-1]["displayText"] = "التعاون المشترك يحل النزاعات دائماً."
        with self.assertRaises(ValueError):
            validate_athar_tiktok_script(no_q_script, strict=True)

        # (d1) Reject contextual typo trap `وجبة` vs `وجهة`
        typo_script = _make_75_word_valid_tiktok_script(extra_typo=True)
        with self.assertRaises(ValueError) as ctx_typo:
            validate_athar_tiktok_script(typo_script, strict=True)
        self.assertIn("وجبة", str(ctx_typo.exception))
        self.assertIn("وجهة نظر", repair_arabic_orthography("لاحظ وجبة نظر أخرى"))

        # (d2) Reject card-vs-narration numeric mismatch
        num_mismatch = _make_75_word_valid_tiktok_script()
        num_mismatch["scenes"][1]["statData"] = {"value": 99, "unitLabel": "مشاركاً"}
        with self.assertRaises(ValueError) as ctx_num:
            validate_athar_tiktok_script(num_mismatch, strict=True)
        self.assertIn("contradict", str(ctx_num.exception))

        # (d3) Reject genuine card-vs-narration polarity contradiction on matching non-question claim
        pol_mismatch = _make_75_word_valid_tiktok_script()
        pol_mismatch["scenes"][5]["secondaryText"] = "الدماغ لا يصنع العدو أبداً"
        with self.assertRaises(ValueError) as ctx_pol:
            validate_athar_tiktok_script(pol_mismatch, strict=True)
        self.assertIn("Polarity contradiction", str(ctx_pol.exception))

        # (d4) Run #102 Scene08 regression: verbatim question card + earlier negation clause ('ليست') must NOT fail
        scene08_q_script = _make_75_word_valid_tiktok_script()
        q_text = "متى كانت آخر مرة اكتشفت فيها أنك كنت واثقاً من خطأ فادح؟"
        full_scene_narr = f"الثقة ليست دليلاً على الصواب. {q_text}"
        scene08_q_script["scenes"][-1]["id"] = "Scene08"
        scene08_q_script["scenes"][-1]["narration_text"] = full_scene_narr
        scene08_q_script["scenes"][-1]["narration"] = full_scene_narr
        scene08_q_script["scenes"][-1]["displayText"] = full_scene_narr
        scene08_q_script["scenes"][-1]["spokenText"] = full_scene_narr
        scene08_q_script["scenes"][-1]["narration_tashkeel"] = full_scene_narr
        scene08_q_script["scenes"][-1]["hookHeadline"] = q_text
        scene08_q_script["outro_question"] = q_text
        rep_q = validate_athar_tiktok_script(scene08_q_script, strict=True)
        self.assertTrue(rep_q.passed)

        # (d5) Latin '?' -> Arabic '؟' normalization & post-critic narration_text -> displayText caption lock
        punct_script = _make_75_word_valid_tiktok_script()
        punct_script["outro_question"] = "هل تثق بحدسك الآن?"
        punct_script["scenes"][-1]["narration_text"] = "هل تثق بحدسك الآن?"
        punct_script["scenes"][-1]["narration"] = "نص مسودة قديم"
        punct_script["scenes"][-1]["displayText"] = "نص مسودة قديم"
        punct_script["scenes"][-1]["spokenText"] = "هَل تَثِقُ بِحَدسِكَ الآن?"
        punct_script["scenes"][-1]["hookHeadline"] = "هل تثق بحدسك الآن?"
        apply_athar_tiktok_metadata_and_repairs(punct_script)
        self.assertEqual(punct_script["scenes"][-1]["displayText"], "هل تثق بحدسك الآن؟")
        self.assertEqual(punct_script["scenes"][-1]["hookHeadline"], "هل تثق بحدسك الآن؟")
        self.assertTrue(punct_script["outro_question"].endswith("؟"))

    def test_6_manual_approval_gate_halts_and_rejection_note_learning(self) -> None:
        captured_prompts: list[str] = []
        persisted_rows: list[dict] = []

        feedback_db_rows = [
            {
                "id": "pitch-rej-1",
                "blueprint": "athar_tiktok_ar",
                "pillar_tag": "rare_cases",
                "title": "عشر نصائح للنجاح في الصباح",
                "angle": "نصائح تقليدية",
                "status": "rejected",
                "rejection_note": "أسلوب تنمية بشرية ممل بدون واقعة حقيقية صادمة",
            },
            {
                "id": "pitch-app-1",
                "blueprint": "athar_tiktok_ar",
                "pillar_tag": "rare_cases",
                "title": "تجربة التطابق الصامت 1951",
                "angle": "قصة حقيقية أولاً ثم الآلية",
                "status": "approved",
                "rejection_note": None,
            },
        ]

        def supa_handler(request: httpx.Request) -> httpx.Response:
            url_str = str(request.url)
            if request.method == "GET" and "/rest/v1/editorial_blacklist" in url_str:
                return httpx.Response(200, json=[{"term": "روبرت غرين", "active": True}])
            if request.method == "GET" and "/rest/v1/episodes" in url_str:
                return httpx.Response(200, json=[])
            if request.method == "GET" and "/rest/v1/editorial_pitches" in url_str:
                return httpx.Response(200, json=feedback_db_rows)
            if request.method == "POST" and "/rest/v1/editorial_pitches" in url_str:
                body = json.loads(request.content.decode("utf-8"))
                persisted_rows.append(body)
                return httpx.Response(201, json=[{"id": "new-pitch-uuid-001", **body}])
            return httpx.Response(404)

        supa = SupabaseEditorialClient(
            "https://demo.supabase.co",
            "service-role-secret",
            transport=httpx.MockTransport(supa_handler),
        )
        seed = FactSeed(
            title="Robbers Cave experiment",
            verified_summary="In 1954 twenty-two boys developed intergroup rivalry until shared goals restored cooperation.",
            source_url="https://en.wikipedia.org/wiki/Robbers_Cave_experiment",
            source_provider="wikipedia",
            year_or_figure="1954",
            pillar_tag="rare_cases",
        )

        def capture_llm(sys_p: str, usr_p: str) -> dict:
            captured_prompts.append(usr_p)
            return _mock_pitch_court_payload(yt_bad_thumb=False)

        self.assertEqual(resolve_approval_mode("manual"), "manual")
        gate_manual = run_pitch_court_and_gate(
            [seed],
            blueprint_id="athar_tiktok_ar",
            pillar_tag="rare_cases",
            approval_mode="manual",
            supabase_client=supa,
            llm_caller=capture_llm,
        )
        self.assertTrue(gate_manual.halted)
        self.assertEqual(gate_manual.status, "pending_approval")
        self.assertEqual(gate_manual.pitch_id, "new-pitch-uuid-001")
        self.assertEqual(persisted_rows[0]["status"], "pending_approval")
        self.assertEqual(len(persisted_rows[0]["rejected_alternatives"]), 4)
        # Verify prior rejection_note was injected into Pitch Court prompt
        self.assertTrue(captured_prompts)
        self.assertIn("أسلوب تنمية بشرية ممل بدون واقعة حقيقية صادمة", captured_prompts[0])

        # Auto mode clears pipeline immediately with status='approved'
        gate_auto = run_pitch_court_and_gate(
            [seed],
            blueprint_id="athar_tiktok_ar",
            pillar_tag="rare_cases",
            approval_mode="auto",
            supabase_client=supa,
            llm_caller=capture_llm,
        )
        self.assertFalse(gate_auto.halted)
        self.assertEqual(gate_auto.status, "approved")
        self.assertEqual(persisted_rows[1]["status"], "approved")

    def test_7_sql_migration_requirements_and_cloud_director_integration(self) -> None:
        sql_path = REPO_ROOT / "supabase" / "migrations" / "20261213_editorial_approval_gate.sql"
        self.assertTrue(sql_path.is_file())
        sql_txt = sql_path.read_text(encoding="utf-8")
        for required_tok in (
            "editorial_pitches",
            "rejected_alternatives",
            "rejection_note",
            "pending_approval",
            "editorial_blacklist",
            "قوانين القوة الـ 48",
            "next_episode_number()",
            "episode_file_number_seq",
        ):
            self.assertIn(required_tok, sql_txt)

        req_txt = (REPO_ROOT / "requirements.txt").read_text(encoding="utf-8")
        self.assertIn("Pillow", req_txt)
        self.assertIn("opencv-python-headless", req_txt)
        self.assertIn("httpx", req_txt)

        # Verify cloud_director.postprocess_director_output emits metadata.author and strips author from audio
        raw_tiktok = _make_75_word_valid_tiktok_script(author_in_narration=True)
        raw_tiktok["title"] = "كيف يصنع العقل عدواً"
        raw_tiktok["author_ar"] = "مظفر شريف"
        processed = cloud_director.postprocess_director_output(
            raw_tiktok,
            slug="test-editorial-tiktok",
            platform="tiktok",
            target_duration_sec=30,
            user_prompt="تجربة المعسكر",
            pillar_tag="rare_cases",
        )
        sj = processed["script_json"]
        self.assertEqual(sj["metadata"]["author"], "مظفر شريف")
        self.assertEqual(sj["metadata"]["pillar_tag"], "rare_cases")
        for sc in sj["scenes"]:
            self.assertNotIn("مظفر شريف", sc["narration"])
            self.assertNotIn("مظفر شريف", sc["narration_tashkeel"])

    def test_8_smart_auto_repair_for_scene02_card_vs_narration_numeric_mismatch(self) -> None:
        # (a) Genuine Scene02 [2.0] vs [22.0] mismatch is deterministically repaired without touching narration_text
        script = _make_75_word_valid_tiktok_script()
        scene02_narr = "قُسّم اثنان وعشرون فتىً داخل معسكر صيفي معزول دون أي سبب حقيقي."
        script["scenes"][1]["narration"] = scene02_narr
        script["scenes"][1]["narration_text"] = scene02_narr
        script["scenes"][1]["displayText"] = scene02_narr
        script["scenes"][1]["spokenText"] = scene02_narr
        script["scenes"][1]["narration_tashkeel"] = scene02_narr
        script["scenes"][1]["statData"] = {"value": 2, "unitLabel": "مشاركاً"}
        script["scenes"][1]["hookHeadline"] = "2 فتيان في المعسكر"

        with self.assertRaises(ValueError) as raw_ctx:
            validate_athar_tiktok_script(script, strict=True)
        self.assertIn("Scene02", str(raw_ctx.exception))
        self.assertIn("[2.0]", str(raw_ctx.exception))
        self.assertIn("[22.0]", str(raw_ctx.exception))

        repaired = apply_athar_tiktok_metadata_and_repairs(json.loads(json.dumps(script)))
        rep_after = validate_athar_tiktok_script(repaired, strict=True)
        self.assertTrue(rep_after.passed)
        self.assertEqual(repaired["scenes"][1]["statData"]["value"], 22)
        self.assertNotIn("2 ", repaired["scenes"][1]["hookHeadline"])
        self.assertEqual(repaired["scenes"][1]["narration_text"], scene02_narr)
        self.assertEqual(repaired["scenes"][1]["narration_tashkeel"], scene02_narr)
        self.assertEqual(repaired["scenes"][1]["spokenText"], scene02_narr)
        self.assertEqual(repaired["scenes"][1]["narration"], "قسم اثنان وعشرون فتى داخل معسكر صيفي معزول دون أي سبب حقيقي.")

        # (b) Benign dual-group wording ("مجموعتين") and step/phase indices ("1.", "المرحلة 2") do not falsely fail
        benign_script = _make_75_word_valid_tiktok_script()
        benign_script["scenes"][1]["statData"] = {"value": 2, "unitLabel": "مجموعات"}
        benign_script["scenes"][2]["secondaryText"] = "المرحلة 2: تصاعد العداء"
        benign_script["scenes"][4]["steps"] = ["1. اكسر العزلة بهدف مشترك", "2. حوّل الصراع إلى تعاون عملي"]
        benign_rep = validate_athar_tiktok_script(benign_script, strict=True)
        self.assertTrue(benign_rep.passed)

        # (c) cloud_director.validate_and_repair_athar_tiktok_script auto-recovers Scene02 [2.0] vs [22.0] cleanly
        director_script = json.loads(json.dumps(script))
        director_rep = cloud_director.validate_and_repair_athar_tiktok_script(
            director_script,
            api_key="",
            author_name="مظفر شريف",
            outro_question=director_script["outro_question"],
        )
        self.assertTrue(director_rep.passed)
        self.assertEqual(director_script["scenes"][1]["statData"]["value"], 22)
        self.assertEqual(director_script["scenes"][1]["narration_text"], scene02_narr)

        # (d) Optional Gemini repair retry recovers remaining non-numeric validation issues (e.g. polarity mismatch)
        pol_script = _make_75_word_valid_tiktok_script()
        pol_script["scenes"][5]["secondaryText"] = "الدماغ لا يصنع العدو أبداً"
        fixed_scenes = json.loads(json.dumps(pol_script["scenes"]))
        fixed_scenes[5]["secondaryText"] = "آلية الانتماء في الدماغ"
        gemini_calls: list[str] = []
        orig_call_flash = cloud_director.call_gemini_flash
        try:
            def _mock_repair_flash(prompt: str, _key: str) -> dict:
                gemini_calls.append(prompt)
                return {"outro_question": pol_script["outro_question"], "scenes": fixed_scenes}

            cloud_director.call_gemini_flash = _mock_repair_flash
            pol_rep = cloud_director.validate_and_repair_athar_tiktok_script(
                pol_script,
                api_key="dummy-key",
                author_name="مظفر شريف",
                outro_question=pol_script["outro_question"],
            )
            self.assertTrue(pol_rep.passed)
            self.assertEqual(len(gemini_calls), 1)
            self.assertEqual(pol_script["scenes"][5]["secondaryText"], "آلية الانتماء في الدماغ")
        finally:
            cloud_director.call_gemini_flash = orig_call_flash


if __name__ == "__main__":
    unittest.main()
