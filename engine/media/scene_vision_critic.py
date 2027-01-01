"""Global-Local Multimodal Vision Critic & Autonomous Localized Repair Loop
(`engine/media/scene_vision_critic.py`).

Executes BEFORE Remotion renders:
1. Composites EVERY beat's visual asset onto Athar's `#0E1014` charcoal paper into a
   single numbered contact sheet (`out/<slug>-vision-audit.jpg`) — mid-clip FFmpeg frame
   for B-roll video, full alpha-composited cutout over `#0E1014` so white boxes/halos pop
   out immediately, full image for `editorial_scene_full`.
2. Sends ONE batched multimodal request to `gemini-helium` (`thinking_level="low"`, 35s
   timeout, zero `top_k`) containing the contact sheet JPEG, Episode Visual Bible, and
   every beat's exact Arabic sentence + `visual_mode` + `camera_framing`.
3. Parses strict JSON returning BOTH:
   - Local per-beat scores (1-10): `semantic_alignment`, `aesthetic_integration`,
     `artifact_free`, `is_duplicate`, `repair_action` (`keep` | `regenerate_editorial_scene`
     | `regenerate_cutout` | `replace_broll_with_editorial_scene`), `rewritten_prompt`.
   - Global sequence audit: `global_cohesion_score` (1-10), `style_harmony_note`,
     `monotonous_runs`, `hook_impact_score`, `flagged_beats`.
4. Runs localized repair loop (up to `max_repair_passes = 2`) repairing ONLY failed beats,
   re-running Module 3 harmonization / dHash / saliency, logging clear per-beat trace lines,
   and saving trace into `out/<slug>-director-trace.json`.
5. Fails safe cleanly when Gemini Vision is unreachable/rate-limited/times out.
"""

from __future__ import annotations

import base64
from dataclasses import asdict, dataclass, field
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any, Callable, Sequence

from PIL import Image, ImageDraw, ImageOps

from engine.core.gemini_models import (
    VISION_GEMINI_MODELS,
    build_tiered_candidate_models,
    call_gemini_generate_content,
)
from engine.editorial.visual_director import sanitize_positive_prompt, write_director_trace
from engine.media import asset_guard as _asset_guard
from engine.media.color_harmonizer import (
    CHARCOAL_BASE_RGB,
    GOLD_ACCENT_RGB,
    compute_dhash,
    compute_sobel_saliency_focal_point,
    format_dhash_hex,
    harmonize_editorial_scene,
)

VALID_REPAIR_ACTIONS: frozenset[str] = frozenset(
    {
        "keep",
        "regenerate_editorial_scene",
        "regenerate_cutout",
        "replace_broll_with_editorial_scene",
    }
)
MIN_BEAT_SCORE = 7.0
MIN_BROLL_SEMANTIC_SCORE = 4.0
MIN_SHORT_BROLL_SEMANTIC_SCORE = 7.0
SHORT_MAX_REPAIR_PASSES = 1
SHORT_MAX_REPAIRS_PER_PASS = 2
SHORT_REPAIR_SEVERE_SCORE_CEIL = 4.0
VISION_CRITIC_TIMEOUT_SEC = 35.0
VISION_CRITIC_MAX_OUTPUT_TOKENS = 8192
DEFAULT_MAX_REPAIRS_PER_PASS = 4

FrameExtractorFn = Callable[[Path, Path], bool]
MultimodalCallerFn = Callable[[bytes, str], dict[str, Any]]
BeatRegenerateFn = Callable[[dict[str, Any], str, str], dict[str, Any] | None]


@dataclass
class BeatVisionVerdict:
    beat_index: int
    beat_id: str
    semantic_alignment: float
    aesthetic_integration: float
    artifact_free: float
    is_duplicate: bool
    repair_action: str
    rewritten_prompt: str = ""
    reason: str = ""

    @property
    def min_score(self) -> float:
        return min(self.semantic_alignment, self.aesthetic_integration, self.artifact_free)

    def needs_repair(self, *, flagged_globally: bool = False) -> bool:
        return (
            self.min_score < MIN_BEAT_SCORE
            or self.is_duplicate
            or flagged_globally
            or (self.repair_action != "keep")
        )

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "min_score": round(self.min_score, 2)}


@dataclass
class GlobalAuditVerdict:
    global_cohesion_score: float
    hook_impact_score: float
    style_harmony_note: str = ""
    monotonous_runs: list[list[int]] = field(default_factory=list)
    flagged_beats: list[int] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VisionCriticResult:
    passed: bool
    global_audit: GlobalAuditVerdict | None
    beat_verdicts: list[BeatVisionVerdict]
    repair_passes_used: int
    repair_log: list[dict[str, Any]]
    contact_sheet_path: str
    fallback_used: bool = False
    fallback_reason: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "global_audit": self.global_audit.to_dict() if self.global_audit else None,
            "beat_verdicts": [v.to_dict() for v in self.beat_verdicts],
            "repair_passes_used": self.repair_passes_used,
            "repair_log": list(self.repair_log),
            "contact_sheet_path": self.contact_sheet_path,
            "fallback_used": self.fallback_used,
            "fallback_reason": self.fallback_reason,
        }


def _resolve_ffmpeg_bin() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    found = shutil.which("ffmpeg")
    if found:
        return found
    repo_static = (
        Path(__file__).resolve().parent.parent.parent
        / "node_modules"
        / "ffmpeg-static"
        / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    )
    if repo_static.is_file():
        return str(repo_static)
    return "ffmpeg"


def _default_extract_mid_video_frame(video_path: Path, out_jpg: Path) -> bool:
    ffmpeg_bin = _resolve_ffmpeg_bin()
    try:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            "1.5",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-q:v",
            "4",
            str(out_jpg),
        ]
        res = subprocess.run(cmd, timeout=15, capture_output=True)
        if res.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 200:
            return True
        # Fallback to frame 0 for ultra-short clips
        cmd[6] = "0.0"
        res2 = subprocess.run(cmd, timeout=15, capture_output=True)
        return res2.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 200
    except Exception:
        return False


def _resolve_scene_asset_file(scene: dict[str, Any], public_dir: Path) -> tuple[Path | None, str]:
    """Return `(local_path, kind)` where kind is `'cutout' | 'editorial' | 'video' | 'doc' | 'none'`."""
    def _to_path(raw: Any) -> Path | None:
        s = str(raw or "").strip()
        if not s or s.startswith(("http://", "https://", "data:")):
            return None
        p = Path(s)
        if p.is_absolute() and p.is_file():
            return p
        rel = s.replace("\\", "/").lstrip("/")
        if rel.startswith("public/"):
            rel = rel[len("public/"):]
        cand = public_dir / rel
        return cand if cand.is_file() else None

    vm = str(scene.get("visual_mode") or scene.get("collage_visual_mode") or "").strip().lower()
    if vm == "archival_doc":
        return None, "doc"
    cut_p = _to_path(scene.get("cutout_url"))
    if cut_p is not None:
        return cut_p, "cutout"
    vid_p = _to_path(scene.get("video_url") or scene.get("videoUrl") or scene.get("brollUrl"))
    if vid_p is not None:
        return vid_p, "video"
    ed_p = _to_path(scene.get("media_url") or scene.get("mediaPath") or scene.get("imageUrl"))
    if ed_p is not None:
        return ed_p, "editorial"
    return None, "none"


def render_vision_audit_contact_sheet(
    scenes: Sequence[dict[str, Any]],
    *,
    public_dir: str | Path = "public",
    out_path: str | Path,
    tile_w: int = 360,
    tile_h: int = 480,
    frame_extractor: FrameExtractorFn | None = None,
) -> Path:
    """Composite EVERY beat's asset onto `#0E1014` charcoal paper into a numbered audit contact sheet."""
    pub = Path(public_dir)
    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    extractor = frame_extractor or _default_extract_mid_video_frame

    n = max(1, len(scenes))
    cols = min(4, max(2, int(math.ceil(math.sqrt(n)))))
    rows = int(math.ceil(n / cols))
    pad = 14
    header_h = 34
    sheet_w = cols * tile_w + (cols + 1) * pad
    sheet_h = rows * (tile_h + header_h) + (rows + 1) * pad

    sheet = Image.new("RGB", (sheet_w, sheet_h), CHARCOAL_BASE_RGB)
    draw = ImageDraw.Draw(sheet)

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        for idx, sc in enumerate(scenes):
            row = idx // cols
            col = idx % cols
            x0 = pad + col * (tile_w + pad)
            y0 = pad + row * (tile_h + header_h + pad)
            tile_bg = Image.new("RGBA", (tile_w, tile_h), (*CHARCOAL_BASE_RGB, 255))

            asset_p, kind = _resolve_scene_asset_file(sc, pub)
            label_mode = str(sc.get("visual_mode") or sc.get("collage_visual_mode") or kind)
            framing = str(sc.get("camera_framing") or sc.get("shot_size") or "med")

            if kind == "video" and asset_p is not None:
                frame_jpg = tmp / f"beat_{idx}.jpg"
                if extractor(asset_p, frame_jpg) and frame_jpg.is_file():
                    with Image.open(frame_jpg) as f_im:
                        fitted = ImageOps.fit(f_im.convert("RGB"), (tile_w, tile_h), Image.Resampling.LANCZOS)
                        tile_bg.paste(fitted, (0, 0))
                else:
                    td = ImageDraw.Draw(tile_bg)
                    td.text((16, tile_h // 2), f"VIDEO\n{asset_p.name}", fill=(234, 228, 215, 255))
            elif kind == "cutout" and asset_p is not None:
                # Composite cutout directly over #0E1014 so ANY white box/halo pops out immediately!
                with Image.open(asset_p) as c_im:
                    rgba = c_im.convert("RGBA")
                    rgba.thumbnail((tile_w - 28, tile_h - 28), Image.Resampling.LANCZOS)
                    px = (tile_w - rgba.width) // 2
                    py = (tile_h - rgba.height) // 2
                    tile_bg.alpha_composite(rgba, (px, py))
            elif kind == "editorial" and asset_p is not None:
                with Image.open(asset_p) as e_im:
                    fitted = ImageOps.fit(e_im.convert("RGB"), (tile_w, tile_h), Image.Resampling.LANCZOS)
                    tile_bg.paste(fitted, (0, 0))
            elif kind == "doc":
                td = ImageDraw.Draw(tile_bg)
                td.rectangle((28, 90, tile_w - 28, tile_h - 90), fill=(234, 228, 215, 255), outline=(*GOLD_ACCENT_RGB, 255), width=3)
                td.text((48, 120), "ARCHIVAL DOC", fill=(23, 26, 32, 255))
            else:
                td = ImageDraw.Draw(tile_bg)
                td.rectangle((16, 16, tile_w - 16, tile_h - 16), outline=(198, 40, 40, 255), width=3)
                td.text((30, tile_h // 2), "MISSING ASSET", fill=(198, 40, 40, 255))

            sheet.paste(tile_bg.convert("RGB"), (x0, y0 + header_h))
            draw.rectangle((x0, y0, x0 + tile_w, y0 + header_h + tile_h), outline=GOLD_ACCENT_RGB, width=2)
            draw.rectangle((x0, y0, x0 + tile_w, y0 + header_h), fill=(20, 23, 29))
            draw.text((x0 + 10, y0 + 10), f"#{idx + 1} | {label_mode} | {framing}", fill=(242, 239, 233))

    sheet.save(dst, format="JPEG", quality=86, optimize=True)
    return dst


def _build_vision_audit_prompt(
    scenes: Sequence[dict[str, Any]],
    visual_bible: dict[str, Any] | None = None,
) -> str:
    bible_str = json.dumps(visual_bible or {}, ensure_ascii=False)[:900]
    manifest_lines = []
    for idx, sc in enumerate(scenes):
        bid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        vm = str(sc.get("visual_mode") or sc.get("collage_visual_mode") or "")
        fr = str(sc.get("camera_framing") or sc.get("shot_size") or "")
        txt = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "")[:180]
        manifest_lines.append(f"Beat {idx + 1} ({bid}) | mode={vm} | framing={fr} | text_ar={txt}")

    return (
        "You are the Principal Art Director & Multimodal QA Critic for Athar Studio.\n"
        "Inspect the attached numbered contact sheet (EVERY tile composited over #0E1014 charcoal paper).\n"
        f"Episode Visual Bible: {bible_str}\n\n"
        "BEATS:\n" + "\n".join(manifest_lines) + "\n\n"
        "Score EVERY beat locally (1-10) AND audit the whole sequence globally.\n"
        "Flag immediately (score < 7) for: unkeyed white box/halo around cutout, off-topic footage "
        "(e.g. forest on workplace beat), duplicated subject, anatomical/gibberish artifact, text clutter, "
        "or 3 consecutive monotonous frames.\n"
        "For any failed beat, choose repair_action strictly from:\n"
        "- keep\n- regenerate_editorial_scene\n- regenerate_cutout\n- replace_broll_with_editorial_scene\n"
        "and provide a POSITIVE-ONLY rewritten_prompt (ZERO 'no X' / 'without Y' lists).\n"
        "Return STRICT JSON ONLY:\n"
        '{"global_audit": {"global_cohesion_score": 1-10, "hook_impact_score": 1-10, '
        '"style_harmony_note": "...", "monotonous_runs": [[1,2,3]], "flagged_beats": [4]}, '
        '"beats": [{"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 1-10, '
        '"aesthetic_integration": 1-10, "artifact_free": 1-10, "is_duplicate": false, '
        '"repair_action": "keep", "rewritten_prompt": "", "reason": "..."}]}'
    )


def _clamp_score(val: Any, default: float = 8.0) -> float:
    try:
        f = float(val)
        return max(1.0, min(10.0, round(f, 2))) if math.isfinite(f) else default
    except Exception:
        return default


def parse_vision_critic_payload(
    payload: dict[str, Any],
    scenes: Sequence[dict[str, Any]],
    *,
    strict_short_broll: bool = False,
) -> tuple[GlobalAuditVerdict, list[BeatVisionVerdict]]:
    raw_global = payload.get("global_audit") if isinstance(payload.get("global_audit"), dict) else {}
    monotonous: list[list[int]] = []
    for run in raw_global.get("monotonous_runs") or []:
        if isinstance(run, list):
            monotonous.append([int(x) for x in run if str(x).isdigit()])
    flagged = [int(x) for x in (raw_global.get("flagged_beats") or []) if str(x).isdigit()]
    global_verdict = GlobalAuditVerdict(
        global_cohesion_score=_clamp_score(raw_global.get("global_cohesion_score"), 7.5),
        hook_impact_score=_clamp_score(raw_global.get("hook_impact_score"), 7.5),
        style_harmony_note=str(raw_global.get("style_harmony_note") or "").strip(),
        monotonous_runs=monotonous,
        flagged_beats=flagged,
    )

    raw_beats = payload.get("beats") if isinstance(payload.get("beats"), list) else []
    by_idx: dict[int, dict[str, Any]] = {}
    by_id: dict[str, dict[str, Any]] = {}
    for rb in raw_beats:
        if not isinstance(rb, dict):
            continue
        if rb.get("beat_index") is not None:
            try:
                by_idx[int(rb["beat_index"])] = rb
            except Exception:
                pass
        if rb.get("beat_id"):
            by_id[str(rb["beat_id"])] = rb

    verdicts: list[BeatVisionVerdict] = []
    for idx, sc in enumerate(scenes):
        bid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        rb = by_idx.get(idx + 1) or by_id.get(bid) or {}
        action = str(rb.get("repair_action") or "keep").strip().lower()
        if action not in VALID_REPAIR_ACTIONS:
            action = "regenerate_editorial_scene"
        sem = _clamp_score(rb.get("semantic_alignment"), 8.0)
        aes = _clamp_score(rb.get("aesthetic_integration"), 8.0)
        art = _clamp_score(rb.get("artifact_free"), 8.0)
        dup = bool(rb.get("is_duplicate", False))
        cur_mode = str(sc.get("visual_mode") or "").strip().lower()
        reason_str = str(rb.get("reason") or "").strip()
        # On vertical Shorts (strict_short_broll=True), require semantic >= 7.0 to keep stock B-roll;
        # otherwise preserve valid Pixabay broll_video when semantic > 4 and artifact > 4.
        eff_broll_sem_floor = MIN_SHORT_BROLL_SEMANTIC_SCORE if strict_short_broll else MIN_BROLL_SEMANTIC_SCORE
        if cur_mode == "broll_video" and action == "replace_broll_with_editorial_scene":
            if (
                ((not strict_short_broll and sem > eff_broll_sem_floor) or (strict_short_broll and sem >= eff_broll_sem_floor))
                and art > MIN_BROLL_SEMANTIC_SCORE
                and not dup
            ):
                action = "keep"
                reason_str = (
                    f"{reason_str} [preserved valid broll_video: semantic={sem:.0f}, artifact={art:.0f}]"
                ).strip()
        # Ensure failed scores always carry an actionable repair
        if min(sem, aes, art) < MIN_BEAT_SCORE or dup:
            if action == "keep":
                keep_broll_ok = (
                    cur_mode == "broll_video"
                    and (
                        (strict_short_broll and sem >= eff_broll_sem_floor)
                        or (not strict_short_broll and sem > eff_broll_sem_floor)
                    )
                    and art > MIN_BROLL_SEMANTIC_SCORE
                    and not dup
                )
                if not keep_broll_ok:
                    action = (
                        "replace_broll_with_editorial_scene"
                        if cur_mode == "broll_video"
                        else "regenerate_editorial_scene"
                    )
        verdicts.append(
            BeatVisionVerdict(
                beat_index=idx + 1,
                beat_id=bid,
                semantic_alignment=sem,
                aesthetic_integration=aes,
                artifact_free=art,
                is_duplicate=dup,
                repair_action=action,
                rewritten_prompt=sanitize_positive_prompt(str(rb.get("rewritten_prompt") or "")),
                reason=reason_str,
            )
        )
    return global_verdict, verdicts


def _default_multimodal_caller(
    contact_sheet_bytes: bytes,
    prompt_text: str,
    api_key: str,
) -> dict[str, Any]:
    b64 = base64.b64encode(contact_sheet_bytes).decode("ascii")
    vision_models = build_tiered_candidate_models(
        api_key,
        tier="vision",
        timeout_sec=min(30.0, VISION_CRITIC_TIMEOUT_SEC),
    )
    return call_gemini_generate_content(
        api_key=api_key,
        parts=[
            {"text": prompt_text},
            {"inline_data": {"mime_type": "image/jpeg", "data": b64}},
        ],
        models=vision_models or list(VISION_GEMINI_MODELS),
        model_tier="vision",
        thinking_level="low",
        timeout_sec=VISION_CRITIC_TIMEOUT_SEC,
        max_output_tokens=VISION_CRITIC_MAX_OUTPUT_TOKENS,
        response_mime_type="application/json",
        log_prefix="[vision-critic]",
    )


def _post_repair_reharmonize_scene(scene: dict[str, Any], public_dir: Path, seed: int) -> None:
    """Re-run Module 3 CIE-LAB harmonization, vignette bake, saliency & dHash on a repaired tile."""
    asset_p, kind = _resolve_scene_asset_file(scene, public_dir)
    if asset_p is None:
        return
    try:
        if kind == "editorial":
            info = harmonize_editorial_scene(asset_p, asset_p, seed=seed)
            scene["focal_x"] = info["focal_x"]
            scene["focal_y"] = info["focal_y"]
            scene["focalPoint"] = info["focalPoint"]
            scene["dhash_hex"] = info["dhash_hex"]
        elif kind == "cutout":
            fx, fy = compute_sobel_saliency_focal_point(asset_p)
            dh = compute_dhash(asset_p)
            scene["focal_x"] = fx
            scene["focal_y"] = fy
            scene["focalPoint"] = {"x": round(fx * 100.0, 2), "y": round(fy * 100.0, 2)}
            scene["dhash_hex"] = format_dhash_hex(dh)
    except Exception:
        pass


def run_global_local_vision_critic(
    scenes: list[dict[str, Any]],
    *,
    visual_bible: dict[str, Any] | None = None,
    slug: str = "episode",
    public_dir: str | Path = "public",
    out_dir: str | Path = "out",
    gemini_api_key: str = "",
    trace_path: str | Path | None = None,
    max_repair_passes: int = 2,
    max_repairs_per_pass: int = DEFAULT_MAX_REPAIRS_PER_PASS,
    strict_short_broll: bool = False,
    frame_extractor: FrameExtractorFn | None = None,
    vision_caller: MultimodalCallerFn | None = None,
    regenerate_fn: BeatRegenerateFn | None = None,
) -> VisionCriticResult:
    """Execute Global-Local Multimodal Vision Critique + up to 2 localized repair passes."""
    pub = Path(public_dir)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    sheet_path = out / f"{slug}-vision-audit.jpg"
    key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()

    if not scenes:
        return VisionCriticResult(
            passed=True,
            global_audit=None,
            beat_verdicts=[],
            repair_passes_used=0,
            repair_log=[],
            contact_sheet_path="",
        )

    render_vision_audit_contact_sheet(
        scenes,
        public_dir=pub,
        out_path=sheet_path,
        frame_extractor=frame_extractor,
    )

    if vision_caller is None and not key:
        print(
            "[vision-critic] GEMINI_API_KEY absent; relying cleanly on Module 3 deterministic CV/dHash guards.",
            flush=True,
        )
        return VisionCriticResult(
            passed=True,
            global_audit=None,
            beat_verdicts=[],
            repair_passes_used=0,
            repair_log=[],
            contact_sheet_path=str(sheet_path),
            fallback_used=True,
            fallback_reason="missing_gemini_api_key",
        )

    repair_log: list[dict[str, Any]] = []
    last_global: GlobalAuditVerdict | None = None
    last_verdicts: list[BeatVisionVerdict] = []
    passes_used = 0
    fallback_used = False
    fallback_reason = ""
    eff_max_repair_passes = (
        min(max(0, int(max_repair_passes)), SHORT_MAX_REPAIR_PASSES)
        if strict_short_broll
        else max(0, int(max_repair_passes))
    )
    eff_max_repairs_per_pass = (
        min(max(1, int(max_repairs_per_pass)), SHORT_MAX_REPAIRS_PER_PASS)
        if strict_short_broll
        else max(1, int(max_repairs_per_pass))
    )
    total_attempts = max(1, eff_max_repair_passes + 1)

    for pass_idx in range(total_attempts):
        if pass_idx > 0:
            render_vision_audit_contact_sheet(
                scenes,
                public_dir=pub,
                out_path=sheet_path,
                frame_extractor=frame_extractor,
            )
        prompt_text = _build_vision_audit_prompt(scenes, visual_bible=visual_bible)
        sheet_bytes = sheet_path.read_bytes()

        try:
            if vision_caller is not None:
                raw_payload = vision_caller(sheet_bytes, prompt_text)
            else:
                raw_payload = _default_multimodal_caller(sheet_bytes, prompt_text, key)
        except Exception as exc:
            fallback_used = True
            fallback_reason = f"{type(exc).__name__}: {exc}"
            print(
                f"[vision-critic] WARNING: Vision call degraded ({fallback_reason[:180]}); "
                "continuing on Module 3 deterministic CV/dHash/luminance guards.",
                flush=True,
            )
            break

        global_v, beat_vs = parse_vision_critic_payload(
            raw_payload,
            scenes,
            strict_short_broll=strict_short_broll,
        )
        last_global = global_v
        last_verdicts = beat_vs

        flagged_set = set(global_v.flagged_beats)
        for run in global_v.monotonous_runs:
            if len(run) >= 3:
                flagged_set.add(run[-1])

        failing = []
        for v in beat_vs:
            sc_cur = scenes[v.beat_index - 1]
            cur_mode = str(sc_cur.get("visual_mode") or "").strip().lower()
            if (
                cur_mode == "broll_video"
                and v.repair_action == "keep"
                and (
                    (strict_short_broll and v.semantic_alignment >= MIN_SHORT_BROLL_SEMANTIC_SCORE)
                    or (not strict_short_broll and v.semantic_alignment > MIN_BROLL_SEMANTIC_SCORE)
                )
                and v.artifact_free > MIN_BROLL_SEMANTIC_SCORE
                and not v.is_duplicate
            ):
                print(
                    f"[vision-critic] preserved valid broll_video Beat {v.beat_index} "
                    f"(semantic={v.semantic_alignment:.0f}, artifact={v.artifact_free:.0f})",
                    flush=True,
                )
                continue
            if v.needs_repair(flagged_globally=(v.beat_index in flagged_set)):
                failing.append(v)
        if not failing:
            print(
                f"[vision-critic] Global={global_v.global_cohesion_score:.1f} | "
                f"ALL {len(beat_vs)} beats PASSED on pass {pass_idx + 1}",
                flush=True,
            )
            break

        if regenerate_fn is None:
            for fv in failing:
                print(
                    f"[vision-critic] Global={global_v.global_cohesion_score:.1f} | "
                    f"Beat {fv.beat_index}: semantic={fv.semantic_alignment:.0f} "
                    f"aesthetic={fv.aesthetic_integration:.0f} artifact={fv.artifact_free:.0f} "
                    f"action={fv.repair_action} (no regenerate_fn provided — repair skipped)",
                    flush=True,
                )
            break

        if pass_idx >= eff_max_repair_passes:
            for fv in failing:
                print(
                    f"[vision-critic] Global={global_v.global_cohesion_score:.1f} | "
                    f"Beat {fv.beat_index}: semantic={fv.semantic_alignment:.0f} "
                    f"aesthetic={fv.aesthetic_integration:.0f} artifact={fv.artifact_free:.0f} "
                    f"action={fv.repair_action} (repair pass cap reached)",
                    flush=True,
                )
            break

        # On Shorts (`strict_short_broll=True`), cut Flux neuron waste by regenerating ONLY severe failures
        # (`semantic <= 4.0` or `artifact <= 4.0`), max 1 pass x 2 worst beats!
        repair_candidates = failing
        if strict_short_broll:
            severe_only = [
                fv for fv in failing
                if fv.semantic_alignment <= SHORT_REPAIR_SEVERE_SCORE_CEIL
                or fv.artifact_free <= SHORT_REPAIR_SEVERE_SCORE_CEIL
            ]
            skipped_non_severe = [fv for fv in failing if fv not in severe_only]
            if skipped_non_severe:
                print(
                    f"[vision-critic] Short neuron-budget guard: skipping {len(skipped_non_severe)} non-severe beat(s) "
                    f"{[d.beat_index for d in skipped_non_severe]} (only regenerating semantic<=4 or artifact<=4).",
                    flush=True,
                )
            repair_candidates = severe_only
            if not repair_candidates:
                break

        passes_used += 1
        ranked_failing = sorted(
            repair_candidates,
            key=lambda fv: (fv.min_score, 0 if fv.is_duplicate else 1, fv.beat_index),
        )
        cap_per_pass = eff_max_repairs_per_pass
        to_repair = ranked_failing[:cap_per_pass]
        deferred = ranked_failing[cap_per_pass:]
        if deferred:
            print(
                f"[vision-critic] Pass {passes_used}: repairing top {len(to_repair)} worst beat(s) "
                f"(cap={cap_per_pass}); deferring {len(deferred)} beat(s) {[d.beat_index for d in deferred]}.",
                flush=True,
            )
        if _asset_guard.cf_quota_exhausted:
            print(
                f"[vision-critic] cf_quota_exhausted circuit breaker is tripped; "
                f"skipping Flux regeneration for {len(to_repair)} beat(s) "
                f"{[d.beat_index for d in to_repair]}.",
                flush=True,
            )
            for fv in to_repair:
                repair_log.append(
                    {
                        "pass": passes_used,
                        "beat_index": fv.beat_index,
                        "beat_id": fv.beat_id,
                        "scores_before": {
                            "semantic": fv.semantic_alignment,
                            "aesthetic": fv.aesthetic_integration,
                            "artifact_free": fv.artifact_free,
                        },
                        "action": fv.repair_action,
                        "status": "skipped_cf_quota_exhausted",
                    }
                )
            break

        repaired_any = False
        for fv in to_repair:
            sc = scenes[fv.beat_index - 1]
            action = fv.repair_action
            if action == "keep":
                action = (
                    "replace_broll_with_editorial_scene"
                    if str(sc.get("visual_mode") or "").lower() == "broll_video"
                    else "regenerate_editorial_scene"
                )
            positive_prompt = fv.rewritten_prompt or sanitize_positive_prompt(
                str(sc.get("literal_prop_prompt") or "")
            )
            repaired_scene = None
            try:
                repaired_scene = regenerate_fn(sc, action, positive_prompt)
            except Exception as rep_exc:
                repair_log.append(
                    {
                        "pass": passes_used,
                        "beat_index": fv.beat_index,
                        "beat_id": fv.beat_id,
                        "scores_before": {
                            "semantic": fv.semantic_alignment,
                            "aesthetic": fv.aesthetic_integration,
                            "artifact_free": fv.artifact_free,
                        },
                        "action": action,
                        "status": f"error:{type(rep_exc).__name__}",
                    }
                )
                continue

            if isinstance(repaired_scene, dict):
                repaired_any = True
                scenes[fv.beat_index - 1] = repaired_scene
                _post_repair_reharmonize_scene(repaired_scene, pub, seed=fv.beat_index + passes_used * 31)
                new_mode = str(repaired_scene.get("visual_mode") or "")
                print(
                    f"[vision-critic] Global={global_v.global_cohesion_score:.1f} | "
                    f"Beat {fv.beat_index}: semantic={fv.semantic_alignment:.0f} -> "
                    f"repaired ({action} -> {new_mode or 'editorial_scene_full'})",
                    flush=True,
                )
                repair_log.append(
                    {
                        "pass": passes_used,
                        "beat_index": fv.beat_index,
                        "beat_id": fv.beat_id,
                        "scores_before": {
                            "semantic": fv.semantic_alignment,
                            "aesthetic": fv.aesthetic_integration,
                            "artifact_free": fv.artifact_free,
                        },
                        "is_duplicate": fv.is_duplicate,
                        "action": action,
                        "new_mode": new_mode,
                        "rewritten_prompt": positive_prompt,
                        "status": "repaired",
                    }
                )
        if not repaired_any:
            print(
                f"[vision-critic] Pass {passes_used}: no beat could be regenerated (e.g. missing image keys/outage); stopping repair loop.",
                flush=True,
            )
            break

    passed = fallback_used or (
        last_global is not None
        and all(
            (
                str(scenes[v.beat_index - 1].get("visual_mode") or "").strip().lower() == "broll_video"
                and v.repair_action == "keep"
                and v.semantic_alignment > MIN_BROLL_SEMANTIC_SCORE
                and v.artifact_free > MIN_BROLL_SEMANTIC_SCORE
                and not v.is_duplicate
            )
            or not v.needs_repair(flagged_globally=(v.beat_index in set(last_global.flagged_beats)))
            for v in last_verdicts
        )
    )

    result = VisionCriticResult(
        passed=passed,
        global_audit=last_global,
        beat_verdicts=last_verdicts,
        repair_passes_used=passes_used,
        repair_log=repair_log,
        contact_sheet_path=str(sheet_path),
        fallback_used=fallback_used,
        fallback_reason=fallback_reason,
    )

    if trace_path is not None:
        tp = Path(trace_path)
        trace_data: dict[str, Any] = {}
        if tp.is_file():
            try:
                trace_data = json.loads(tp.read_text(encoding="utf-8"))
            except Exception:
                trace_data = {}
        trace_data["global_cohesion_score"] = (
            last_global.global_cohesion_score if last_global else None
        )
        trace_data["vision_critic_log"] = repair_log
        trace_data["vision_critic_summary"] = result.to_dict()
        write_director_trace(trace_data, tp)

    return result


run_vision_critic = run_global_local_vision_critic


__all__ = [
    "BeatVisionVerdict",
    "DEFAULT_MAX_REPAIRS_PER_PASS",
    "GlobalAuditVerdict",
    "MIN_BEAT_SCORE",
    "MIN_BROLL_SEMANTIC_SCORE",
    "SHORT_MAX_REPAIR_PASSES",
    "SHORT_MAX_REPAIRS_PER_PASS",
    "SHORT_REPAIR_SEVERE_SCORE_CEIL",
    "VALID_REPAIR_ACTIONS",
    "VISION_CRITIC_TIMEOUT_SEC",
    "VisionCriticResult",
    "parse_vision_critic_payload",
    "render_vision_audit_contact_sheet",
    "run_global_local_vision_critic",
    "run_vision_critic",
]
