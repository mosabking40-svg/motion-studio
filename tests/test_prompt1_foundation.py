"""Comprehensive unit & integration test suite for Athar Studio Prompt 1 (Foundation).

Covers:
1. Automated primary-source hunter (`SourceDossier` with Wikipedia deep extracts, arXiv, PsycArXiv, Wikimedia quotes)
2. Persistent `AntiClicheMemory` JSON store + optional Supabase sync hook (published topics + user-killed angles)
3. Dual-track Arabic `display_text` vs `tts_text` separation & homograph diacritics (`بَصَلَة`, `دَيْن`, `عَقْد`, `عِلْم`)
4. Strict data hygiene (zero title-in-bullets, semantically verified `polarity: "positive" | "negative"`)
5. Beat-level `motion_beats` schema, all 11 visual modes & 2-3s density validator
6. 3-Agent Adversarial Viral Loop (`HUNTER -> WRITER -> EXECUTIONER`, `max_passes <= 2`) for BOTH
   `youtube_master` (650-950 words, 5 chapters, re-hooks, 3 spinoffs, 3 Test & Compare covers) and
   `tiktok_viral` (115-155 words, silence_intro 0:00-0:06, debate closer)
7. `engine.audio.word_aligner` millisecond word timestamps, `trigger_sec` binding,
   exact `music_drop_sec` at end of `silence_intro` sentence (never mid-word), spinoff bounds,
   and logged `proportional_fallback`
8. Zero active `edge-tts` calls & upgraded Gemini TTS mastering parameters (`1.06`, `1.10`, `-14 LUFS`, `0.20s` cap)
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
import re
import sys
import tempfile
import unittest

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from engine.audio import (  # noqa: E402
    align_audio_to_manifest,
    compute_music_drop_sec,
)
from engine.editorial import (  # noqa: E402
    VALID_MOTION_VISUAL_MODES,
    AntiClicheMemory,
    ExecutionerAgent,
    HunterAgent,
    RareFactHunter,
    SourceDossier,
    WriterAgent,
    build_display_text,
    build_tts_text,
    check_title_not_repeated_in_first_item,
    classify_comparison_polarity,
    count_arabic_narration_words,
    detect_spelled_out_numbers_in_display,
    enforce_homograph_diacritics,
    parse_wikimedia_quotes_response,
    parse_wikipedia_deep_extract_response,
    run_adversarial_viral_loop,
    synthesize_scene_motion_beats,
    validate_motion_beats_density,
    verify_comparison_item_polarity,
    verify_dual_track_hygiene,
    verify_tts_homograph_diacritics,
)
import cloud_director  # noqa: E402


SAMPLE_DEEP_WIKI_JSON = {
    "query": {
        "pages": {
            "101": {
                "pageid": 101,
                "title": "Tulip mania",
                "fullurl": "https://en.wikipedia.org/wiki/Tulip_mania",
                "extract": (
                    "Tulip mania was a period during the Dutch Golden Age when contract prices for some bulbs "
                    "of the recently introduced tulip reached extraordinarily high levels. Between 1634 and 1637, "
                    "speculators traded futures contracts inside taverns in Amsterdam and Haarlem. At the peak in "
                    "February 1637, a single Semper Augustus bulb sold for over 5,000 guilders, comparable to a "
                    "canal house. Within weeks, prices collapsed by more than 90% and futures contracts turned "
                    "nearly worthless, leaving unpaid debt across Dutch guilds."
                ),
            }
        }
    }
}

SAMPLE_WIKI_REST_SEARCH = {
    "pages": [
        {
            "key": "Tulip_mania",
            "title": "Tulip mania",
            "description": "1637 speculative bubble in Holland",
            "excerpt": "Tulip mania peaked in 1637 before bulb prices dropped 90% in weeks.",
        }
    ]
}

SAMPLE_ARXIV_XML = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2501.00412v1</id>
    <published>2025-01-12T10:00:00Z</published>
    <title>Social Proof Cascades and Asset Bubble Formation</title>
    <summary>Controlled market experiments with 360 participants show herding amplifies speculative mispricing by 300% before sudden coordination crashes.</summary>
    <author><name>Clara Jensen</name></author>
    <link href="https://arxiv.org/abs/2501.00412v1" rel="alternate" type="text/html"/>
    <category term="q-fin.EC"/>
  </entry>
</feed>
"""

SAMPLE_PSYCARXIV_JSON = {
    "data": [
        {
            "id": "b7z2m",
            "attributes": {
                "title": "Status Anxiety Drives Speculative Overbidding",
                "description": "Evidence across 280 adults shows fear of missing out doubles reckless debt exposure during rapid price surges.",
                "date_published": "2024-11-04T00:00:00Z",
                "tags": ["behavioral economics", "bubbles"],
            },
            "links": {"html": "https://osf.io/preprints/psyarxiv/b7z2m"},
        }
    ]
}

SAMPLE_WIKIQUOTE_SEARCH = {
    "query": {"search": [{"title": "Charles Mackay"}]}
}

SAMPLE_WIKIQUOTE_PAGE = {
    "query": {
        "pages": {
            "55": {
                "pageid": 55,
                "title": "Charles Mackay",
                "fullurl": "https://en.wikiquote.org/wiki/Charles_Mackay",
                "extract": (
                    "== Quotes ==\n"
                    "* Men, it has been well said, think in herds; it will be seen that they go mad in herds in 1841.\n"
                    "* Money has often been a cause of the delusion of multitudes.\n"
                ),
            }
        }
    }
}


def _build_mock_dossier() -> SourceDossier:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "en.wikipedia.org/w/api.php" in url:
            return httpx.Response(200, json=SAMPLE_DEEP_WIKI_JSON)
        if "en.wikipedia.org/w/rest.php/v1/search/page" in url:
            return httpx.Response(200, json=SAMPLE_WIKI_REST_SEARCH)
        if "en.wikipedia.org/api/rest_v1/page/summary" in url:
            return httpx.Response(
                200,
                json={
                    "type": "standard",
                    "title": "Tulip mania",
                    "description": "1637 Dutch bubble",
                    "extract": SAMPLE_DEEP_WIKI_JSON["query"]["pages"]["101"]["extract"],
                    "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Tulip_mania"}},
                },
            )
        if "export.arxiv.org" in url:
            return httpx.Response(200, text=SAMPLE_ARXIV_XML)
        if "api.osf.io/v2/preprints" in url:
            return httpx.Response(200, json=SAMPLE_PSYCARXIV_JSON)
        if "en.wikiquote.org/w/api.php" in url and "list=search" in url:
            return httpx.Response(200, json=SAMPLE_WIKIQUOTE_SEARCH)
        if "en.wikiquote.org/w/api.php" in url:
            return httpx.Response(200, json=SAMPLE_WIKIQUOTE_PAGE)
        return httpx.Response(200, json={"query": {"pages": {}}})

    hunter = RareFactHunter(
        timeout_sec=5.0,
        max_retries=2,
        backoff_schedule=(0.01,),
        transport=httpx.MockTransport(handler),
        sleep_fn=lambda _d: None,
    )
    return hunter.build_source_dossier(
        "money_psychology",
        topic_query="Tulip mania 1637",
        per_provider_limit=2,
        require_anchor=True,
    )


def _build_valid_youtube_master_draft() -> dict:
    """Build a valid 5-chapter `youtube_master` draft (~720 words, short punchy sentences, zero leaks)."""
    scene_specs = [
        (
            "Scene01", 1, True, False, 9.0,
            "في 1634 باع تاجر بيته مقابل بصلة واحدة. لكن السعر انهار إلى الصفر في 1637.",
            "فِي ألفٍ وسِتِّمِئَةٍ وأَربَعَةٍ وثَلاثِينَ بَاعَ تَاجِرٌ بَيتَهُ مُقَابِلَ بَصَلَةٍ وَاحِدَة. لَكِنَّ السِّعرَ انهَارَ إِلَى الصِّفْرِ فِي ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِين.",
            "انهار",
        ),
        (
            "Scene02", 1, False, False, 10.0,
            "لم تكن هذه القصة عن الزهور. كانت عن وهم الثروة السريعة. السوق لا يبيع الشيء أبدا. السوق يبيع خوفك من الخسارة.",
            "لَم تَكُن هَذِهِ القِصَّةُ عَنِ الزُّهُور. كَانَت عَن وَهمِ الثَّروَةِ السَّرِيعَة. السُّوقُ لا يَبِيعُ الشَّيءَ أَبَدًا. السُّوقُ يَبِيعُ خَوفَكَ مِنَ الخَسَارَة.",
            "السوق",
        ),
        (
            "Scene03", 2, False, False, 24.0,
            "في هولندا تجمع التجار داخل حانات أمستردام. بدأ البيع بورقة فقط. التاجر لا يلمس البصلة أبدا. هو يشتري عقدا مؤجلا على الورق. ارتفعت الأسعار بنسبة 300% خلال أشهر قليلة. دخل الحرفيون والخبازون إلى اللعبة. ظن الجميع أن السعر سيصعد دائما. هذا فخ الديون الصامت. كل عقد جديد كان يحمل دينا مخفيا.",
            "فِي هُولَندَا تَجَمَّعَ التُّجَّارُ دَاخِلَ حَانَاتِ أَمسْتِردَام. بَدَأَ البَيعُ بِوَرَقَةٍ فَقَط. التَّاجِرُ لا يَلمِسُ البَصَلَةَ أَبَدًا. هُوَ يَشتَرِي عَقْدًا مُؤَجَّلًا عَلَى الوَرَق. ارتَفَعَتِ الأَسعَارُ بِنِسبَةِ ثَلَاثِمِئَةٍ فِي المِئَة خِلَالَ أَشهُرٍ قَلِيلَة. دَخَلَ الحِرَفِيُّونَ وَالخَبَّازُونَ إِلَى اللُّعبَة. ظَنَّ الجَمِيعُ أَنَّ السِّعرَ سَيَصعَدُ دَائِمًا. هَذَا فَخُّ الدُّيُونِ الصَّامِت. كُلُّ عَقْدٍ جَدِيدٍ كَانَ يَحمِلُ دَيْنًا مَخفِيًّا.",
            "300%",
        ),
        (
            "Scene04", 2, False, True, 24.0,
            "لكن السؤال الأهم هنا واضح جدا. لماذا يدفع شخص عاقل ثمن منزل مقابل زهرة؟ لأن عقله لا يقيس القيمة. عقله يراقب جاره فقط. حين يربح الجار يغضب العقل. يضغط الخوف من الفوات بقوة. فيتحول الشراء إلى هروب من العار. هنا يبدأ الانهيار النفسي قبل انهيار السوق. الدليل العلمي يثبت ذلك بدقة.",
            "لَكِنَّ السُّؤَالَ الأَهَمَّ هُنَا وَاضِحٌ جِدًّا. لِمَاذَا يَدفَعُ شَخصٌ عَاقِلٌ ثَمَنَ مَنزِلٍ مُقَابِلَ زَهرَة؟ لِأَنَّ عَقلَهُ لا يَقِيسُ القِيمَة. عَقلُهُ يُرَاقِبُ جَارَهُ فَقَط. حِينَ يَربَحُ الجَارُ يَغضَبُ العَقْل. يَضغَطُ الخَوفُ مِنَ الفَوَاتِ بِقُوَّة. فَيَتَحَوَّلُ الشِّرَاءُ إِلَى هُرُوبٍ مِنَ العَار. هُنَا يَبدَأُ الِانهِيَارُ النَّفسِيُّ قَبلَ انهِيَارِ السُّوق. الدَّلِيلُ العِلمِيُّ يُثبِتُ ذَلِكَ بِدِقَّة.",
            "منزل",
        ),
        (
            "Scene05", 3, False, False, 30.0,
            "أجرى الباحثون تجربة على 360 مشاركا. راقبوا قراراتهم داخل سوق مالي تجريبي. عندما رأى المشاركون الآخرين يشترون تضاعف الخطأ بنسبة 300%. هذه الآلية تسمى عدوى القطيع. في فبراير 1637 حضر مزاد في هارلم. عرض البائع بصلة واحدة بسعر خيالي. ساد الصمت داخل القاعة فجأة. لم يرفع أحد يده للشراء. خلال أيام هوت الأسعار بنسبة 90%. تحولت العقود إلى أوراق بلا قيمة. انكشف الوهم أمام الجميع دفعة واحدة.",
            "أَجرَى البَاحِثُونَ تَجرِبَةً عَلَى ثَلَاثِمِئَةٍ وسِتِّينَ مُشَارِكًا. رَاقَبُوا قَرَارَاتِهِم دَاخِلَ سُوقٍ مَالِيٍّ تَجرِيبِيّ. عِندَمَا رَأَى المُشَارِكُونَ الآخَرِينَ يَشتَرُونَ تَضَاعَفَ الخَطَأُ بِنِسبَةِ ثَلَاثِمِئَةٍ فِي المِئَة. هَذِهِ الآلِيَّةُ تُسَمَّى عَدوَى القَطِيع. فِي فِبرَايِر ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِينَ حَضَرَ مَزَادٌ فِي هَارلِم. عَرَضَ البَائِعُ بَصَلَةً وَاحِدَةً بِسِعرٍ خَيَالِيّ. سَادَ الصَّمتُ دَاخِلَ القَاعَةِ فَجأَة. لَم يَرفَع أَحَدٌ يَدَهُ لِلشِّرَاء. خِلَالَ أَيَّامٍ هَوَتِ الأَسعَارُ بِنِسبَةِ تِسعِينَ فِي المِئَة. تَحَوَّلَتِ العُقُودُ إِلَى أَورَاقٍ بِلَا قِيمَة. انكَشَفَ الوَهمُ أَمَامَ الجَمِيعِ دَفعَةً وَاحِدَة.",
            "90%",
        ),
        (
            "Scene06", 3, False, True, 30.0,
            "هنا مفارقة أخرى لا ينتبه لها أحد. البنوك والمحاكم رفضت إنقاذ المقامرين. تحول كل عقد إلى دين معدوم. خسارة 1.3 مليار دولار بالمعيار الحديث لا تحتاج حربا. تحتاج فقط إلى جماعة تقنع نفسها بالثراء. المال لم يختف في الهواء. المال انتقل من المتأخر إلى المبكر. العقل الجمعي يصنع السعر أولا. ثم يخترع التبرير المنطقي بعد الشراء. هذا ما كشفته سجلات 1637 بدقة.",
            "هُنَا مُفَارَقَةٌ أُخرَى لا يَنتَبِهُ لَهَا أَحَد. البُنُوكُ والمَحَاكِمُ رَفَضَت إِنقَاذَ المُقَامِرِين. تَحَوَّلَ كُلُّ عَقْدٍ إِلَى دَيْنٍ مَعدُوم. خَسَارَةُ وَاحِدٍ وثَلَاثَةٍ مِن عَشَرَة مِليَار دُولَار بِالمِعيَارِ الحَدِيثِ لا تَحتَاجُ حَربًا. تَحتَاجُ فَقَط إِلَى جَمَاعَةٍ تُقنِعُ نَفسَهَا بِالثَّرَاء. المَالُ لَم يَختَفِ فِي الهَوَاء. المَالُ انتَقَلَ مِنَ المُتَأَخِّرِ إِلَى المُبَكِّر. العَقْلُ الجَمعِيُّ يَصنَعُ السِّعرَ أَوَّلًا. ثُمَّ يَختَرِعُ التَّبرِيرَ المَنطِقِيَّ بَعدَ الشِّرَاء. هَذَا مَا كَشَفَتهُ سِجِلَّاتُ ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِينَ بِدِقَّة.",
            "عَقْد",
        ),
        (
            "Scene07", 4, False, True, 32.0,
            "انظر الآن إلى هاتفك كل يوم. نفس الفخ يعود بأسماء جديدة. سهم يرتفع بسرعة مذهلة. عملة رقمية يتحدث عنها الجميع. دورة ثراء يعدك بها غريب. أنت لا تشتري أصلا حقيقيا. أنت تشتري تذكرة دخول إلى الضجيج. عندما يصبح السائق والجار خبراء في السوق، اقترب الانفجار. الفرق بين 1637 واليوم هو الشاشة فقط. نفس الغريزة القديمة تحكم القرار المالي. الخوف من الندم أقوى من الخوف من الخسارة.",
            "انظُرِ الآنَ إِلَى هَاتِفِكَ كُلَّ يَوم. نَفسُ الفَخِّ يَعُودُ بِأَسمَاءٍ جَدِيدَة. سَهمٌ يَرتَفِعُ بِسُرعَةٍ مُذهِلَة. عُملَةٌ رَقمِيَّةٌ يَتَحَدَّثُ عَنهَا الجَمِيع. دَورَةُ ثَرَاءٍ يَعِدُكَ بِهَا غَرِيب. أَنتَ لا تَشتَرِي أَصلًا حَقِيقِيًّا. أَنتَ تَشتَرِي تَذكِرَةَ دُخُولٍ إِلَى الضَّجِيج. عِندَمَا يُصبِحُ السَّائِقُ وَالجَارُ خُبَرَاءَ فِي السُّوقِ اقتَرَبَ الِانفِجَار. الفَرقُ بَينَ ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِينَ وَاليَومِ هُوَ الشَّاشَةُ فَقَط. نَفسُ الغَرِيزَةِ القَدِيمَةِ تَحكُمُ القَرَارَ المَالِيّ. الخَوفُ مِنَ النَّدَمِ أَقوَى مِنَ الخَوفِ مِنَ الخَسَارَة.",
            "الفجوة",
        ),
        (
            "Scene08", 4, False, False, 32.0,
            "الفجوة بين الثروة الحقيقية والضجيج بسيطة جدا. الثروة تنمو بصمت لسنوات طويلة. الفقاعة تصرخ في كل مجلس. كلما زاد الصراخ قل الأمان. حين يبيع الناس الخوف تشتري الفرص. حين يبيع الناس الحلم تشتري الخروج. راقب سلوك القطيع لا كلام الخبراء. القطيع يدخل في القمة دائما. ويخرج في القاع باكيا. هذه القاعدة تكررت عبر 4 قرون كاملة.",
            "الفَجوَةُ بَينَ الثَّروَةِ الحَقِيقِيَّةِ وَالضَّجِيجِ بَسِيطَةٌ جِدًّا. الثَّروَةُ تَنمُو بِصَمتٍ لِسَنَوَاتٍ طَوِيلَة. الفُقَّاعَةُ تَصرُخُ فِي كُلِّ مَجلِس. كُلَّمَا زَادَ الصُّرَاخُ قَلَّ الأَمَان. حِينَ يَبِيعُ النَّاسُ الخَوفَ تَشتَرِي الفُرَص. حِينَ يَبِيعُ النَّاسُ الحُلمَ تَشتَرِي الخُرُوج. رَاقِب سُلُوكَ القَطِيعِ لا كَلَامَ الخُبَرَاء. القَطِيعُ يَدخُلُ فِي القِمَّةِ دَائِمًا. وَيَخرُجُ فِي القَاعِ بَاكِيًا. هَذِهِ القَاعِدَةُ تَكَرَّرَت عَبرَ أَربَعَةِ قُرُونٍ كَامِلَة.",
            "الفقاعة",
        ),
        (
            "Scene09", 4, False, True, 32.0,
            "الأبحاث السلوكية تقيس هذا الخلل بدقة. قلق المكانة يضاعف المخاطرة مرتين. الشخص لا يريد المال لذاته. يريد أن لا يبدو متأخرا عن أقرانه. لذلك يقترض مبلغا لا يحتمله. ويعلق مصيره بسعر اليوم القادم. ثم ينتظر معجزة تنقذه من السقوط. المعجزة لا تأتي في الأسواق المحمومة. تأتي فقط لحظة الفحص البارد. قبل التوقيع على أي عقد اسأل نفسك. هل سأشتري هذا الشيء في صمت تام؟",
            "الأَبحَاثُ السُّلُوكِيَّةُ تَقِيسُ هَذَا الخَلَلَ بِدِقَّة. قَلَقُ المَكَانَةِ يُضَاعِفُ المُخَاطَرَةَ مَرَّتَين. الشَّخصُ لا يُرِيدُ المَالَ لِذَاتِه. يُرِيدُ أَن لا يَبدُوَ مُتَأَخِّرًا عَن أَقرَانِه. لِذَلِكَ يَقتَرِضُ مَبلَغًا لا يَحتَمِلُه. وَيُعَلِّقُ مَصِيرَهُ بِسِعرِ اليَومِ القَادِم. ثُمَّ يَنتَظِرُ مُعجِزَةً تُنقِذُهُ مِنَ السُّقُوط. المُعجِزَةُ لا تَأتِي فِي الأَسوَاقِ المَحمُومَة. تَأتِي فَقَط لَحظَةَ الفَحصِ البَارِد. قَبلَ التَّوقِيعِ عَلَى أَيِّ عَقْدٍ اسأَل نَفسَك. هَل سَأَشتَرِي هَذَا الشَّيءَ فِي صَمتٍ تَامّ؟",
            "المكانة",
        ),
        (
            "Scene10", 5, False, False, 24.0,
            "احفظ قاعدة واحدة فقط قبل أي قرار. إذا اختفى سعر اليوم، هل يبقى للشيء فائدة؟ إن كانت الإجابة لا فأنت داخل فقاعة. أغلق الشاشة فورا. عد إلى الأرقام الباردة. انتظر حتى يهدأ الضجيج حولك. السوق يعاقب العجلة بصرامة دائما. لا تدخل لعبة يصنعها خوفك.",
            "احفَظ قَاعِدَةً وَاحِدَةً فَقَط قَبلَ أَيِّ قَرَار. إِذَا اختَفَى سِعرُ اليَومِ هَل يَبقَى لِلشَّيءِ فَائِدَة؟ إِن كَانَتِ الإِجَابَةُ لا فَأَنتَ دَاخِلَ فُقَّاعَة. أَغلِقِ الشَّاشَةَ فَورًا. عُد إِلَى الأَرقَامِ البَارِدَة. انتَظِر حَتَّى يَهدَأَ الضَّجِيجُ حَولَك. السُّوقُ يُعَاقِبُ العَجَلَةَ بِصَرَامَةٍ دَائِمًا. لا تَدخُل لُعبَةً يَصنَعُهَا خَوفُك.",
            "الضجيج",
        ),
        (
            "Scene11", 5, False, False, 16.0,
            "راقب القيمة قبل السعر. القطيع يلاحق الصدى. وأنت لا تحتاج أن تسبق الجميع. تحتاج فقط ألا تنهار معهم. هذه قاعدة 1637 القاسية. كل فقاعة تنتهي بنفس السقوط الصامت.",
            "رَاقِبِ القِيمَةَ قَبلَ السِّعر. القَطِيعُ يُلَاحِقُ الصَّدَى. وَأَنتَ لا تَحتَاجُ أَن تَسبِقَ الجَمِيع. تَحتَاجُ فَقَط أَلَّا تَنهَارَ مَعَهُم. هَذِهِ قَاعِدَةُ ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِينَ القَاسِيَة. كُلُّ فُقَّاعَةٍ تَنتَهِي بِنَفسِ السُّقُوطِ الصَّامِت.",
            "القيمة",
        ),
        (
            "Scene12", 5, False, False, 10.0,
            "السؤال الحقيقي اليوم واحد. كم مرة اشتريت الخوف باسم الفرصة؟ كل صفقة تحسمها الأرقام لا الضجيج. اصمد حين يركض الجميع.",
            "السُّؤَالُ الحَقِيقِيُّ اليَومَ وَاحِد. كَم مَرَّةً اشتَرَيتَ الخَوفَ بِاسمِ الفُرصَة؟ كُلُّ صَفقَةٍ تَحسِمُهَا الأَرقَامُ لا الضَّجِيج. اصمُد حِينَ يَركُضُ الجَمِيع.",
            "الفرصة",
        ),
        (
            "Scene13", 3, False, False, 24.0,
            "لنتأمل أرقام التجارة اليومية حينئذ. ارتفع السعر من 10 إلى 300 ثم هوى سريعا. كان الناس يرهنون أدوات عملهم. باع فلاحون محاصيلهم لشراء ورقة مؤجلة. لم يسأل أحد من أين يأتي الربح التالي. حين ينقطع المشتري الأخير يسقط البرج كله. هذا علم الاقتصاد السلوكي المبكر. كل رهان بلا إنتاج يستهلك نفسه. ثم يترك وراءه ديونا ثقيلة.",
            "لِنَتَأَمَّل أَرقَامَ التِّجَارَةِ اليَومِيَّةِ حِينَئِذ. ارتَفَعَ السِّعرُ مِن عَشَرَةٍ إِلَى ثَلَاثِمِئَةٍ ثُمَّ هَوَى سَرِيعًا. كَانَ النَّاسُ يَرهَنُونَ أَدَوَاتِ عَمَلِهِم. بَاعَ فَلَّاحُونَ مَحَاصِيلَهُم لِشِرَاءِ وَرَقَةٍ مُؤَجَّلَة. لَم يَسأَل أَحَدٌ مِن أَينَ يَأتِي الرِّبحُ التَّالِي. حِينَ يَنقَطِعُ المُشتَرِي الأَخِيرُ يَسقُطُ البُرجُ كُلُّه. هَذَا عِلْمُ الِاقتِصَادِ السُّلُوكِيِّ المُبَكِّر. كُلُّ رِهَانٍ بِلَا إِنتَاجٍ يَستَهلِكُ نَفسَه. ثُمَّ يَترُكُ وَرَاءَهُ دُيُونًا ثَقِيلَة.",
            "300",
        ),
        (
            "Scene14", 4, False, False, 24.0,
            "في المرة القادمة التي تسمع فيها وعدا سهلا توقف. اسأل عن الخسارة قبل الربح. راجع الدليل لا الحماس. القاعدة بسيطة وواضحة. كل عرض يخشى الانتظار هو فخ محكم. القرار الهادي يصنع فارقا ضخما. احفظ عقلك من ضغط الجماعة. الثبات يربح دائما بعد سقوط الموجة. هذا الدرس عمره 400 عام تقريبا.",
            "فِي المَرَّةِ القَادِمَةِ الَّتِي تَسمَعُ فِيهَا وَعدًا سَهلًا تَوَقَّف. اسأَل عَنِ الخَسَارَةِ قَبلَ الرِّبح. رَاجِعِ الدَّلِيلَ لا الحَمَاس. القَاعِدَةُ بَسِيطَةٌ ووُاضِحَة. كُلُّ عَرضٍ يَخشَى الِانتِظَارَ هُوَ فَخٌّ مُحكَم. القَرَارُ الهَادِي يَصنَعُ فَارِقًا ضَخمًا. احفَظ عَقلَكَ مِن ضَغطِ الجَمَاعَة. الثَّبَاتُ يَربَحُ دَائِمًا بَعدَ سُقُوطِ المَوجَة. هَذَا الدَّرسُ عُمرُهُ أَربَعُمِئَةِ عَامٍ تَقرِيبًا.",
            "400",
        ),
        (
            "Scene15", 5, False, False, 18.0,
            "تتكرر القصة لأن العقل البشري لم يتغير. تتغير العملات وتتغير المنصات فقط. يظل الطمع واحدا منذ 1637. ويظل الفحص البارد سلاحك الوحيد. افحص الفائدة. افحص الديون. افحص المشتري التالي. ثم قرر بهدوء.",
            "تَتَكَرَّرُ القِصَّةُ لِأَنَّ العَقلَ البَشَرِيَّ لَم يَتَغَيَّر. تَتَغَيَّرُ العُمُلَاتُ وتَتَغَيَّرُ المِنَصَّاتُ فَقَط. يَظَلُّ الطَّمَعُ وَاحِدًا مُنذُ ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِين. ويَظَلُّ الفَحصُ البَارِدُ سِلَاحَكَ الوَحِيد. افحَصِ الفَائِدَة. افحَصِ الدُّيُون. افحَصِ المُشتَرِيَ التَّالِي. ثُمَّ قَرِّر بِهُدُوء.",
            "1637",
        ),
    ]

    # Sort chronologically by chapter while keeping Scene01 first
    scenes: list[dict] = []
    for sid, ch, sil_intro, re_hook, dur_sec, disp, tts, _hint in scene_specs:
        # Ensure TTS enforces homograph diacritics cleanly
        tts_fixed = enforce_homograph_diacritics(tts, context_hint=disp)
        sc = {
            "id": sid,
            "chapter_number": ch,
            "silence_intro": sil_intro,
            "re_hook": re_hook,
            "estimatedDurationSec": dur_sec,
            "display_text": disp,
            "tts_text": tts_fixed,
            "comparisonData": {
                "items": [
                    {"label": "فحص الفائدة والانضباط", "polarity": "positive"},
                    {"label": "انهيار الفقاعة إلى الصفر", "polarity": "negative"},
                ]
            },
            "hookHeadline": "آلية القطيع المالي",
            "steps": ["راقب الفائدة الحقيقية", "افحص حجم الديون"],
        }
        sc["motion_beats"] = synthesize_scene_motion_beats(
            sc,
            scene_duration_sec=dur_sec,
            default_query="17th century dutch oil painting tulip ledger",
        )
        scenes.append(sc)

    return {
        "slug": "tulip-mania-1637-master",
        "title": "كيف باع تاجر منزله مقابل بصلة واحدة في عام 1634؟",
        "scenes": scenes,
        "viral_spinoffs": [
            {
                "spinoff_id": "spinoff-1",
                "title": "خوف الجار يصنع الفقاعة",
                "scene_ids": ["Scene04"],
                "duration_target_sec": 30,
                "contrarian_truth": "أنت لا تشتري السهم لأن قيمته صاعدة بل لأن جارك يربح.",
                "vivid_proof": "في هولندا 1637 دفع الحرفيون ثمن بيت مقابل بصلة على الورق.",
                "knockout_line": "الخوف من الندم أخطر من الخوف من الخسارة.",
            },
            {
                "spinoff_id": "spinoff-2",
                "title": "لماذا سقط مزاد هارلم",
                "scene_ids": ["Scene05", "Scene06"],
                "duration_target_sec": 36,
                "contrarian_truth": "الفقاعة لا تحتاج حرباً كي تسقط بل صمت مشترٍ واحد.",
                "vivid_proof": "في فبراير 1637 اختفى المشتري فهوت الأسعار بنسبة 90% خلال أيام.",
                "knockout_line": "المال لم يختفِ بل انتقل من المتأخر إلى المبكر.",
            },
            {
                "spinoff_id": "spinoff-3",
                "title": "اختبار الصمت قبل الشراء",
                "scene_ids": ["Scene10"],
                "duration_target_sec": 28,
                "contrarian_truth": "كل عرض يخشى الانتظار هو فخ محكم يعتمد على العجلة.",
                "vivid_proof": "اسأل نفسك هل أشتري هذا الشيء إذا اختفى سعر اليوم تماماً.",
                "knockout_line": "السوق يعاقب العجلة بصرامة عبر 4 قرون.",
            },
        ],
        "test_and_compare_concepts": [
            {
                "angle_type": "paradox_number_shock",
                "title": "كيف باع تاجر بيته مقابل بصلة واحدة في عام 1634؟",
                "thumbnail_hook": "صفر في فبراير",
                "thumbnail_visual_brief": "Dramatic chiaroscuro split frame: vintage golden Dutch house deed beside a rotting tulip bulb and sharp red 90% crash curve.",
            },
            {
                "angle_type": "personal_social_provocation",
                "title": "لماذا تشتري ما لا تحتاجه فقط لأن الجميع يربح؟",
                "thumbnail_hook": "فخ الغيرة الصامت",
                "thumbnail_visual_brief": "Close-up moody oil painting portrait surrounded by frantic shadow hands pointing at a glowing red coin ledger.",
            },
            {
                "angle_type": "hidden_mechanism_mystery",
                "title": "ما الخدعة النفسية التي فجّرت أكبر فقاعة مالية؟",
                "thumbnail_hook": "مزاد الصمت القاتل",
                "thumbnail_visual_brief": "Dark 17th-century tavern auction table illuminated by one spotlight on a torn parchment futures contract.",
            },
        ],
    }


def _build_valid_tiktok_viral_draft() -> dict:
    """Build a valid 45-60s `tiktok_viral` draft (115-155 Arabic words, silence_intro 0:00-0:06, debate closer)."""
    scenes = [
        {
            "id": "Scene01",
            "silence_intro": True,
            "estimatedDurationSec": 5.5,
            "display_text": "أنت لا تخسر مالك بسبب الجهل. أنت تخسره لأن جارك ربح قبلك.",
            "tts_text": "أَنتَ لا تَخسَرُ مَالَكَ بِسَبَبِ الجَهل. أَنتَ تَخسَرُهُ لِأَنَّ جَارَكَ رَبِحَ قَبلَك.",
        },
        {
            "id": "Scene02",
            "estimatedDurationSec": 15.0,
            "display_text": "تخيل زميلك يشتري أسهما جديدة كل صباح. يريك الأرباح على شاشته أمام الجميع. تشعر فجأة بأنك تتأخر عن القطار. تدخل السوق بلا فحص حقيقي. تأخذ دينا صغيرا كي تلحق بالربح. هذه لحظة سقوطك الصامت. تظن أنك تصنع ثروة سريعة. لكنك تشتري الخوف من الندم فقط.",
            "tts_text": "تَخَيَّل زَمِيلَكَ يَشتَرِي أَسهُمًا جَدِيدَةً كُلَّ صَبَاح. يُرِيكَ الأَربَاحَ عَلَى شَاشَتِهِ أَمَامَ الجَمِيع. تَشعُرُ فَجأَةً بِأَنَّكَ تَتَأَخَّرُ عَنِ القِطَار. تَدخُلُ السُّوقَ بِلَا فَحصٍ حَقِيقِيّ. تَأخُذُ دَيْنًا صَغِيرًا كَي تَلحَقَ بِالرِّبح. هَذِهِ لَحظَةُ سُقُوطِكَ الصَّامِت. تَظُنُّ أَنَّكَ تَصنَعُ ثَروَةً سَرِيعَة. لَكِنَّكَ تَشتَرِي الخَوفَ مِنَ النَّدَمِ فَقَط.",
        },
        {
            "id": "Scene03",
            "estimatedDurationSec": 16.0,
            "display_text": "في 1637 فعل التجار نفس الخطأ بهولندا. اشتروا عقدا ورقيا مقابل بصلة واحدة. ارتفع السعر بنسبة 300% سريعا. ثم صمت مزاد واحد فقط في هارلم. فانهار السعر بنسبة 90% خلال أيام. أكدت تجربة 360 مشاركا نفس النمط. ضغط القطيع يطفئ العقل البارد.",
            "tts_text": "فِي ألفٍ وسِتِّمِئَةٍ وسَبعَةٍ وثَلاثِينَ فَعَلَ التُّجَّارُ نَفسَ الخَطَأِ بِهُولَندَا. اشتَرَوا عَقْدًا وَرَقِيًّا مُقَابِلَ بَصَلَةٍ وَاحِدَة. ارتَفَعَ السِّعرُ بِنِسبَةِ ثَلَاثِمِئَةٍ فِي المِئَةِ سَرِيعًا. ثُمَّ صَمَتَ مَزَادٌ وَاحِدٌ فَقَط فِي هَارلِم. فَانهَارَ السِّعرُ بِنِسبَةِ تِسعِينَ فِي المِئَةِ خِلَالَ أَيَّام. أَكَّدَت تَجرِبَةُ ثَلَاثِمِئَةٍ وسِتِّينَ مُشَارِكًا نَفسَ النَّمَط. ضَغطُ القَطِيعِ يُطفِئُ العَقلَ البَارِد.",
        },
        {
            "id": "Scene04",
            "estimatedDurationSec": 13.0,
            "display_text": "القطيع لا يبيعك فرصة أبدا. القطيع يبيعك تذكرة متأخرة للانهيار. كل عرض يخشى الانتظار هو فخ محكم. احفظ هذا الميزان قبل الدفع. إذا اختفى الضجيج فهل كنت ستشتري؟",
            "tts_text": "القَطِيعُ لا يَبِيعُكَ فُرصَةً أَبَدًا. القَطِيعُ يَبِيعُكَ تَذكِرَةً مُتَأَخِّرَةً لِلِانهِيَار. كُلُّ عَرضٍ يَخشَى الِانتِظَارَ هُوَ فَخٌّ مُحكَم. احفَظ هَذَا المِيزَانَ قَبلَ الدَّفع. إِذَا اختَفَى الضَّجِيجُ فَهَل كُنتَ سَتَشتَرِي؟",
        },
    ]
    for sc in scenes:
        sc["motion_beats"] = synthesize_scene_motion_beats(
            sc,
            scene_duration_sec=sc["estimatedDurationSec"],
            default_query="dutch antique coin ledger dark studio",
        )
    return {
        "slug": "herd-fomo-1637-tiktok",
        "title": "هل تخسر مالك بسبب الجهل أم بسبب الغيرة؟",
        "outro_question": "إذا اختفى الضجيج فهل كنت ستشتري؟",
        "scenes": scenes,
    }


class TestPrompt1Foundation(unittest.TestCase):
    def test_1_source_dossier_structure_and_providers(self) -> None:
        dossier = _build_mock_dossier()
        self.assertTrue(dossier.has_authoritative_anchor)
        self.assertGreaterEqual(len(dossier.authoritative_anchors), 1)
        self.assertGreaterEqual(len(dossier.verified_facts), 3)
        self.assertGreaterEqual(len(dossier.numerical_contrasts), 2)
        self.assertGreaterEqual(len(dossier.historical_quotes), 1)
        providers = set(dossier.provider_counts.keys())
        self.assertIn("wikipedia", providers)
        self.assertIn("arxiv", providers)
        self.assertIn("psycarxiv", providers)
        self.assertIn("wikiquote", providers)
        vals = " ".join(c.value for c in dossier.numerical_contrasts)
        self.assertTrue(any(tok in vals for tok in ("1634", "1637", "90%", "300%")))

        # Parser unit checks
        deep_seeds = parse_wikipedia_deep_extract_response(SAMPLE_DEEP_WIKI_JSON, "money_psychology")
        self.assertEqual(len(deep_seeds), 1)
        self.assertIn("deep_extract", deep_seeds[0].raw_tags)
        quotes = parse_wikimedia_quotes_response(SAMPLE_WIKIQUOTE_PAGE, "money_psychology", provider="wikiquote")
        self.assertGreaterEqual(len(quotes), 1)
        self.assertEqual(quotes[0].attribution, "Charles Mackay")

    def test_2_persistent_anti_cliche_memory_published_and_killed_angles(self) -> None:
        sync_events: list[tuple[str, dict]] = []
        with tempfile.TemporaryDirectory() as tmpdir:
            store_path = Path(tmpdir) / "anti_cliche_memory.json"
            mem = AntiClicheMemory(
                memory_file=store_path,
                supabase_sync_hook=lambda ev, row: sync_events.append((ev, row)),
            )
            mem.record_published_topic(
                topic_id="ep-tulip-1637",
                title="انهيار زهرة التوليب في 1637",
                story_source="Tulip mania 1637",
                core_thesis="القطيع يدفع سعر البصلة إلى مستوى المنزل",
                mode="youtube_master",
                sync_to_supabase=True,
            )
            mem.record_killed_angle(
                angle_id="kill-1",
                hook_text="تخيّل أنك تملك أذكى عقل مالي في الغرفة",
                angle_summary="زاوية تقليدية مكررة عن الذكاء المالي",
                topic="finance",
                reason="كليشيه تحفيزي مرفوض",
                sync_to_supabase=True,
            )
            self.assertTrue(store_path.is_file())
            self.assertEqual([e[0] for e in sync_events], ["published_topic", "killed_angle"])

            # Reload from disk into a fresh instance to confirm persistence
            mem2 = AntiClicheMemory(memory_file=store_path)
            chk_pub = mem2.check_candidate(story_source="Tulip mania 1637")
            self.assertTrue(chk_pub.blocked)
            chk_kill = mem2.check_candidate(hook_text="تخيّل أنك تملك أذكى عقل مالي في الغرفة")
            self.assertTrue(chk_kill.blocked)
            self.assertIn("kill-1", chk_kill.matched_killed_angles)
            avoid = mem2.build_memory_avoidance_block()
            self.assertIn("Tulip mania 1637", avoid)
            self.assertIn("kill-1", avoid)

    def test_3_dual_track_split_homographs_and_data_hygiene(self) -> None:
        raw = "عام 1634 دفع التاجر دين كبير مقابل بصلة وعقد مؤجل بقيمة 1.3 مليار دولار."
        disp = build_display_text(raw)
        tts = build_tts_text(raw)
        self.assertIn("1634", disp)
        self.assertIn("1.3", disp)
        self.assertNotIn("1634", tts)
        self.assertIn("بَصَلَة", tts)
        self.assertIn("دَيْن", tts)
        self.assertIn("عَقْد", tts)
        self.assertEqual(verify_dual_track_hygiene(disp, tts), [])

        # Catch leaked spelled-out year inside display_text
        leaks = detect_spelled_out_numbers_in_display("حدث هذا عام ألف وست مئة وأربعة وثلاثين في هولندا")
        self.assertTrue(leaks)
        # Catch unvoweled homograph `بصلة` inside tts_text
        hom_issues = verify_tts_homograph_diacritics("اشترى التاجر بصلة واحدة")
        self.assertTrue(hom_issues)
        self.assertEqual(verify_tts_homograph_diacritics(enforce_homograph_diacritics("اشترى التاجر بصلة واحدة")), [])

        # Data hygiene: repeated title in list item #1 & semantic collapse polarity
        self.assertFalse(check_title_not_repeated_in_first_item("وهم الفقاعة", ["وهم الفقاعة", "افحص الدين"]))
        self.assertTrue(check_title_not_repeated_in_first_item("وهم الفقاعة", ["راقب الفائدة", "افحص الدين"]))

        bad_pol = {"label": "انهيار السوق إلى قيمة صفرية", "polarity": "positive"}
        ok_bad, expected_pol, err = verify_comparison_item_polarity(bad_pol)
        self.assertFalse(ok_bad)
        self.assertEqual(expected_pol, "negative")
        self.assertIn("negative", err or "")

        comp = classify_comparison_polarity(
            {
                "sideALabel": "فخ الفقاعة",
                "sideAText": "انهيار إلى الصفر وخسارة فادحة",
                "sideBLabel": "الوعي",
                "sideBText": "الخبير يتحقق من الفائدة بوضوح",
                "items": [bad_pol],
            }
        )
        self.assertEqual(comp["sideAVerdict"], "negative")
        self.assertEqual(comp["sideBVerdict"], "positive")
        self.assertEqual(comp["items"][0]["polarity"], "negative")

    def test_4_motion_beats_all_11_modes_and_density_validation(self) -> None:
        self.assertEqual(len(VALID_MOTION_VISUAL_MODES), 11)
        scene = {
            "id": "Scene01",
            "estimatedDurationSec": 9.0,
            "display_text": "في 1634 باع تاجر منزله مقابل بصلة واحدة ثم انهار السعر في 1637 بنسبة 90%.",
            "visual_search_query_en": "17th century dutch oil painting tulip",
        }
        beats = synthesize_scene_motion_beats(scene, scene_duration_sec=9.0)
        self.assertGreaterEqual(len(beats), 3)
        scene["motion_beats"] = beats
        self.assertEqual(validate_motion_beats_density([scene]), [])

        # Sparse beats must be rejected
        sparse_scene = {**scene, "motion_beats": beats[:1]}
        sparse_errs = validate_motion_beats_density([sparse_scene])
        self.assertTrue(any("sparse" in e for e in sparse_errs))

        # Trigger word not in display_text must be rejected
        bad_trig = {**beats[0], "trigger_word": "كلمةغيرموجودة"}
        trig_errs = validate_motion_beats_density([{**scene, "motion_beats": [bad_trig, *beats[1:]]}])
        self.assertTrue(any("does not appear" in e for e in trig_errs))

    def test_5_adversarial_loop_rejects_pass1_and_passes_pass2_youtube_master(self) -> None:
        dossier = _build_mock_dossier()
        good_draft = _build_valid_youtube_master_draft()

        # Pass 1 intentionally packs cliché, placeholder, leaked spelled-out year,
        # unvoweled homograph `بصلة`, repeated title-in-bullets, inverted collapse polarity,
        # sparse motion_beats, only 2 spinoffs, and repeating thumbnail_hook.
        bad_draft = json.loads(json.dumps(good_draft))
        bad_draft["scenes"][0]["display_text"] = (
            "ومما لا شك فيه في عالم مليء بـ الصراعات، عام ألف وست مئة وأربعة وثلاثين تصاعد الرهان."
        )
        bad_draft["scenes"][0]["tts_text"] = "دفع التاجر بصلة واحدة في 1634."
        bad_draft["scenes"][2]["hookHeadline"] = "وهم الديون"
        bad_draft["scenes"][2]["steps"] = ["وهم الديون", "خسارة"]
        bad_draft["scenes"][2]["comparisonData"]["items"][1]["polarity"] = "positive"
        bad_draft["scenes"][3]["motion_beats"] = bad_draft["scenes"][3]["motion_beats"][:1]
        bad_draft["viral_spinoffs"] = bad_draft["viral_spinoffs"][:2]
        bad_draft["test_and_compare_concepts"][0]["thumbnail_hook"] = "تاجر بيته بصلة"

        writer_calls = {"n": 0}

        def fake_writer(_sys: str, usr: str) -> dict:
            writer_calls["n"] += 1
            if writer_calls["n"] == 1:
                return bad_draft
            # Pass 2 receives Executioner rejection feedback
            self.assertIn("EXECUTIONER REJECTION", usr)
            return good_draft

        res = run_adversarial_viral_loop(
            dossier,
            mode="youtube_master",
            max_passes=5,  # Must be clamped strictly to <= 2!
            hunter=HunterAgent(),
            writer=WriterAgent(llm_caller=fake_writer),
            executioner=ExecutionerAgent(),
            strict=True,
        )
        self.assertTrue(res.passed, msg=f"Pass 2 violations: {res.final_verdict.violations}")
        self.assertEqual(res.max_passes, 2)
        self.assertEqual(res.passes_used, 2)
        self.assertEqual(len(res.script["viral_spinoffs"]), 3)
        self.assertEqual(len(res.script["test_and_compare_concepts"]), 3)
        p1_rules = set(res.pass_history[0]["violation_rules"])
        self.assertIn("banned_ai_cliche", p1_rules)
        self.assertIn("banned_placeholder", p1_rules)
        self.assertIn("dual_track_leak", p1_rules)
        self.assertIn("title_repeated_in_list", p1_rules)
        self.assertIn("comparison_polarity", p1_rules)
        self.assertIn("viral_spinoffs_count", p1_rules)
        self.assertIn("thumbnail_hook_repeats_title", p1_rules)
        self.assertIn("motion_beats", p1_rules)

    def test_6_adversarial_loop_tiktok_viral_mode(self) -> None:
        dossier = _build_mock_dossier()
        tt_draft = _build_valid_tiktok_viral_draft()
        wc = sum(count_arabic_narration_words(sc["display_text"]) for sc in tt_draft["scenes"])
        self.assertTrue(115 <= wc <= 155, f"Expected 115-155 words for tiktok_viral, got {wc}")

        res = run_adversarial_viral_loop(
            dossier,
            mode="tiktok_viral",
            max_passes=2,
            writer=WriterAgent(llm_caller=lambda _s, _u: tt_draft),
            strict=True,
        )
        self.assertTrue(res.passed, msg=f"tiktok_viral violations: {res.final_verdict.violations}")
        self.assertEqual(res.passes_used, 1)
        self.assertEqual(res.mode, "tiktok_viral")

    def test_7_word_aligner_triggers_music_drop_spinoffs_and_fallback_log(self) -> None:
        script = {
            "slug": "align-test",
            "scenes": [
                {
                    "id": "Scene01",
                    "silence_intro": True,
                    "display_text": "في 1634 باع تاجر بيته مقابل بصلة. لكنه انهار لاحقاً.",
                    "motion_beats": [
                        {"beat_id": "b1", "visual_mode": "kinetic_counter", "trigger_word": "1634"},
                        {"beat_id": "b2", "visual_mode": "crash_curve", "trigger_word": "انهار"},
                    ],
                },
                {
                    "id": "Scene02",
                    "silence_intro": False,
                    "display_text": "خسر السوق 90% خلال أسبوع واحد.",
                    "motion_beats": [
                        {"beat_id": "b3", "visual_mode": "kinetic_counter", "trigger_word": "90%"},
                    ],
                },
            ],
            "viral_spinoffs": [
                {
                    "spinoff_id": "sp1",
                    "scene_ids": ["Scene02"],
                    "duration_target_sec": 30,
                }
            ],
        }

        fake_whisper_words = [
            {"word": "في", "start": 0.00, "end": 0.20, "probability": 0.99},
            {"word": "1634", "start": 0.22, "end": 0.95, "probability": 0.96},
            {"word": "باع", "start": 1.00, "end": 1.32, "probability": 0.98},
            {"word": "تاجر", "start": 1.35, "end": 1.75, "probability": 0.98},
            {"word": "بيته", "start": 1.78, "end": 2.20, "probability": 0.97},
            {"word": "مقابل", "start": 2.25, "end": 2.70, "probability": 0.98},
            {"word": "بصلة.", "start": 2.75, "end": 3.25, "probability": 0.95},
            {"word": "لكنه", "start": 3.40, "end": 3.85, "probability": 0.97},
            {"word": "انهار", "start": 3.90, "end": 4.45, "probability": 0.99},
            {"word": "لاحقاً.", "start": 4.50, "end": 5.12, "probability": 0.96},
            {"word": "خسر", "start": 5.30, "end": 5.65, "probability": 0.98},
            {"word": "السوق", "start": 5.70, "end": 6.10, "probability": 0.99},
            {"word": "90%", "start": 6.15, "end": 6.80, "probability": 0.95},
            {"word": "خلال", "start": 6.85, "end": 7.20, "probability": 0.98},
            {"word": "أسبوع", "start": 7.25, "end": 7.75, "probability": 0.98},
            {"word": "واحد.", "start": 7.80, "end": 8.30, "probability": 0.99},
        ]

        manifest = align_audio_to_manifest(
            script,
            audio_path="voice.mp3",
            duration_sec=8.5,
            whisper_transcriber=lambda _a, _m, _p: fake_whisper_words,
        )
        self.assertEqual(manifest["alignment_mode"], "faster_whisper")
        # Exact millisecond music_drop_sec MUST land at END of final word of silence_intro sentence (`لاحقاً.` end=5.12)
        self.assertAlmostEqual(manifest["music_drop_sec"], 5.12, places=3)
        word_ends = {w["end"] for w in manifest["words"]}
        self.assertIn(manifest["music_drop_sec"], word_ends)

        # Motion beat trigger_sec bound to exact millisecond timestamps
        sc1_beats = manifest["scenes"][0]["motion_beats"]
        self.assertAlmostEqual(sc1_beats[0]["trigger_sec"], 0.22, places=3)
        self.assertAlmostEqual(sc1_beats[1]["trigger_sec"], 3.90, places=3)
        sc2_beats = manifest["scenes"][1]["motion_beats"]
        self.assertAlmostEqual(sc2_beats[0]["trigger_sec"], 6.15, places=3)

        # Spinoff exact bounds derived from Scene02 aligned words
        sp = manifest["viral_spinoffs"][0]
        self.assertAlmostEqual(sp["start_sec"], 5.30, places=3)
        self.assertAlmostEqual(sp["end_sec"], 8.30, places=3)

        # Fallback mapper logs clearly when faster-whisper fails
        def failing_whisper(_a: str, _m: str, _p: str) -> list:
            raise ImportError("faster_whisper not installed in test env")

        with self.assertLogs("engine.audio.word_aligner", level=logging.WARNING) as log_ctx:
            fb_manifest = align_audio_to_manifest(
                script,
                audio_path="voice.mp3",
                duration_sec=8.5,
                whisper_transcriber=failing_whisper,
            )
        self.assertEqual(fb_manifest["alignment_mode"], "proportional_fallback")
        self.assertIn("proportional_fallback", "\n".join(log_ctx.output))
        self.assertGreater(fb_manifest["music_drop_sec"], 0.0)
        self.assertEqual(
            fb_manifest["music_drop_sec"],
            compute_music_drop_sec(
                script["scenes"],
                # Sanity check: fallback drop is still strictly on a word end boundary
                [
                    type("WT", (), w)()
                    for w in fb_manifest["words"]
                ],
            ),
        )

    def test_8_zero_edge_tts_and_upgraded_voice_mastering_settings(self) -> None:
        audited_files = [
            REPO_ROOT / "scripts" / "generate-voice.mjs",
            REPO_ROOT / "scripts" / "xtts_voice_engine.py",
            REPO_ROOT / "scripts" / "cloud_director.py",
            REPO_ROOT / "engine" / "audio" / "word_aligner.py",
            REPO_ROOT / "engine" / "editorial" / "adversarial_loop.py",
            REPO_ROOT / "engine" / "editorial" / "tts_preprocessor.py",
        ]
        for path in audited_files:
            txt = path.read_text(encoding="utf-8", errors="ignore")
            self.assertIsNone(
                re.search(r"edge[-_ ]tts|EdgeTTS|DEFAULT_EDGE_VOICE|VALID_EDGE_VOICES|synthesizeWithEdge", txt, re.I),
                f"Active Edge-TTS reference found in {path}",
            )

        voice_js = (REPO_ROOT / "scripts" / "generate-voice.mjs").read_text(encoding="utf-8")
        self.assertIn("YOUTUBE_ATEMPO = 1.06", voice_js)
        self.assertIn("TIKTOK_ATEMPO = 1.10", voice_js)
        self.assertIn("SILENCE_REMOVE_STOP_DURATION_SEC = 0.20", voice_js)
        self.assertIn("loudnorm=I=-14", voice_js)
        self.assertIn("engine.audio.word_aligner", voice_js)

        # Confirm cloud_director wires run_viral_brain_pipeline cleanly
        res = cloud_director.run_viral_brain_pipeline(
            "Tulip mania 1637",
            mode="tiktok_viral",
            dossier=_build_mock_dossier(),
            writer=WriterAgent(llm_caller=lambda _s, _u: _build_valid_tiktok_viral_draft()),
            strict=True,
        )
        self.assertTrue(res["passed"])
        self.assertEqual(res["mode"], "tiktok_viral")


if __name__ == "__main__":
    unittest.main()
