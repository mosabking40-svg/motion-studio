"""Unit tests for Track-B / Track-A Python Visual Media Matcher & Focal Framing."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import time
import tempfile
import unittest
import urllib.parse

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import ContentAddressedCache
from track_b.media_track_b import ALLOWED_MEDIA_SOURCES, TrackBMediaResolver
from track_b.schemas import VisualSceneNode
from track_b.template_catalog import get_template_by_id
from track_b.visual_director import _build_visual_payload
from track_b.visual_media_matcher import (
    GLOBAL_BLOCKLIST_TERMS,
    WIKIMEDIA_TIMEOUT_SEC,
    analyze_hex_mood,
    batch_rerank_scenes_with_gemini_vision,
    filter_and_deduplicate_candidates,
    lookup_wikimedia_archival_person,
    resolve_episode_visual_media,
)

# Minimal valid 1000x600 PNG header + IHDR + empty IDAT + IEND for downloader validation.
import struct
import zlib


def _make_valid_png_bytes(width: int = 1280, height: int = 720) -> bytes:
    ihdr_data = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)

    def _chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    raw_row = b"\x00" + (b"\x14\x18\x20" * width)
    compressed = zlib.compress(raw_row * height, level=1)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr_data)
        + _chunk(b"IDAT", compressed)
        + _chunk(b"IEND", b"")
    )


class _MockResp:
    def __init__(self, status: int, body: bytes, headers: dict[str, str] | None = None) -> None:
        self.status = status
        self._body = body
        self.headers = headers or {"Content-Type": "application/json"}

    def read(self, n: int | None = None) -> bytes:
        return self._body if n is None or n < 0 else self._body[:n]

    def __enter__(self) -> "_MockResp":
        return self

    def __exit__(self, *args: object) -> None:
        return None


class TestTrackBVisualMediaMatcher(unittest.TestCase):
    def test_hex_mood_gate_blocklist_and_episode_dedup(self) -> None:
        white_mood = analyze_hex_mood("#FFFFFF")
        self.assertTrue(white_mood["is_bright_white"])
        self.assertTrue(white_mood["rejected"])
        self.assertEqual(white_mood["reason"], "mood_bright_white")

        neon_mood = analyze_hex_mood("#00FF88")
        self.assertTrue(neon_mood["is_loud_neon"])
        self.assertTrue(neon_mood["rejected"])
        self.assertEqual(neon_mood["reason"], "mood_loud_neon")

        dark_mood = analyze_hex_mood("#141820")
        self.assertFalse(dark_mood["rejected"])
        self.assertEqual(dark_mood["dark_mood_bonus"], 1.5)

        used_ids = {"unsplash:dup-1"}
        candidates = [
            {
                "id": f"unsplash:blk-{idx}",
                "fullUrl": f"https://images.unsplash.com/blk-{idx}",
                "color": "#141820",
                "alt_description": f"stock {term} closeup",
            }
            for idx, term in enumerate(GLOBAL_BLOCKLIST_TERMS)
        ] + [
            {
                "id": "unsplash:dup-1",
                "fullUrl": "https://images.unsplash.com/dup",
                "color": "#141820",
                "alt_description": "dark mahogany desk",
            },
            {
                "id": "unsplash:ep-banned",
                "fullUrl": "https://images.unsplash.com/banned",
                "color": "#141820",
                "alt_description": "sunflower field sunset",
            },
            {
                "id": "unsplash:bright",
                "fullUrl": "https://images.unsplash.com/bright",
                "color": "#FAFAFA",
                "alt_description": "empty minimalist table",
            },
            {
                "id": "unsplash:clean-dossier",
                "fullUrl": "https://images.unsplash.com/clean",
                "color": "#151922",
                "alt_description": "behavioral researcher examining dossier in dimly lit laboratory",
                "tags": [{"title": "laboratory"}],
            },
        ]

        res = filter_and_deduplicate_candidates(
            candidates, used_ids=used_ids, forbidden_motifs=["sunflower"]
        )
        self.assertEqual(len(res["accepted"]), 1)
        self.assertEqual(res["accepted"][0]["id"], "unsplash:clean-dossier")

    def test_wikimedia_timeout_fail_open_falls_back_to_unsplash(self) -> None:
        self.assertEqual(WIKIMEDIA_TIMEOUT_SEC, 4.0)
        observed_unsplash_query = {}

        def _slow_wiki_opener(req, timeout=4.0):  # noqa: ARG001
            parsed = urllib.parse.urlparse(req.full_url)
            if parsed.netloc == "commons.wikimedia.org":
                time.sleep(0.25)
                return _MockResp(200, b"{}")
            if parsed.netloc == "api.unsplash.com":
                qs = urllib.parse.parse_qs(parsed.query)
                observed_unsplash_query["orientation"] = qs.get("orientation", [""])[0]
                observed_unsplash_query["per_page"] = qs.get("per_page", [""])[0]
                payload = {
                    "results": [
                        {
                            "id": "zimbardo-uns-1",
                            "width": 1920,
                            "height": 1080,
                            "color": "#181C24",
                            "alt_description": "vintage psychology lab observation desk",
                            "urls": {
                                "raw": "https://images.unsplash.com/photo-lab",
                                "regular": "https://images.unsplash.com/photo-lab?w=1600",
                            },
                        }
                    ]
                }
                return _MockResp(200, json.dumps(payload).encode("utf-8"))
            raise AssertionError(f"Unexpected URL {req.full_url}")

        wiki_timeout = lookup_wikimedia_archival_person(
            "Philip Zimbardo",
            timeout_sec=0.05,
            http_opener=_slow_wiki_opener,
        )
        self.assertFalse(wiki_timeout["ok"])
        self.assertEqual(wiki_timeout["reason"], "wikimedia_timeout_fail_open")

        ep = resolve_episode_visual_media(
            scenes=[
                {
                    "scene_id": "ch01_sc01",
                    "visual_mode": "archival_person",
                    "entity_name": "Philip Zimbardo",
                    "image_query": "stanford prison experiment corridor",
                }
            ],
            episode_visual_world={"setting": "university psychology lab", "concrete_motifs": ["corridor"]},
            unsplash_key="u-key",
            gemini_key="",
            orientation="landscape",
            is_short=False,
            wikimedia_timeout_sec=0.05,
            http_opener=_slow_wiki_opener,
        )
        self.assertEqual(observed_unsplash_query["orientation"], "landscape")
        self.assertEqual(observed_unsplash_query["per_page"], "8")
        self.assertTrue(ep["decisions"][0]["wikimedia_fallback_to_unsplash"])
        self.assertEqual(
            ep["decisions"][0]["media_url"],
            "https://images.unsplash.com/photo-lab?w=1600",
        )

    def test_batched_vision_rejects_text_returns_focal_point_and_503_fallback(self) -> None:
        thumb_bytes = _make_valid_png_bytes(320, 180)
        vision_thumb_counts: list[int] = []

        def _vision_opener(req, timeout=15.0):  # noqa: ARG001
            parsed = urllib.parse.urlparse(req.full_url)
            if parsed.netloc == "images.unsplash.com":
                return _MockResp(200, thumb_bytes, {"Content-Type": "image/png"})
            if parsed.netloc == "generativelanguage.googleapis.com":
                body = json.loads(req.data.decode("utf-8"))
                parts = body["contents"][0]["parts"]
                cnt = sum(1 for p in parts if "inline_data" in p)
                vision_thumb_counts.append(cnt)
                self.assertLessEqual(cnt, 12)
                return _MockResp(
                    200,
                    json.dumps(
                        {
                            "candidates": [
                                {
                                    "content": {
                                        "parts": [
                                            {
                                                "text": json.dumps(
                                                    {
                                                        "results": [
                                                            {
                                                                "scene_index": 0,
                                                                "best_candidate_index": 0,
                                                                "relevance_score": 9,
                                                                "has_distracting_text": True,
                                                                "focal_point": {"x": 50, "y": 50},
                                                            },
                                                            {
                                                                "scene_index": 1,
                                                                "best_candidate_index": 0,
                                                                "relevance_score": 8.5,
                                                                "has_distracting_text": False,
                                                                "focal_point": {"x": 34, "y": 26},
                                                            },
                                                        ]
                                                    }
                                                )
                                            }
                                        ]
                                    }
                                }
                            ]
                        }
                    ).encode("utf-8"),
                )
            raise AssertionError(f"Unexpected URL {req.full_url}")

        res = batch_rerank_scenes_with_gemini_vision(
            [
                {
                    "scene_index": 0,
                    "scene": {"image_query": "dense english textbook page"},
                    "candidates": [
                        {
                            "id": "c0",
                            "thumbUrl": "https://images.unsplash.com/t0?w=320",
                            "fullUrl": "https://images.unsplash.com/t0",
                            "color": "#1A1E26",
                            "alt_description": "open book text",
                        }
                    ],
                },
                {
                    "scene_index": 1,
                    "scene": {"image_query": "boardroom table shadow executive"},
                    "candidates": [
                        {
                            "id": "c1",
                            "thumbUrl": "https://images.unsplash.com/t1?w=320",
                            "fullUrl": "https://images.unsplash.com/t1",
                            "color": "#141820",
                            "alt_description": "boardroom executive silhouette",
                        }
                    ],
                },
            ],
            "g-key",
            http_opener=_vision_opener,
        )
        self.assertEqual(vision_thumb_counts, [2])
        self.assertTrue(res["results"][0]["has_distracting_text"])
        self.assertIsNone(res["results"][0]["candidate"])
        self.assertEqual(res["results"][1]["focal_point"], {"x": 34, "y": 26})

        # HTTP 503 fallback exercises lexical overlap + dark mood bonus
        def _failing_503_opener(req, timeout=15.0):  # noqa: ARG001
            parsed = urllib.parse.urlparse(req.full_url)
            if parsed.netloc == "images.unsplash.com":
                return _MockResp(200, thumb_bytes, {"Content-Type": "image/png"})
            if parsed.netloc == "generativelanguage.googleapis.com":
                return _MockResp(503, b"Service Unavailable")
            raise AssertionError(f"Unexpected URL {req.full_url}")

        fb = batch_rerank_scenes_with_gemini_vision(
            [
                {
                    "scene_index": 0,
                    "scene": {"image_query": "brass compass dark map"},
                    "candidates": [
                        {
                            "id": "bad",
                            "thumbUrl": "https://images.unsplash.com/b0?w=320",
                            "fullUrl": "https://images.unsplash.com/b0",
                            "color": "#999999",
                            "alt_description": "empty concrete hallway",
                        },
                        {
                            "id": "good",
                            "thumbUrl": "https://images.unsplash.com/g1?w=320",
                            "fullUrl": "https://images.unsplash.com/g1",
                            "color": "#12151B",
                            "alt_description": "antique brass compass resting on dark map",
                        },
                    ],
                }
            ],
            "g-key",
            episode_visual_world={"concrete_motifs": ["brass compass", "dark map"]},
            http_opener=_failing_503_opener,
        )
        self.assertEqual(fb["stats"]["fallback_batches"], 1)
        self.assertEqual(fb["results"][0]["source"], "deterministic_fallback")
        self.assertEqual(fb["results"][0]["best_candidate_index"], 1)

    def test_track_b_resolver_and_visual_payload_focal_point_wiring(self) -> None:
        self.assertIn("wikimedia", ALLOWED_MEDIA_SOURCES)
        valid_png = _make_valid_png_bytes(1280, 720)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cache = ContentAddressedCache(root / "cache")
            assets_dir = root / "assets"

            def _resolver_opener(req, timeout=15.0):  # noqa: ARG001
                u = urllib.parse.urlparse(req.full_url)
                if u.netloc == "commons.wikimedia.org":
                    return _MockResp(
                        200,
                        json.dumps(
                            {
                                "query": {
                                    "pages": {
                                        "9001": {
                                            "pageid": 9001,
                                            "title": "File:Solomon_Asch_portrait.jpg",
                                            "imageinfo": [
                                                {
                                                    "mime": "image/jpeg",
                                                    "width": 1000,
                                                    "height": 1200,
                                                    "thumburl": "https://upload.wikimedia.org/asch_1200.jpg",
                                                    "url": "https://upload.wikimedia.org/asch.jpg",
                                                }
                                            ],
                                        }
                                    }
                                }
                            }
                        ).encode("utf-8"),
                    )
                if u.netloc == "upload.wikimedia.org":
                    return _MockResp(200, valid_png, {"Content-Type": "image/png"})
                raise AssertionError(f"Unexpected URL {req.full_url}")

            resolver = TrackBMediaResolver(
                cache=cache,
                assets_dir=assets_dir,
                http_opener=_resolver_opener,
            )
            batch_assets = resolver.resolve_episode_assets(
                scenes=[
                    {
                        "scene_id": "ch01_sc01",
                        "component": "QuoteSpotlight",
                        "visual_mode": "archival_person",
                        "entity_name": "Solomon Asch",
                        "image_query": "Solomon Asch laboratory conformity",
                        "fallback_motif": "dossier_frame",
                        "headline": "Conformity Pressure",
                    },
                    {
                        "scene_id": "ch01_sc02",
                        "component": "SplitComparison",
                        "visual_mode": "graphic_only",
                        "fallback_motif": "balance_scale",
                        "headline": "Public vs Private Judgment",
                    },
                ],
                episode_visual_world={"setting": "psychology lab", "concrete_motifs": ["experiment"]},
                gemini_key="",
            )

            self.assertEqual(batch_assets["ch01_sc01"]["source"], "wikimedia")
            self.assertEqual(batch_assets["ch01_sc01"]["focal_point"], {"x": 50, "y": 22})
            self.assertEqual(batch_assets["ch01_sc02"]["source"], "procedural_fallback")

            node = VisualSceneNode(
                scene_id="ch01_sc01",
                chapter_index=0,
                component="QuoteSpotlight",
                start_frame=0,
                duration_frames=120,
                headline="Conformity Pressure",
                subtext="Asch Line Study",
                fallback_motif="dossier_frame",
                data_payload={"focalPoint": {"x": 68, "y": 25}},
            )
            tpl = get_template_by_id("T001")
            payload = _build_visual_payload(node, tpl)
            self.assertEqual(payload["focalPoint"], {"x": 68.0, "y": 25.0})


if __name__ == "__main__":
    unittest.main()
