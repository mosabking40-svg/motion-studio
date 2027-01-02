"""
Athar Studio 3-Tier Visual & B-Roll Asset Engine + Gemini Vision Gate (`engine/media/asset_guard.py`).

Re-exports all deterministic local CV/face guards from `engine.guards.asset_guard` AND adds:
- Tier 1: Real moving royalty-free B-roll video clips (5-15s, >= 1080p) via Pexels Video API,
  Pixabay Video API (when keys exist in env), and Wikimedia Commons public-domain video (zero key),
  specifically targeted to the first 15-20s after `music_drop_sec` and peak dramatic beats.
- Tier 2: Authentic archival photographs, historical documents, and dark classical paintings
  (width >= 1280px) via Wikimedia Commons API, zero API key required.
- Tier 3: Style-locked Athar dark chiaroscuro editorial art fallback (when enabled on Gemini key)
  with strict Gemini Vision quality & relevance gating.
- Episode-wide `EpisodeAssetRegistry` enforcing a strict `used_asset_ids` set so NO image or
  video clip is EVER reused twice in the same episode.
"""

from __future__ import annotations

import base64
from dataclasses import asdict, dataclass, field
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import re
from typing import Any, Callable, Mapping, Sequence
import urllib.error
import urllib.parse
import urllib.request

from engine.core.gemini_models import (
    UTILITY_GEMINI_MODELS,
    build_tiered_candidate_models,
    call_gemini_generate_content,
    discover_gemini_models,
)
from engine.guards.asset_guard import (
    BANNED_OFF_TOPIC_LIFESTYLE_RE,
    BANNED_PLACEHOLDER_PATTERNS,
    DEFAULT_FRAME_ZERO_MIN_CONTRAST,
    DEFAULT_FRAME_ZERO_MIN_LUMINANCE,
    DEFAULT_MIN_IMAGE_HEIGHT_PX,
    DEFAULT_MIN_IMAGE_WIDTH_PX,
    AssetGuardResult,
    HAS_PIL,
    Image,
    _is_oversized_closeup_face_or_mouth,
    _is_text_heavy_motivational_stock,
    build_programmatic_visual_beat_fallback,
    contains_banned_placeholder,
    inspect_image_asset,
    validate_remote_image_url,
    validate_scene_asset,
)
from engine.media.color_harmonizer import (
    DEFAULT_DHASH_MAX_HAMMING,
    compute_dhash,
    compute_sobel_saliency_focal_point,
    format_dhash_hex,
    generate_static_caption_scrim,
    generate_static_vignette_overlay,
    harmonize_editorial_scene,
    is_dhash_duplicate,
)
from engine.media.cutout_processor import (
    CutoutSanityError,
    compute_chroma_key_ratios,
    compute_image_luminance_stats,
    create_25d_blurred_backdrop,
    extract_paper_cutout,
)
import time

_LOGGER = logging.getLogger(__name__)

USER_AGENT = "AtharStudioBot/1.0 (https://github.com/mosabking40-svg/motion-studio)"

# Module 0 Architectural Invariant: ZERO hardcoded fallback prop/metaphor arrays.
# All visual subjects must originate from the scene's own 5D tags / Visual Director output.
_VAGUE_SINGLE_WORDS: frozenset[str] = frozenset(
    {
        "greed", "crowd", "fear", "money", "panic", "wealth", "illusion", "power",
        "mindset", "success", "bubble", "market", "crash", "history", "dark", "mood",
        "tension", "drama", "abstract", "concept", "trap", "secret", "truth",
    }
)


def derive_topic_anchor_queries(
    topic_context: str = "",
    *,
    pillar_tag: str = "",
) -> tuple[str, ...]:
    """Derive clean English query tokens strictly from caller-supplied `topic_context` (ZERO canned pools)."""
    _ = pillar_tag
    cleaned = re.sub(r"[^A-Za-z0-9\s\-]", " ", str(topic_context or "")).strip()
    words = [w for w in cleaned.split() if len(w) >= 3 and w.lower() not in _VAGUE_SINGLE_WORDS]
    if len(words) >= 2:
        return (" ".join(words[:6]),)
    return ()


def synthesize_english_visual_query(
    raw_query: str = "",
    *,
    scene: Mapping[str, Any] | None = None,
    pillar_tag: str = "",
    scene_index: int = 0,
    topic_context: str = "",
) -> str:
    """Return a concrete English query derived strictly from the scene's 5D tags / explicit query fields.

    ZERO canned fallback prop/metaphor pools! Returns `""` if no concrete English query exists.
    """
    _ = (pillar_tag, scene_index)
    cleaned = re.sub(r"[^A-Za-z0-9\s\-]", " ", str(raw_query or "")).strip()
    words = [w for w in cleaned.split() if len(w) >= 3]
    non_vague = [w for w in words if w.lower() not in _VAGUE_SINGLE_WORDS]
    if len(words) >= 2 and len(non_vague) >= 2:
        return " ".join(words[:7])

    if scene is not None:
        tags_5d = scene.get("tags_5d") if isinstance(scene.get("tags_5d"), Mapping) else {}
        for candidate in (
            f"{tags_5d.get('scene_setting') or ''} {tags_5d.get('core_action') or ''}".strip(),
            str(scene.get("broll_query") or ""),
            str(scene.get("literal_prop_prompt") or ""),
            str(scene.get("visual_search_query_en") or ""),
            str(scene.get("image_query") or ""),
            str(scene.get("entity_name") or ""),
            str(scene.get("topic_en") or ""),
        ):
            val = re.sub(r"[^A-Za-z0-9\s\-]", " ", candidate).strip()
            val_words = [w for w in val.split() if len(w) >= 3 and w.lower() not in _VAGUE_SINGLE_WORDS]
            if len(val_words) >= 2:
                return " ".join(val_words[:7])

    anchors = derive_topic_anchor_queries(topic_context)
    return anchors[0] if anchors else ""

TIER1_MIN_VIDEO_DURATION_SEC: float = 5.0
TIER1_MAX_VIDEO_DURATION_SEC: float = 15.0
TIER1_MAX_CLIP_PLAY_SEC: float = 4.0
TIER1_MIN_VIDEO_HEIGHT_PX: int = 1080
TIER1_POST_DROP_BROLL_WINDOW_SEC: float = 20.0
MAX_YOUTUBE_FLUX_IMAGES: int = 32
SHORTS_MAX_FLUX_BEATS: int = 16

TIER2_MIN_ARCHIVAL_WIDTH_PX: int = 1280
TIER2_MIN_ARCHIVAL_HEIGHT_PX: int = 720

ATHAR_CHIAROSCURO_STYLE_PROMPT = (
    "Museum-grade dark chiaroscuro oil painting, Rembrandt candlelit lighting, "
    "deep obsidian charcoal (#0A0B0D) shadows, warm antique gold (#C9A86A) rim light, "
    "subtle crimson (#E04F33) focal undertone where appropriate, authentic archival linen canvas texture, "
    "cinematic documentary composition with clear negative space, NO text, NO English words, "
    "NO letters, NO numbers overlay, NO watermarks, NO logos, NO modern corporate clichés. "
    "Subject: {subject}"
)

# Deterministic metadata rejection rules (mirrors Gemini Vision gate)
_TEXT_OVERLAY_RE = re.compile(
    r"\b(?:do\s+more|never\s+give\s+up|work\s+hard|hustle|grind|believe\s+in\s+yourself|"
    r"stay\s+positive|motivational|inspirational\s+quote|quote\s+poster|text\s+overlay|"
    r"infographic|typography\s+poster|neon\s+sign|word\s+art|chalkboard\s+quote|meme)\b",
    re.IGNORECASE,
)

_WATERMARK_LOGO_RE = re.compile(
    r"\b(?:watermark|watermarked|shutterstock|getty\s*images|istock(?:photo)?|alamy|"
    r"depositphotos|dreamstime|123rf|vecteezy|adobe\s*stock|stock\s*photo\s*preview|"
    r"brand\s*logo|company\s*logo|corporate\s*logo|qr\s*code|barcode|screenshot)\b",
    re.IGNORECASE,
)

_GENERIC_CLICHE_RE = re.compile(
    r"\b(?:skull|skulls|skeleton|mannequin|mannequins|dummy|dummies|broken\s+statue|"
    r"cracked\s+statue|smiling\s+(?:corporate\s+)?handshake|corporate\s+handshake|"
    r"business\s+handshake|thumbs\s+up|clipart|cartoon|mascot|emoji|stick\s+figure)\b",
    re.IGNORECASE,
)

_AWKWARD_CROP_HINT_RE = re.compile(
    r"\b(?:extreme\s+close[- ]?up\s+(?:mouth|chin|nose|lips|teeth)|macro\s+(?:mouth|chin|nose|lips))\b",
    re.IGNORECASE,
)

# Defect #5: Strict topic-aware rejection filters for inappropriate / off-topic archival images
_NUDITY_MYTH_NUDE_RE = re.compile(
    r"\b(?:nude|nudity|naked|semi[- ]?nude|topless|bare\s+chest|bare\s+torso|undressed|"
    r"erotic|sensual|odalisque|bather|bathers|venus|aphrodite|bacchus|satyr|nymph|"
    r"putti|cupid|adam\s+and\s+eve|michelangelo\s+david|apollo\s+belvedere|male\s+torso|"
    r"female\s+nude|male\s+nude|akt|nu\s+couch)\b",
    re.IGNORECASE,
)

_UNRELATED_RELIGION_SCRIPT_RE = re.compile(
    r"\b(?:hebrew|torah|talmud|yiddish|synagogue|menorah|ethiopian\s+(?:icon|manuscript|art|church)|"
    r"ethiopic|ge'?ez|coptic\s+icon|orthodox\s+icon|byzantine\s+icon|russian\s+icon|"
    r"virgin\s+mary|madonna\s+and\s+child|crucifixion|altarpiece|saint\s+[a-z]+|saints|"
    r"gospel\s+book|illuminated\s+bible|psalter|sanskrit|devanagari|tibetan\s+script|"
    r"buddha|buddhist|hindu\s+temple|shiva|ganesha)\b",
    re.IGNORECASE,
)

_MODERN_STOREFRONT_GRAFFITI_RE = re.compile(
    r"\b(?:storefront|shopfront|graffiti|street\s+art|shopping\s+mall|supermarket|"
    r"grocery\s+store|convenience\s+store|fast\s+food|retail\s+store|vending\s+machine|"
    r"parking\s+lot|strip\s+mall|coffee\s+shop\s+exterior|modern\s+shop)\b",
    re.IGNORECASE,
)

_WAR_EXPLOSION_RE = re.compile(
    r"\b(?:battleship|warship|world\s+war|wwii|ww2|wwi|ww1|explosion|exploding|torpedo|"
    r"aircraft\s+carrier|artillery|bomber|bombing|missile|nuclear\s+explosion|atomic\s+bomb|"
    r"grenade|submarine|destroyer|pearl\s+harbor|bismarck|d[- ]day|battlefield|"
    r"naval\s+battle|combat\s+photograph|tank\s+battle|air\s+raid)\b",
    re.IGNORECASE,
)

_TOPIC_ALLOWS_RELIGION_RE = re.compile(
    r"(?:religion|church|christian|jewish|hebrew|ethiop|coptic|icon|bible|torah|buddh|hindu|ديني|كنيسة|مسيحي|يهودي|إسلام|معبد|أيقونة)",
    re.IGNORECASE,
)
_TOPIC_ALLOWS_WAR_RE = re.compile(
    r"(?:war|military|battle|wwii|ww2|wwi|navy|ship\s+sunk|battleship|army|حرب|عسكري|معركة|جيش|سفينة\s+حربية|انفجار\s+نووي)",
    re.IGNORECASE,
)
_TOPIC_ALLOWS_MODERN_RETAIL_RE = re.compile(
    r"(?:storefront|supermarket|retail|graffiti|street\s+art|متجر|سوبرماركت|جرافيتي)",
    re.IGNORECASE,
)

# Reject unrelated currency banknotes, tax newspapers, and Dutch fruit still lifes on psychology/non-financial topics
_UNRELATED_CURRENCY_OR_TAX_RE = re.compile(
    r"\b(?:banknote|banknotes|ruble|rubles|rouble|roubles|kopek|dollar\s+bill|paper\s+money|"
    r"currency\s+note|tax\s+return|income\s+tax|tax\s+newspaper|internal\s+revenue|irs\s+form|"
    r"duty\s+stamp|treasury\s+note|revenue\s+act)\b",
    re.IGNORECASE,
)
_UNRELATED_DUTCH_FRUIT_RE = re.compile(
    r"\b(?:fruit\s+still\s+life|still\s+life\s+with\s+fruit|pronkstilleven|banquet\s+piece|"
    r"grapes?\s+and\s+peaches|lobster\s+still\s+life|dutch\s+(?:fruit|flower)\s+(?:still\s+life|painting))\b",
    re.IGNORECASE,
)
_TOPIC_ALLOWS_FINANCE_TAX_RE = re.compile(
    r"(?:tulip|توليب|dutch|هولند|holland|amsterdam|أمستردام|1634|1637|tax|ضريبة|ruble|روبل|"
    r"russia|روسي|currency|عملة|banknote|ورقة\s+نقدية|bank|بنك|barings|بارينج|ponzi|بونزي|"
    r"madoff|مادوف|lehman|ليمان|enron|إنرون|wall\s+street|وول\s+ستريت|market|سوق|stock|أسهم|"
    r"bubble|فقاعة|debt|دين|money|مال|econom|اقتصاد)",
    re.IGNORECASE,
)

VISION_MIN_RELEVANCE_SCORE: float = 7.0

_PEAK_DRAMA_AR_RE = re.compile(
    r"(?:انهار|انهيار|سقوط|إفلاس|فقاعة|ذروة|انفجار|صمت|خدعة|مفاجأة|كارثة|خسارة|تصفير|انقلاب|حسم)"
)

_ARCHIVAL_CLASSICAL_BOOST_RE = re.compile(
    r"\b(?:painting|oil\s+on\s+canvas|chiaroscuro|rembrandt|vermeer|caravaggio|goya|"
    r"engraving|etching|lithograph|archival|archive|manuscript|parchment|ledger|"
    r"historical|historic|photograph|17th|18th|19th|century|museum|portrait|document)\b",
    re.IGNORECASE,
)

_ALLOWED_IMAGE_MIMES = frozenset({"image/jpeg", "image/jpg", "image/png", "image/webp"})
_ALLOWED_VIDEO_MIMES = frozenset({"video/mp4", "video/webm", "video/ogg", "application/ogg"})


HttpJsonFn = Callable[[str, dict[str, str], float], Any]
HttpBytesFn = Callable[[str, float], bytes | None]
HttpPostFn = Callable[[str, dict[str, str], bytes, float], tuple[int, dict[str, str], bytes]]
VisionCallerFn = Callable[[bytes, str, str, bool], dict[str, Any]]
StyleImageGenFn = Callable[[str, Path], str | None]

STEP2_COLLAGE_MODES: frozenset[str] = frozenset(
    {
        "integrated_cutout",
        "editorial_scene_full",
        "cutout_prop",
        "broll_video",
        "editorial_scene",
        "archival_doc",
    }
)
SYNTH_PROMPT_MODELS: tuple[str, ...] = UTILITY_GEMINI_MODELS
SYNTH_PROMPT_TIMEOUT_SEC: float = 15.0
BATCH_SYNTH_PROMPT_TIMEOUT_SEC: float = 22.0
_EXPLICIT_FLUX_PROMPT_KEYS: tuple[str, ...] = (
    "flux_prompt",
    "editorial_scene_prompt",
    "literal_prop_prompt",
    "visual_prompt",
    "image_prompt",
    "imagePrompt",
    "positive_prompt",
)
_QUERY_FLUX_PROMPT_KEYS: tuple[str, ...] = (
    "broll_query",
    "search_query",
    "english_prompt",
    "visual_search_query_en",
    "image_query",
)
_FIELDS_5D_PROMPT_KEYS: tuple[str, ...] = (
    "literal_subject",
    "scene_setting",
    "core_action",
    "shot_evidence",
)
# Quota-aware Cloudflare Workers AI FLUX.2 -> FLUX.1 Schnell tiered generation ladder
CLOUDFLARE_FLUX_PRIMARY_MODEL = "@cf/black-forest-labs/flux-2-klein-4b"
CLOUDFLARE_FLUX_FALLBACK_MODEL = "@cf/black-forest-labs/flux-1-schnell"
CLOUDFLARE_FLUX_MODEL = CLOUDFLARE_FLUX_PRIMARY_MODEL
CLOUDFLARE_FLUX_PRIMARY_NEURONS = 104
CLOUDFLARE_FLUX_FALLBACK_NEURONS = 58
CF_QUOTA_EXHAUSTED_WARNING = (
    "[asset-guard][cf-flux] Daily 10k neuron quota exhausted (code 4006); "
    "tripping circuit breaker and routing remaining scenes to stock media."
)
cf_quota_exhausted: bool = False


def is_cf_quota_exhausted() -> bool:
    """Return True if the in-run Cloudflare daily-quota (code 4006) circuit breaker is tripped."""
    return bool(cf_quota_exhausted)


def reset_cf_quota_circuit_breaker() -> None:
    """Reset the in-run Cloudflare daily-quota circuit breaker flag."""
    global cf_quota_exhausted
    cf_quota_exhausted = False


def _is_cf_daily_quota_error(status: int, raw_body: bytes | str) -> bool:
    """Detect Cloudflare Workers AI HTTP 429 daily 10,000-neuron exhaustion (code 4006)."""
    if int(status) != 429:
        return False
    text = (
        raw_body.decode("utf-8", errors="replace")
        if isinstance(raw_body, (bytes, bytearray))
        else str(raw_body or "")
    )
    low = text.lower()
    if "10,000 neurons" in low or "10000 neurons" in low:
        return True
    if re.search(r'"code"\s*:\s*4006\b', text) or "code 4006" in low or "code=4006" in low:
        return True
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            if parsed.get("code") == 4006 or str(parsed.get("code") or "") == "4006":
                return True
            for err in parsed.get("errors") or []:
                if isinstance(err, dict):
                    if err.get("code") == 4006 or str(err.get("code") or "") == "4006":
                        return True
                    msg = str(err.get("message") or "").lower()
                    if "10,000 neurons" in msg or "10000 neurons" in msg or "4006" in msg:
                        return True
    except Exception:
        pass
    return False


def _trip_cf_quota_circuit_breaker() -> None:
    """Trip the in-run circuit breaker and log ONE clear warning."""
    global cf_quota_exhausted
    if not cf_quota_exhausted:
        cf_quota_exhausted = True
        _LOGGER.warning(CF_QUOTA_EXHAUSTED_WARNING)
        print(CF_QUOTA_EXHAUSTED_WARNING, flush=True)


PIXABAY_MAX_VIDEO_BYTES = 25 * 1024 * 1024
PIXABAY_MIN_HD_WIDTH_PX = 1280
BROLL_RERANK_MIN_SCORE = 3.0
BROLL_RERANK_MAX_CANDIDATES = 5
MAX_SHORT_BROLL_BEATS = 1
MAX_SHORT_STOCK_VIDEO_FALLBACKS = 2
MIN_VIDEO_MEAN_LUMINANCE = 18.0
MIN_VIDEO_STD_DEV = 14.0
VIDEO_SAMPLE_FRACTIONS: tuple[float, ...] = (0.25, 0.50, 0.75)
SHORT_BROLL_MIN_5D_SCORE = 7.0
MAX_SHORT_BROLL_MEAN_LUMA = 125.0
_SHORT_BROLL_CLICHE_RE = re.compile(
    r"\b(?:statue|statues|greek|roman|marble\s+bust|bust\s+statue|sculpture|"
    r"audio\s+mixer|mixing\s+console|sound\s+board|soundboard|dj\s+mixer|"
    r"equalizer|fader|gavel|courtroom|judge|hammer|verdict|justice\s+scale|"
    r"studio\s+microphone|podcast\s+mic)\b",
    re.IGNORECASE,
)

FLUX_CUTOUT_PROMPT_TEMPLATE = (
    "Single isolated physical object: {prompt}, "
    "centered cleanly on pure flat solid white background #FFFFFF, "
    "tactile dark archival editorial realism, muted gold #D4AF37 and crimson #C62828 accents, "
    "crisp outer silhouette, soft directional studio lighting, blank clean surface"
)

FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE = (
    "{prompt}, dark archival editorial documentary illustration, "
    "deep charcoal shadows #0E1014, warm tungsten gold rim light #D4AF37, "
    "subtle crimson focal accent #C62828, tactile linen paper grain, "
    "physical human actions lighting shadows and clean unmarked props, "
    "cinematic documentary framing"
)

FLUX_DEPTH_SEPARATION_CUE = (
    "35mm anamorphic dark-luxury documentary still, distinct isolated foreground subject "
    "with warm golden chiaroscuro rim lighting, deep moody atmospheric background with "
    "natural depth separation, shallow depth of field, rich obsidian shadows, "
    "zero text, zero watermarks"
)

FLUX_ANTI_TEXT_SUFFIX = (
    "pure dark-luxury photography, completely blank unprinted surfaces, "
    "zero text, zero letters, zero words, zero stamps, zero typography, zero watermarks"
)

_FLUX_TEXT_PROP_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bmovie\s+posters?\b", re.IGNORECASE), "blank matte framed canvas"),
    (re.compile(r"\bbook\s+covers?\b", re.IGNORECASE), "blank leather-bound volume"),
    (re.compile(r"\bdossier\s+labels?\b", re.IGNORECASE), "plain unmarked kraft folder"),
    (re.compile(r"\b(?:classified|redacted)\b", re.IGNORECASE), ""),
    (re.compile(r"\bposters?\b", re.IGNORECASE), "blank matte framed canvas"),
    (re.compile(r"\bnewspapers?\b", re.IGNORECASE), "blank cream paper sheets"),
    (re.compile(r"\bmagazines?\b", re.IGNORECASE), "blank glossy paper folio"),
    (re.compile(r"\b(?:headlines?|titles?)\b", re.IGNORECASE), ""),
    (re.compile(r"\bstamps?\b", re.IGNORECASE), ""),
    (re.compile(r"\bsigns?\b", re.IGNORECASE), ""),
)


def sanitize_flux_anti_text_props(prompt: str, *, append_suffix: bool = True) -> str:
    """Strip/replace English text-inducing props (`classified`, `stamp`, `poster`, `book cover`,
    `title`, `headline`, `newspaper`, `sign`, `dossier label`, `magazine`, `movie poster`)
    so Flux stops hallucinating garbled text artifacts."""
    text = str(prompt or "").strip()
    if not text:
        return ""
    for pat, repl in _FLUX_TEXT_PROP_REPLACEMENTS:
        text = pat.sub(repl, text)
    text = re.sub(r"\s*,\s*(?:,\s*)+", ", ", text)
    text = re.sub(r"\s+", " ", text).strip(" ,;-")
    if append_suffix and text and "completely blank unprinted surfaces" not in text.lower():
        text = f"{text}, {FLUX_ANTI_TEXT_SUFFIX}"
    return text

DEFAULT_NVIDIA_FLUX_URL = "https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell"
STOCK_DARK_MOOD_QUALIFIERS = "dark moody shadows low key"
STOCK_BRIGHT_REJECT_MEAN = 118.0
STOCK_GRADED_MAX_MEAN = 105.0


def enrich_flux_prompt_for_depth(prompt: str, *, orientation: str = "portrait") -> str:
    """Append depth-separation cinematography cues to vertical Short Flux prompts when absent."""
    base = re.sub(r"\s+", " ", str(prompt or "")).strip(" ,;")
    if not base:
        return ""
    orient_low = str(orientation or "portrait").strip().lower()
    if orient_low not in ("portrait", "vertical", "9:16", "tiktok"):
        return base
    low = base.lower()
    if "depth separation" in low or ("shallow depth of field" in low and "rim light" in low):
        return base
    return f"{base}, {FLUX_DEPTH_SEPARATION_CUE}"


def upscale_image_bytes_lanczos(
    img_bytes: bytes,
    target_size: tuple[int, int] = (1080, 1920),
    *,
    center_crop_aspect: bool = False,
) -> bytes:
    """Optionally center-crop square/mismatched output to exact target aspect (e.g. `1024x1024 -> 576x1024`),
    then upscale to `target_size` via Pillow Lanczos + subtle UnsharpMask."""
    if not img_bytes or not HAS_PIL or Image is None:
        return img_bytes
    try:
        from PIL import ImageFilter  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as im:
            im.load()
            rgb = im.convert("RGB")
            tw, th = int(target_size[0]), int(target_size[1])
            src_w, src_h = rgb.size
            if center_crop_aspect and src_w > 0 and src_h > 0 and tw > 0 and th > 0:
                target_ar = float(tw) / float(th)
                src_ar = float(src_w) / float(src_h)
                if abs(src_ar - target_ar) > 0.04:
                    if src_ar > target_ar:
                        crop_w = max(1, int(round(src_h * target_ar)))
                        left = max(0, (src_w - crop_w) // 2)
                        rgb = rgb.crop((left, 0, left + crop_w, src_h))
                    else:
                        crop_h = max(1, int(round(src_w / target_ar)))
                        top = max(0, (src_h - crop_h) // 2)
                        rgb = rgb.crop((0, top, src_w, top + crop_h))
            if rgb.size == (tw, th):
                buf_same = io.BytesIO()
                rgb.save(buf_same, format="PNG")
                return buf_same.getvalue() if center_crop_aspect else img_bytes
            upscaled = rgb.resize((tw, th), Image.Resampling.LANCZOS)
            sharpened = upscaled.filter(ImageFilter.UnsharpMask(radius=1.0, percent=45, threshold=3))
            buf = io.BytesIO()
            sharpened.save(buf, format="PNG")
            return buf.getvalue()
    except Exception as exc:
        _LOGGER.warning("[asset-guard][upscale] Lanczos upscale skipped cleanly: %s", exc)
        return img_bytes


def apply_dark_luxury_grade_bytes(
    img_bytes: bytes,
    *,
    brightness_factor: float = 0.62,
    contrast_factor: float = 1.08,
    max_final_mean: float = STOCK_GRADED_MAX_MEAN,
) -> bytes:
    """Deterministically apply dark-luxury exposure/contrast/vignette grade so final mean <= 105."""
    if not img_bytes or not HAS_PIL or Image is None:
        return img_bytes
    try:
        import numpy as _np
        from PIL import ImageEnhance  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as im:
            im.load()
            rgb = im.convert("RGB")
            graded = ImageEnhance.Brightness(rgb).enhance(float(brightness_factor))
            graded = ImageEnhance.Contrast(graded).enhance(float(contrast_factor))
            arr = _np.asarray(graded, dtype=_np.float32)
            h, w = arr.shape[:2]
            yy = _np.linspace(-1.0, 1.0, h, dtype=_np.float32)[:, None]
            xx = _np.linspace(-1.0, 1.0, w, dtype=_np.float32)[None, :]
            dist = _np.sqrt(xx * xx * 0.90 + yy * yy * 0.92)
            vig = _np.clip((dist - 0.32) / 1.05, 0.0, 1.0)
            vig_alpha = (vig * vig * (3.0 - 2.0 * vig)) * 0.58
            border = _np.array([14.0, 16.0, 20.0], dtype=_np.float32).reshape((1, 1, 3))
            arr = arr * (1.0 - vig_alpha[..., None]) + border * vig_alpha[..., None]
            luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
            cur_mean = float(luma.mean())
            if cur_mean > float(max_final_mean) and cur_mean > 1.0:
                scale = (float(max_final_mean) - 2.0) / cur_mean
                arr = arr * max(0.25, min(1.0, scale))
            out_im = Image.fromarray(_np.clip(arr, 0.0, 255.0).round().astype(_np.uint8), mode="RGB")
            buf = io.BytesIO()
            out_im.save(buf, format="JPEG", quality=92, optimize=True)
            return buf.getvalue()
    except Exception as exc:
        _LOGGER.warning("[asset-guard][dark-grade] skipped cleanly: %s", exc)
        return img_bytes

BANNED_VAGUE_DARK_PROMPT_RE = re.compile(
    r"\b(?:silhouette|silhouettes|shadow\s+head|dark\s+figure\s+from\s+behind|figure\s+from\s+behind|"
    r"person\s+from\s+behind|man\s+from\s+behind|abstract\s+glowing\s+orb|glowing\s+orb|"
    r"minimalist\s+dot|minimal\s+dot|dark\s+shadow\s+figure|faceless\s+shadow|faceless\s+figure|"
    r"glowing\s+ring|glowing\s+circle|minimal(?:ist)?\s+icon|shadowy\s+figure|black\s+shadow\s+head)\b",
    re.IGNORECASE,
)

BANNED_CARTOON_STYLE_RE = re.compile(
    r"\b(?:cartoon(?:ish|s)?|anime|pirate(?:s)?|treasure\s+chests?|chibi|"
    r"2d\s+comic(?:\s+characters?)?|comic\s+(?:book\s+)?characters?|game\s+characters?|"
    r"mascot|clipart|toon|cel[- ]shaded|kawaii)\b",
    re.IGNORECASE,
)

# Ban antique desk filler clichés unless the exact Arabic sentence literally mentions that object!
BANNED_ANTIQUE_CLICHE_RULES: tuple[tuple[re.Pattern[str], re.Pattern[str]], ...] = (
    (re.compile(r"\bcompass\b", re.IGNORECASE), re.compile(r"بوصل[ةه]")),
    (re.compile(r"\b(?:fountain\s+pen|inkwell|quill)\b", re.IGNORECASE), re.compile(r"(?:قلم|حبر|محبر[ةه]|ريش[ةه])")),
    (re.compile(r"\bmagnifying\s+glass\b", re.IGNORECASE), re.compile(r"(?:عدس[ةه]|مكبر[ةه])")),
    (re.compile(r"\b(?:pocket\s+watch|wall\s+clock|grandfather\s+clock)\b", re.IGNORECASE), re.compile(r"(?:ساع[ةه]|منب[ةه])")),
    (re.compile(r"\btypewriter\b", re.IGNORECASE), re.compile(r"(?:آل[ةه]\s+كاتب[ةه]|ال[ةه]\s+كاتب[ةه])")),
    (re.compile(r"\beuro\s+bills?\b", re.IGNORECASE), re.compile(r"(?:يورو|أموال|اموال|فلوس|نقود|عمل[ةه]|وراق\s+نقدي[ةه]|ورق[ةه]\s+نقدي[ةه])")),
    (re.compile(r"\b(?:archival\s+desk|detective\s+desk|vintage\s+office|antique\s+desk)\b", re.IGNORECASE), re.compile(r"(?:مكتب\s+(?:أثري|عتيق|تحقيق|محقق))")),
)

_VAGUE_HOOK_PROMPT_RE = re.compile(
    r"\b(?:glowing\s+(?:ring|circle|orb|dot|button|halo|icon)|white\s+button|bell\s+icon|"
    r"minimal(?:ist)?\s+(?:dot|circle|ring|icon|shape|symbol)|abstract\s+(?:circle|ring|dot|orb|shape|glow)|"
    r"neon\s+(?:ring|circle|dot)|geometric\s+(?:dot|circle|shape)|tiny\s+(?:dot|button|bell)|"
    r"silhouette|shadow\s+head|dark\s+figure\s+from\s+behind|figure\s+from\s+behind)\b",
    re.IGNORECASE,
)


def is_banned_vague_dark_prompt(prompt: str) -> bool:
    """Return True if a visual prompt asks for banned vague/dark motifs (`silhouette`, `shadow head`, etc.)."""
    return bool(BANNED_VAGUE_DARK_PROMPT_RE.search(str(prompt or "")))


def is_banned_cartoon_style_prompt(prompt: str) -> bool:
    """Return True if a Flux prompt asks for banned cartoon/anime/pirate/treasure-chest/chibi/comic styles."""
    return bool(BANNED_CARTOON_STYLE_RE.search(str(prompt or "")))


def is_banned_antique_cliche_prompt(prompt: str, spoken_text: str = "") -> bool:
    """Return True if prompt uses banned antique desk filler props not literally mentioned in `spoken_text`."""
    p = str(prompt or "")
    s = str(spoken_text or "")
    for prop_re, literal_ar_re in BANNED_ANTIQUE_CLICHE_RULES:
        if prop_re.search(p) and not literal_ar_re.search(s):
            return True
    return False


def strip_or_replace_antique_cliche_prompt(raw_prompt: str, spoken_text: str = "", fallback_idx: int = 0) -> str:
    """Strip banned antique desk filler clichés NOT literally mentioned in `spoken_text`.

    ZERO canned replacement prop arrays — returns cleaned prompt or `""` so Visual Director
    regenerates an authentic scene-specific subject instead of smuggling unrelated props.
    """
    _ = fallback_idx
    p = re.sub(r"\s+", " ", str(raw_prompt or "").strip())
    if not is_banned_antique_cliche_prompt(p, spoken_text):
        return p
    cleaned = p
    for prop_re, literal_ar_re in BANNED_ANTIQUE_CLICHE_RULES:
        if prop_re.search(cleaned) and not literal_ar_re.search(str(spoken_text or "")):
            cleaned = prop_re.sub(" ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;-")
    return cleaned if len(cleaned.split()) >= 2 else ""


_FLUX_NEGATIVE_PAREN_RE = re.compile(
    r"\(\s*(?:strictly\s+)?(?:no|without|avoid(?:ing)?|never|exclude|excluding|zero)\b[^)]*\)",
    re.IGNORECASE,
)
_FLUX_NEGATIVE_CLAUSE_RE = re.compile(
    r"(?:,\s*|;\s*|\s+)?\b(?:"
    r"strictly\s+no|"
    r"avoid(?:ing)?|"
    r"without|"
    r"excluding|"
    r"zero\s+(?:text|letters|words|numbers|watermarks?|logos?|frames?|clutter|icons?|silhouettes?|shadows?)|"
    r"never\s+(?:draw|include|show|add|use)|"
    r"do\s+not\s+(?:draw|include|show|add|use)"
    r")\b[^,.;()]*",
    re.IGNORECASE,
)
_FLUX_NO_ITEM_RE = re.compile(
    r"(?:,\s*|;\s*|\s+)(?<!saying\s)(?<!say\s)\bno\s+[^,.;()]+",
    re.IGNORECASE,
)
_FLUX_LEADING_NO_ITEM_RE = re.compile(
    r"^\s*no\s+[^,.;()]+(?:,\s*|;\s*|$)",
    re.IGNORECASE,
)
_FLUX_CLUTTER_WRAPPER_RE = re.compile(
    r"\b(?:vintage\s+desk|detective\s+desk|antique\s+desk|archival\s+desk|vintage\s+office|detective|surrounded\s+(?:by|with)\s+[^,.;()]*)\b",
    re.IGNORECASE,
)
_FLUX_SCREEN_TEXT_RE = re.compile(
    r"\b(?:(?:smartphone|mobile|phone|tablet|laptop|computer|monitor|tv|digital|app)\s+(?:screen|display|interface|ui|notifications?|dashboard|menu)|"
    r"close[- ]?up\s+(?:of\s+)?(?:screen|phone\s+screen|ui|text|sign|signage|document|headline|newspaper)|"
    r"readable\s+(?:text|words|letters|headline|sign|writing|screen)|"
    r"neon\s+sign(?:age)?|street\s+sign(?:age)?|billboards?|shop\s+sign(?:age)?|"
    r"text\s+overlay|caption\s+text|subtitle(?:s)?|english\s+(?:words|text|screen))\b",
    re.IGNORECASE,
)


def strip_negative_phrases_for_flux(prompt: str) -> str:
    """Strip ALL negative clauses ('no ...', 'avoid ...', 'without ...', 'strictly no ...',
    'zero text'), garbled phone/UI/signage text cues, and clutter wrappers strictly in Python
    before sending positive prompts to Flux.
    """
    text = str(prompt or "")
    if not text:
        return ""
    text = _FLUX_NEGATIVE_PAREN_RE.sub(" ", text)
    text = _FLUX_NEGATIVE_CLAUSE_RE.sub(" ", text)
    text = _FLUX_LEADING_NO_ITEM_RE.sub(" ", text)
    text = _FLUX_NO_ITEM_RE.sub(" ", text)
    text = _FLUX_CLUTTER_WRAPPER_RE.sub(" ", text)
    text = _FLUX_SCREEN_TEXT_RE.sub("dramatic light shadow across clean blank matte prop", text)
    text = re.sub(r"\bwith\s*(?=[,.;]|$)", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*,\s*(?:,\s*)+", ", ", text)
    text = re.sub(r"\s+([,.;])", r"\1", text)
    text = re.sub(r"^[,\s;:\-]+|[,\s;:\-]+$", "", text)
    return re.sub(r"\s+", " ", text).strip()


def sanitize_flux_style_prompt(raw_prompt: str, fallback_idx: int = 0, *, spoken_text: str = "") -> str:
    """Run Python-side banlists & strip negative clauses BEFORE sending a positive prompt to Flux.

    ZERO canned fallback props — returns `""` when the prompt collapses below 3 valid tokens.
    """
    _ = fallback_idx
    positive_only = strip_negative_phrases_for_flux(raw_prompt)
    cleaned = BANNED_CARTOON_STYLE_RE.sub(" ", positive_only)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;-")
    if len(cleaned.split()) < 3 or is_banned_vague_dark_prompt(cleaned):
        return ""
    if is_banned_antique_cliche_prompt(cleaned, spoken_text):
        cleaned = strip_or_replace_antique_cliche_prompt(cleaned, spoken_text, 0)
    return cleaned if len(cleaned.split()) >= 3 else ""


def enforce_hook_cutout_prompt(raw_prompt: str, spoken_text: str = "") -> str:
    """Clean a scene-directed cutout prompt strictly in Python (ZERO canned metaphor arrays)."""
    p = strip_negative_phrases_for_flux(raw_prompt)
    p = re.sub(r"\s+", " ", BANNED_CARTOON_STYLE_RE.sub(" ", p)).strip(" ,;-")
    if is_banned_antique_cliche_prompt(p, spoken_text):
        p = strip_or_replace_antique_cliche_prompt(p, spoken_text, 0)
    if len(p.split()) < 3 or _VAGUE_HOOK_PROMPT_RE.search(p) or is_banned_vague_dark_prompt(p):
        return ""
    return p


def _extract_visual_bible_hint(visual_bible: Mapping[str, Any] | None) -> str:
    if not isinstance(visual_bible, Mapping):
        return ""
    parts: list[str] = []
    for key in ("world_setting", "illustration_texture", "lighting_mood"):
        val = strip_negative_phrases_for_flux(str(visual_bible.get(key) or "").strip())
        if val and re.search(r"[A-Za-z]", val):
            parts.append(val)
    if not parts:
        raw_setting = strip_negative_phrases_for_flux(str(visual_bible.get("setting") or "").strip())
        if raw_setting and re.search(r"[A-Za-z]", raw_setting):
            parts.append(raw_setting)
    return ", ".join(parts[:2]).strip(" ,;")


def _clean_english_prompt_fragment(raw: Any, *, spoken_text: str = "") -> str:
    text = str(raw or "").strip()
    if not text or not re.search(r"[A-Za-z]", text):
        return ""
    text = strip_negative_phrases_for_flux(text)
    text = BANNED_CARTOON_STYLE_RE.sub(" ", text)
    text = re.sub(r"[\u0600-\u06FF]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip(" ,;-.")
    if not text or is_banned_vague_dark_prompt(text):
        return ""
    if is_banned_antique_cliche_prompt(text, spoken_text):
        text = strip_or_replace_antique_cliche_prompt(text, spoken_text, 0)
    return re.sub(r"\s+", " ", text).strip(" ,;-.")


def resolve_scene_flux_prompt(
    scene: Mapping[str, Any] | None,
    visual_bible: Mapping[str, Any] | None = None,
    *,
    spoken_text: str = "",
) -> str:
    """Single canonical positive English prompt resolver across ALL Athar pipeline entrypoints.

    Priority order (ZERO canned fallback prop lists):
      1) `flux_prompt` / `editorial_scene_prompt` / `literal_prop_prompt` / `visual_prompt` / `positive_prompt`
      2) Visual Director 5D fields (`literal_subject` + `scene_setting` + `core_action` + `shot_evidence`),
         checked in both nested `scene["tags_5d"]` and top-level scene keys
      3) `broll_query` / `search_query` / `english_prompt` / `visual_search_query_en` / `image_query`

    Enriches short 2-word concrete queries with `visual_bible` style/world metadata (never canned props)
    so valid English cues clear Flux's >=3-token hygiene check.
    """
    if not isinstance(scene, Mapping):
        return ""
    eff_spoken = str(
        spoken_text
        or scene.get("display_text")
        or scene.get("displayText")
        or scene.get("narration")
        or scene.get("text")
        or scene.get("spokenText")
        or scene.get("tts_text")
        or ""
    ).strip()
    eff_bible = (
        visual_bible
        if isinstance(visual_bible, Mapping)
        else (
            scene.get("visual_bible")
            if isinstance(scene.get("visual_bible"), Mapping)
            else (
                scene.get("episode_visual_world")
                if isinstance(scene.get("episode_visual_world"), Mapping)
                else None
            )
        )
    )
    bible_hint = _extract_visual_bible_hint(eff_bible)

    def _finalize_candidate(candidate: str) -> str:
        cleaned = _clean_english_prompt_fragment(candidate, spoken_text=eff_spoken)
        if not cleaned:
            return ""
        # Ensure short concrete 2-word English queries gain world/style framing without canned props
        if len(cleaned.split()) == 2:
            if bible_hint:
                cleaned = f"{cleaned}, {bible_hint}"
            else:
                cleaned = f"{cleaned}, editorial documentary framing"
        return sanitize_flux_style_prompt(cleaned, spoken_text=eff_spoken)

    # 1) Explicit prompt fields
    for key in _EXPLICIT_FLUX_PROMPT_KEYS:
        cand = _finalize_candidate(scene.get(key))
        if cand:
            return cand

    # 2) Visual Director 5D fields (nested tags_5d and/or top-level scene fields)
    tags_5d = scene.get("tags_5d") if isinstance(scene.get("tags_5d"), Mapping) else {}
    parts_5d: list[str] = []
    seen_low: set[str] = set()
    for field_name in _FIELDS_5D_PROMPT_KEYS:
        raw_val = tags_5d.get(field_name) if tags_5d.get(field_name) else scene.get(field_name)
        frag = _clean_english_prompt_fragment(raw_val, spoken_text=eff_spoken)
        if not frag:
            continue
        low = frag.lower()
        if low not in seen_low and not any(low in prev for prev in seen_low):
            parts_5d.append(frag)
            seen_low.add(low)
    if parts_5d:
        composed_5d = ", ".join(parts_5d)
        if bible_hint and len(composed_5d) < 32:
            composed_5d = f"{composed_5d}, {bible_hint}"
        cand_5d = _finalize_candidate(composed_5d)
        if cand_5d:
            return cand_5d

    # 3) English search/broll query fields
    for key in _QUERY_FLUX_PROMPT_KEYS:
        cand = _finalize_candidate(scene.get(key))
        if cand:
            return cand

    return ""


def _derive_broll_query_from_prompt(prompt: str, spoken_text: str = "") -> str:
    cleaned = _clean_english_prompt_fragment(prompt, spoken_text=spoken_text)
    if not cleaned:
        return ""
    tokens = [
        tok
        for tok in re.findall(r"[A-Za-z0-9\-]+", cleaned)
        if len(tok) >= 3 and tok.lower() not in _VAGUE_SINGLE_WORDS
    ]
    return " ".join(tokens[:4]) if len(tokens) >= 2 else ""


_FLUX_SAFETY_TRIGGER_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b(?:steal(?:s|ing)?|stolen|theft)\b", re.IGNORECASE), "reaching hand"),
    (re.compile(r"\b(?:trapped|traps?)\b", re.IGNORECASE), "crossed barrier"),
    (re.compile(r"\b(?:weapons?|guns?|knives|knife|swords?)\b", re.IGNORECASE), "dramatic metallic prop"),
    (re.compile(r"\b(?:victims?)\b", re.IGNORECASE), "solitary figure"),
    (re.compile(r"\b(?:kill(?:s|ed|ing)?|murder(?:s|ed|ing)?)\b", re.IGNORECASE), "dramatic spotlight tension"),
    (re.compile(r"\b(?:bloody|blood)\b", re.IGNORECASE), "crimson light accent"),
    (re.compile(r"\b(?:exploit(?:s|ed|ing|ation)?)\b", re.IGNORECASE), "unbalanced lever"),
)


def sanitize_flux_safety_triggers(prompt: str) -> tuple[str, bool]:
    """Replace FLUX.2 code-3030 safety trigger words with neutral cinematic visual equivalents."""
    orig = str(prompt or "")
    updated = orig
    for pat, repl in _FLUX_SAFETY_TRIGGER_REPLACEMENTS:
        updated = pat.sub(repl, updated)
    updated = re.sub(r"\s+", " ", updated).strip()
    return updated, (updated != orig)


def _is_flux_safety_flag_error(status: int, err_snippet: str) -> bool:
    low = str(err_snippet or "").lower()
    return (
        "3030" in low
        or "output has been flagged" in low
        or "flagged" in low
        or (status == 400 and "safety" in low)
    )


_ARABIC_CONCEPT_VISUAL_MAP: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?:قرار|تقرر|خيار|تختار|اختيار)"), "hands pausing over unsigned contract sheet beside warm tungsten desk lamp"),
    (re.compile(r"(?:طابور|صف|انتظار|ينتظر)"), "long single-file line of commuters standing outside architectural glass entrance"),
    (re.compile(r"(?:سعر|أسعار|ثمن|خصم|تخفيض|شراء|متجر|فاتور)"), "minimal retail price tag resting under focused warm gallery spotlight"),
    (re.compile(r"(?:مال|أموال|فلوس|ثروة|خسارة|ربح|بنك|سوق|أسهم|فقاع)"), "dark glass financial district facade reflecting muted gold street light"),
    (re.compile(r"(?:صمت|هدوء|توقف|وقفة)"), "quiet architectural corridor illuminated by one amber shaft of light"),
    (re.compile(r"(?:اجتماع|تفاوض|مكتب|مدير|عمل|وظيف)"), "walnut conference table with leather chair beneath moody overhead lamp"),
    (re.compile(r"(?:جمهور|ناس|جميع|حشد|تأثير|قطيع|تقاليد|تقليد)"), "wide urban plaza seen from above with orderly pedestrian movement"),
    (re.compile(r"(?:تركيز|انتباه|ذهن|عقل|دماغ|تفكير|عادة|تلقائ)"), "focused close-up of calm hands arranging matte dark paper notes"),
    (re.compile(r"(?:خطأ|فخ|وهم|خدع|سر|حقيق|دليل|ثغرة|يسرق|تسرق)"), "crossed barrier line under dramatic diagonal tungsten spotlight"),
    (re.compile(r"(?:وقت|زمن|تأخر|سرع|دقيق|ساع|يوم|مستقبل)"), "long afternoon shadow stretching across stone courtyard floor"),
    (re.compile(r"(?:خوف|قلق|ضغط|توتر|صراع|أزم|انهيار|سقوط)"), "steep architectural staircase receding into deep charcoal shadow"),
    (re.compile(r"(?:نجاح|قوة|سيطر|حسم|فوز|نمو)"), "open heavy wooden doorway revealing warm golden beam ahead"),
    (re.compile(r"(?:مرآ|نفس|ذات|شعور|ذاكر|تجرب)"), "frosted architectural glass pane casting soft warm reflection"),
)

_NARRATIVE_ROLE_FRAMING_MAP: dict[str, str] = {
    "hook": "striking high-contrast opening tableau",
    "setup": "composed wide documentary establishing frame",
    "escalation": "tighter diagonal angle conveying rising tension",
    "contrast": "split light-and-shadow editorial composition",
    "twist": "dramatic close-up revealing pivotal shift",
    "resolution": "calm balanced concluding documentary frame",
}


def synthesize_deterministic_contextual_prompt(
    scene: Mapping[str, Any] | None,
    *,
    visual_bible: Mapping[str, Any] | None = None,
    topic_context: str = "",
    scene_index: int = 0,
) -> str:
    """Zero-API final safety net used ONLY when ALL 12+ Gemini models fail simultaneously.

    Builds a clean contextual English visual prompt strictly from `visual_mode`, `narrative_role`,
    Episode Visual Bible theme, and scene/topic keywords — ZERO canned antique props and NEVER empty!
    """
    sc = scene if isinstance(scene, Mapping) else {}
    eff_bible = visual_bible if isinstance(visual_bible, Mapping) else {}
    arabic_text = str(
        sc.get("display_text")
        or sc.get("displayText")
        or sc.get("narration")
        or sc.get("text")
        or sc.get("spokenText")
        or sc.get("tts_text")
        or ""
    ).strip()
    role = str(sc.get("narrative_role") or "").strip().lower()
    if not role and isinstance(sc.get("tags_5d"), Mapping):
        role = str(sc["tags_5d"].get("narrative_role") or "").strip().lower()
    if not role:
        role = "hook" if scene_index == 0 else "setup"
    framing_hint = _NARRATIVE_ROLE_FRAMING_MAP.get(role, "cinematic documentary composition")
    cam_framing = str(sc.get("camera_framing") or sc.get("shot_size") or "").strip().lower()
    if cam_framing in ("wide", "medium", "close"):
        framing_hint = f"{cam_framing} shot, {framing_hint}"

    vm = str(sc.get("visual_mode") or sc.get("collage_visual_mode") or "editorial_scene_full").strip().lower()
    bible_parts: list[str] = []
    for bk in ("world_setting", "illustration_texture", "lighting_mood"):
        bv = _clean_english_prompt_fragment(eff_bible.get(bk) or "", spoken_text=arabic_text)
        if bv:
            bible_parts.append(bv)
    if not bible_parts:
        world_title_en = _clean_english_prompt_fragment(eff_bible.get("world_title") or "", spoken_text=arabic_text)
        if world_title_en:
            bible_parts.append(world_title_en)

    # Extract concrete visual cue from Arabic beat / topic keywords (zero antique clichés!)
    combined_ar = f"{arabic_text} {topic_context}".strip()
    matched_visuals: list[str] = []
    for pat, vis_en in _ARABIC_CONCEPT_VISUAL_MAP:
        if pat.search(arabic_text):
            matched_visuals.append(vis_en)
            if len(matched_visuals) >= 2:
                break
    if not matched_visuals:
        for pat, vis_en in _ARABIC_CONCEPT_VISUAL_MAP:
            if pat.search(combined_ar):
                matched_visuals.append(vis_en)
                break

    topic_en = _clean_english_prompt_fragment(topic_context, spoken_text=arabic_text)
    if not matched_visuals:
        if topic_en and len(topic_en.split()) >= 2:
            matched_visuals.append(f"atmospheric editorial scene illustrating {' '.join(topic_en.split()[:6])}")
        elif bible_parts:
            matched_visuals.append(f"quiet atmospheric documentary scene in {bible_parts[0]}")
        else:
            mode_phrase = (
                "single tactile editorial centerpiece object with crisp rim light"
                if vm in ("cutout_prop", "integrated_cutout")
                else "quiet modern architectural room lit by warm directional tungsten beam"
            )
            matched_visuals.append(mode_phrase)

    segments = [matched_visuals[scene_index % len(matched_visuals)], framing_hint]
    if bible_parts:
        segments.append(bible_parts[0])
    if len(bible_parts) >= 2:
        segments.append(bible_parts[1])
    else:
        segments.append("warm tungsten gold rim light against deep charcoal shadows")

    raw_composed = ", ".join(seg.strip(" ,;") for seg in segments if seg and seg.strip(" ,;"))
    sanitized = sanitize_flux_style_prompt(raw_composed, spoken_text=arabic_text)
    if sanitized:
        sanitized, _ = sanitize_flux_safety_triggers(sanitized)
        return sanitized
    fallback_safe = "quiet modern architectural corridor with warm tungsten key light and deep charcoal shadow, cinematic documentary frame"
    return fallback_safe


def _extract_prompt_str_from_obj(obj: Any) -> str:
    if isinstance(obj, Mapping):
        for k in ("editorial_scene_prompt", "flux_prompt", "positive_prompt", "literal_prop_prompt", "prompt"):
            val = obj.get(k)
            if isinstance(val, str) and val.strip():
                return val.strip()
    elif isinstance(obj, str) and obj.strip():
        return obj.strip()
    return ""


def _clean_synthesized_prompt(raw_prompt: str, arabic_text: str) -> str:
    cleaned = sanitize_flux_style_prompt(raw_prompt, spoken_text=arabic_text)
    if not cleaned and raw_prompt:
        fallback_clean = _clean_english_prompt_fragment(raw_prompt, spoken_text=arabic_text)
        if len(fallback_clean.split()) >= 2:
            cleaned = (
                f"{fallback_clean}, editorial documentary framing"
                if len(fallback_clean.split()) == 2
                else fallback_clean
            )
    if cleaned:
        cleaned, _ = sanitize_flux_safety_triggers(cleaned)
    return cleaned


def synthesize_flux_prompt_from_arabic_beat(
    scene: Mapping[str, Any] | None,
    *,
    visual_bible: Mapping[str, Any] | None = None,
    topic_context: str = "",
    gemini_api_key: str = "",
    timeout_sec: float = SYNTH_PROMPT_TIMEOUT_SEC,
    gemini_caller: Callable[..., Any] | None = None,
) -> str:
    """On-the-fly Gemini prompt synthesizer for a single empty Arabic-only beat (ZERO canned props).

    Uses the full utility failover ladder (`gemini-3.5-flash-lite -> gemini-3.6-flash -> ...` across
    all discovered healthy models, never stopping at 3 models and never hitting deprecated `gemini-2.5-flash`).
    """
    if not isinstance(scene, Mapping):
        return ""
    arabic_text = str(
        scene.get("display_text")
        or scene.get("displayText")
        or scene.get("narration")
        or scene.get("text")
        or scene.get("spokenText")
        or scene.get("tts_text")
        or ""
    ).strip()
    if not arabic_text:
        return ""
    eff_key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if gemini_caller is None and not eff_key:
        _LOGGER.warning(
            "[asset-guard][prompt-synth] skipped: no GEMINI_API_KEY for Arabic beat %r",
            arabic_text[:60],
        )
        return ""

    eff_bible = visual_bible if isinstance(visual_bible, Mapping) else {}
    bible_summary = {
        k: str(eff_bible.get(k) or "").strip()
        for k in ("world_title", "world_setting", "setting", "illustration_texture", "lighting_mood")
        if str(eff_bible.get(k) or "").strip()
    }
    synth_prompt = (
        "You are an editorial documentary visual director for Athar Studio.\n"
        "Convert the single Arabic narration beat below into ONE concrete, literal, positive-only "
        "English `editorial_scene_full` image prompt (10-24 words) for Cloudflare Flux.\n"
        f"Episode topic context: {str(topic_context or '')[:240]}\n"
        f"Episode visual bible: {json.dumps(bible_summary, ensure_ascii=False)}\n"
        f"Arabic beat: {arabic_text}\n\n"
        "RULES:\n"
        "1. Describe concrete visible objects, human body language, or real environments matching THIS exact Arabic beat.\n"
        "2. Positive visible elements ONLY (zero negative lists like 'no X' or 'without Y').\n"
        "3. Do NOT include phone screens, app UI displays, readable document words, signage, text, words, logos, watermarks, silhouettes, glowing orbs, cartoons, or unrelated antique desk clichés — use physical human actions, lighting, shadows, and clean unmarked props.\n"
        '4. Output strictly JSON: {"editorial_scene_prompt": "..."}'
    )
    caller = gemini_caller or call_gemini_generate_content
    try:
        model_candidates = (
            list(SYNTH_PROMPT_MODELS)
            if gemini_caller is not None
            else build_tiered_candidate_models(eff_key, tier="utility", timeout_sec=min(15.0, float(timeout_sec)))
        )
        raw_res = caller(
            api_key=eff_key,
            parts=[{"text": synth_prompt}],
            models=SYNTH_PROMPT_MODELS if gemini_caller is not None else model_candidates,
            model_tier="utility",
            thinking_level="low",
            timeout_sec=float(timeout_sec),
            max_output_tokens=512,
            response_mime_type="application/json",
            log_prefix="[asset-guard][prompt-synth]",
        )
    except Exception as exc:
        _LOGGER.warning(
            "[asset-guard][prompt-synth] failed for beat %r: %s: %s",
            arabic_text[:60],
            type(exc).__name__,
            exc,
        )
        return ""

    raw_prompt = _extract_prompt_str_from_obj(raw_res)
    cleaned = _clean_synthesized_prompt(raw_prompt, arabic_text)
    if cleaned:
        _LOGGER.info(
            "[asset-guard][prompt-synth] synthesized editorial prompt (len=%d) from Arabic beat %r",
            len(cleaned),
            arabic_text[:48],
        )
    else:
        _LOGGER.warning(
            "[asset-guard][prompt-synth] Gemini returned unusable/empty prompt for beat %r (raw=%r)",
            arabic_text[:48],
            raw_prompt[:120],
        )
    return cleaned


def batch_synthesize_flux_prompts_from_arabic_beats(
    scenes_with_indices: Sequence[tuple[int, Mapping[str, Any]]],
    *,
    visual_bible: Mapping[str, Any] | None = None,
    topic_context: str = "",
    gemini_api_key: str = "",
    timeout_sec: float = BATCH_SYNTH_PROMPT_TIMEOUT_SEC,
    gemini_caller: Callable[..., Any] | None = None,
    allow_deterministic_fallback: bool = True,
) -> dict[str, str]:
    """Synthesize ALL missing English scene prompts in ONE single batched Gemini JSON call.

    Uses the utility `flash-lite` failover ladder (`gemini-3.5-flash-lite -> gemini-3.6-flash -> ...`)
    so heavy (`gemini-helium`) and light calls don't share the same RPM bucket. If ALL 12+ Gemini
    models fail simultaneously, cleanly falls back to `synthesize_deterministic_contextual_prompt`
    so zero scenes ever enter Flux with `prompt_len=0`.
    """
    items: list[tuple[int, str, str, Mapping[str, Any]]] = []
    for sc_idx, sc in scenes_with_indices:
        if not isinstance(sc, Mapping):
            continue
        sid = str(sc.get("id") or f"Scene{sc_idx + 1:02d}")
        ar_txt = str(
            sc.get("display_text")
            or sc.get("displayText")
            or sc.get("narration")
            or sc.get("text")
            or sc.get("spokenText")
            or sc.get("tts_text")
            or ""
        ).strip()
        items.append((sc_idx, sid, ar_txt, sc))
    if not items:
        return {}

    # Preserve single-beat caller compatibility when an injected synthesizer mocks 1 scene
    if len(items) == 1 and gemini_caller is not None:
        sc_idx, sid, _ar_txt, sc = items[0]
        single_p = synthesize_flux_prompt_from_arabic_beat(
            sc,
            visual_bible=visual_bible,
            topic_context=topic_context,
            gemini_api_key=gemini_api_key,
            timeout_sec=SYNTH_PROMPT_TIMEOUT_SEC,
            gemini_caller=gemini_caller,
        )
        if not single_p and allow_deterministic_fallback:
            single_p = synthesize_deterministic_contextual_prompt(
                sc,
                visual_bible=visual_bible,
                topic_context=topic_context,
                scene_index=sc_idx,
            )
            _LOGGER.warning(
                "[asset-guard][prompt-synth] deterministic fallback used for %s (len=%d)",
                sid,
                len(single_p),
            )
        return {sid: single_p} if single_p else {}

    eff_key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    results: dict[str, str] = {}

    if (gemini_caller is not None or eff_key) and any(ar for _, _, ar, _ in items):
        eff_bible = visual_bible if isinstance(visual_bible, Mapping) else {}
        bible_summary = {
            k: str(eff_bible.get(k) or "").strip()
            for k in ("world_title", "world_setting", "setting", "illustration_texture", "lighting_mood")
            if str(eff_bible.get(k) or "").strip()
        }
        payload_beats = [
            {
                "id": sid,
                "visual_mode": str(sc.get("visual_mode") or "editorial_scene_full"),
                "narrative_role": str(
                    sc.get("narrative_role")
                    or (sc.get("tags_5d", {}).get("narrative_role") if isinstance(sc.get("tags_5d"), Mapping) else "")
                    or ""
                ),
                "arabic_text": ar_txt,
            }
            for _idx, sid, ar_txt, sc in items
            if ar_txt
        ]
        batch_prompt = (
            "You are an editorial documentary visual director for Athar Studio.\n"
            "Convert ALL Arabic narration beats below into distinct, concrete, literal, positive-only "
            "English `editorial_scene_full` image prompts (10-22 words each) for Cloudflare Flux.\n"
            f"Episode topic context: {str(topic_context or '')[:260]}\n"
            f"Episode visual bible: {json.dumps(bible_summary, ensure_ascii=False)}\n"
            f"BEATS:\n{json.dumps(payload_beats, ensure_ascii=False)}\n\n"
            "RULES:\n"
            "1. Describe concrete visible objects, human body language, or real environments matching EACH exact beat.\n"
            "2. Ensure every beat has a DISTINCT visual subject (zero repetition across beats).\n"
            "3. Positive visible elements ONLY (zero negative lists like 'no X' or 'without Y').\n"
            "4. Do NOT include phone screens, app UI displays, readable document words, signage, text, words, logos, watermarks, silhouettes, glowing orbs, cartoons, or unrelated antique desk clichés — use physical human actions, lighting, shadows, and clean unmarked props.\n"
            '5. Return STRICT JSON ONLY: {"prompts": [{"id": "Scene02", "editorial_scene_prompt": "..."}]}'
        )
        caller = gemini_caller or call_gemini_generate_content
        try:
            model_candidates = (
                list(SYNTH_PROMPT_MODELS)
                if gemini_caller is not None
                else build_tiered_candidate_models(eff_key, tier="utility", timeout_sec=min(15.0, float(timeout_sec)))
            )
            raw_res = caller(
                api_key=eff_key,
                parts=[{"text": batch_prompt}],
                models=SYNTH_PROMPT_MODELS if gemini_caller is not None else model_candidates,
                model_tier="utility",
                thinking_level="low",
                timeout_sec=float(timeout_sec),
                max_output_tokens=min(4096, max(768, 220 * len(payload_beats))),
                response_mime_type="application/json",
                log_prefix="[asset-guard][prompt-synth-batch]",
            )
            by_id: dict[str, str] = {}
            if isinstance(raw_res, Mapping):
                raw_list = raw_res.get("prompts") or raw_res.get("beats") or raw_res.get("scenes")
                if isinstance(raw_list, list):
                    for entry in raw_list:
                        if not isinstance(entry, Mapping):
                            continue
                        eid = str(entry.get("id") or entry.get("beat_id") or "").strip()
                        ep_str = _extract_prompt_str_from_obj(entry)
                        if eid and ep_str:
                            by_id[eid] = ep_str
                elif isinstance(raw_res.get("prompts"), Mapping):
                    for k, v in raw_res["prompts"].items():
                        ep_str = _extract_prompt_str_from_obj(v)
                        if ep_str:
                            by_id[str(k).strip()] = ep_str
                elif len(items) == 1:
                    single_str = _extract_prompt_str_from_obj(raw_res)
                    if single_str:
                        by_id[items[0][1]] = single_str
            for _sc_idx, sid, ar_txt, _sc in items:
                raw_p = by_id.get(sid, "")
                if raw_p:
                    cleaned = _clean_synthesized_prompt(raw_p, ar_txt)
                    if cleaned:
                        results[sid] = cleaned
            _LOGGER.info(
                "[asset-guard][prompt-synth-batch] synthesized %d/%d missing prompt(s) in 1 batched call",
                len(results),
                len(items),
            )
        except Exception as exc:
            _LOGGER.warning(
                "[asset-guard][prompt-synth-batch] failed for %d beat(s): %s: %s (activating deterministic fallback)",
                len(items),
                type(exc).__name__,
                exc,
            )

    if allow_deterministic_fallback:
        for sc_idx, sid, _ar_txt, sc in items:
            if not results.get(sid):
                det_p = synthesize_deterministic_contextual_prompt(
                    sc,
                    visual_bible=visual_bible,
                    topic_context=topic_context,
                    scene_index=sc_idx,
                )
                results[sid] = det_p
                _LOGGER.warning(
                    "[asset-guard][prompt-synth] zero-API deterministic safety net used for %s (len=%d)",
                    sid,
                    len(det_p),
                )
    return results


def ensure_non_empty_scene_flux_prompt(
    scene: Mapping[str, Any] | None,
    *,
    visual_bible: Mapping[str, Any] | None = None,
    topic_context: str = "",
    spoken_text: str = "",
    gemini_api_key: str = "",
    timeout_sec: float = SYNTH_PROMPT_TIMEOUT_SEC,
    prompt_synthesizer: Callable[..., Any] | None = None,
    allow_deterministic_fallback: bool = True,
) -> tuple[str, bool]:
    """Unified single-source prompt guarantee: `resolve_scene_flux_prompt` -> Gemini synthesis -> deterministic safety net.

    Returns `(prompt, was_synthesized)`. Persists resolved/synthesized prompt onto mutable `scene` dicts.
    """
    if not isinstance(scene, Mapping):
        return "", False
    resolved = resolve_scene_flux_prompt(scene, visual_bible=visual_bible, spoken_text=spoken_text)
    if resolved:
        if isinstance(scene, dict):
            if not str(scene.get("literal_prop_prompt") or "").strip():
                scene["literal_prop_prompt"] = resolved
            if not str(scene.get("flux_prompt") or "").strip():
                scene["flux_prompt"] = resolved
        return resolved, False
    synth = synthesize_flux_prompt_from_arabic_beat(
        scene,
        visual_bible=visual_bible,
        topic_context=topic_context,
        gemini_api_key=gemini_api_key,
        timeout_sec=timeout_sec,
        gemini_caller=prompt_synthesizer,
    )
    if not synth and allow_deterministic_fallback:
        synth = synthesize_deterministic_contextual_prompt(
            scene,
            visual_bible=visual_bible,
            topic_context=topic_context,
        )
    if synth and isinstance(scene, dict):
        scene["literal_prop_prompt"] = synth
        scene["flux_prompt"] = synth
        scene["visual_prompt_synthesized"] = True
    return synth, bool(synth)


def _asset_dedup_key(url: Any) -> str:
    raw = str(url or "").strip().split("?", 1)[0].split("#", 1)[0].lower()
    if not raw:
        return ""
    return re.sub(r"\.(?:mp4|webm|mov|png|jpg|jpeg|webp)$", "", raw)


def enforce_no_consecutive_asset_reuse(scenes: Sequence[dict[str, Any]]) -> int:
    """Hard deduplication guard: guarantee the same video_url / media_url / cutout_url
    NEVER appears in two consecutive scenes (or 3x in a row!). Returns cleared count."""
    cleared = 0
    for idx in range(1, len(scenes)):
        prev_sc = scenes[idx - 1]
        cur_sc = scenes[idx]
        if not isinstance(prev_sc, dict) or not isinstance(cur_sc, dict):
            continue
        prev_keys = {
            _asset_dedup_key(prev_sc.get(k))
            for k in ("video_url", "videoUrl", "brollUrl", "media_url", "mediaPath", "imageUrl", "mediaUrl", "cutout_url")
            if _asset_dedup_key(prev_sc.get(k))
        }
        if not prev_keys:
            continue
        for field_group in (
            ("video_url", "videoUrl", "brollUrl", "backgroundVideo"),
            ("cutout_url",),
            ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage"),
        ):
            for k in field_group:
                val = cur_sc.get(k)
                if val and _asset_dedup_key(val) in prev_keys:
                    cur_sc[k] = ""
                    cleared += 1
        for beat in cur_sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("visual_payload"), dict):
                pl = beat["visual_payload"]
                for k in ("video_url", "videoUrl", "cutout_url", "media_url", "mediaUrl"):
                    val = pl.get(k)
                    if val and _asset_dedup_key(val) in prev_keys:
                        pl[k] = ""
                        cleared += 1
    return cleared


def enforce_episode_wide_asset_uniqueness(scenes: Sequence[dict[str, Any]]) -> int:
    """Hard episode-wide zero-duplication guard for Shorts: guarantee NO `video_url`,
    `cutout_url`, or `media_url` repeats anywhere across different scenes of the same Short."""
    cleared = 0
    seen_keys: set[str] = set()
    for cur_sc in scenes:
        if not isinstance(cur_sc, dict):
            continue
        scene_emitted_keys: set[str] = set()
        for field_group in (
            ("video_url", "videoUrl", "brollUrl", "backgroundVideo"),
            ("cutout_url",),
            ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage"),
        ):
            for k in field_group:
                val = cur_sc.get(k)
                dk = _asset_dedup_key(val)
                if not dk:
                    continue
                if dk in seen_keys:
                    cur_sc[k] = ""
                    cleared += 1
                else:
                    scene_emitted_keys.add(dk)
        for beat in cur_sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("visual_payload"), dict):
                pl = beat["visual_payload"]
                for k in ("video_url", "videoUrl", "cutout_url", "media_url", "mediaUrl"):
                    val = pl.get(k)
                    dk = _asset_dedup_key(val)
                    if not dk:
                        continue
                    if dk in seen_keys:
                        pl[k] = ""
                        cleared += 1
                    else:
                        scene_emitted_keys.add(dk)
        seen_keys.update(scene_emitted_keys)
    return cleared


@dataclass(frozen=True)
class BrollVideoCandidate:
    asset_id: str
    provider: str  # "pexels" | "pixabay" | "wikimedia"
    video_url: str
    thumbnail_url: str
    width: int
    height: int
    duration_sec: float
    title: str = ""
    description: str = ""
    license: str = "free"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ImageCandidate:
    asset_id: str
    provider: str  # "wikimedia" | "gemini_style_locked" | "local"
    image_url: str
    width: int
    height: int
    title: str = ""
    description: str = ""
    mime: str = "image/jpeg"
    score: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class VisionGateDecision:
    accepted: bool
    reason: str
    rejection_codes: tuple[str, ...] = field(default_factory=tuple)
    quality_score: float = 0.0
    provider: str = "deterministic"  # "gemini_vision" | "deterministic" | "skipped_no_key"
    raw: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["rejection_codes"] = list(self.rejection_codes)
        return payload


class EpisodeAssetRegistry:
    """
    Strict episode-wide deduplication registry (ID + URL + SHA-256 + 64-bit perceptual dHash).
    Guarantees NO image or moving B-roll clip (or near-duplicate within Hamming <= 10)
    is EVER reused twice in the same episode.
    """

    def __init__(self, initial_ids: Sequence[str] | None = None) -> None:
        self.used_asset_ids: set[str] = {str(x).strip().lower() for x in (initial_ids or ()) if str(x).strip()}
        self.used_urls: set[str] = set()
        self.used_hashes: set[str] = set()
        self.used_dhashes: list[int] = []

    @staticmethod
    def _norm_id(asset_id: str) -> str:
        return str(asset_id or "").strip().lower()

    @staticmethod
    def _norm_url(url: str) -> str:
        return str(url or "").strip().split("#", 1)[0]

    def has_dhash(self, dhash_val: int | None, *, max_distance: int = DEFAULT_DHASH_MAX_HAMMING) -> bool:
        if dhash_val is None:
            return False
        return is_dhash_duplicate(int(dhash_val), self.used_dhashes, max_distance=max_distance)

    def register_dhash(self, dhash_val: int | None, *, max_distance: int = DEFAULT_DHASH_MAX_HAMMING) -> bool:
        if dhash_val is None:
            return True
        val = int(dhash_val)
        if is_dhash_duplicate(val, self.used_dhashes, max_distance=max_distance):
            return False
        self.used_dhashes.append(val)
        return True

    def has_asset(
        self,
        asset_id: str,
        url: str = "",
        content_hash: str = "",
        dhash_val: int | None = None,
        *,
        max_dhash_distance: int = DEFAULT_DHASH_MAX_HAMMING,
    ) -> bool:
        nid = self._norm_id(asset_id)
        if nid and nid in self.used_asset_ids:
            return True
        nurl = self._norm_url(url)
        if nurl and nurl in self.used_urls:
            return True
        nh = str(content_hash or "").strip().lower()
        if nh and nh in self.used_hashes:
            return True
        if dhash_val is not None and self.has_dhash(dhash_val, max_distance=max_dhash_distance):
            return True
        return False

    def register(
        self,
        asset_id: str,
        url: str = "",
        content_hash: str = "",
        dhash_val: int | None = None,
        *,
        max_dhash_distance: int = DEFAULT_DHASH_MAX_HAMMING,
    ) -> bool:
        """
        Atomically register an asset if unused (including perceptual dHash Hamming <= 10 check).
        Returns True when newly claimed, False if duplicate / near-duplicate.
        """
        if self.has_asset(
            asset_id,
            url=url,
            content_hash=content_hash,
            dhash_val=dhash_val,
            max_dhash_distance=max_dhash_distance,
        ):
            return False
        nid = self._norm_id(asset_id)
        if nid:
            self.used_asset_ids.add(nid)
        nurl = self._norm_url(url)
        if nurl:
            self.used_urls.add(nurl)
        nh = str(content_hash or "").strip().lower()
        if nh:
            self.used_hashes.add(nh)
        if dhash_val is not None:
            self.used_dhashes.append(int(dhash_val))
        return True

    def snapshot_ids(self) -> list[str]:
        return sorted(self.used_asset_ids)


def check_metadata_rejection(
    title: str = "",
    description: str = "",
    url: str = "",
    *,
    width: int = 0,
    height: int = 0,
    is_video: bool = False,
    min_image_width: int = TIER2_MIN_ARCHIVAL_WIDTH_PX,
    min_video_height: int = TIER1_MIN_VIDEO_HEIGHT_PX,
    topic_context: str = "",
) -> tuple[bool, list[str], str]:
    """
    Fast deterministic pre-gate mirroring Gemini Vision rejection criteria:
    - Motivational English text overlays / quotes / infographics
    - Watermarks, logos, or low-res blurry files
    - Generic clichés (skulls, mannequins, broken statues, smiling corporate handshakes)
    - Awkward tight chin/mouth/nose crop hints
    - Nudity / bare torsos / mythological nudes
    - Unrelated religious icons / non-matching foreign scripts (e.g. Hebrew/Ethiopic manuscripts)
    - Modern graffiti / storefronts
    - Unrelated war / military explosions
    """
    codes: list[str] = []
    reasons: list[str] = []
    blob = " ".join(s for s in (title, description, url) if s)
    t_ctx = str(topic_context or "")

    banned = contains_banned_placeholder(blob)
    if banned is not None:
        codes.append("banned_placeholder")
        reasons.append(f"placeholder token {banned!r}")

    if _TEXT_OVERLAY_RE.search(blob):
        codes.append("text_overlay")
        reasons.append("motivational text overlay / quote / infographic detected in metadata")

    if _WATERMARK_LOGO_RE.search(blob):
        codes.append("watermark_or_logo")
        reasons.append("watermark or stock/brand logo detected in metadata")

    if _GENERIC_CLICHE_RE.search(blob):
        codes.append("unrelated_cliche")
        reasons.append("generic cliché (skull/mannequin/broken statue/corporate handshake)")

    if _AWKWARD_CROP_HINT_RE.search(blob):
        codes.append("awkward_tight_crop")
        reasons.append("awkward tight chin/mouth/nose crop hint")

    if _NUDITY_MYTH_NUDE_RE.search(blob):
        codes.append("nudity_or_myth_nude")
        reasons.append("nudity / bare torso / mythological nude rejected")

    if _UNRELATED_RELIGION_SCRIPT_RE.search(blob) and not _TOPIC_ALLOWS_RELIGION_RE.search(t_ctx):
        codes.append("unrelated_religion_or_script")
        reasons.append("unrelated religious icon or non-matching foreign script manuscript")

    if _MODERN_STOREFRONT_GRAFFITI_RE.search(blob) and not _TOPIC_ALLOWS_MODERN_RETAIL_RE.search(t_ctx):
        codes.append("unrelated_modern_storefront")
        reasons.append("unrelated modern graffiti / storefront photo")

    if _WAR_EXPLOSION_RE.search(blob) and not _TOPIC_ALLOWS_WAR_RE.search(t_ctx):
        codes.append("unrelated_war_or_explosion")
        reasons.append("unrelated war / military explosion imagery")

    if (
        (_UNRELATED_CURRENCY_OR_TAX_RE.search(blob) or _UNRELATED_DUTCH_FRUIT_RE.search(blob))
        and not _TOPIC_ALLOWS_FINANCE_TAX_RE.search(t_ctx)
    ):
        codes.append("unrelated_finance_or_currency")
        reasons.append("unrelated currency banknote, tax newspaper, or Dutch fruit still life on non-financial topic")

    if is_video:
        if width > 0 and height > 0:
            short_side = min(width, height)
            long_side = max(width, height)
            if short_side < min_video_height and long_side < 1920:
                codes.append("low_resolution")
                reasons.append(f"video resolution {width}x{height} below {min_video_height}p")
    else:
        if width > 0 and width < min_image_width:
            codes.append("low_resolution")
            reasons.append(f"image width {width}px < required {min_image_width}px")

    if codes:
        return True, codes, "; ".join(reasons)
    return False, [], ""


def _default_http_get_json(url: str, headers: dict[str, str], timeout: float = 12.0) -> Any:
    merged_headers = {"User-Agent": USER_AGENT, "Accept": "application/json", **headers}
    req = urllib.request.Request(url, headers=merged_headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read(6 * 1024 * 1024)
        return json.loads(raw.decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        body_snippet = ""
        try:
            body_snippet = exc.read(240).decode("utf-8", errors="replace").replace("\n", " ")
        except Exception:
            body_snippet = str(exc.reason or "")
        msg = f"[asset-guard] HTTP {exc.code} for {url[:140]}: {body_snippet[:180]}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        raise
    except Exception as exc:
        msg = f"[asset-guard] Request error for {url[:140]}: {type(exc).__name__}: {exc}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        raise


def _default_http_get_bytes(url: str, timeout: float = 12.0) -> bytes | None:
    if not url or not url.startswith(("http://", "https://")):
        return None
    req = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "image/*,*/*;q=0.8"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if int(getattr(resp, "status", 200) or 200) != 200:
                return None
            return resp.read(16 * 1024 * 1024)
    except Exception:
        return None


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", " ", str(text or "")).strip()


def _extract_media_id_hash(url: str) -> str:
    return hashlib.sha256(str(url or "").encode("utf-8")).hexdigest()[:16]


def search_pexels_videos(
    query: str,
    api_key: str = "",
    *,
    min_duration: float = TIER1_MIN_VIDEO_DURATION_SEC,
    max_duration: float = TIER1_MAX_VIDEO_DURATION_SEC,
    orientation: str = "landscape",
    limit: int = 6,
    http_get_json: HttpJsonFn | None = None,
) -> list[BrollVideoCandidate]:
    """Fetch >= 1080p, 5-15s royalty-free moving B-roll from Pexels Video API (optional free key)."""
    key = (api_key or os.environ.get("PEXELS_API_KEY", "")).strip()
    if not key or not query.strip():
        return []

    getter = http_get_json or _default_http_get_json
    params = urllib.parse.urlencode(
        {
            "query": query.strip(),
            "per_page": max(5, min(20, limit * 2)),
            "orientation": orientation,
            "size": "large",
        }
    )
    url = f"https://api.pexels.com/videos/search?{params}"
    try:
        data = getter(url, {"Authorization": key}, 10.0)
    except Exception as exc:
        _LOGGER.warning("[asset-guard][pexels-video] fetch failed cleanly: %s", exc)
        return []

    videos = data.get("videos") if isinstance(data, dict) else []
    if not isinstance(videos, list):
        return []

    candidates: list[BrollVideoCandidate] = []
    for item in videos:
        if not isinstance(item, dict):
            continue
        dur = float(item.get("duration") or 0.0)
        if dur < min_duration or dur > max_duration:
            continue
        files = item.get("video_files") or []
        best_file: dict[str, Any] | None = None
        for vf in files:
            if not isinstance(vf, dict):
                continue
            if str(vf.get("file_type") or "").lower() not in ("video/mp4", ""):
                continue
            w = int(vf.get("width") or 0)
            h = int(vf.get("height") or 0)
            if min(w, h) < TIER1_MIN_VIDEO_HEIGHT_PX and max(w, h) < 1920:
                continue
            if not vf.get("link"):
                continue
            if best_file is None or (w * h) > (int(best_file.get("width") or 0) * int(best_file.get("height") or 0)):
                best_file = vf
        if best_file is None:
            continue
        vid_id = str(item.get("id") or _extract_media_id_hash(str(best_file["link"])))
        thumb = str(item.get("image") or "")
        if not thumb and isinstance(item.get("video_pictures"), list) and item["video_pictures"]:
            first_pic = item["video_pictures"][0]
            if isinstance(first_pic, dict):
                thumb = str(first_pic.get("picture") or "")
        title = str(item.get("url") or query)
        rejected, _, _ = check_metadata_rejection(
            title=title,
            url=str(best_file["link"]),
            width=int(best_file.get("width") or 0),
            height=int(best_file.get("height") or 0),
            is_video=True,
        )
        if rejected:
            continue
        candidates.append(
            BrollVideoCandidate(
                asset_id=f"pexels-video:{vid_id}",
                provider="pexels",
                video_url=str(best_file["link"]),
                thumbnail_url=thumb,
                width=int(best_file.get("width") or 0),
                height=int(best_file.get("height") or 0),
                duration_sec=round(dur, 2),
                title=title,
                description=f"Pexels B-roll for {query}",
                license="pexels-free",
            )
        )
        if len(candidates) >= limit:
            break
    return candidates


def search_pixabay_videos(
    query: str,
    api_key: str = "",
    *,
    min_duration: float = TIER1_MIN_VIDEO_DURATION_SEC,
    max_duration: float = TIER1_MAX_VIDEO_DURATION_SEC,
    limit: int = 6,
    http_get_json: HttpJsonFn | None = None,
) -> list[BrollVideoCandidate]:
    """Fetch >= 1080p, 5-15s royalty-free moving B-roll from Pixabay Video API (optional free key)."""
    key = (api_key or os.environ.get("PIXABAY_API_KEY", "")).strip()
    if not key or not query.strip():
        return []

    getter = http_get_json or _default_http_get_json
    params = urllib.parse.urlencode(
        {
            "key": key,
            "q": query.strip()[:96],
            "video_type": "film",
            "per_page": max(5, min(20, limit * 2)),
            "safesearch": "true",
        }
    )
    url = f"https://pixabay.com/api/videos/?{params}"
    try:
        data = getter(url, {}, 10.0)
    except Exception as exc:
        _LOGGER.warning("[asset-guard][pixabay-video] fetch failed cleanly: %s", exc)
        return []

    hits = data.get("hits") if isinstance(data, dict) else []
    if not isinstance(hits, list):
        return []

    candidates: list[BrollVideoCandidate] = []
    for item in hits:
        if not isinstance(item, dict):
            continue
        dur = float(item.get("duration") or 0.0)
        if dur < min_duration or dur > max_duration:
            continue
        videos_map = item.get("videos") if isinstance(item.get("videos"), dict) else {}
        chosen: dict[str, Any] | None = None
        for tier in ("large", "medium"):
            cand = videos_map.get(tier)
            if not isinstance(cand, dict) or not cand.get("url"):
                continue
            w = int(cand.get("width") or 0)
            h = int(cand.get("height") or 0)
            if min(w, h) >= TIER1_MIN_VIDEO_HEIGHT_PX or max(w, h) >= 1920:
                chosen = cand
                break
        if chosen is None:
            continue
        vid_id = str(item.get("id") or _extract_media_id_hash(str(chosen["url"])))
        thumb = str(chosen.get("thumbnail") or "")
        tags = str(item.get("tags") or "")
        is_rel, _rel_reason = is_pixabay_hit_relevant(tags, query)
        if not is_rel:
            continue
        rejected, _, _ = check_metadata_rejection(
            title=tags,
            description=tags,
            url=str(chosen["url"]),
            width=int(chosen.get("width") or 0),
            height=int(chosen.get("height") or 0),
            is_video=True,
        )
        if rejected:
            continue
        candidates.append(
            BrollVideoCandidate(
                asset_id=f"pixabay-video:{vid_id}",
                provider="pixabay",
                video_url=str(chosen["url"]),
                thumbnail_url=thumb,
                width=int(chosen.get("width") or 0),
                height=int(chosen.get("height") or 0),
                duration_sec=round(dur, 2),
                title=tags or query,
                description=f"Pixabay film B-roll: {tags}",
                license="pixabay-free",
            )
        )
        if len(candidates) >= limit:
            break
    return candidates


def search_wikimedia_videos(
    query: str,
    *,
    min_duration: float = TIER1_MIN_VIDEO_DURATION_SEC,
    max_duration: float = TIER1_MAX_VIDEO_DURATION_SEC,
    limit: int = 6,
    http_get_json: HttpJsonFn | None = None,
) -> list[BrollVideoCandidate]:
    """Fetch public-domain >= 1080p, 5-15s video clips from Wikimedia Commons (zero API key required)."""
    if not query.strip():
        return []
    getter = http_get_json or _default_http_get_json
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": str(max(6, min(20, limit * 3))),
            "gsrsearch": f"{query.strip()} filetype:video",
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": "640",
        }
    )
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    try:
        data = getter(url, {}, 10.0)
    except urllib.error.HTTPError as exc:
        msg = f"[asset-guard][wikimedia-video] HTTP {exc.code} query={query!r}: {exc.reason}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        return []
    except Exception as exc:
        msg = f"[asset-guard][wikimedia-video] fetch failed cleanly query={query!r}: {type(exc).__name__}: {exc}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        return []

    pages = ((data.get("query") or {}).get("pages") or {}) if isinstance(data, dict) else {}
    if not isinstance(pages, dict):
        return []

    candidates: list[BrollVideoCandidate] = []
    for page_id, page in pages.items():
        if not isinstance(page, dict):
            continue
        infos = page.get("imageinfo") or []
        if not infos or not isinstance(infos[0], dict):
            continue
        info = infos[0]
        mime = str(info.get("mime") or "").lower()
        if mime not in _ALLOWED_VIDEO_MIMES:
            continue
        v_url = str(info.get("url") or "")
        if not v_url.startswith("http"):
            continue
        w = int(info.get("width") or 0)
        h = int(info.get("height") or 0)
        if min(w, h) < TIER1_MIN_VIDEO_HEIGHT_PX and max(w, h) < 1920:
            continue
        dur = float(info.get("duration") or 0.0)
        if dur > 0 and (dur < min_duration or dur > max_duration):
            continue
        extmeta = info.get("extmetadata") if isinstance(info.get("extmetadata"), dict) else {}
        desc = _strip_html(((extmeta.get("ImageDescription") or {}).get("value") or ""))
        title = str(page.get("title") or "")
        rejected, _, _ = check_metadata_rejection(
            title=title,
            description=desc,
            url=v_url,
            width=w,
            height=h,
            is_video=True,
        )
        if rejected:
            continue
        candidates.append(
            BrollVideoCandidate(
                asset_id=f"wikimedia-video:{page_id}",
                provider="wikimedia",
                video_url=v_url,
                thumbnail_url=str(info.get("thumburl") or ""),
                width=w,
                height=h,
                duration_sec=round(dur or 8.0, 2),
                title=title,
                description=desc[:240],
                license="wikimedia-commons",
            )
        )
        if len(candidates) >= limit:
            break
    return candidates


def fetch_tier1_broll_candidates(
    query: str,
    *,
    pexels_api_key: str = "",
    pixabay_api_key: str = "",
    min_duration: float = TIER1_MIN_VIDEO_DURATION_SEC,
    max_duration: float = TIER1_MAX_VIDEO_DURATION_SEC,
    orientation: str = "landscape",
    limit: int = 6,
    http_get_json: HttpJsonFn | None = None,
) -> list[BrollVideoCandidate]:
    """
    Aggregate Tier 1 real moving B-roll clips from free APIs in priority order:
    Pexels Video -> Pixabay Video -> Wikimedia Commons public-domain video.
    Gracefully skips providers whose optional API keys are absent.
    """
    out: list[BrollVideoCandidate] = []
    seen_ids: set[str] = set()
    for fetcher in (
        lambda: search_pexels_videos(
            query,
            api_key=pexels_api_key,
            min_duration=min_duration,
            max_duration=max_duration,
            orientation=orientation,
            limit=limit,
            http_get_json=http_get_json,
        ),
        lambda: search_pixabay_videos(
            query,
            api_key=pixabay_api_key,
            min_duration=min_duration,
            max_duration=max_duration,
            limit=limit,
            http_get_json=http_get_json,
        ),
        lambda: search_wikimedia_videos(
            query,
            min_duration=min_duration,
            max_duration=max_duration,
            limit=limit,
            http_get_json=http_get_json,
        ),
    ):
        for cand in fetcher():
            if cand.asset_id not in seen_ids:
                seen_ids.add(cand.asset_id)
                out.append(cand)
        if len(out) >= limit:
            break
    return out[:limit]


def fetch_tier2_wikimedia_archival(
    query: str,
    *,
    min_width: int = TIER2_MIN_ARCHIVAL_WIDTH_PX,
    limit: int = 10,
    strict_bitmap_filter: bool = True,
    topic_context: str = "",
    http_get_json: HttpJsonFn | None = None,
) -> list[ImageCandidate]:
    """
    Tier 2 authentic archival photos, documents & dark classical paintings via Wikimedia Commons.
    Strictly enforces `width >= 1280px`, bitmap MIME types, and zero cliché/watermark/text/off-topic junk.
    """
    clean_query = synthesize_english_visual_query(query, topic_context=topic_context)
    if not clean_query.strip():
        return []
    getter = http_get_json or _default_http_get_json
    search_expr = f"{clean_query.strip()} filetype:bitmap" if strict_bitmap_filter else clean_query.strip()
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": str(max(10, min(30, limit * 3))),
            "gsrsearch": search_expr,
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": "1600",
        }
    )
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    try:
        data = getter(url, {"User-Agent": USER_AGENT}, 12.0)
    except urllib.error.HTTPError as exc:
        msg = f"[asset-guard][wikimedia-archival] HTTP {exc.code} query={clean_query!r}: {exc.reason}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        return []
    except Exception as exc:
        msg = f"[asset-guard][wikimedia-archival] fetch failed cleanly query={clean_query!r}: {type(exc).__name__}: {exc}"
        _LOGGER.warning(msg)
        print(msg, flush=True)
        return []

    pages = ((data.get("query") or {}).get("pages") or {}) if isinstance(data, dict) else {}
    if not isinstance(pages, dict):
        return []

    query_terms = [t.lower() for t in re.findall(r"[A-Za-z0-9]{3,}", query)]
    scored: list[ImageCandidate] = []
    for page_id, page in pages.items():
        if not isinstance(page, dict):
            continue
        infos = page.get("imageinfo") or []
        if not infos or not isinstance(infos[0], dict):
            continue
        info = infos[0]
        mime = str(info.get("mime") or "").lower()
        if mime not in _ALLOWED_IMAGE_MIMES:
            continue
        orig_w = int(info.get("width") or 0)
        orig_h = int(info.get("height") or 0)
        if orig_w < min_width or orig_h < min(500, int(min_width * 0.45)):
            continue
        chosen_url = str(info.get("thumburl") or info.get("url") or "")
        chosen_w = int(info.get("thumbwidth") or orig_w)
        chosen_h = int(info.get("thumbheight") or orig_h)
        if chosen_w < min_width:
            chosen_url = str(info.get("url") or "")
            chosen_w, chosen_h = orig_w, orig_h
        if not chosen_url.startswith("http"):
            continue
        extmeta = info.get("extmetadata") if isinstance(info.get("extmetadata"), dict) else {}
        title = str(page.get("title") or "")
        desc = _strip_html(
            " ".join(
                str((extmeta.get(k) or {}).get("value") or "")
                for k in ("ObjectName", "ImageDescription", "Categories")
            )
        )
        rejected, _, _ = check_metadata_rejection(
            title=title,
            description=desc,
            url=chosen_url,
            width=chosen_w,
            height=chosen_h,
            is_video=False,
            min_image_width=min_width,
            topic_context=topic_context,
        )
        if rejected:
            continue

        blob = f"{title} {desc}".lower()
        score = 1.0
        for term in query_terms:
            if term in blob:
                score += 1.4
        if _ARCHIVAL_CLASSICAL_BOOST_RE.search(blob):
            score += 2.2
        if chosen_w >= 1600:
            score += 0.6

        scored.append(
            ImageCandidate(
                asset_id=f"wikimedia:{page_id}",
                provider="wikimedia",
                image_url=chosen_url,
                width=chosen_w,
                height=chosen_h,
                title=title,
                description=desc[:260],
                mime=mime,
                score=round(score, 3),
            )
        )

    scored.sort(key=lambda c: c.score, reverse=True)
    return scored[:limit]


def build_athar_chiaroscuro_prompt(subject: str) -> str:
    """Wrap any abstract psychological/historical concept in Athar's single locked chiaroscuro prompt."""
    clean = re.sub(r"\s+", " ", str(subject or "").strip()) or "firm open raised hand setting a glowing crimson boundary line"
    return ATHAR_CHIAROSCURO_STYLE_PROMPT.format(subject=clean)


def try_generate_style_locked_image(
    concept_query: str,
    out_path: str | Path,
    *,
    gemini_api_key: str = "",
    image_generator: StyleImageGenFn | None = None,
) -> ImageCandidate | None:
    """
    Tier 3 fallback: style-locked Athar dark chiaroscuro artwork generation.
    Uses injectable `image_generator` in tests or gracefully attempts Gemini image endpoint
    if available on the user's key (returns None cleanly if unsupported — zero crash, zero paid card).
    """
    prompt = build_athar_chiaroscuro_prompt(concept_query)
    dest = Path(out_path)
    if image_generator is not None:
        try:
            saved = image_generator(prompt, dest)
            if not saved:
                return None
            saved_path = Path(saved)
            digest = hashlib.sha256(saved.encode("utf-8")).hexdigest()[:16]
            return ImageCandidate(
                asset_id=f"gemini-style:{digest}",
                provider="gemini_style_locked",
                image_url=str(saved_path),
                width=TIER2_MIN_ARCHIVAL_WIDTH_PX,
                height=TIER2_MIN_ARCHIVAL_HEIGHT_PX,
                title=concept_query,
                description=prompt,
                mime="image/png",
                score=1.0,
            )
        except Exception as exc:
            _LOGGER.warning("[asset-guard][tier3] custom style generator failed cleanly: %s", exc)
            return None

    key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return None

    try:
        discovered = discover_gemini_models(key, timeout_sec=8.0)
        img_models = [m for m in discovered if "image" in m.lower() or "imagen" in m.lower()]
        if not img_models:
            return None
        model_id = img_models[0]
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model_id, safe='')}:generateContent?key={urllib.parse.quote(key, safe='')}"
        )
        body = json.dumps(
            {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseModalities": ["IMAGE"]},
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20.0) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        for cand in payload.get("candidates") or []:
            parts = ((cand.get("content") or {}).get("parts") or [])
            for part in parts:
                inline = part.get("inlineData") or part.get("inline_data") or {}
                b64_data = inline.get("data")
                if b64_data:
                    raw = base64.b64decode(b64_data)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(raw)
                    digest = hashlib.sha256(raw).hexdigest()[:16]
                    return ImageCandidate(
                        asset_id=f"gemini-style:{digest}",
                        provider="gemini_style_locked",
                        image_url=str(dest),
                        width=TIER2_MIN_ARCHIVAL_WIDTH_PX,
                        height=TIER2_MIN_ARCHIVAL_HEIGHT_PX,
                        title=concept_query,
                        description=prompt,
                        mime=str(inline.get("mimeType") or "image/png"),
                        score=1.0,
                    )
    except Exception as exc:
        _LOGGER.info("[asset-guard][tier3] Gemini style-locked image generation unavailable: %s", exc)
    return None


def gemini_vision_quality_gate(
    image_bytes: bytes,
    *,
    query: str,
    scene_text: str = "",
    title: str = "",
    description: str = "",
    url: str = "",
    width: int = 0,
    height: int = 0,
    is_hook_scene: bool = False,
    gemini_api_key: str = "",
    min_width: int = TIER2_MIN_ARCHIVAL_WIDTH_PX,
    min_relevance_score: float = VISION_MIN_RELEVANCE_SCORE,
    topic_context: str = "",
    vision_caller: VisionCallerFn | None = None,
) -> VisionGateDecision:
    """
    Ruthless Gemini Vision + deterministic quality & relevance gate.
    Automatically REJECTS:
    1) Motivational English text overlays ('DO MORE.', quotes, infographics)
    2) Watermarks, logos, or low-res blurry files (< 1280px)
    3) Unrelated generic clichés (skulls, mannequins, broken statues, smiling corporate handshakes)
    4) Awkward tight chin/mouth/nose crops
    5) Nudity / bare torsos / mythological nudes
    6) Unrelated religious icons or non-matching foreign script manuscripts
    7) Unrelated modern graffiti / storefronts or war / military explosions
    8) Any image whose `relevance_score` to the actual scene topic is < 7/10
    """
    is_thumb_check = min_width == 0 and width > 0 and height > 0
    meta_rejected, meta_codes, meta_reason = check_metadata_rejection(
        title=title,
        description=description,
        url=url,
        width=width,
        height=height,
        is_video=is_thumb_check,
        min_image_width=min_width,
        topic_context=topic_context,
    )
    if meta_rejected:
        return VisionGateDecision(
            accepted=False,
            reason=meta_reason,
            rejection_codes=tuple(meta_codes),
            quality_score=0.0,
            provider="deterministic",
        )

    thumb_bytes = image_bytes or b""
    mime = "image/jpeg"
    actual_w = width
    actual_h = height
    if thumb_bytes and HAS_PIL and Image is not None:
        try:
            with Image.open(io.BytesIO(thumb_bytes)) as im:
                actual_w, actual_h = im.size
                if actual_w < min_width:
                    return VisionGateDecision(
                        accepted=False,
                        reason=f"Decoded image width {actual_w}px < required {min_width}px.",
                        rejection_codes=("low_resolution",),
                        quality_score=0.0,
                        provider="deterministic",
                    )
                rgb = im.convert("RGB")
                rgb.thumbnail((640, 640), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                rgb.save(buf, format="JPEG", quality=78)
                thumb_bytes = buf.getvalue()
        except Exception:
            pass
    elif thumb_bytes.startswith(b"\x89PNG"):
        mime = "image/png"

    prompt_txt = (
        "You are the ruthless Visual Asset Gate for Athar Studio, a prestigious Arabic dark documentary channel.\n"
        f"Episode topic & historical era: {topic_context[:260] if topic_context else (query or 'historical documentary')}\n"
        f"Search query: {query or 'historical documentary visual'}\n"
        f"Arabic narration line: {scene_text[:200] if scene_text else 'N/A'}\n"
        f"Is opening hook scene: {'yes' if is_hook_scene else 'no'}\n"
        "Inspect this candidate image/video thumbnail and return ONLY strict JSON:\n"
        '{"relevant": true|false, "relevance_score": 0-10, "has_text_overlay": true|false, '
        '"has_watermark_or_logo": true|false, "is_blurry_or_lowres": true|false, '
        '"is_unrelated_cliche": true|false, "has_awkward_tight_crop": true|false, '
        '"is_inappropriate_or_nude": true|false, "is_unrelated_religion_or_script": true|false, '
        '"is_unrelated_modern_storefront": true|false, "is_unrelated_war_or_explosion": true|false, '
        '"quality_score": 0-10, "reason": "short 8-word reason"}\n'
        "REJECT IMMEDIATELY (set the matching flag true and relevance_score <= 2) for:\n"
        "- Nudity, bare torsos, semi-nude statues, or mythological nudes.\n"
        "- Unrelated religious icons (e.g. Ethiopian/Coptic/Orthodox icons) or non-matching foreign script manuscripts (e.g. Hebrew on European finance).\n"
        "- Modern graffiti, retail storefronts, or unrelated war/military explosions (e.g. WWII battleships).\n"
        "- Motivational English text overlays ('DO MORE.', quotes, infographics, baked charts).\n"
        "- Watermarks, stock logos, brand logos, blurry low-res frames, generic clichés, or tight chin/mouth crops.\n"
    )

    parsed: dict[str, Any] | None = None
    provider = "deterministic"

    if vision_caller is not None:
        try:
            parsed = vision_caller(thumb_bytes, query, scene_text, is_hook_scene)
            provider = "gemini_vision"
        except Exception as exc:
            _LOGGER.warning("[asset-guard][vision] injectable vision_caller failed: %s", exc)
            parsed = None
    else:
        key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
        if not key or not thumb_bytes:
            return VisionGateDecision(
                accepted=True,
                reason="Passed deterministic quality rules (GEMINI_API_KEY absent; vision call skipped).",
                rejection_codes=(),
                quality_score=7.0,
                provider="skipped_no_key",
            )
        try:
            b64 = base64.b64encode(thumb_bytes).decode("ascii")
            discovered = discover_gemini_models(key, timeout_sec=8.0)
            vision_models = [m for m in discovered if "flash" in m.lower()] + [
                m for m in discovered if "flash" not in m.lower()
            ]
            parsed = call_gemini_generate_content(
                api_key=key,
                parts=[
                    {"text": prompt_txt},
                    {"inline_data": {"mime_type": mime, "data": b64}},
                ],
                temperature=0.05,
                timeout_sec=14.0,
                models=vision_models[:6] or None,
                response_mime_type="application/json",
                log_prefix="[asset-guard-vision]",
            )
            provider = "gemini_vision"
        except Exception as exc:
            _LOGGER.warning("[asset-guard][vision] Gemini Vision check failed cleanly: %s", exc)
            return VisionGateDecision(
                accepted=True,
                reason=f"Vision fallback after API error ({type(exc).__name__}); deterministic checks passed.",
                rejection_codes=(),
                quality_score=6.5,
                provider="deterministic",
            )

    if not isinstance(parsed, dict):
        return VisionGateDecision(
            accepted=True,
            reason="Passed deterministic checks (empty vision payload).",
            rejection_codes=(),
            quality_score=6.5,
            provider="deterministic",
        )

    rejection_codes: list[str] = []
    if parsed.get("has_text_overlay") is True:
        rejection_codes.append("text_overlay")
    if parsed.get("has_watermark_or_logo") is True:
        rejection_codes.append("watermark_or_logo")
    if parsed.get("is_blurry_or_lowres") is True:
        rejection_codes.append("low_resolution")
    if parsed.get("is_unrelated_cliche") is True:
        rejection_codes.append("unrelated_cliche")
    if parsed.get("has_awkward_tight_crop") is True:
        rejection_codes.append("awkward_tight_crop")
    if parsed.get("is_inappropriate_or_nude") is True:
        rejection_codes.append("nudity_or_myth_nude")
    if parsed.get("is_unrelated_religion_or_script") is True:
        rejection_codes.append("unrelated_religion_or_script")
    if parsed.get("is_unrelated_modern_storefront") is True:
        rejection_codes.append("unrelated_modern_storefront")
    if parsed.get("is_unrelated_war_or_explosion") is True:
        rejection_codes.append("unrelated_war_or_explosion")
    if parsed.get("relevant") is False and "irrelevant" not in rejection_codes:
        rejection_codes.append("irrelevant")

    q_score = float(parsed.get("quality_score") if parsed.get("quality_score") is not None else (8.0 if not rejection_codes else 2.0))
    raw_rel = parsed.get("relevance_score")
    rel_score = float(raw_rel) if isinstance(raw_rel, (int, float)) else (q_score if parsed.get("relevant") is not False else 0.0)
    if not rejection_codes and rel_score < min_relevance_score:
        rejection_codes.append("low_relevance_score")
    if not rejection_codes and q_score < min_relevance_score:
        rejection_codes.append("low_quality_score")

    reason = str(parsed.get("reason") or ("; ".join(rejection_codes) if rejection_codes else "approved")).strip()
    return VisionGateDecision(
        accepted=(len(rejection_codes) == 0),
        reason=reason,
        rejection_codes=tuple(rejection_codes),
        quality_score=round(min(q_score, rel_score) if rejection_codes else max(q_score, rel_score), 2),
        provider=provider,
        raw=parsed,
    )


def is_broll_target_beat(
    scene: Mapping[str, Any],
    beat: Mapping[str, Any] | None = None,
    *,
    scene_start_sec: float = 0.0,
    beat_trigger_sec: float | None = None,
    music_drop_sec: float | None = None,
) -> bool:
    """
    Decide if a scene/beat should prioritize Tier 1 real moving B-roll video clips:
    - First 15-20s right after `music_drop_sec`
    - Peak dramatic / tension beats (`tension`, `shock`, `twist`, `climax`, `re_hook`,
      `crash_curve`, `classical_broll`, `focus_callout`, or dramatic Arabic cues).
    """
    t = beat_trigger_sec if beat_trigger_sec is not None else scene_start_sec
    if isinstance(music_drop_sec, (int, float)) and music_drop_sec > 0:
        if music_drop_sec <= t <= (music_drop_sec + TIER1_POST_DROP_BROLL_WINDOW_SEC):
            return True

    emotion = str(scene.get("emotion") or scene.get("emotion_tone") or "").lower()
    if emotion in ("tension", "shock", "twist", "climax"):
        return True
    if scene.get("re_hook") is True or scene.get("is_story_moment") is True:
        return True

    if beat is not None:
        mode = str(beat.get("visual_mode") or "").lower()
        if mode in ("classical_broll", "crash_curve", "focus_callout"):
            return True
        trig = str(beat.get("trigger_word") or "")
        if _PEAK_DRAMA_AR_RE.search(trig):
            return True

    disp = str(scene.get("display_text") or scene.get("displayText") or scene.get("narration") or "")
    if _PEAK_DRAMA_AR_RE.search(disp) and scene.get("silence_intro") is not True:
        return True
    return False


def _default_http_post_raw(
    url: str,
    headers: dict[str, str],
    body: bytes,
    timeout: float = 45.0,
) -> tuple[int, dict[str, str], bytes]:
    merged_headers = {"User-Agent": USER_AGENT, **headers}
    req = urllib.request.Request(url, data=body, headers=merged_headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200) or 200)
            resp_headers = {str(k).lower(): str(v) for k, v in resp.headers.items()}
            return status, resp_headers, resp.read(20 * 1024 * 1024)
    except urllib.error.HTTPError as exc:
        err_body = b""
        try:
            err_body = exc.read(2048)
        except Exception:
            pass
        resp_headers = {str(k).lower(): str(v) for k, v in (exc.headers.items() if exc.headers else ())}
        return int(exc.code or 500), resp_headers, err_body


def _decode_cloudflare_flux_image_bytes(
    resp_headers: dict[str, str],
    raw_body: bytes,
) -> bytes | None:
    """Decode Cloudflare Workers AI FLUX.2 (`flux-2-klein-4b`) & FLUX.1 (`flux-1-schnell`) payloads.

    Supports ALL 3 response formats cleanly:
    1) Raw PNG / JPEG / WebP binary bytes (`Content-Type: image/*` or magic bytes)
    2) JSON envelope `{ "result": { "image": "<base64>" } }` (including data URI prefixes)
    3) Multipart binary/form-data responses carrying an embedded PNG/JPEG/WebP part
    """
    if not raw_body:
        return None
    ctype = str(resp_headers.get("content-type") or "").lower()
    stripped_head = raw_body.lstrip()
    is_json_envelope = ("application/json" in ctype) or stripped_head.startswith(b"{")
    is_multipart = "multipart/" in ctype
    is_raw_image = (
        ("image/" in ctype)
        or raw_body.startswith(b"\x89PNG")
        or raw_body.startswith(b"\xff\xd8")
        or (len(raw_body) >= 12 and raw_body[:4] == b"RIFF" and raw_body[8:12] == b"WEBP")
    )
    if is_raw_image and not is_json_envelope and not is_multipart:
        return raw_body
    if is_multipart:
        # Extract embedded PNG/JPEG image payload from multipart response body
        png_idx = raw_body.find(b"\x89PNG\r\n\x1a\n")
        if png_idx >= 0:
            end_marker = raw_body.find(b"\r\n--", png_idx + 8)
            return raw_body[png_idx:end_marker] if end_marker > png_idx else raw_body[png_idx:]
        jpg_idx = raw_body.find(b"\xff\xd8\xff")
        if jpg_idx >= 0:
            end_marker = raw_body.find(b"\r\n--", jpg_idx + 4)
            return raw_body[jpg_idx:end_marker] if end_marker > jpg_idx else raw_body[jpg_idx:]
    if is_json_envelope:
        try:
            parsed = json.loads(raw_body.decode("utf-8", errors="replace"))
        except Exception as exc:
            _LOGGER.warning("[asset-guard][cf-flux] JSON decode failed: %s", exc)
            return None
        if isinstance(parsed, dict):
            result = parsed.get("result") if isinstance(parsed.get("result"), dict) else parsed
            b64_img = result.get("image") or result.get("b64_json") or result.get("data")
            if isinstance(b64_img, str) and b64_img.strip():
                b64_clean = b64_img.strip()
                if b64_clean.startswith("data:image") and "," in b64_clean:
                    b64_clean = b64_clean.split(",", 1)[1]
                b64_clean = re.sub(r"\s+", "", b64_clean)
                pad_len = (-len(b64_clean)) % 4
                if pad_len:
                    b64_clean += "=" * pad_len
                try:
                    decoded = base64.b64decode(b64_clean)
                    if decoded:
                        return decoded
                except Exception as exc:
                    _LOGGER.warning("[asset-guard][cf-flux] base64 decode failed: %s", exc)
                    return None
        return None
    if is_raw_image:
        return raw_body
    return None


MIN_FLUX_IMAGE_DIM_PX = 256
MIN_VISIBLE_MEAN_LUMINANCE = 24.0
MAX_VISIBLE_MEAN_LUMINANCE = 235.0
MIN_VISIBLE_STD_DEV = 12.0
MIN_VISIBLE_ALPHA_RATIO = 0.08
MAX_CUTOUT_VISIBLE_ALPHA_RATIO = 0.94
MAX_CHROMA_KEY_RATIO = 0.12


def validate_visual_bytes_or_path(
    source: bytes | str | Path,
    *,
    min_width: int = MIN_FLUX_IMAGE_DIM_PX,
    min_height: int = MIN_FLUX_IMAGE_DIM_PX,
    min_mean_luminance: float = MIN_VISIBLE_MEAN_LUMINANCE,
    max_mean_luminance: float = MAX_VISIBLE_MEAN_LUMINANCE,
    min_std_dev: float = MIN_VISIBLE_STD_DEV,
    min_visible_ratio: float = MIN_VISIBLE_ALPHA_RATIO,
    max_visible_ratio: float | None = None,
    max_chroma_ratio: float = MAX_CHROMA_KEY_RATIO,
    is_cutout: bool = False,
    label: str = "visual",
) -> tuple[bool, dict[str, Any], str]:
    """Mandatory pixel-luminance, chroma-key & dimension guard preventing blank/black/white/green-screen outputs.

    Rejects:
    - undecodable / corrupt image payloads
    - images smaller than `min_width x min_height` (default 256x256)
    - solid-black images (`mean_luminance < 24`)
    - solid-white / blank cream images (`mean_luminance > 235`)
    - flat low-contrast images (`std_dev < 12`)
    - empty/transparent cutouts (`visible_ratio < 0.08`, alpha > 20)
    - unkeyed solid opaque cutouts (`is_cutout=True` and `visible_ratio > 0.94`)
    - green-screen / blue-screen chroma frames (`chroma_green_ratio > 0.12` or `chroma_blue_ratio > 0.12`)
    """
    if not HAS_PIL or Image is None:
        return True, {"width": 0, "height": 0, "mean_luminance": 0.0, "std_dev": 0.0, "visible_ratio": 1.0, "chroma_green_ratio": 0.0, "chroma_blue_ratio": 0.0}, "pil_unavailable"
    try:
        if isinstance(source, (bytes, bytearray)):
            with Image.open(io.BytesIO(source)) as im:
                im.load()
                stats = compute_image_luminance_stats(im)
                chroma = compute_chroma_key_ratios(im)
        else:
            with Image.open(Path(source)) as im:
                im.load()
                stats = compute_image_luminance_stats(im)
                chroma = compute_chroma_key_ratios(im)
        stats.update(chroma)
    except Exception as exc:
        reason = f"{label}: undecodable image ({type(exc).__name__}: {exc})"
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, {"width": 0, "height": 0, "mean_luminance": 0.0, "std_dev": 0.0, "visible_ratio": 0.0, "chroma_green_ratio": 0.0, "chroma_blue_ratio": 0.0}, reason

    w = int(stats["width"])
    h = int(stats["height"])
    mean_l = float(stats["mean_luminance"])
    std_d = float(stats["std_dev"])
    vis_r = float(stats["visible_ratio"])
    cg_r = float(stats.get("chroma_green_ratio") or 0.0)
    cb_r = float(stats.get("chroma_blue_ratio") or 0.0)
    eff_max_vis = max_visible_ratio if max_visible_ratio is not None else (MAX_CUTOUT_VISIBLE_ALPHA_RATIO if is_cutout else None)

    if w < min_width or h < min_height:
        reason = (
            f"{label}: dimensions {w}x{h} < min {min_width}x{min_height} "
            f"(mean={mean_l:.1f}, std={std_d:.1f}, visible={vis_r:.3f})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if vis_r < min_visible_ratio:
        reason = (
            f"{label}: blank/transparent cutout visible_ratio={vis_r:.3f} < {min_visible_ratio:.2f} "
            f"(size={w}x{h}, mean={mean_l:.1f}, std={std_d:.1f})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if eff_max_vis is not None and vis_r > eff_max_vis:
        reason = (
            f"{label}: unkeyed cutout visible_ratio={vis_r:.3f} > {eff_max_vis:.2f} "
            f"(size={w}x{h}, mean={mean_l:.1f}, std={std_d:.1f})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if mean_l < min_mean_luminance:
        reason = (
            f"{label}: solid-black image rejected "
            f"(mean={mean_l:.1f} < {min_mean_luminance:.1f}, std={std_d:.1f}, visible={vis_r:.3f}, size={w}x{h})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if mean_l > max_mean_luminance:
        reason = (
            f"{label}: blank/solid-white image rejected "
            f"(mean={mean_l:.1f} > {max_mean_luminance:.1f}, std={std_d:.1f}, visible={vis_r:.3f}, size={w}x{h})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if std_d < min_std_dev:
        reason = (
            f"{label}: low-contrast flat/blank image rejected "
            f"(std={std_d:.1f} < {min_std_dev:.1f}, mean={mean_l:.1f}, visible={vis_r:.3f}, size={w}x{h})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason
    if cg_r > max_chroma_ratio or cb_r > max_chroma_ratio:
        reason = (
            f"{label}: chroma-key green/blue screen rejected "
            f"(green={cg_r:.3f}, blue={cb_r:.3f}, threshold={max_chroma_ratio:.2f})"
        )
        _LOGGER.warning("[asset-guard][lum-guard] REJECT %s", reason)
        return False, stats, reason

    _LOGGER.info(
        "[asset-guard][lum-guard] PASS %s (size=%dx%d mean=%.1f std=%.1f visible=%.3f cg=%.3f cb=%.3f)",
        label, w, h, mean_l, std_d, vis_r, cg_r, cb_r,
    )
    return True, stats, "ok"


# Negative Pixabay tag filters preventing off-topic hits (e.g. moon/flowers/animals/green-screen/smiling faces)
_PIXABAY_CHROMA_KEY_TAG_RE = re.compile(
    r"\b(?:green\s*screen|greenscreen|chroma(?:\s*key)?|keying|alpha\s*matte|"
    r"blue\s*screen|bluescreen|vfx\s+overlay|video\s+overlay|overlay\s+effect|"
    r"luma\s*matte|green\s+background|blue\s+background|overlay)\b",
    re.IGNORECASE,
)
_PIXABAY_FOREIGN_SIGN_CORRIDOR_RE = re.compile(
    r"\b(?:sign|signs|signage|road\s+sign|street\s+sign|billboard|billboards|"
    r"corridor|hallway|cyrilic|cyrillic|russian\s+text|foreign\s+text|"
    r"text|letters|alphabet|typography|logo|logos|brand\s+logo|watermark|"
    r"banner|poster|label|subtitle|neon\s+text|industrial\s+sign|factory\s+sign|warehouse)\b",
    re.IGNORECASE,
)
_PIXABAY_OFF_TOPIC_FACE_RE = re.compile(
    r"\b(?:face|faces|woman|women|girl|girls|female|eyes|eye|eyelash(?:es)?|"
    r"portrait|portraits|closeup\s+face|close[- ]?up\s+face|face\s+close[- ]?up|face\s+closeup|"
    r"close[- ]?up\s+portrait|portrait\s+smile|fashion\s+portrait|neon\s+portrait|red\s+portrait|"
    r"headshot|model|beauty|glamour|selfie|makeup|lips|mouth|"
    r"red\s+light|neon\s+face|staring|closing\s+eyes|closed\s+eyes|"
    r"smiling|smile|happy\s+face|laughing|cheerful|grin|grinning|"
    r"man\s+(?:close[- ]?up|closeup|face|portrait|eyes|staring)|"
    r"(?:close[- ]?up|closeup)\s+(?:man|woman|girl|person|face|portrait|eyes))\b",
    re.IGNORECASE,
)
_TENSE_OR_ABSTRACT_CONTEXT_RE = re.compile(
    r"\b(?:meeting|office|workplace|conflict|tense|tension|argument|negotiation|corporate|"
    r"business|finance|money|stock|market|bank|crisis|stress|pressure|anxiety|decision|"
    r"habit|brain|mind|autopilot|abstract|chess|clock|hallway|dark|night)\b|"
    r"(?:اجتماع|حاد|توتر|صراع|عمل|مكتب|تفاوض|ضغط|قلق|قرار|مال|بنك|سوق|أزمة|خسارة|عادة|دماغ|عقل|طيار)",
    re.IGNORECASE,
)
_QUERY_ALLOWS_HUMAN_INTERVIEW_OR_ACTION_RE = re.compile(
    r"\b(?:interview|podcast\s+interview|speaker\s+on\s+stage|lecture|press\s+conference|"
    r"therapist\s+session|counseling\s+session|presenter\s+speaking)\b",
    re.IGNORECASE,
)
_PIXABAY_NEGATIVE_TAG_RE = re.compile(
    r"\b(?:moon|full\s+moon|lunar|crescent\s+moon|astronomy|galaxy|nebula|milky\s+way|cosmos|planet|"
    r"jupiter|mars|saturn|telescope|solar\s+eclipse|aurora|starfield|"
    r"flower|flowers|floral|rose|roses|bouquet|daisy|sunflower|lily|orchid|petal|petals|blossom|garden\s+bloom|"
    r"butterfly|butterflies|puppy|puppies|kitten|kittens|cat|cats|dog|dogs|horse|horses|bird|birds|"
    r"elephant|lion|tiger|bear|deer|duck|swan|wildlife|safari|aquarium|fish|dolphin|whale|coral|jellyfish|"
    r"beach|bikini|vacation|resort|wedding|bride|baby|toddler|cupcake|cake|pizza|burger|pasta|cooking|"
    r"soccer|football|basketball|baseball|tennis|cartoon|animation|emoji|christmas|halloween|fireworks)\b",
    re.IGNORECASE,
)
_PIXABAY_QUERY_ALLOWS_NATURE_RE = re.compile(
    r"\b(?:moon|lunar|space|galaxy|planet|star|astronomy|flower|rose|tulip|garden|plant|"
    r"animal|dog|cat|bird|horse|fish|wildlife|ocean|beach|wedding|baby|food|sport|soccer)\b",
    re.IGNORECASE,
)
_WEATHER_MOOD_FILLER_RE = re.compile(
    r"\b(?:rain|raining|rainy|raindrops?|rain\s+window|window\s+rain|clouds?|cloudy|overcast|fog|foggy|mist|misty|drizzle|storm\s+clouds?)\b",
    re.IGNORECASE,
)
_CONCRETE_RETAIL_MONEY_CONTEXT_RE = re.compile(
    r"(?:\b(?:price|pricing|discount|sale|sales|shirt|clothes|clothing|retail|store|shop|shopping|mall|cart|receipt|tag|market|money|cash|dollar|pay|payment|buy|buying|customer|decision|decisions)\b|"
    r"(?:سعر|أسعار|تخفيض|خصم|مشطوب|مبيعات|متجر|محل|شراء|تسوق|قميص|ملابس|فاتورة|مال|نقود|فلوس|دولار|دفع|قرار|قرارات|زبون|عميل|تثبيت))",
    re.IGNORECASE,
)
_CONTEXT_ALLOWS_WEATHER_RE = re.compile(
    r"(?:\b(?:rain|raining|rainy|raindrops?|clouds?|cloudy|fog|foggy|mist|weather|storm|umbrella)\b|"
    r"(?:مطر|أمطار|غيوم|سحاب|ضباب|طقس|عاصفة|مظلة))",
    re.IGNORECASE,
)
CLASSICAL_STATUE_PROMPT_RE = re.compile(
    r"\b(?:greek\s+statue|marble\s+bust|roman\s+sculpture|classical\s+(?:marble\s+)?(?:bust|statue|sculpture)|marble\s+statue|stone\s+bust|philosopher\s+bust|ancient\s+bust)\b",
    re.IGNORECASE,
)
ANCIENT_HISTORY_TOPIC_RE = re.compile(
    r"(?:\b(?:greece|greek|roman|rome|plato|aristotle|socrates|stoic|stoicism|marcus\s+aurelius|seneca|epictetus|ancient\s+history|philosophy|philosopher)\b|"
    r"(?:فلسف|رواق|يونان|رومان|أفلاطون|أرسطو|سقراط|سينيكا|أوريليوس|تاريخ\s+قديم))",
    re.IGNORECASE,
)


def is_scene0_statue_mismatch(prompt: str, spoken_text: str, topic_context: str = "") -> bool:
    """Return True when Scene 0 requests a Greek/Roman statue for a non-ancient/non-philosophy topic."""
    if not CLASSICAL_STATUE_PROMPT_RE.search(str(prompt or "")):
        return False
    ctx = f"{spoken_text or ''} {topic_context or ''}".strip()
    return not bool(ANCIENT_HISTORY_TOPIC_RE.search(ctx))
_PIXABAY_STOP_WORDS: frozenset[str] = frozenset(
    {
        "the", "and", "for", "with", "dark", "moody", "night", "slow", "motion", "cinematic",
        "video", "film", "clip", "footage", "shot", "view", "scene", "close", "closeup", "black",
        "white", "shadow", "shadows", "light", "lights", "old", "vintage", "man", "woman", "people",
    }
)


def is_pixabay_hit_relevant(tags: str, query: str, topic_context: str = "") -> tuple[bool, str]:
    """Strict Pixabay B-roll tag guard blocking green screens, smiling portraits in tense scenes, and off-topic tags."""
    tag_text = str(tags or "").strip()
    q_text = str(query or "").strip()
    combined_intent = f"{q_text} {topic_context}".strip()
    if not tag_text:
        return True, "empty_tags"

    # Always block green-screen / chroma-key / overlay assets unconditionally
    chroma_hit = _PIXABAY_CHROMA_KEY_TAG_RE.search(tag_text)
    if chroma_hit:
        return False, f"chroma_key_tag:{chroma_hit.group(0)}"

    # Always block foreign signage, corridors/hallways, logos, billboards, and text-heavy industrial clips
    sign_hit = _PIXABAY_FOREIGN_SIGN_CORRIDOR_RE.search(tag_text)
    if sign_hit:
        return False, f"foreign_sign_or_corridor_tag:{sign_hit.group(0)}"

    # Strictly block portrait/face/eyes/woman/man close-up/model/beauty/red-light/neon-face/staring clips
    # unless the scene explicitly calls for a specific human interview/action.
    face_hit = _PIXABAY_OFF_TOPIC_FACE_RE.search(tag_text)
    if face_hit and not _QUERY_ALLOWS_HUMAN_INTERVIEW_OR_ACTION_RE.search(q_text):
        return False, f"off_topic_face_tag:{face_hit.group(0)}"

    if _PIXABAY_NEGATIVE_TAG_RE.search(tag_text) and not _PIXABAY_QUERY_ALLOWS_NATURE_RE.search(combined_intent):
        hit = _PIXABAY_NEGATIVE_TAG_RE.search(tag_text)
        return False, f"off_topic_tag:{hit.group(0) if hit else 'negative'}"

    # Reject generic weather mood-filler (rain/clouds/fog) when beat discusses concrete retail, pricing, money, or everyday decisions
    weather_hit = _WEATHER_MOOD_FILLER_RE.search(tag_text)
    if (
        weather_hit
        and _CONCRETE_RETAIL_MONEY_CONTEXT_RE.search(combined_intent)
        and not _CONTEXT_ALLOWS_WEATHER_RE.search(combined_intent)
    ):
        return False, f"mood_filler_weather_tag:{weather_hit.group(0)}"

    q_tokens = [
        t.lower()
        for t in re.findall(r"[A-Za-z]{3,}", q_text)
        if t.lower() not in _PIXABAY_STOP_WORDS
    ]
    tag_low = tag_text.lower()
    if q_tokens:
        has_overlap = any(
            (tok in tag_low) or (len(tok) >= 5 and tok[:4] in tag_low)
            for tok in q_tokens
        )
        synonym_groups = (
            ("office", "work", "desk", "laptop", "typing", "business", "computer", "corporate", "meeting"),
            ("clock", "time", "watch", "hourglass", "ticking", "minute", "hour"),
            ("car", "driving", "road", "traffic", "highway", "street", "city", "headlights"),
            ("book", "library", "pages", "reading", "paper", "document", "journal", "writing"),
            ("brain", "mind", "psychology", "thinking", "shadow"),
            ("money", "finance", "bank", "coin", "coins", "market", "stock", "trading", "chart"),
            ("rain", "window", "storm", "hallway", "corridor", "door", "room", "chess"),
        )
        if not has_overlap:
            for grp in synonym_groups:
                if any(g in q_tokens for g in grp) and any(g in tag_low for g in grp):
                    has_overlap = True
                    break
        if not has_overlap:
            return False, f"no_keyword_overlap:{q_tokens[:3]} vs {tag_low[:60]}"
    return True, "ok"


_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+")
MAX_FLUX_PROMPT_CHARS = 1800


def _sanitize_flux_request_prompt(prompt: str, *, max_chars: int = MAX_FLUX_PROMPT_CHARS) -> str:
    """Strip control characters, collapse whitespace, ensure clean UTF-8 & cap length cleanly <= 1800 chars."""
    text = _CTRL_CHARS_RE.sub(" ", str(prompt or ""))
    text = text.encode("utf-8", errors="ignore").decode("utf-8", errors="ignore")
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > int(max_chars):
        trimmed = text[: int(max_chars)]
        last_space = trimmed.rfind(" ")
        text = (trimmed[:last_space] if last_space > int(max_chars) * 0.6 else trimmed).rstrip(" ,;-")
    return text


def _round_dim_mult64(val: int, *, minimum: int = 256, maximum: int = 1344) -> int:
    clamped = max(int(minimum), min(int(maximum), int(val)))
    return max(int(minimum), (clamped // 64) * 64)


def _round_dim_mult16(val: int, *, minimum: int = 256, maximum: int = 1344) -> int:
    clamped = max(int(minimum), min(int(maximum), int(val)))
    return max(int(minimum), (clamped // 16) * 16)


def _resolve_flux2_dimensions(
    visual_mode: str,
    orientation: str = "portrait",
    *,
    width: int | None = None,
    height: int | None = None,
    model_id: str = CLOUDFLARE_FLUX_PRIMARY_MODEL,
) -> tuple[int, int]:
    """Return model-safe 1MP `(width, height)` multiples of 64 for FLUX.2 (`768x1344`) & FLUX.1 Schnell (`576x1024`)."""
    is_schnell = "schnell" in str(model_id or "").lower()
    max_dim = 1024 if is_schnell else 1344
    if width is not None and height is not None:
        return _round_dim_mult64(width, maximum=max_dim), _round_dim_mult64(height, maximum=max_dim)
    mode_low = str(visual_mode or "").strip().lower()
    if mode_low in ("cutout_prop", "integrated_cutout"):
        return 1024, 1024
    orient_low = str(orientation or "portrait").strip().lower()
    if orient_low in ("portrait", "vertical", "9:16", "tiktok"):
        return (576, 1024) if is_schnell else (768, 1344)
    if orient_low in ("landscape", "horizontal", "16:9", "youtube"):
        return (1024, 576) if is_schnell else (1024, 768)
    return 1024, 1024


def _is_flux_dimension_400_error(status: int, err_snippet: str) -> bool:
    if int(status) != 400:
        return False
    low = str(err_snippet or "").lower()
    if _is_flux_safety_flag_error(status, err_snippet):
        return False
    return bool(re.search(r"\b(?:width|height|1024|dimension|dimensions|resolution|pixel|pixels|aspect|size)\b", low))


def _decode_nvidia_nim_image_bytes(raw_body: bytes) -> bytes | None:
    """Defensively parse NVIDIA NIM Flux JSON payloads (`artifacts[0].base64`, `image`, or `data[0].b64_json`)."""
    if not raw_body:
        return None
    try:
        parsed = json.loads(raw_body.decode("utf-8", errors="replace"))
    except Exception:
        return None
    if not isinstance(parsed, dict):
        return None
    b64_val = ""
    artifacts = parsed.get("artifacts")
    if isinstance(artifacts, list) and artifacts and isinstance(artifacts[0], dict):
        b64_val = str(artifacts[0].get("base64") or artifacts[0].get("b64_json") or "")
    if not b64_val and isinstance(parsed.get("image"), str):
        b64_val = str(parsed["image"])
    if not b64_val:
        data_arr = parsed.get("data")
        if isinstance(data_arr, list) and data_arr and isinstance(data_arr[0], dict):
            b64_val = str(data_arr[0].get("b64_json") or data_arr[0].get("base64") or "")
    if not b64_val.strip():
        return None
    clean = b64_val.strip()
    if clean.startswith("data:image") and "," in clean:
        clean = clean.split(",", 1)[1]
    clean = re.sub(r"\s+", "", clean)
    pad = (-len(clean)) % 4
    if pad:
        clean += "=" * pad
    try:
        decoded = base64.b64decode(clean)
        return decoded if decoded else None
    except Exception:
        return None


def generate_nvidia_nim_flux_image(
    prompt: str,
    *,
    visual_mode: str = "editorial_scene_full",
    orientation: str = "portrait",
    spoken_text: str = "",
    api_key: str = "",
    flux_url: str = "",
    timeout_sec: float = 45.0,
    http_post: HttpPostFn | None = None,
) -> tuple[bytes | None, str]:
    """Optional NVIDIA NIM Flux fallback (`0ms` no-op when `NVIDIA_API_KEY` is unset).

    Tries `768x1344` on vertical Shorts (auto-retries `576x1024` on HTTP `400`),
    defensively parses `artifacts[0].base64` / `image` / `data[0].b64_json`, and
    Lanczos-upscales output to exact `1080x1920` (portrait) or `1920x1080` (landscape).
    """
    key = (api_key or os.environ.get("NVIDIA_API_KEY", "")).strip()
    if not key:
        return None, ""

    clean_prompt = sanitize_flux_style_prompt(prompt, spoken_text=spoken_text)
    if not clean_prompt:
        return None, ""

    is_cutout = visual_mode in ("cutout_prop", "integrated_cutout")
    template = FLUX_CUTOUT_PROMPT_TEMPLATE if is_cutout else FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE
    full_prompt = _sanitize_flux_request_prompt(
        strip_negative_phrases_for_flux(template.format(prompt=clean_prompt)),
        max_chars=MAX_FLUX_PROMPT_CHARS,
    )
    if not is_cutout:
        full_prompt = enrich_flux_prompt_for_depth(full_prompt, orientation=orientation)
    if not full_prompt:
        return None, ""

    endpoint = (flux_url or os.environ.get("NVIDIA_FLUX_URL", DEFAULT_NVIDIA_FLUX_URL)).strip() or DEFAULT_NVIDIA_FLUX_URL
    orient_low = str(orientation or "portrait").strip().lower()
    is_portrait = orient_low in ("portrait", "vertical", "9:16", "tiktok")
    dim_ladder = [(768, 1344), (576, 1024)] if is_portrait else [(1024, 576)]
    target_size = (1080, 1920) if is_portrait else (1920, 1080)
    poster = http_post or _default_http_post_raw
    headers = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }

    for idx_d, (rw, rh) in enumerate(dim_ladder):
        payload_bytes = json.dumps(
            {
                "prompt": full_prompt,
                "width": rw,
                "height": rh,
                "steps": 4,
                "seed": 0,
            },
            ensure_ascii=False,
        ).encode("utf-8")
        try:
            status, _resp_headers, raw_body = poster(endpoint, headers, payload_bytes, timeout_sec)
        except Exception as exc:
            _LOGGER.warning("[asset-guard][nvidia-flux] exception (%dx%d): %s: %s", rw, rh, type(exc).__name__, exc)
            return None, ""
        if 200 <= status < 300:
            decoded = _decode_nvidia_nim_image_bytes(raw_body)
            if decoded:
                if not is_cutout:
                    decoded = upscale_image_bytes_lanczos(decoded, target_size=target_size)
                _LOGGER.info("[asset-guard][nvidia-flux] OK %dx%d -> %dx%d", rw, rh, target_size[0], target_size[1])
                return decoded, "nvidia_nim_flux"
            _LOGGER.warning("[asset-guard][nvidia-flux] HTTP %d returned undecodable payload", status)
            return None, ""
        err_snippet = _format_cf_error_body(raw_body, max_chars=220)
        if status == 400 and idx_d + 1 < len(dim_ladder):
            _LOGGER.warning("[asset-guard][nvidia-flux] HTTP 400 at %dx%d body=%s; retrying 576x1024", rw, rh, err_snippet)
            continue
        _LOGGER.warning("[asset-guard][nvidia-flux] HTTP %d body=%s; falling back to stock", status, err_snippet)
        return None, ""
    return None, ""


def _encode_multipart_form_data(
    fields: Mapping[str, str],
    *,
    binary_files: Mapping[str, tuple[str, str, bytes]] | None = None,
) -> tuple[bytes, str]:
    """Pure stdlib RFC 7578 `multipart/form-data` encoder (returns `(body_bytes, content_type_header)`)."""
    boundary = f"----AtharBoundary{hashlib.sha256(os.urandom(16)).hexdigest()[:24]}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(f"--{boundary}\r\n".encode("ascii"))
        chunks.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        chunks.append(str(value).encode("utf-8"))
        chunks.append(b"\r\n")
    if binary_files:
        for field_name, (filename, mime_type, data_bytes) in binary_files.items():
            chunks.append(f"--{boundary}\r\n".encode("ascii"))
            chunks.append(
                f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode("utf-8")
            )
            chunks.append(f"Content-Type: {mime_type}\r\n\r\n".encode("ascii"))
            chunks.append(data_bytes)
            chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def _format_cf_error_body(raw_body: bytes, *, max_chars: int = 250) -> str:
    if not raw_body:
        return ""
    text = raw_body.decode("utf-8", errors="replace")
    return re.sub(r"\s+", " ", text).strip()[: int(max_chars)]


def _extract_cf_rejected_properties(status: int, err_snippet: str) -> list[str]:
    """Detect Cloudflare Workers AI HTTP 400 code 5006 additional/unevaluated property rejections."""
    if int(status) != 400:
        return []
    raw = str(err_snippet or "")
    low = raw.lower()
    if "5006" not in low and "additional or unevaluated properties" not in low:
        return []
    found: list[str] = []
    m = re.search(r"properties\s+'([^']+)'", raw, re.IGNORECASE)
    if m:
        for tok in m.group(1).split(","):
            prop = tok.strip().lstrip("/").strip()
            if prop and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", prop) and prop not in found:
                found.append(prop)
    if not found:
        for tok in ("width", "height", "steps", "num_steps"):
            if f"/{tok}" in low:
                found.append(tok)
    return found


def generate_cloudflare_flux_with_ladder(
    prompt: str,
    *,
    visual_mode: str = "editorial_scene_full",
    orientation: str = "portrait",
    width: int | None = None,
    height: int | None = None,
    steps: int = 4,
    spoken_text: str = "",
    scene: Mapping[str, Any] | None = None,
    visual_bible: Mapping[str, Any] | None = None,
    gemini_api_key: str = "",
    prompt_synthesizer: Callable[..., Any] | None = None,
    account_id: str = "",
    api_token: str = "",
    remaining_neurons_budget: int | None = None,
    prefer_fast_model: bool = False,
    style_reference_b64: str | None = None,
    max_retries: int = 1,
    timeout_sec: float = 45.0,
    http_post: HttpPostFn | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> tuple[bytes | None, str]:
    """Quota-aware FLUX.2 -> FLUX.1 Schnell tiered generation ladder.

    1. Primary: `@cf/black-forest-labs/flux-2-klein-4b` (~104 neurons/image) — strictly
       `multipart/form-data` (`prompt`, `width`, `height` multiples of 16; NO `num_steps` and
       NO `steps` because FLUX.2 [klein] 4B uses fixed 4-step inference on Workers AI).
    2. Automatic Safe Failover: `@cf/black-forest-labs/flux-1-schnell` (~58 neurons/image) —
       `application/json` with sanitized UTF-8 `prompt` (`<= 1800` chars) and `num_steps`
       clamped strictly `1..8` (default 4). STRICTLY omits `width` and `height` to avoid
       Cloudflare HTTP 400 code 5006, then center-crops square `1024x1024 -> 576x1024`
       and Lanczos-upscales to `1080x1920`.
    Always logs the first 250 chars of non-2xx HTTP response bodies (`body=...`).
    Immediately trips `cf_quota_exhausted` on HTTP 429 with code 4006 / 10,000 neurons
    and skips all subsequent Cloudflare calls for the remainder of the run.
    Returns `(image_bytes_or_none, used_model_id)`.
    """
    if cf_quota_exhausted:
        return None, ""

    acct = (account_id or os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")).strip()
    token = (api_token or os.environ.get("CLOUDFLARE_API_TOKEN", "")).strip()
    clean_prompt = sanitize_flux_style_prompt(prompt, spoken_text=spoken_text)
    if not clean_prompt and isinstance(scene, Mapping):
        clean_prompt = resolve_scene_flux_prompt(scene, visual_bible=visual_bible, spoken_text=spoken_text)
    if not clean_prompt and isinstance(scene, Mapping):
        synth_p = synthesize_flux_prompt_from_arabic_beat(
            scene,
            visual_bible=visual_bible,
            gemini_api_key=gemini_api_key,
            gemini_caller=prompt_synthesizer,
        )
        if not synth_p:
            synth_p = synthesize_deterministic_contextual_prompt(
                scene,
                visual_bible=visual_bible,
            )
        if synth_p:
            clean_prompt = synth_p
            if isinstance(scene, dict):
                scene["literal_prop_prompt"] = synth_p
                scene["flux_prompt"] = synth_p
                scene["visual_prompt_synthesized"] = True
            visual_mode = "editorial_scene_full"
    if not acct or not token or not clean_prompt:
        msg = (
            f"[asset-guard][cf-flux] skipped: acct_set={bool(acct)} "
            f"token_set={bool(token)} prompt_len={len(clean_prompt)}"
        )
        _LOGGER.warning(msg)
        return None, ""

    is_cutout = visual_mode in ("cutout_prop", "integrated_cutout")
    clean_prompt = sanitize_flux_anti_text_props(clean_prompt, append_suffix=False) or clean_prompt
    template = FLUX_CUTOUT_PROMPT_TEMPLATE if is_cutout else FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE
    full_prompt = _sanitize_flux_request_prompt(
        strip_negative_phrases_for_flux(template.format(prompt=clean_prompt)),
        max_chars=MAX_FLUX_PROMPT_CHARS,
    )
    if not is_cutout:
        full_prompt = enrich_flux_prompt_for_depth(full_prompt, orientation=orientation)
        full_prompt = sanitize_flux_anti_text_props(full_prompt, append_suffix=True)
    if not full_prompt:
        _LOGGER.warning("[asset-guard][cf-flux] skipped: sanitized full_prompt empty")
        return None, ""

    orient_low = str(orientation or "portrait").strip().lower()
    is_portrait = orient_low in ("portrait", "vertical", "9:16", "tiktok")
    upscale_target = (1080, 1920) if is_portrait else (1920, 1080)
    safe_num_steps = max(1, min(8, int(steps)))
    poster = http_post or _default_http_post_raw

    # Choose model ladder based on neuron budget or repair fast-path (never fail a render!)
    if prefer_fast_model or (
        remaining_neurons_budget is not None and remaining_neurons_budget < (CLOUDFLARE_FLUX_PRIMARY_NEURONS * 2)
    ):
        ladder = [CLOUDFLARE_FLUX_FALLBACK_MODEL]
    else:
        ladder = [CLOUDFLARE_FLUX_PRIMARY_MODEL, CLOUDFLARE_FLUX_FALLBACK_MODEL]

    def _build_flux_payload(
        model_id: str,
        prompt_text: str,
        req_w: int,
        req_h: int,
        *,
        strip_props: set[str] | None = None,
    ) -> tuple[bytes, dict[str, str]]:
        banned = strip_props or set()
        if model_id == CLOUDFLARE_FLUX_PRIMARY_MODEL:
            # FLUX.2 [klein] 4B REQUIRES multipart/form-data (fixed 4-step distilled; omit steps & num_steps!)
            mp_fields = {
                "prompt": prompt_text,
                "width": str(req_w),
                "height": str(req_h),
            }
            for bp in banned:
                if bp != "prompt":
                    mp_fields.pop(bp, None)
            mp_files: dict[str, tuple[str, str, bytes]] | None = None
            if style_reference_b64:
                try:
                    raw_ref_b = base64.b64decode(re.sub(r"\s+", "", style_reference_b64))
                    if raw_ref_b:
                        mp_files = {"input_image_0": ("style_ref.png", "image/png", raw_ref_b)}
                except Exception:
                    mp_files = None
            p_bytes, mp_content_type = _encode_multipart_form_data(mp_fields, binary_files=mp_files)
            return p_bytes, {
                "Authorization": f"Bearer {token}",
                "Content-Type": mp_content_type,
            }
        # Cloudflare FLUX.1 Schnell schema accepts `prompt` + `num_steps` (1..8) ONLY —
        # NEVER `steps`, and STRICTLY OMIT `width` and `height` (fixes HTTP 400 code 5006)!
        payload_dict: dict[str, Any] = {
            "prompt": prompt_text,
            "num_steps": safe_num_steps,
        }
        for bp in banned:
            if bp != "prompt":
                payload_dict.pop(bp, None)
        return json.dumps(payload_dict, ensure_ascii=False).encode("utf-8"), {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

    active_prompt = full_prompt
    safety_sanitized = False

    for model_id in ladder:
        endpoint = (
            f"https://api.cloudflare.com/client/v4/accounts/"
            f"{urllib.parse.quote(acct, safe='')}/ai/run/{model_id}"
        )
        cur_w, cur_h = _resolve_flux2_dimensions(
            visual_mode,
            orientation,
            width=width,
            height=height,
            model_id=model_id,
        )
        stripped_props: set[str] = set()
        payload_bytes, headers = _build_flux_payload(model_id, active_prompt, cur_w, cur_h, strip_props=stripped_props)
        did_safety_retry_this_model = False
        did_dim_retry_this_model = False
        did_prop_strip_retry = False
        attempt = 0

        while attempt <= max_retries:
            try:
                status, resp_headers, raw_body = poster(endpoint, headers, payload_bytes, timeout_sec)
            except Exception as exc:
                _LOGGER.warning(
                    "[asset-guard][cf-flux] model=%s attempt=%d exception: %s: %s",
                    model_id, attempt + 1, type(exc).__name__, exc,
                )
                if attempt < max_retries:
                    sleep_fn(0.4 * (2 ** attempt))
                    attempt += 1
                    continue
                break

            if 200 <= status < 300:
                img_bytes = _decode_cloudflare_flux_image_bytes(resp_headers, raw_body)
                if img_bytes:
                    if not is_cutout:
                        img_bytes = upscale_image_bytes_lanczos(
                            img_bytes,
                            target_size=upscale_target,
                            center_crop_aspect=(model_id == CLOUDFLARE_FLUX_FALLBACK_MODEL or bool(stripped_props)),
                        )
                    return img_bytes, model_id
                _LOGGER.warning(
                    "[asset-guard][cf-flux] model=%s HTTP %d returned undecodable payload body=%s; failing over.",
                    model_id, status, _format_cf_error_body(raw_body),
                )
                break  # schema error -> fail over cleanly to next model in ladder

            err_snippet = _format_cf_error_body(raw_body, max_chars=250)
            if _is_cf_daily_quota_error(status, raw_body):
                _trip_cf_quota_circuit_breaker()
                return None, ""

            if not did_prop_strip_retry:
                bad_props = _extract_cf_rejected_properties(status, err_snippet)
                if bad_props:
                    did_prop_strip_retry = True
                    stripped_props.update(bad_props)
                    _LOGGER.warning(
                        "[asset-guard][cf-flux] model=%s code=5006 stripping rejected properties=%s body=%s; retrying once.",
                        model_id, bad_props, err_snippet,
                    )
                    payload_bytes, headers = _build_flux_payload(
                        model_id, active_prompt, cur_w, cur_h, strip_props=stripped_props
                    )
                    continue

            if _is_flux_safety_flag_error(status, err_snippet):
                new_prompt, changed = sanitize_flux_safety_triggers(active_prompt)
                if changed or not safety_sanitized:
                    safety_sanitized = True
                    active_prompt = new_prompt if changed else f"{new_prompt}, neutral calm documentary lighting"
                    _LOGGER.warning(
                        "[asset-guard][cf-flux] model=%s code=3030 safety flag (changed=%s) body=%s; sanitizing prompt.",
                        model_id, changed, err_snippet,
                    )
                    if not did_safety_retry_this_model and model_id == CLOUDFLARE_FLUX_PRIMARY_MODEL:
                        did_safety_retry_this_model = True
                        payload_bytes, headers = _build_flux_payload(
                            model_id, active_prompt, cur_w, cur_h, strip_props=stripped_props
                        )
                        continue
                break  # fail over cleanly to flux-1-schnell carrying sanitized active_prompt!

            if (
                not did_dim_retry_this_model
                and model_id == CLOUDFLARE_FLUX_PRIMARY_MODEL
                and is_portrait
                and (cur_w, cur_h) != (576, 1024)
                and _is_flux_dimension_400_error(status, err_snippet)
            ):
                did_dim_retry_this_model = True
                cur_w, cur_h = 576, 1024
                _LOGGER.warning(
                    "[asset-guard][cf-flux] model=%s HTTP 400 dimension reject body=%s; retrying 576x1024 (circuit breaker untouched).",
                    model_id, err_snippet,
                )
                payload_bytes, headers = _build_flux_payload(
                    model_id, active_prompt, cur_w, cur_h, strip_props=stripped_props
                )
                continue

            if status in (400, 402, 403, 404, 429):
                _LOGGER.warning(
                    "[asset-guard][cf-flux] model=%s HTTP %d body=%s; failing over to next tier.",
                    model_id, status, err_snippet,
                )
                break  # immediate ladder failover (never stall!)

            if status in (500, 502, 503, 504) and attempt < max_retries:
                _LOGGER.warning(
                    "[asset-guard][cf-flux] model=%s HTTP %d body=%s; retrying.",
                    model_id, status, err_snippet,
                )
                sleep_fn(0.5 * (2 ** attempt))
                attempt += 1
                continue
            _LOGGER.warning(
                "[asset-guard][cf-flux] model=%s HTTP %d body=%s; failing over.",
                model_id, status, err_snippet,
            )
            break

    return None, ""


def generate_cloudflare_flux_image(
    prompt: str,
    *,
    visual_mode: str = "cutout_prop",
    spoken_text: str = "",
    account_id: str = "",
    api_token: str = "",
    max_retries: int = 1,
    timeout_sec: float = 45.0,
    http_post: HttpPostFn | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> bytes | None:
    """Backward-compatible wrapper around `generate_cloudflare_flux_with_ladder`."""
    img_bytes, _used_model = generate_cloudflare_flux_with_ladder(
        prompt,
        visual_mode=visual_mode,
        spoken_text=spoken_text,
        account_id=account_id,
        api_token=api_token,
        max_retries=max_retries,
        timeout_sec=timeout_sec,
        http_post=http_post,
        sleep_fn=sleep_fn,
    )
    return img_bytes


def score_broll_candidate_against_5d(
    candidate: BrollVideoCandidate,
    tags_5d: Mapping[str, Any] | None = None,
    *,
    query: str = "",
) -> float:
    """Crayotter-style candidate reranker scoring video tags/title against 5D tags (`T_scene, T_act, T_shot`)."""
    t5 = tags_5d or {}
    tag_blob = f"{candidate.title} {candidate.description}".lower()
    tag_words = set(re.findall(r"[a-z]{3,}", tag_blob))
    if not tag_words:
        return 0.0

    def _tokens(val: Any) -> set[str]:
        return {
            w for w in re.findall(r"[a-z]{3,}", str(val or "").lower())
            if w not in _PIXABAY_STOP_WORDS
        }

    scene_toks = _tokens(t5.get("scene_setting"))
    act_toks = _tokens(t5.get("core_action"))
    shot_toks = _tokens(t5.get("shot_evidence"))
    q_toks = _tokens(query)

    score = 0.0
    for tok in scene_toks:
        if tok in tag_blob:
            score += 2.2
    for tok in act_toks:
        if tok in tag_blob:
            score += 2.5
    for tok in shot_toks:
        if tok in tag_blob:
            score += 1.6
    for tok in q_toks:
        if tok in tag_blob:
            score += 1.0

    # Resolution & ideal documentary duration bonus
    if candidate.width >= 1920:
        score += 0.6
    if 4.0 <= candidate.duration_sec <= 20.0:
        score += 0.4

    # Heavy penalty for unrelated nature/forest or courtroom/gavel hits unless scene_setting/query requests them
    intent_all = f"{t5.get('scene_setting', '')} {t5.get('core_action', '')} {query}".lower()
    nature_penalty_terms = ("forest", "trees", "woodland", "jungle", "meadow", "waterfall", "mountain")
    if any(term in tag_blob for term in nature_penalty_terms) and not any(
        term in intent_all for term in nature_penalty_terms
    ):
        score -= 5.0
    court_penalty_terms = ("gavel", "judge", "courtroom", "court", "verdict", "hammer", "lawyer", "justice")
    if any(term in tag_blob for term in court_penalty_terms) and not any(
        term in intent_all for term in court_penalty_terms
    ):
        score -= 6.0

    return round(score, 3)


def fetch_and_rerank_pixabay_broll(
    query: str,
    *,
    tags_5d: Mapping[str, Any] | None = None,
    api_key: str = "",
    max_candidates: int = BROLL_RERANK_MAX_CANDIDATES,
    min_relevance_score: float = BROLL_RERANK_MIN_SCORE,
    max_mean_luma: float | None = None,
    reject_short_cliches: bool = False,
    reject_extreme_landscape_crop: bool = False,
    topic_context: str = "",
    registry: EpisodeAssetRegistry | None = None,
    http_get_json: HttpJsonFn | None = None,
    http_get_bytes: HttpJsonFn | HttpBytesFn | None = None,
) -> tuple[BrollVideoCandidate | None, dict[str, Any]]:
    """Fetch up to 5 Pixabay candidates, filter chroma/negative/dHash, and rerank against 5D tags.

    Returns `(winning_candidate_or_none, diagnostics_dict)`.
    When `winning_candidate` is `None`, the caller MUST convert that beat to `editorial_scene_full` via Flux!
    """
    t5 = tags_5d or {}
    combined_q = " ".join(
        p for p in (
            str(t5.get("scene_setting") or "").strip(),
            str(t5.get("core_action") or "").strip(),
        ) if p
    ).strip() or str(query or "").strip()

    raw_cands = search_pixabay_broll_hd(
        combined_q,
        api_key=api_key,
        per_page=max(5, int(max_candidates) * 2),
        topic_context=topic_context,
        http_get_json=http_get_json,
    )
    bytes_getter = http_get_bytes or _default_http_get_bytes
    scored: list[tuple[float, int | None, tuple[float, float], BrollVideoCandidate]] = []
    rejected_notes: list[str] = []

    for cand in raw_cands[: max(1, int(max_candidates))]:
        if registry is not None and registry.has_asset(cand.asset_id, url=cand.video_url):
            rejected_notes.append(f"{cand.asset_id}:duplicate_id")
            continue
        if reject_short_cliches and _SHORT_BROLL_CLICHE_RE.search(f"{cand.title} {cand.description}"):
            rejected_notes.append(f"{cand.asset_id}:short_cliche_statue_mixer_gavel")
            continue
        if reject_extreme_landscape_crop and cand.width > 0 and cand.height > 0:
            if (float(cand.width) / float(cand.height)) > 2.05:
                rejected_notes.append(f"{cand.asset_id}:aspect_crop_loss")
                continue
        dh_val: int | None = None
        focal = (0.5, 0.45)
        if cand.thumbnail_url and HAS_PIL and Image is not None:
            try:
                tb = bytes_getter(cand.thumbnail_url, 10.0) if callable(bytes_getter) else None
                if isinstance(tb, (bytes, bytearray)) and tb:
                    with Image.open(io.BytesIO(tb)) as tim:
                        chroma = compute_chroma_key_ratios(tim)
                        if (
                            float(chroma["chroma_green_ratio"]) > MAX_CHROMA_KEY_RATIO
                            or float(chroma["chroma_blue_ratio"]) > MAX_CHROMA_KEY_RATIO
                        ):
                            rejected_notes.append(f"{cand.asset_id}:chroma_key_thumb")
                            continue
                        if max_mean_luma is not None:
                            lum_stats = compute_image_luminance_stats(tim)
                            if float(lum_stats["mean_luminance"]) > float(max_mean_luma):
                                rejected_notes.append(
                                    f"{cand.asset_id}:bright_daylight_luma({float(lum_stats['mean_luminance']):.1f}>{float(max_mean_luma):.0f})"
                                )
                                continue
                        dh_val = compute_dhash(tim)
                        if registry is not None and registry.has_dhash(dh_val):
                            rejected_notes.append(f"{cand.asset_id}:dhash_duplicate")
                            continue
                        focal = compute_sobel_saliency_focal_point(tim)
            except Exception:
                pass
        s = score_broll_candidate_against_5d(cand, tags_5d=t5, query=combined_q)
        scored.append((s, dh_val, focal, cand))

    scored.sort(key=lambda item: item[0], reverse=True)
    if not scored or scored[0][0] < float(min_relevance_score):
        return None, {
            "query": combined_q,
            "candidates_evaluated": len(scored),
            "best_score": scored[0][0] if scored else 0.0,
            "min_required": float(min_relevance_score),
            "rejected": rejected_notes,
            "fallback": "editorial_scene_full",
        }

    best_score, best_dh, best_focal, best_cand = scored[0]
    if registry is not None:
        registry.register(best_cand.asset_id, url=best_cand.video_url, dhash_val=best_dh)
    return best_cand, {
        "query": combined_q,
        "candidates_evaluated": len(scored),
        "best_score": best_score,
        "dhash_hex": format_dhash_hex(best_dh) if best_dh is not None else "",
        "focal_x": best_focal[0],
        "focal_y": best_focal[1],
        "rejected": rejected_notes,
    }


def search_pixabay_broll_hd(
    query: str,
    api_key: str = "",
    *,
    per_page: int = 8,
    min_width: int = PIXABAY_MIN_HD_WIDTH_PX,
    max_bytes: int = PIXABAY_MAX_VIDEO_BYTES,
    topic_context: str = "",
    http_get_json: HttpJsonFn | None = None,
) -> list[BrollVideoCandidate]:
    """Tier 1B Pixabay HD Video search (`medium` or `large`, >=1280px, <=25MB) with strict tag relevance."""
    key = (api_key or os.environ.get("PIXABAY_API_KEY", "")).strip()
    clean_q = re.sub(r"\s+", " ", str(query or "").strip())
    if not key or not clean_q:
        return []

    getter = http_get_json or _default_http_get_json
    params = urllib.parse.urlencode(
        {
            "key": key,
            "q": clean_q[:96],
            "per_page": max(3, min(20, int(per_page))),
            "safesearch": "true",
        }
    )
    url = f"https://pixabay.com/api/videos/?{params}"
    try:
        data = getter(url, {}, 12.0)
    except Exception as exc:
        _LOGGER.warning("[asset-guard][pixabay-hd] search failed cleanly: %s", exc)
        return []

    hits = data.get("hits") if isinstance(data, dict) else []
    if not isinstance(hits, list):
        return []

    candidates: list[BrollVideoCandidate] = []
    for item in hits:
        if not isinstance(item, dict):
            continue
        tags = str(item.get("tags") or "")
        is_rel, rel_reason = is_pixabay_hit_relevant(tags, clean_q, topic_context=topic_context)
        if not is_rel:
            _LOGGER.info(
                "[asset-guard][pixabay-hd] REJECT off-topic video id=%s query=%r tags=%r (%s)",
                item.get("id"), clean_q, tags[:80], rel_reason,
            )
            continue
        videos_map = item.get("videos") if isinstance(item.get("videos"), dict) else {}
        chosen: dict[str, Any] | None = None
        # Prefer large HD (<=25MB), otherwise medium HD (>=1280px, <=25MB)
        for tier in ("large", "medium"):
            cand = videos_map.get(tier)
            if not isinstance(cand, dict) or not cand.get("url"):
                continue
            w = int(cand.get("width") or 0)
            size_b = int(cand.get("size") or 0)
            if w < min_width:
                continue
            if size_b > 0 and size_b > max_bytes:
                continue
            chosen = cand
            break
        if chosen is None:
            continue
        vid_id = str(item.get("id") or _extract_media_id_hash(str(chosen["url"])))
        dur = float(item.get("duration") or 0.0)
        thumb = str(chosen.get("thumbnail") or item.get("userImageURL") or "")
        candidates.append(
            BrollVideoCandidate(
                asset_id=f"pixabay-video:{vid_id}",
                provider="pixabay",
                video_url=str(chosen["url"]),
                thumbnail_url=thumb,
                width=int(chosen.get("width") or 0),
                height=int(chosen.get("height") or 0),
                duration_sec=round(dur, 2),
                title=tags or clean_q,
                description=f"Pixabay HD video: {tags}",
                license="pixabay-free",
            )
        )
    return candidates


def search_unsplash_dark_photos(
    query: str,
    access_key: str = "",
    *,
    orientation: str = "landscape",
    per_page: int = 8,
    http_get_json: HttpJsonFn | None = None,
) -> list[ImageCandidate]:
    """Tier 2 Unsplash API moody/dark fallback for editorial scenes."""
    key = (access_key or os.environ.get("UNSPLASH_ACCESS_KEY", "")).strip()
    clean_q = re.sub(r"\s+", " ", str(query or "").strip())
    if not key or not clean_q:
        return []
    orient_low = str(orientation or "").strip().lower()
    if orient_low in ("portrait", "vertical", "9:16", "tiktok") and not re.search(
        r"\b(?:dark|moody|low\s+key|shadow|noir|night)\b", clean_q, re.I
    ):
        clean_q = f"{clean_q} {STOCK_DARK_MOOD_QUALIFIERS}"

    moody_q = (
        clean_q
        if re.search(r"\b(?:dark|moody|low\s+key|shadow|noir|night)\b", clean_q, re.I)
        else f"{clean_q} {STOCK_DARK_MOOD_QUALIFIERS}"
    )
    getter = http_get_json or _default_http_get_json
    params = urllib.parse.urlencode(
        {
            "query": moody_q[:100],
            "per_page": max(3, min(20, int(per_page))),
            "orientation": "portrait" if orientation == "portrait" else "landscape",
        }
    )
    url = f"https://api.unsplash.com/search/photos?{params}"
    try:
        data = getter(url, {"Authorization": f"Client-ID {key}"}, 12.0)
    except Exception as exc:
        _LOGGER.warning("[asset-guard][unsplash] search failed cleanly: %s", exc)
        return []

    results = data.get("results") if isinstance(data, dict) else []
    if not isinstance(results, list):
        return []

    out: list[ImageCandidate] = []
    for item in results:
        if not isinstance(item, dict):
            continue
        urls = item.get("urls") if isinstance(item.get("urls"), dict) else {}
        img_url = str(urls.get("regular") or urls.get("full") or "").strip()
        if not img_url.startswith("http"):
            continue
        pid = str(item.get("id") or _extract_media_id_hash(img_url))
        alt = str(item.get("alt_description") or item.get("description") or clean_q)
        w = int(item.get("width") or 1280)
        h = int(item.get("height") or 720)
        rejected, _, _ = check_metadata_rejection(title=alt, description=alt, url=img_url, width=w, height=h, min_image_width=640)
        if rejected:
            continue
        out.append(
            ImageCandidate(
                asset_id=f"unsplash:{pid}",
                provider="unsplash",
                image_url=img_url,
                width=w,
                height=h,
                title=alt,
                description=f"Unsplash moody photo: {alt}",
                mime="image/jpeg",
                score=1.0,
            )
        )
    return out


_STOCK_QUERY_STOP_WORDS: frozenset[str] = frozenset(
    {
        "the", "and", "for", "with", "into", "from", "over", "under", "beside", "across",
        "near", "along", "behind", "between", "through", "toward", "towards", "against",
        "around", "about", "after", "before", "during", "while", "where", "which", "that",
        "this", "these", "those", "their", "there", "single", "small", "large", "clean",
        "blank", "matte", "unmarked", "subtle", "muted", "soft", "warm", "cold", "deep",
        "dark", "moody", "shadow", "shadows", "light", "lighting", "lights", "lamp", "glow",
        "beam", "tungsten", "amber", "gold", "golden", "crimson", "charcoal", "obsidian",
        "editorial", "documentary", "cinematic", "archival", "realism", "illustration",
        "texture", "grain", "paper", "ink", "wash", "canvas", "oil", "painting", "style",
        "frame", "framing", "composition", "shot", "wide", "medium", "close", "closeup",
        "angle", "diagonal", "overhead", "tableau", "scene", "opening", "quiet", "calm",
        "dramatic", "focused", "tense", "modern", "minimal", "minimalist", "atmospheric",
        "illustrating", "conveying", "revealing", "standing", "sitting", "resting", "held",
        "holding", "high", "contrast", "low", "rim", "key", "side", "back", "foreground",
        "background", "negative", "space", "object", "prop", "surface", "color", "tone",
        "mood", "feeling", "moment", "one", "two", "three", "very", "more", "most", "some",
    }
)


def _extract_concrete_stock_tokens(raw: Any) -> list[str]:
    text = re.sub(r"[^A-Za-z0-9\s\-]", " ", str(raw or "")).strip()
    out: list[str] = []
    seen: set[str] = set()
    for tok in text.split():
        clean = tok.strip("-").lower()
        if len(clean) < 3 or clean.isdigit():
            continue
        if clean in _STOCK_QUERY_STOP_WORDS or clean in _VAGUE_SINGLE_WORDS:
            continue
        if clean not in seen:
            seen.add(clean)
            out.append(clean)
    return out


def build_progressive_stock_queries(
    *,
    scene: Mapping[str, Any] | None = None,
    tags_5d: Mapping[str, Any] | None = None,
    broll_query: str = "",
    prop_prompt: str = "",
    topic_context: str = "",
    visual_bible: Mapping[str, Any] | None = None,
    scene_index: int = 0,
) -> list[tuple[str, str]]:
    """Build progressive `(tier_label, query)` stock queries strictly from scene/topic/Visual Bible.

    Progression:
      1. `5d_keywords`: concise 3-5 word query from `tags_5d` / `broll_query`
      2. `topic_2word`: shorter 2-word topic keywords from `broll_query`, `tags_5d`, `prop_prompt`, or `topic_context`
      3. `visual_bible_dark_editorial`: atmospheric dark editorial query derived from Episode Visual Bible theme
    """
    sc = scene if isinstance(scene, Mapping) else {}
    t5 = tags_5d if isinstance(tags_5d, Mapping) else (sc.get("tags_5d") if isinstance(sc.get("tags_5d"), Mapping) else {})
    vb = visual_bible if isinstance(visual_bible, Mapping) else (
        sc.get("visual_bible") if isinstance(sc.get("visual_bible"), Mapping) else {}
    )

    tiers: list[tuple[str, str]] = []
    seen_q: set[str] = set()

    def _add(label: str, raw_q: str) -> None:
        norm = re.sub(r"\s+", " ", str(raw_q or "").strip()).lower()
        if norm and norm not in seen_q:
            seen_q.add(norm)
            tiers.append((label, re.sub(r"\s+", " ", str(raw_q or "").strip())))

    # Tier 1: concise 5D keywords (3-5 concrete tokens) or existing broll_query
    tokens_5d: list[str] = []
    for k in ("scene_setting", "core_action", "literal_subject", "shot_evidence"):
        for tok in _extract_concrete_stock_tokens(t5.get(k) or sc.get(k) or ""):
            if tok not in tokens_5d:
                tokens_5d.append(tok)
    tokens_bq = _extract_concrete_stock_tokens(broll_query or sc.get("broll_query") or "")
    tokens_prompt = _extract_concrete_stock_tokens(prop_prompt or sc.get("literal_prop_prompt") or "")
    tokens_topic = _extract_concrete_stock_tokens(topic_context)

    if len(tokens_5d) >= 2:
        _add("5d_keywords", " ".join(tokens_5d[:4]))
    elif len(tokens_bq) >= 2:
        _add("5d_keywords", " ".join(tokens_bq[:4]))

    # Tier 2: shorter 2-word topic keywords (prefer distinct concrete pairs)
    two_word_pool: list[str] = []
    for src in (tokens_bq, tokens_5d, tokens_prompt, tokens_topic):
        if len(src) >= 2:
            pair = f"{src[0]} {src[1]}"
            if pair not in two_word_pool:
                two_word_pool.append(pair)
        if len(src) >= 4:
            pair2 = f"{src[2]} {src[3]}"
            if pair2 not in two_word_pool:
                two_word_pool.append(pair2)
    for pair in two_word_pool[:2]:
        _add("topic_2word", pair)

    # Tier 3: atmospheric dark editorial stock query from Episode Visual Bible theme
    vb_tokens: list[str] = []
    for vk in ("world_setting", "world_title", "setting", "lighting_mood", "illustration_texture"):
        for tok in _extract_concrete_stock_tokens(vb.get(vk) or ""):
            if tok not in vb_tokens:
                vb_tokens.append(tok)
    if len(vb_tokens) >= 2:
        offset = int(scene_index) % max(1, len(vb_tokens) - 1)
        vb_pair = f"{vb_tokens[offset]} {vb_tokens[(offset + 1) % len(vb_tokens)]}"
        _add("visual_bible_dark_editorial", f"{vb_pair} dark moody")
        _add("visual_bible_dark_editorial", f"{vb_tokens[0]} dark")
    elif len(vb_tokens) == 1:
        _add("visual_bible_dark_editorial", f"{vb_tokens[0]} dark moody")
    elif tokens_topic:
        _add("visual_bible_dark_editorial", f"{tokens_topic[0]} dark moody")

    # Pure lighting/atmosphere last resort when Visual Bible has zero English tokens (zero canned props)
    atm_queries = (
        "dark moody architecture",
        "dark minimal shadow",
        "dark interior light",
        "dark urban night",
    )
    rot_idx = int(scene_index) % len(atm_queries)
    _add("visual_bible_dark_editorial", atm_queries[rot_idx])
    _add("visual_bible_dark_editorial", atm_queries[(rot_idx + 1) % len(atm_queries)])
    return tiers


def search_pixabay_photos(
    query: str,
    api_key: str = "",
    *,
    orientation: str = "portrait",
    per_page: int = 10,
    min_width: int = 640,
    topic_context: str = "",
    http_get_json: HttpJsonFn | None = None,
) -> list[ImageCandidate]:
    """Tier 2 Pixabay Photo API fallback (`image_type=photo`, safesearch=true) with strict metadata guards."""
    key = (api_key or os.environ.get("PIXABAY_API_KEY", "")).strip()
    clean_q = re.sub(r"\s+", " ", str(query or "").strip())
    if not key or not clean_q:
        return []
    orient_low = str(orientation or "").strip().lower()
    if orient_low in ("portrait", "vertical", "9:16", "tiktok") and not re.search(
        r"\b(?:dark|moody|low\s+key|shadow|noir|night)\b", clean_q, re.I
    ):
        clean_q = f"{clean_q} {STOCK_DARK_MOOD_QUALIFIERS}"

    getter = http_get_json or _default_http_get_json
    if orient_low == "all":
        px_orient = "all"
    elif orient_low in ("portrait", "vertical", "9:16", "tiktok"):
        px_orient = "vertical"
    else:
        px_orient = "horizontal"
    params = urllib.parse.urlencode(
        {
            "key": key,
            "q": clean_q[:96],
            "image_type": "photo",
            "orientation": px_orient,
            "per_page": max(3, min(20, int(per_page))),
            "safesearch": "true",
        }
    )
    url = f"https://pixabay.com/api/?{params}"
    try:
        data = getter(url, {}, 12.0)
    except Exception as exc:
        _LOGGER.warning("[asset-guard][pixabay-photo] search failed cleanly: %s", exc)
        return []

    hits = data.get("hits") if isinstance(data, dict) else []
    if not isinstance(hits, list):
        return []

    out: list[ImageCandidate] = []
    for item in hits:
        if not isinstance(item, dict):
            continue
        img_url = str(item.get("largeImageURL") or item.get("webformatURL") or "").strip()
        if not img_url.startswith("http"):
            continue
        pid = str(item.get("id") or _extract_media_id_hash(img_url))
        tags = str(item.get("tags") or clean_q)
        w = int(item.get("imageWidth") or item.get("webformatWidth") or 1280)
        h = int(item.get("imageHeight") or item.get("webformatHeight") or 720)
        if w < min_width:
            continue
        rejected, _, _ = check_metadata_rejection(
            title=tags,
            description=tags,
            url=img_url,
            width=w,
            height=h,
            min_image_width=min_width,
            topic_context=topic_context,
        )
        if rejected:
            continue
        out.append(
            ImageCandidate(
                asset_id=f"pixabay-photo:{pid}",
                provider="pixabay_photo",
                image_url=img_url,
                width=w,
                height=h,
                title=tags,
                description=f"Pixabay photo: {tags}",
                mime="image/jpeg",
                score=1.0,
            )
        )
    return out


def inspect_video_sampled_frames(
    video_path: Path,
    *,
    sample_fractions: Sequence[float] = VIDEO_SAMPLE_FRACTIONS,
) -> tuple[dict[str, float] | None, str | None]:
    """Sample video frames at 25%, 50%, 75% duration via OpenCV and compute luminance/contrast/chroma stats."""
    try:
        import cv2  # type: ignore
    except Exception:
        return None, None
    cap = None
    try:
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            return None, "unreadable_video"
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        targets: list[int] = []
        if frame_count > 1:
            for frac in sample_fractions:
                idx = max(0, min(frame_count - 1, int(round((frame_count - 1) * float(frac)))))
                if idx not in targets:
                    targets.append(idx)
        else:
            targets = [0]

        means: list[float] = []
        stds: list[float] = []
        cgs: list[float] = []
        cbs: list[float] = []
        for f_idx in targets:
            if frame_count > 1:
                cap.set(cv2.CAP_PROP_POS_FRAMES, f_idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            if HAS_PIL and Image is not None:
                pil_im = Image.fromarray(rgb, mode="RGB")
                stats = compute_image_luminance_stats(pil_im)
                chroma = compute_chroma_key_ratios(pil_im)
                means.append(float(stats.get("mean_luminance") or 0.0))
                stds.append(float(stats.get("std_dev") or 0.0))
                cgs.append(float(chroma.get("chroma_green_ratio") or 0.0))
                cbs.append(float(chroma.get("chroma_blue_ratio") or 0.0))
            else:
                arr = rgb.astype("float32")
                luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
                means.append(float(luma.mean()))
                stds.append(float(luma.std()))
                cgs.append(0.0)
                cbs.append(0.0)

        if not means:
            # Final fallback: try reading sequential frame 0
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
            if not ok or frame is None:
                return None, "unreadable_video_frames"
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            if HAS_PIL and Image is not None:
                pil_im = Image.fromarray(rgb, mode="RGB")
                stats = compute_image_luminance_stats(pil_im)
                chroma = compute_chroma_key_ratios(pil_im)
                means.append(float(stats.get("mean_luminance") or 0.0))
                stds.append(float(stats.get("std_dev") or 0.0))
                cgs.append(float(chroma.get("chroma_green_ratio") or 0.0))
                cbs.append(float(chroma.get("chroma_blue_ratio") or 0.0))
            else:
                arr = rgb.astype("float32")
                luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
                means.append(float(luma.mean()))
                stds.append(float(luma.std()))
                cgs.append(0.0)
                cbs.append(0.0)

        return (
            {
                "mean_luminance": round(sum(means) / len(means), 2),
                "min_mean_luminance": round(min(means), 2),
                "std_dev": round(sum(stds) / len(stds), 2),
                "min_std_dev": round(min(stds), 2),
                "chroma_green_ratio": round(max(cgs), 4),
                "chroma_blue_ratio": round(max(cbs), 4),
                "samples_checked": float(len(means)),
                "dark_sample_count": float(sum(1 for m in means if m < MIN_VIDEO_MEAN_LUMINANCE)),
            },
            None,
        )
    except Exception as exc:
        return None, f"video_probe_err:{type(exc).__name__}"
    finally:
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass


def validate_video_file_quality(
    video_path: Path,
    *,
    min_mean: float = MIN_VIDEO_MEAN_LUMINANCE,
    min_std: float = MIN_VIDEO_STD_DEV,
    max_chroma_ratio: float = MAX_CHROMA_KEY_RATIO,
    sample_fractions: Sequence[float] = VIDEO_SAMPLE_FRACTIONS,
) -> tuple[bool, dict[str, float], str]:
    """Hard quality gate for local video clips sampling frames at 25%, 50%, 75% duration.

    Rejects chroma-key green/blue screens AND pitch-black / low-contrast videos (`mean < 18.0` or `std < 14.0`).
    """
    stats, err = inspect_video_sampled_frames(video_path, sample_fractions=sample_fractions)
    if stats is None:
        if err is None:
            return True, {}, "no_cv2"
        return False, {}, err
    cg = float(stats.get("chroma_green_ratio") or 0.0)
    cb = float(stats.get("chroma_blue_ratio") or 0.0)
    mean_l = float(stats.get("mean_luminance") or 0.0)
    std_d = float(stats.get("std_dev") or 0.0)
    if cg > max_chroma_ratio or cb > max_chroma_ratio:
        return False, stats, f"chroma_key_video(g={cg:.3f},b={cb:.3f})"
    if mean_l < min_mean:
        return False, stats, f"dark_black_video(mean={mean_l:.1f}<{min_mean:.1f})"
    if std_d < min_std:
        return False, stats, f"low_contrast_video(std={std_d:.1f}<{min_std:.1f})"
    return True, stats, "ok"


def _is_video_first_frame_chroma_key(video_path: Path, threshold: float = MAX_CHROMA_KEY_RATIO) -> bool:
    """Backward-compatible wrapper checking sampled frames (25%/50%/75%) for chroma-key screens."""
    stats, _err = inspect_video_sampled_frames(video_path)
    if stats is None:
        return False
    return (
        float(stats.get("chroma_green_ratio") or 0.0) > threshold
        or float(stats.get("chroma_blue_ratio") or 0.0) > threshold
    )


def _to_asset_rel_or_str(path: Path) -> str:
    """Format local saved asset paths relative to `public/` for Remotion `staticFile(...)`.

    CRITICAL ROOT-CAUSE FIX: Remotion's `getStaticFiles()` strips the leading `public/` folder
    (`assets/<slug>/<file>`). Previously returning `public/assets/<slug>/<file>` caused `SafeImg`
    to miss every local Flux cutout/scene and unmount `<Img>` to `null`, leaving solid black squares!
    """
    posix = path.as_posix().replace("\\", "/").lstrip("/")
    if posix.startswith("public/"):
        return posix[len("public/"):]
    marker = "/public/"
    if marker in posix:
        return posix.split(marker, 1)[1]
    return posix


def source_episode_visual_assets(
    script: dict[str, Any],
    *,
    word_timings_manifest: Mapping[str, Any] | None = None,
    output_dir: str | Path | None = None,
    pexels_api_key: str = "",
    pixabay_api_key: str = "",
    gemini_api_key: str = "",
    cloudflare_account_id: str = "",
    cloudflare_api_token: str = "",
    unsplash_access_key: str = "",
    nvidia_api_key: str = "",
    allow_wikimedia_fallback: bool | None = None,
    max_flux_images: int | None = None,
    storyboard_out_path: str | Path | None = None,
    orientation: str | None = None,
    http_get_json: HttpJsonFn | None = None,
    http_get_bytes: HttpBytesFn | None = None,
    http_post: HttpPostFn | None = None,
    vision_caller: VisionCallerFn | None = None,
    style_image_generator: StyleImageGenFn | None = None,
    prompt_synthesizer: Callable[..., Any] | None = None,
    registry: EpisodeAssetRegistry | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """
    End-to-end literal Dark Paper-Collage & 3-tier episode asset sourcer enforcing:
    1) Strict episode-wide deduplication (`EpisodeAssetRegistry`) — ZERO reused assets/video IDs
    2) Tier 1A Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`) for `cutout_prop`
       (with CPU Pillow+numpy border-connected cutout PNG) & `editorial_scene` (with 2.5D blurred backdrop JPG)
    3) Tier 1B Pixabay HD Video API for `broll_video` (`>=1280px`, `<=25MB`, auto-fallback to Flux on 0 hits)
    4) Tier 2 Unsplash API moody/dark fallback when Cloudflare quota is exhausted
    5) Random Wikimedia banned for Step 2 / psychological / modern scenes (only permitted when explicitly requested
       for verified historical archival plates or legacy mock compatibility)
    6) Emits structured `out/{slug}-storyboard.json` and crisp `[asset-guard]` summary table.
    """
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug = str(script.get("slug") or "episode").strip()
    platform = str(script.get("platform") or "youtube").lower()
    resolved_orient = orientation or ("portrait" if platform == "tiktok" else "landscape")
    reg = registry or EpisodeAssetRegistry()
    bytes_getter = http_get_bytes or _default_http_get_bytes

    eff_cf_acct = (cloudflare_account_id or os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")).strip()
    eff_cf_token = (cloudflare_api_token or os.environ.get("CLOUDFLARE_API_TOKEN", "")).strip()
    eff_pixabay = (pixabay_api_key or os.environ.get("PIXABAY_API_KEY", "")).strip()
    eff_unsplash = (unsplash_access_key or os.environ.get("UNSPLASH_ACCESS_KEY", "")).strip()
    eff_nvidia_key = (nvidia_api_key or os.environ.get("NVIDIA_API_KEY", "")).strip()
    eff_gemini_key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    has_step2_keys = bool((eff_cf_acct and eff_cf_token) or eff_pixabay or eff_unsplash)
    visual_bible: Mapping[str, Any] | None = (
        script.get("visual_bible")
        if isinstance(script.get("visual_bible"), Mapping)
        else (
            script.get("episode_visual_world")
            if isinstance(script.get("episode_visual_world"), Mapping)
            else None
        )
    )

    music_drop_sec = (
        float(word_timings_manifest["music_drop_sec"])
        if word_timings_manifest and isinstance(word_timings_manifest.get("music_drop_sec"), (int, float))
        else float(script.get("music_drop_sec") or 0.0)
    )
    scene_start_map: dict[str, float] = {}
    scene_end_map: dict[str, float] = {}
    if word_timings_manifest and isinstance(word_timings_manifest.get("scenes"), list):
        for ms in word_timings_manifest["scenes"]:
            if isinstance(ms, dict) and ms.get("scene_id"):
                scene_start_map[str(ms["scene_id"])] = float(ms.get("start_sec") or 0.0)
                if isinstance(ms.get("end_sec"), (int, float)):
                    scene_end_map[str(ms["scene_id"])] = float(ms["end_sec"])

    assets_dir = Path(output_dir) if output_dir else Path("public") / "assets" / slug
    tier3_dir = assets_dir / "generated" if output_dir is None else assets_dir
    # Pre-generate reusable static transparent vignette overlays ONCE in Python (zero Remotion CSS radial-gradient cost!)
    vignette_root = Path("public") / "assets" if output_dir is None else assets_dir.parent
    try:
        if HAS_PIL and Image is not None:
            v916 = vignette_root / "static_vignette_overlay.png"
            v169 = vignette_root / "static_vignette_overlay_16x9.png"
            if not v916.is_file():
                generate_static_vignette_overlay(v916, width=1080, height=1920)
            if not v169.is_file():
                generate_static_vignette_overlay(v169, width=1920, height=1080)
            sc916 = vignette_root / "static_caption_scrim.png"
            sc169 = vignette_root / "static_caption_scrim_16x9.png"
            if not sc916.is_file():
                generate_static_caption_scrim(sc916, width=1080, height=420)
            if not sc169.is_file():
                generate_static_caption_scrim(sc169, width=1920, height=300)
    except Exception as _vig_exc:
        _LOGGER.debug("[asset-guard] static vignette pre-bake skipped: %s", _vig_exc)

    tier1_count = 0
    tier2_count = 0
    tier3_count = 0
    flux_cutouts = 0
    flux_scenes = 0
    flux_api_calls = 0
    nvidia_flux_count = 0
    pixabay_videos = 0
    pixabay_photos = 0
    unsplash_count = 0
    rejected_count = 0
    rejected_stock_ids: set[str] = set()
    abstract_stage_fallback_count = 0
    rejection_reasons: list[dict[str, str]] = []
    tier2_fallback_hits = 0
    tier_errors: list[str] = []
    storyboard_entries: list[dict[str, Any]] = []

    is_fast_test = bool(script.get("fast_test_45s"))
    is_short_episode = (platform != "youtube") or is_fast_test
    short_broll_used = 0
    stock_video_fallback_used = 0
    short_seen_stems: set[str] = set()
    short_seen_urls: set[str] = set()
    short_seen_dhashes: list[int] = []
    if max_flux_images is not None:
        flux_budget_cap: int | None = max(0, int(max_flux_images))
    elif platform == "youtube" and not is_fast_test:
        flux_budget_cap = MAX_YOUTUBE_FLUX_IMAGES
    else:
        flux_budget_cap = None  # Shorts & fast_test_45s (<=16 beats) prioritize expressive Flux cutouts

    def _flux_budget_remaining() -> bool:
        return flux_budget_cap is None or flux_api_calls < flux_budget_cap
    pillar_tag = str(script.get("pillar_tag") or "").strip()
    topic_context = " ".join(
        str(x or "")
        for x in (
            script.get("title"),
            script.get("slug"),
            script.get("topic"),
            " ".join(
                str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "")[:120]
                for sc in scenes[:3]
                if isinstance(sc, dict)
            ),
        )
    ).strip()
    topic_anchors = derive_topic_anchor_queries(topic_context, pillar_tag=pillar_tag)
    running_sec = 0.0

    # Pre-pass: synthesize ALL missing Step 2 English prompts in ONE batched Gemini JSON call
    # BEFORE entering the per-scene Flux loop (zero per-beat storms, zero prompt_len=0!).
    missing_prompt_batch: list[tuple[int, dict[str, Any]]] = []
    for _pre_idx, _pre_sc in enumerate(scenes):
        if not isinstance(_pre_sc, dict):
            continue
        _pre_vm = str(_pre_sc.get("visual_mode") or "").strip().lower()
        if _pre_vm not in STEP2_COLLAGE_MODES:
            continue
        _pre_txt = str(_pre_sc.get("display_text") or _pre_sc.get("displayText") or _pre_sc.get("narration") or "")
        _pre_p = resolve_scene_flux_prompt(_pre_sc, visual_bible=visual_bible, spoken_text=_pre_txt)
        if not _pre_p and topic_anchors:
            _pre_p = sanitize_flux_style_prompt(
                topic_anchors[_pre_idx % len(topic_anchors)],
                _pre_idx,
                spoken_text=_pre_txt,
            )
        if _pre_idx == 0 and _pre_p and is_scene0_statue_mismatch(_pre_p, _pre_txt, topic_context):
            _pre_p = ""
        if _pre_p and (
            is_banned_vague_dark_prompt(_pre_p)
            or is_banned_cartoon_style_prompt(_pre_p)
            or is_banned_antique_cliche_prompt(_pre_p, _pre_txt)
        ):
            _pre_p = sanitize_flux_style_prompt(_pre_p, _pre_idx, spoken_text=_pre_txt)
        if not _pre_p:
            missing_prompt_batch.append((_pre_idx, _pre_sc))

    if missing_prompt_batch:
        synthesized_map = batch_synthesize_flux_prompts_from_arabic_beats(
            missing_prompt_batch,
            visual_bible=visual_bible,
            topic_context=topic_context,
            gemini_api_key=eff_gemini_key,
            gemini_caller=prompt_synthesizer,
            allow_deterministic_fallback=True,
        )
        for _pre_idx, _pre_sc in missing_prompt_batch:
            _pre_sid = str(_pre_sc.get("id") or f"Scene{_pre_idx + 1:02d}")
            _sp = synthesized_map.get(_pre_sid, "")
            if _sp:
                _pre_sc["literal_prop_prompt"] = _sp
                _pre_sc["flux_prompt"] = _sp
                _pre_sc["visual_prompt_synthesized"] = True
                if str(_pre_sc.get("visual_mode") or "").strip().lower() in ("cutout_prop", "integrated_cutout"):
                    if is_short_episode or _pre_sc.get("visual_prompt_synthesized"):
                        _pre_sc["visual_mode"] = "editorial_scene_full"
                        _pre_sc["collage_visual_mode"] = "editorial_scene_full"
                if not str(_pre_sc.get("broll_query") or "").strip():
                    _bq = _derive_broll_query_from_prompt(
                        _sp,
                        str(_pre_sc.get("display_text") or _pre_sc.get("displayText") or _pre_sc.get("narration") or ""),
                    )
                    if _bq:
                        _pre_sc["broll_query"] = _bq
    # On vertical Shorts / fast_test_45s, permanently ban `integrated_cutout` / `cutout_prop`
    if is_short_episode:
        for _sh_sc in scenes:
            if isinstance(_sh_sc, dict) and str(_sh_sc.get("visual_mode") or "").strip().lower() in ("cutout_prop", "integrated_cutout"):
                _sh_sc["visual_mode"] = "editorial_scene_full"
                _sh_sc["collage_visual_mode"] = "editorial_scene_full"
                _sh_sc.pop("cutout_url", None)

    def _run_cf_cutout(
        sid: str,
        label: str,
        prop_prompt: str,
        spoken_text: str = "",
        *,
        scene_ref: dict[str, Any] | None = None,
    ) -> tuple[str, str] | None:
        nonlocal flux_cutouts, flux_api_calls, rejected_count
        if cf_quota_exhausted or not _flux_budget_remaining():
            return None
        eff_prompt = prop_prompt
        if (
            not eff_prompt
            or is_banned_vague_dark_prompt(eff_prompt)
            or is_banned_cartoon_style_prompt(eff_prompt)
            or is_banned_antique_cliche_prompt(eff_prompt, spoken_text)
        ):
            eff_prompt = enforce_hook_cutout_prompt(eff_prompt, spoken_text)
            if (
                not eff_prompt
                or is_banned_vague_dark_prompt(eff_prompt)
                or is_banned_cartoon_style_prompt(eff_prompt)
                or is_banned_antique_cliche_prompt(eff_prompt, spoken_text)
            ):
                eff_prompt = sanitize_flux_style_prompt(eff_prompt, flux_api_calls, spoken_text=spoken_text)
        if not eff_prompt and scene_ref is not None:
            eff_prompt, was_synth = ensure_non_empty_scene_flux_prompt(
                scene_ref,
                visual_bible=visual_bible,
                topic_context=topic_context,
                spoken_text=spoken_text,
                gemini_api_key=eff_gemini_key,
                prompt_synthesizer=prompt_synthesizer,
            )
            if eff_prompt and was_synth:
                # Synthesized Arabic-only beats go straight to editorial_scene_full (richer framing, never empty!)
                ed_direct = _run_cf_editorial(sid, f"{label}_synth", eff_prompt, spoken_text, scene_ref=scene_ref)
                if ed_direct is not None:
                    return ed_direct[0], (f"__BLUR__:{ed_direct[1]}" if ed_direct[1] else "__EDFULL__:")
                return None
        if not eff_prompt:
            _LOGGER.warning(
                "[asset-guard][cf-flux] %s skipped cutout: no resolvable prompt (prompt_len=0)",
                sid,
            )
            return None
        flux_api_calls += 1
        img_bytes, _used_flux_model = generate_cloudflare_flux_with_ladder(
            eff_prompt,
            visual_mode="integrated_cutout",
            orientation=resolved_orient,
            spoken_text=spoken_text,
            scene=scene_ref,
            visual_bible=visual_bible,
            gemini_api_key=eff_gemini_key,
            prompt_synthesizer=prompt_synthesizer,
            account_id=eff_cf_acct,
            api_token=eff_cf_token,
            http_post=http_post,
            sleep_fn=sleep_fn,
        )
        if not img_bytes:
            return None
        ok_raw, raw_stats, raw_reason = validate_visual_bytes_or_path(
            img_bytes, label=f"{sid}_{label}_cf_raw"
        )
        if not ok_raw:
            rejected_count += 1
            rejection_reasons.append({"asset_id": f"cf-flux-raw:{sid}", "tier": "cf_flux_raw", "reason": raw_reason})
            print(f"[asset-guard][lum-guard] {raw_reason}", flush=True)
            return None
        digest = hashlib.sha256(img_bytes).hexdigest()[:12]
        dh_raw: int | None = None
        if HAS_PIL and Image is not None:
            try:
                with Image.open(io.BytesIO(img_bytes)) as _dim:
                    dh_raw = compute_dhash(_dim)
            except Exception:
                dh_raw = None
        asset_id = f"cf-flux-cutout:{digest}"
        if not reg.register(asset_id, content_hash=digest, dhash_val=dh_raw):
            return None
        assets_dir.mkdir(parents=True, exist_ok=True)
        raw_path = assets_dir / f"{sid}_{label}_raw.png"
        cutout_path = assets_dir / f"{sid}_{label}_cutout.png"
        raw_path.write_bytes(img_bytes)
        cutout_ref = ""
        blur_ref = ""
        try:
            extract_paper_cutout(raw_path, cutout_path, mode="editorial_color")
            ok_cut, cut_stats, cut_reason = validate_visual_bytes_or_path(
                cutout_path, label=f"{sid}_{label}_cutout", is_cutout=True
            )
            if ok_cut:
                cutout_ref = _to_asset_rel_or_str(cutout_path)
            else:
                cutout_path.unlink(missing_ok=True)
                rejected_count += 1
                rejection_reasons.append({"asset_id": f"cf-cutout:{sid}", "tier": "cf_cutout", "reason": cut_reason})
                print(
                    f"[asset-guard][lum-guard] Cutout rejected for {sid}; falling back cleanly: "
                    f"{cut_reason} (raw_stats={raw_stats}, cut_stats={cut_stats})",
                    flush=True,
                )
        except (CutoutSanityError, Exception) as exc:
            cutout_path.unlink(missing_ok=True)
            rejected_count += 1
            rejection_reasons.append({"asset_id": f"cf-cutout:{sid}", "tier": "cf_cutout", "reason": str(exc)})
            print(
                f"[asset-guard][cutout] Cutout keying failed for {sid} ({exc}); auto-switching to editorial_scene_full.",
                flush=True,
            )

        # If cutout keying failed (white box / border / corner white / debris), NEVER expose white background!
        # Immediately auto-switch to `editorial_scene_full` via Flux inside #0E1014/#D4AF37 world.
        if not cutout_ref:
            raw_path.unlink(missing_ok=True)
            if isinstance(scene_ref, dict):
                scene_ref["cutout_url"] = ""
            ed_fb = _run_cf_editorial(sid, f"{label}_edfb", eff_prompt or prop_prompt, spoken_text, scene_ref=scene_ref)
            if ed_fb is not None:
                return ed_fb[0], (f"__BLUR__:{ed_fb[1]}" if ed_fb[1] else "__EDFULL__:")
            return None

        flux_cutouts += 1
        raw_ref = _to_asset_rel_or_str(raw_path)
        return raw_ref, cutout_ref

    def _run_cf_editorial(
        sid: str,
        label: str,
        scene_prompt: str,
        spoken_text: str = "",
        *,
        scene_ref: dict[str, Any] | None = None,
    ) -> tuple[str, str] | None:
        nonlocal flux_scenes, flux_api_calls, rejected_count
        if cf_quota_exhausted or not _flux_budget_remaining():
            return None
        eff_prompt = scene_prompt
        if (
            not eff_prompt
            or is_banned_vague_dark_prompt(eff_prompt)
            or is_banned_cartoon_style_prompt(eff_prompt)
            or is_banned_antique_cliche_prompt(eff_prompt, spoken_text)
        ):
            eff_prompt = sanitize_flux_style_prompt(eff_prompt, flux_api_calls, spoken_text=spoken_text)
        if not eff_prompt and scene_ref is not None:
            eff_prompt, _was_synth = ensure_non_empty_scene_flux_prompt(
                scene_ref,
                visual_bible=visual_bible,
                topic_context=topic_context,
                spoken_text=spoken_text,
                gemini_api_key=eff_gemini_key,
                prompt_synthesizer=prompt_synthesizer,
            )
        if not eff_prompt:
            _LOGGER.warning(
                "[asset-guard][cf-flux] %s skipped editorial: no resolvable prompt (prompt_len=0)",
                sid,
            )
            return None
        flux_api_calls += 1
        img_bytes, _used_flux_model = generate_cloudflare_flux_with_ladder(
            eff_prompt,
            visual_mode="editorial_scene_full",
            orientation=resolved_orient,
            spoken_text=spoken_text,
            scene=scene_ref,
            visual_bible=visual_bible,
            gemini_api_key=eff_gemini_key,
            prompt_synthesizer=prompt_synthesizer,
            account_id=eff_cf_acct,
            api_token=eff_cf_token,
            http_post=http_post,
            sleep_fn=sleep_fn,
        )
        if not img_bytes:
            return None
        ok_raw, _raw_stats, raw_reason = validate_visual_bytes_or_path(
            img_bytes, label=f"{sid}_{label}_cf_scene"
        )
        if not ok_raw:
            rejected_count += 1
            rejection_reasons.append({"asset_id": f"cf-flux-scene:{sid}", "tier": "cf_flux_scene", "reason": raw_reason})
            print(f"[asset-guard][lum-guard] {raw_reason}", flush=True)
            return None
        digest = hashlib.sha256(img_bytes).hexdigest()[:12]
        dh_scene: int | None = None
        if HAS_PIL and Image is not None:
            try:
                with Image.open(io.BytesIO(img_bytes)) as _dim:
                    dh_scene = compute_dhash(_dim)
            except Exception:
                dh_scene = None
        asset_id = f"cf-flux-scene:{digest}"
        if not reg.register(asset_id, content_hash=digest, dhash_val=dh_scene):
            return None
        if isinstance(scene_ref, dict) and dh_scene is not None:
            # Record raw PRE-vignette dHash so shared #0E1014 vignette perimeter never causes false duplicate hits
            scene_ref["dhash_hex"] = format_dhash_hex(dh_scene)
        assets_dir.mkdir(parents=True, exist_ok=True)
        raw_path = assets_dir / f"{sid}_{label}_scene.png"
        blur_path = assets_dir / f"{sid}_{label}_bg_blur.jpg"
        raw_path.write_bytes(img_bytes)
        # Module 3.3 & 3.5: Pre-bake CIE-LAB Reinhard transfer (0.55) + Lanczos HD/FHD upscale + #0E1014 vignette + grain!
        editorial_target_size = (1080, 1920) if resolved_orient == "portrait" else (1920, 1080)
        try:
            harmonize_editorial_scene(
                raw_path,
                raw_path,
                target_size=editorial_target_size,
                seed=flux_scenes,
            )
        except Exception as _harm_exc:
            _LOGGER.warning("[asset-guard][lab-harmonize] failed for %s: %s", sid, _harm_exc)
        try:
            create_25d_blurred_backdrop(raw_path, blur_path, blur_radius=14)
            blur_ref = _to_asset_rel_or_str(blur_path)
        except Exception as exc:
            _LOGGER.warning("[asset-guard][bg-blur] processing failed for %s: %s", sid, exc)
            blur_ref = ""
        flux_scenes += 1
        return _to_asset_rel_or_str(raw_path), blur_ref

    def _validate_and_save_stock_photo(
        sid: str,
        label: str,
        cand: ImageCandidate,
        provider_tag: str,
        *,
        scene_ref: dict[str, Any] | None = None,
        allow_bright_grade: bool = False,
        bright_reject_mean: float = STOCK_BRIGHT_REJECT_MEAN,
    ) -> tuple[str, str] | None:
        nonlocal rejected_count
        if cand.asset_id in rejected_stock_ids or reg.has_asset(cand.asset_id, url=cand.image_url):
            return None
        img_bytes = bytes_getter(cand.image_url, 12.0)
        content_hash = ""
        dh_val: int | None = None
        if img_bytes:
            ok_px, px_stats, px_reason = validate_visual_bytes_or_path(
                img_bytes, label=f"{sid}_{label}_{provider_tag}"
            )
            if not ok_px:
                rejected_count += 1
                rejected_stock_ids.add(cand.asset_id)
                rejection_reasons.append({"asset_id": cand.asset_id, "tier": provider_tag, "reason": px_reason})
                print(f"[asset-guard][lum-guard] {px_reason}", flush=True)
                return None
            mean_luma = float(px_stats.get("mean_luminance") or 0.0)
            if is_short_episode and mean_luma > float(bright_reject_mean):
                if not allow_bright_grade:
                    # Defer glaring bright candidate until we confirm no darker candidate exists
                    return None
                img_bytes = apply_dark_luxury_grade_bytes(img_bytes, max_final_mean=STOCK_GRADED_MAX_MEAN)
                _LOGGER.info(
                    "[asset-guard][dark-grade] Dark-graded bright %s photo %s (orig_mean=%.1f -> <=%.0f)",
                    provider_tag, cand.asset_id, mean_luma, STOCK_GRADED_MAX_MEAN,
                )
            content_hash = hashlib.sha256(img_bytes).hexdigest()[:16]
            if HAS_PIL and Image is not None:
                try:
                    with Image.open(io.BytesIO(img_bytes)) as _sim:
                        dh_val = compute_dhash(_sim)
                except Exception:
                    dh_val = None
            if reg.has_asset(cand.asset_id, url=cand.image_url, content_hash=content_hash, dhash_val=dh_val):
                rejected_count += 1
                rejection_reasons.append(
                    {"asset_id": cand.asset_id, "tier": provider_tag, "reason": "duplicate_hash_or_dhash"}
                )
                return None
        if not reg.register(cand.asset_id, url=cand.image_url, content_hash=content_hash, dhash_val=dh_val):
            return None
        media_ref = cand.image_url
        blur_ref = ""
        if img_bytes:
            try:
                assets_dir.mkdir(parents=True, exist_ok=True)
                raw_path = assets_dir / f"{sid}_{label}_{provider_tag}.jpg"
                blur_path = assets_dir / f"{sid}_{label}_bg_blur.jpg"
                raw_path.write_bytes(img_bytes)
                media_ref = _to_asset_rel_or_str(raw_path)
                create_25d_blurred_backdrop(raw_path, blur_path, blur_radius=14)
                blur_ref = _to_asset_rel_or_str(blur_path)
            except Exception as exc:
                _LOGGER.warning("[asset-guard][%s-blur] failed for %s: %s", provider_tag, sid, exc)
        if isinstance(scene_ref, dict) and dh_val is not None:
            scene_ref["dhash_hex"] = format_dhash_hex(dh_val)
        return media_ref, blur_ref

    def _run_nvidia_nim_editorial(
        sid: str,
        label: str,
        scene_prompt: str,
        spoken_text: str = "",
        *,
        scene_ref: dict[str, Any] | None = None,
    ) -> tuple[str, str] | None:
        nonlocal nvidia_flux_count, rejected_count
        if not eff_nvidia_key:
            return None
        eff_prompt = scene_prompt or (
            resolve_scene_flux_prompt(scene_ref, visual_bible=visual_bible, spoken_text=spoken_text)
            if scene_ref is not None
            else ""
        )
        if not eff_prompt:
            return None
        img_bytes, _used_nv = generate_nvidia_nim_flux_image(
            eff_prompt,
            visual_mode="editorial_scene_full",
            orientation=resolved_orient,
            spoken_text=spoken_text,
            api_key=eff_nvidia_key,
            http_post=http_post,
        )
        if not img_bytes:
            return None
        ok_raw, _raw_stats, raw_reason = validate_visual_bytes_or_path(
            img_bytes, label=f"{sid}_{label}_nvidia_flux"
        )
        if not ok_raw:
            rejected_count += 1
            rejection_reasons.append({"asset_id": f"nvidia-flux:{sid}", "tier": "nvidia_flux", "reason": raw_reason})
            return None
        digest = hashlib.sha256(img_bytes).hexdigest()[:12]
        dh_scene: int | None = None
        if HAS_PIL and Image is not None:
            try:
                with Image.open(io.BytesIO(img_bytes)) as _dim:
                    dh_scene = compute_dhash(_dim)
            except Exception:
                dh_scene = None
        asset_id = f"nvidia-flux:{digest}"
        if not reg.register(asset_id, content_hash=digest, dhash_val=dh_scene):
            return None
        if isinstance(scene_ref, dict) and dh_scene is not None:
            scene_ref["dhash_hex"] = format_dhash_hex(dh_scene)
        assets_dir.mkdir(parents=True, exist_ok=True)
        raw_path = assets_dir / f"{sid}_{label}_nvidia.png"
        blur_path = assets_dir / f"{sid}_{label}_bg_blur.jpg"
        raw_path.write_bytes(img_bytes)
        editorial_target_size = (1080, 1920) if resolved_orient == "portrait" else (1920, 1080)
        try:
            harmonize_editorial_scene(raw_path, raw_path, target_size=editorial_target_size, seed=nvidia_flux_count)
        except Exception as _harm_exc:
            _LOGGER.warning("[asset-guard][lab-harmonize] nvidia failed for %s: %s", sid, _harm_exc)
        blur_ref = ""
        try:
            create_25d_blurred_backdrop(raw_path, blur_path, blur_radius=14)
            blur_ref = _to_asset_rel_or_str(blur_path)
        except Exception:
            blur_ref = ""
        nvidia_flux_count += 1
        return _to_asset_rel_or_str(raw_path), blur_ref

    def _run_unsplash_fallback(
        sid: str,
        label: str,
        query_str: str,
        *,
        scene_ref: dict[str, Any] | None = None,
    ) -> tuple[str, str] | None:
        nonlocal unsplash_count
        if not eff_unsplash:
            return None
        u_cands = search_unsplash_dark_photos(
            query_str,
            access_key=eff_unsplash,
            orientation=resolved_orient,
            http_get_json=http_get_json,
        )
        for cand in u_cands:
            saved = _validate_and_save_stock_photo(
                sid, label, cand, "unsplash", scene_ref=scene_ref, allow_bright_grade=False
            )
            if saved is not None:
                unsplash_count += 1
                return saved
        # Second pass: accept bright candidate ONLY if no darker candidate passed, applying dark-luxury grade <= 105
        for cand in u_cands:
            saved = _validate_and_save_stock_photo(
                sid, label, cand, "unsplash", scene_ref=scene_ref, allow_bright_grade=True
            )
            if saved is not None:
                unsplash_count += 1
                return saved
        return None

    def _run_pixabay_photo_fallback(
        sid: str,
        label: str,
        query_str: str,
        *,
        orientation_override: str = "",
        scene_ref: dict[str, Any] | None = None,
    ) -> tuple[str, str] | None:
        nonlocal pixabay_photos
        if not eff_pixabay:
            return None
        p_cands = search_pixabay_photos(
            query_str,
            api_key=eff_pixabay,
            orientation=orientation_override or resolved_orient,
            topic_context=topic_context,
            http_get_json=http_get_json,
        )
        for cand in p_cands:
            saved = _validate_and_save_stock_photo(
                sid, label, cand, "pixabay_photo", scene_ref=scene_ref, allow_bright_grade=False
            )
            if saved is not None:
                pixabay_photos += 1
                return saved
        for cand in p_cands:
            saved = _validate_and_save_stock_photo(
                sid, label, cand, "pixabay_photo", scene_ref=scene_ref, allow_bright_grade=True
            )
            if saved is not None:
                pixabay_photos += 1
                return saved
        return None

    def _run_pixabay_broll(
        sid: str,
        label: str,
        broll_q: str,
        tags_5d: Mapping[str, Any] | None = None,
        *,
        min_relevance_score: float = BROLL_RERANK_MIN_SCORE,
        max_mean_luma: float | None = None,
        reject_short_cliches: bool = False,
        reject_extreme_landscape_crop: bool = False,
    ) -> tuple[str, str] | None:
        nonlocal pixabay_videos, rejected_count
        if not eff_pixabay:
            return None
        winner, diag = fetch_and_rerank_pixabay_broll(
            broll_q,
            tags_5d=tags_5d,
            api_key=eff_pixabay,
            max_candidates=BROLL_RERANK_MAX_CANDIDATES,
            min_relevance_score=min_relevance_score,
            max_mean_luma=max_mean_luma,
            reject_short_cliches=reject_short_cliches,
            reject_extreme_landscape_crop=reject_extreme_landscape_crop,
            topic_context=topic_context,
            registry=reg,
            http_get_json=http_get_json,
            http_get_bytes=bytes_getter,
        )
        if winner is None:
            rejected_count += len(diag.get("rejected") or [])
            return None
        vid_ref = winner.video_url
        vid_bytes = bytes_getter(winner.video_url, 20.0)
        if vid_bytes and len(vid_bytes) <= PIXABAY_MAX_VIDEO_BYTES:
            assets_dir.mkdir(parents=True, exist_ok=True)
            short_id = winner.asset_id.split(":", 1)[-1]
            mp4_path = assets_dir / f"{sid}_{label}_pixabay_{short_id}.mp4"
            mp4_path.write_bytes(vid_bytes)
            ok_vid, v_stats, v_reason = validate_video_file_quality(
                mp4_path,
                min_mean=MIN_VIDEO_MEAN_LUMINANCE,
                min_std=MIN_VIDEO_STD_DEV,
                max_chroma_ratio=MAX_CHROMA_KEY_RATIO,
            )
            if not ok_vid:
                mp4_path.unlink(missing_ok=True)
                rejected_count += 1
                rejection_reasons.append({"asset_id": winner.asset_id, "tier": "pixabay_video", "reason": v_reason})
                print(
                    f"[asset-guard][video-guard] REJECT {sid} {winner.asset_id}: {v_reason} stats={v_stats}",
                    flush=True,
                )
                return None
            vid_ref = _to_asset_rel_or_str(mp4_path)
        pixabay_videos += 1
        return vid_ref, winner.thumbnail_url

    def _run_stock_fallback_chain(
        sid: str,
        sc_obj: dict[str, Any],
        sc_idx_val: int,
        broll_q_val: str,
        prop_prompt_val: str,
        tags_5d_val: Mapping[str, Any] | None,
        *,
        skip_primary_pixabay_video: bool = False,
    ) -> str:
        """Stock fallback routing optimized for Phase 2 3D Parallax on Shorts:

        - On Shorts (`is_short_episode`, especially when Cloudflare 4006 quota is tripped):
          1) Unsplash dark editorial PHOTOS (downloaded locally to `assets/<slug>/*.jpg`)
          2) Pixabay dark editorial PHOTOS (downloaded locally to `assets/<slug>/*.jpg`)
          3) Strict Pixabay HD videos ONLY as last-resort fallback, capped at `MAX_SHORT_STOCK_VIDEO_FALLBACKS = 2`.
        - On 16:9 YouTube: Pixabay videos -> Unsplash photos -> Pixabay photos.
        """
        nonlocal tier1_count, tier2_count, stock_video_fallback_used
        prog_queries = build_progressive_stock_queries(
            scene=sc_obj,
            tags_5d=tags_5d_val,
            broll_query=broll_q_val,
            prop_prompt=prop_prompt_val,
            topic_context=topic_context,
            visual_bible=visual_bible,
            scene_index=sc_idx_val,
        )

        def _apply_local_photo(m_ref: str, b_ref: str, provider_lbl: str, tier_lbl: str) -> str:
            for stale_vk in ("video_url", "videoUrl", "brollUrl", "backgroundVideo"):
                sc_obj.pop(stale_vk, None)
            sc_obj["media_url"] = m_ref
            sc_obj["mediaPath"] = m_ref
            sc_obj["imageUrl"] = m_ref
            sc_obj["visual_mode"] = "editorial_scene_full"
            sc_obj["collage_visual_mode"] = "editorial_scene_full"
            if b_ref:
                sc_obj["bg_blur_url"] = b_ref
            sc_obj["stock_fallback_tier"] = f"{provider_lbl}:{tier_lbl}"
            return provider_lbl

        def _try_unsplash_photos() -> str:
            nonlocal tier2_count
            if not eff_unsplash:
                return ""
            for t_idx, (tier_label, q_str) in enumerate(prog_queries):
                un_res = _run_unsplash_fallback(
                    sid,
                    f"fb_unsplash_t{t_idx}",
                    q_str,
                    scene_ref=sc_obj,
                )
                if un_res is not None:
                    m_ref, b_ref = un_res
                    tier2_count += 1
                    return _apply_local_photo(m_ref, b_ref, "unsplash", tier_label)
            return ""

        def _try_pixabay_photos() -> str:
            nonlocal tier2_count
            if not eff_pixabay:
                return ""
            for t_idx, (tier_label, q_str) in enumerate(prog_queries):
                pxp_res = _run_pixabay_photo_fallback(
                    sid,
                    f"fb_pxphoto_t{t_idx}",
                    q_str,
                    orientation_override=("all" if t_idx >= 1 else resolved_orient),
                    scene_ref=sc_obj,
                )
                if pxp_res is not None:
                    m_ref, b_ref = pxp_res
                    tier2_count += 1
                    return _apply_local_photo(m_ref, b_ref, "pixabay_photo", tier_label)
            return ""

        def _try_pixabay_videos() -> str:
            nonlocal tier1_count, stock_video_fallback_used
            if not eff_pixabay:
                return ""
            if is_short_episode and stock_video_fallback_used >= MAX_SHORT_STOCK_VIDEO_FALLBACKS:
                return ""
            for t_idx, (tier_label, q_str) in enumerate(prog_queries):
                if skip_primary_pixabay_video and t_idx == 0:
                    continue
                eff_tags = tags_5d_val if tier_label == "5d_keywords" else None
                eff_min_score = (
                    max(SHORT_BROLL_MIN_5D_SCORE if tier_label == "5d_keywords" else 4.0, 4.0)
                    if is_short_episode
                    else (BROLL_RERANK_MIN_SCORE if tier_label == "5d_keywords" else 0.5)
                )
                pix_res = _run_pixabay_broll(
                    sid,
                    f"fb_pix_t{t_idx}",
                    q_str,
                    tags_5d=eff_tags,
                    min_relevance_score=eff_min_score,
                    max_mean_luma=(MAX_SHORT_BROLL_MEAN_LUMA if is_short_episode else None),
                    reject_short_cliches=is_short_episode,
                    reject_extreme_landscape_crop=is_short_episode,
                )
                if pix_res is not None:
                    v_ref, thumb_ref = pix_res
                    sc_obj["video_url"] = v_ref
                    sc_obj["brollUrl"] = v_ref
                    sc_obj["clip_max_sec"] = TIER1_MAX_CLIP_PLAY_SEC
                    sc_obj["trim_end_sec"] = TIER1_MAX_CLIP_PLAY_SEC
                    if thumb_ref:
                        sc_obj["media_url"] = thumb_ref
                        sc_obj["mediaPath"] = thumb_ref
                        sc_obj["imageUrl"] = thumb_ref
                    sc_obj["stock_fallback_tier"] = f"pixabay_video:{tier_label}"
                    tier1_count += 1
                    if is_short_episode:
                        stock_video_fallback_used += 1
                    return "pixabay_video"
            return ""

        def _try_nvidia_flux() -> str:
            nonlocal tier1_count
            if not eff_nvidia_key:
                return ""
            nv_res = _run_nvidia_nim_editorial(
                sid,
                "fb_nvidia",
                prop_prompt_val,
                str(sc_obj.get("display_text") or sc_obj.get("displayText") or sc_obj.get("narration") or ""),
                scene_ref=sc_obj,
            )
            if nv_res is not None:
                m_ref, b_ref = nv_res
                tier1_count += 1
                return _apply_local_photo(m_ref, b_ref, "nvidia_nim_flux", "nvidia_nim_fallback")
            return ""

        if is_short_episode:
            # NVIDIA NIM Flux (if configured) -> Photos FIRST so Phase 2 Depth-Anything-V2 + LaMa 3D runs!
            return _try_nvidia_flux() or _try_unsplash_photos() or _try_pixabay_photos() or _try_pixabay_videos()

        return _try_nvidia_flux() or _try_pixabay_videos() or _try_unsplash_photos() or _try_pixabay_photos()

    for sc_idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{sc_idx + 1:02d}")
        sc_start = scene_start_map.get(sid, running_sec)
        sc_dur = float(sc.get("estimatedDurationSec") or 4.0)
        sc_end = scene_end_map.get(sid, sc_start + sc_dur)
        sc_text = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "")
        if is_short_episode:
            # Clear any pre-existing asset duplicated from an earlier scene so a fresh unique asset is generated
            for fg in (
                ("video_url", "videoUrl", "brollUrl", "backgroundVideo"),
                ("cutout_url",),
                ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage"),
            ):
                for fk in fg:
                    fv = sc.get(fk)
                    fdk = _asset_dedup_key(fv)
                    if fdk and fdk in short_seen_stems:
                        sc[fk] = ""
        is_hook = sc_idx == 0
        sc_visual_mode = str(sc.get("visual_mode") or "").strip().lower()
        # On vertical Shorts / fast_test_45s, route ALL image beats straight to full-bleed `editorial_scene_full` (zero cutouts!)
        if is_short_episode and sc_visual_mode in ("cutout_prop", "integrated_cutout"):
            sc_visual_mode = "editorial_scene_full"
            sc["visual_mode"] = "editorial_scene_full"
            sc["collage_visual_mode"] = "editorial_scene_full"
            sc.pop("cutout_url", None)
        is_step2_scene = sc_visual_mode in STEP2_COLLAGE_MODES
        sc_allow_wiki = (
            allow_wikimedia_fallback is True
            or sc.get("allow_wikimedia") is True
            or sc.get("is_historical_archival") is True
            or sc_visual_mode == "archival_person"
            or (
                allow_wikimedia_fallback is None
                and not is_step2_scene
                and not has_step2_keys
            )
        )

        # --- Step 2 Dark Paper-Collage Literal Sourcing Path ---
        if is_step2_scene:
            tags_5d_sc = sc.get("tags_5d") if isinstance(sc.get("tags_5d"), Mapping) else None
            prop_prompt = resolve_scene_flux_prompt(sc, visual_bible=visual_bible, spoken_text=sc_text)
            if not prop_prompt and topic_anchors:
                prop_prompt = sanitize_flux_style_prompt(
                    topic_anchors[sc_idx % len(topic_anchors)],
                    sc_idx,
                    spoken_text=sc_text,
                )
            if is_hook and prop_prompt and is_scene0_statue_mismatch(prop_prompt, sc_text, topic_context):
                prop_prompt = ""
            pre_hook_prompt = prop_prompt
            switched_hook_to_editorial = False
            if is_hook and prop_prompt and sc_visual_mode in ("cutout_prop", "integrated_cutout"):
                hook_checked = enforce_hook_cutout_prompt(prop_prompt, sc_text)
                if hook_checked:
                    prop_prompt = hook_checked
                else:
                    # Keep concrete editorial Scene01 prompt rather than dropping to prompt_len=0!
                    ed_s0 = sanitize_flux_style_prompt(pre_hook_prompt, sc_idx, spoken_text=sc_text)
                    if ed_s0:
                        prop_prompt = ed_s0
                        switched_hook_to_editorial = True
                    else:
                        prop_prompt = ""
            elif prop_prompt and (
                is_banned_vague_dark_prompt(prop_prompt)
                or is_banned_cartoon_style_prompt(prop_prompt)
                or is_banned_antique_cliche_prompt(prop_prompt, sc_text)
            ):
                prop_prompt = sanitize_flux_style_prompt(prop_prompt, sc_idx, spoken_text=sc_text)

            # Fix 2: Unified Gemini synthesis for empty Arabic-only beats (ZERO canned props!)
            synthesized_for_beat = False
            if not prop_prompt and (eff_gemini_key or prompt_synthesizer is not None):
                prop_prompt, synthesized_for_beat = ensure_non_empty_scene_flux_prompt(
                    sc,
                    visual_bible=visual_bible,
                    topic_context=topic_context,
                    spoken_text=sc_text,
                    gemini_api_key=eff_gemini_key,
                    prompt_synthesizer=prompt_synthesizer,
                )
            if prop_prompt:
                sc["literal_prop_prompt"] = prop_prompt
                sc["flux_prompt"] = prop_prompt

            broll_q = str(
                sc.get("broll_query")
                or sc.get("search_query")
                or sc.get("english_prompt")
                or sc.get("visual_search_query_en")
                or sc.get("image_query")
                or ""
            ).strip()
            if is_banned_antique_cliche_prompt(broll_q, sc_text):
                broll_q = strip_or_replace_antique_cliche_prompt(broll_q, sc_text)
            if not broll_q and prop_prompt:
                broll_q = _derive_broll_query_from_prompt(prop_prompt, sc_text)
            if broll_q:
                sc["broll_query"] = broll_q

            source_provider = ""
            # Respect quota cap on youtube_master: route over-cap Flux scenes cleanly to short-cut Pixabay HD clips!
            effective_mode = sc_visual_mode
            if (synthesized_for_beat or switched_hook_to_editorial) and sc_visual_mode in ("cutout_prop", "integrated_cutout"):
                effective_mode = "editorial_scene_full"
                sc["visual_mode"] = "editorial_scene_full"
                sc["collage_visual_mode"] = "editorial_scene_full"
            if sc_visual_mode in ("cutout_prop", "integrated_cutout", "editorial_scene", "editorial_scene_full") and (cf_quota_exhausted or not _flux_budget_remaining()):
                sc["flux_budget_rerouted"] = True
                if is_short_episode:
                    # On Shorts, NEVER dump 15 Pixabay MP4s when CF 4006 trips: keep editorial_scene_full
                    # so _run_stock_fallback_chain downloads high-res Unsplash/Pixabay PHOTOS for Phase 2 3D!
                    effective_mode = "editorial_scene_full"
                elif eff_pixabay:
                    effective_mode = "broll_video"

            if effective_mode == "broll_video":
                short_flux_primary = is_short_episode and bool(eff_cf_acct and eff_cf_token) and (not cf_quota_exhausted)
                if short_flux_primary and short_broll_used >= MAX_SHORT_BROLL_BEATS:
                    pix_res = None
                elif short_flux_primary:
                    pix_res = _run_pixabay_broll(
                        sid,
                        "main",
                        broll_q,
                        tags_5d=tags_5d_sc,
                        min_relevance_score=SHORT_BROLL_MIN_5D_SCORE,
                        max_mean_luma=MAX_SHORT_BROLL_MEAN_LUMA,
                        reject_short_cliches=True,
                        reject_extreme_landscape_crop=True,
                    )
                    if pix_res is not None:
                        short_broll_used += 1
                else:
                    pix_res = _run_pixabay_broll(sid, "main", broll_q, tags_5d=tags_5d_sc)
                if pix_res is not None:
                    v_ref, thumb_ref = pix_res
                    sc["video_url"] = v_ref
                    sc["brollUrl"] = v_ref
                    sc["clip_max_sec"] = TIER1_MAX_CLIP_PLAY_SEC
                    sc["trim_end_sec"] = TIER1_MAX_CLIP_PLAY_SEC
                    if thumb_ref and not sc.get("media_url"):
                        sc["media_url"] = thumb_ref
                        sc.setdefault("mediaPath", thumb_ref)
                        sc.setdefault("imageUrl", thumb_ref)
                    source_provider = "pixabay_video"
                    tier1_count += 1
                else:
                    # Automatic fallback from empty Pixabay query -> Flux (unless tripped) -> broadened stock chain
                    cf_ed = _run_cf_editorial(sid, "fb_scene", prop_prompt, sc_text, scene_ref=sc)
                    if cf_ed is not None:
                        m_ref, b_ref = cf_ed
                        sc["media_url"] = m_ref
                        sc["mediaPath"] = m_ref
                        sc["imageUrl"] = m_ref
                        if b_ref:
                            sc["bg_blur_url"] = b_ref
                        source_provider = "cloudflare_flux_scene"
                        tier1_count += 1
                    else:
                        cf_cut = _run_cf_cutout(sid, "fb_cutout", prop_prompt, sc_text, scene_ref=sc)
                        if cf_cut is not None:
                            m_ref, c_ref = cf_cut
                            sc["media_url"] = m_ref
                            sc["mediaPath"] = m_ref
                            sc["imageUrl"] = m_ref
                            if c_ref.startswith("__BLUR__:"):
                                b_fb = c_ref.split("__BLUR__:", 1)[1]
                                if b_fb:
                                    sc["bg_blur_url"] = b_fb
                                source_provider = "cloudflare_flux_scene"
                            elif c_ref.startswith("__EDFULL__:"):
                                sc["visual_mode"] = "editorial_scene_full"
                                sc["collage_visual_mode"] = "editorial_scene_full"
                                source_provider = "cloudflare_flux_scene"
                            elif c_ref:
                                sc["cutout_url"] = c_ref
                                source_provider = "cloudflare_flux_cutout"
                            else:
                                source_provider = "cloudflare_flux_scene"
                            tier1_count += 1
                        else:
                            source_provider = _run_stock_fallback_chain(
                                sid,
                                sc,
                                sc_idx,
                                broll_q,
                                prop_prompt,
                                tags_5d_sc,
                                skip_primary_pixabay_video=True,
                            )
                if source_provider == "cloudflare_flux_scene":
                    sc["visual_mode"] = "editorial_scene_full"
                    sc["collage_visual_mode"] = "editorial_scene_full"
            elif effective_mode in ("cutout_prop", "integrated_cutout"):
                cf_cut = _run_cf_cutout(sid, "prop", prop_prompt, sc_text, scene_ref=sc)
                if cf_cut is not None:
                    m_ref, c_ref = cf_cut
                    sc["media_url"] = m_ref
                    sc["mediaPath"] = m_ref
                    sc["imageUrl"] = m_ref
                    if c_ref.startswith("__BLUR__:"):
                        b_fb = c_ref.split("__BLUR__:", 1)[1]
                        if b_fb:
                            sc["bg_blur_url"] = b_fb
                        sc["cutout_url"] = ""
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                        source_provider = "cloudflare_flux_scene"
                    elif c_ref.startswith("__EDFULL__:"):
                        sc["cutout_url"] = ""
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                        source_provider = "cloudflare_flux_scene"
                    elif c_ref:
                        sc["cutout_url"] = c_ref
                        source_provider = "cloudflare_flux_cutout"
                    else:
                        sc["cutout_url"] = ""
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                        source_provider = "cloudflare_flux_scene"
                    tier1_count += 1
                else:
                    # Cutout failed -> auto-switch immediately to `editorial_scene_full` via Flux (unless tripped)
                    cf_ed = _run_cf_editorial(sid, "fb_scene", prop_prompt, sc_text, scene_ref=sc)
                    if cf_ed is not None:
                        m_ref, b_ref = cf_ed
                        sc["media_url"] = m_ref
                        sc["mediaPath"] = m_ref
                        sc["imageUrl"] = m_ref
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                        if b_ref:
                            sc["bg_blur_url"] = b_ref
                        source_provider = "cloudflare_flux_scene"
                        tier1_count += 1
                    else:
                        source_provider = _run_stock_fallback_chain(
                            sid,
                            sc,
                            sc_idx,
                            broll_q,
                            prop_prompt,
                            tags_5d_sc,
                        )
            else:  # editorial_scene / editorial_scene_full / archival_doc (keeps archival_doc visual_mode intact)
                cf_ed = _run_cf_editorial(
                    sid,
                    "doc_bg" if sc_visual_mode == "archival_doc" else "scene",
                    prop_prompt,
                    sc_text,
                    scene_ref=sc,
                )
                if cf_ed is not None:
                    m_ref, b_ref = cf_ed
                    sc["media_url"] = m_ref
                    sc["mediaPath"] = m_ref
                    sc["imageUrl"] = m_ref
                    if b_ref:
                        sc["bg_blur_url"] = b_ref
                    source_provider = "cloudflare_flux_scene"
                    tier1_count += 1
                else:
                    # Full guaranteed fallback chain: Flux editorial -> Pixabay videos -> Unsplash photos -> Pixabay photos
                    source_provider = _run_stock_fallback_chain(
                        sid,
                        sc,
                        sc_idx,
                        broll_q,
                        prop_prompt,
                        tags_5d_sc,
                    )

            # ZERO canned recovery prop arrays: never smuggle unrelated visuals into a Short!
            if not source_provider:
                abstract_stage_fallback_count += 1
            if source_provider:
                sc["source_provider"] = source_provider

            # Populate saliency focal_x/focal_y & dHash on sourced local image when available
            local_img_ref = str(sc.get("cutout_url") or sc.get("media_url") or sc.get("mediaPath") or "").strip()
            if local_img_ref and not local_img_ref.startswith(("http://", "https://")) and HAS_PIL and Image is not None:
                cand_p = (Path("public") / local_img_ref) if output_dir is None else (assets_dir / Path(local_img_ref).name)
                if cand_p.is_file():
                    try:
                        fx, fy = compute_sobel_saliency_focal_point(cand_p)
                        sc["focal_x"] = fx
                        sc["focal_y"] = fy
                        sc["focalPoint"] = {"x": round(fx * 100.0, 2), "y": round(fy * 100.0, 2)}
                        if not sc.get("dhash_hex"):
                            sc["dhash_hex"] = format_dhash_hex(compute_dhash(cand_p))
                    except Exception:
                        pass

            # Handle cutout -> editorial_scene_full marker cleanly
            if str(sc.get("bg_blur_url") or "").startswith("__EDFULL__:"):
                sc["bg_blur_url"] = ""
                sc["visual_mode"] = "editorial_scene_full"
                sc["collage_visual_mode"] = "editorial_scene_full"

            # Mirror sourced asset onto any nested motion_beats for backward compatibility
            for beat in sc.get("motion_beats") or []:
                if isinstance(beat, dict):
                    pl = beat.setdefault("visual_payload", {})
                    if isinstance(pl, dict):
                        if sc.get("video_url"):
                            pl.setdefault("video_url", sc["video_url"])
                            pl.setdefault("videoUrl", sc["video_url"])
                        if sc.get("media_url"):
                            pl.setdefault("media_url", sc["media_url"])
                            pl.setdefault("mediaUrl", sc["media_url"])
                        if sc.get("cutout_url"):
                            pl.setdefault("cutout_url", sc["cutout_url"])
                        if sc.get("bg_blur_url"):
                            pl.setdefault("bg_blur_url", sc["bg_blur_url"])
                        if source_provider:
                            pl.setdefault("source_provider", source_provider)

            if is_short_episode:
                # Strict episode-wide zero-duplicate enforcement across path stems, URLs & dHash (hamming <= 10)
                cur_img_ref = str(sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or "").strip()
                cur_dh_hex = str(sc.get("dhash_hex") or "").strip().lower().replace("0x", "")
                if cur_dh_hex and re.fullmatch(r"[0-9a-f]{16}", cur_dh_hex):
                    cur_dh_int = int(cur_dh_hex, 16)
                    if is_dhash_duplicate(cur_dh_int, short_seen_dhashes, max_distance=DEFAULT_DHASH_MAX_HAMMING):
                        for dk_clear in ("media_url", "mediaPath", "imageUrl", "cutout_url", "dhash_hex"):
                            sc.pop(dk_clear, None)
                    else:
                        short_seen_dhashes.append(cur_dh_int)
                if cur_img_ref and cur_img_ref in short_seen_urls:
                    for dk_clear in ("media_url", "mediaPath", "imageUrl", "cutout_url"):
                        sc.pop(dk_clear, None)
                for fk in ("video_url", "videoUrl", "brollUrl", "cutout_url", "media_url", "mediaPath", "imageUrl", "mediaUrl"):
                    raw_fv = str(sc.get(fk) or "").strip()
                    if raw_fv:
                        short_seen_urls.add(raw_fv)
                    fdk = _asset_dedup_key(raw_fv)
                    if fdk:
                        short_seen_stems.add(fdk)

            storyboard_entries.append(
                {
                    "scene_index": sc_idx,
                    "start_sec": round(sc_start, 3),
                    "end_sec": round(sc_end, 3),
                    "spoken_text": sc_text,
                    "visual_mode": sc.get("visual_mode") or sc_visual_mode,
                    "source_provider": sc.get("source_provider") or "",
                    "literal_prop_prompt": sc.get("literal_prop_prompt") or prop_prompt,
                    "flux_prompt": sc.get("flux_prompt") or prop_prompt,
                    "broll_query": sc.get("broll_query") or broll_q,
                    "media_url": sc.get("media_url") or sc.get("mediaPath") or "",
                    "cutout_url": sc.get("cutout_url") or "",
                    "bg_blur_url": sc.get("bg_blur_url") or "",
                    "video_url": sc.get("video_url") or "",
                    "collage_accent": sc.get("collage_accent") or "gold",
                    "stamp_text": sc.get("stamp_text"),
                    "highlight_words": list(sc.get("highlight_words") or sc.get("highlightWords") or []),
                    "station_label": sc.get("station_label") or "",
                }
            )
            running_sec += sc_dur
            continue

        # --- Legacy / Historical Archival Sourcing Path (preserved when explicitly allowed) ---
        beats = sc.get("motion_beats") if isinstance(sc.get("motion_beats"), list) else []
        targets: list[tuple[dict[str, Any] | None, str, float]] = []
        if beats:
            for b_idx, beat in enumerate(beats):
                if not isinstance(beat, dict):
                    continue
                b_query = str(
                    beat.get("visual_search_query")
                    or sc.get("visual_search_query_en")
                    or sc.get("image_query")
                    or ""
                ).strip()
                b_t = float(
                    beat.get("trigger_sec")
                    if isinstance(beat.get("trigger_sec"), (int, float))
                    else sc_start + float(beat.get("offset_sec") or b_idx * 2.5)
                )
                targets.append((beat, b_query, b_t))
        else:
            q = str(sc.get("visual_search_query_en") or sc.get("image_query") or "").strip()
            targets.append((None, q, sc_start))

        sc_provider = str(sc.get("source_provider") or "")
        for beat, raw_query, trig_sec in targets:
            query = synthesize_english_visual_query(
                raw_query,
                scene=sc,
                pillar_tag=pillar_tag,
                scene_index=sc_idx,
                topic_context=topic_context,
            )
            if beat is not None and not str(beat.get("visual_search_query") or "").strip():
                beat["visual_search_query"] = query
            if not str(sc.get("visual_search_query_en") or "").strip():
                sc["visual_search_query_en"] = query
            target_broll = is_broll_target_beat(
                sc,
                beat,
                scene_start_sec=sc_start,
                beat_trigger_sec=trig_sec,
                music_drop_sec=music_drop_sec if music_drop_sec > 0 else None,
            )
            chosen_video: BrollVideoCandidate | None = None
            chosen_image: ImageCandidate | None = None

            # Tier 1: Real moving B-roll clip (first 15-20s after drop + peak tension beats)
            if target_broll:
                broll_cands = fetch_tier1_broll_candidates(
                    query,
                    pexels_api_key=pexels_api_key,
                    pixabay_api_key=pixabay_api_key,
                    orientation=resolved_orient,
                    limit=6,
                    http_get_json=http_get_json,
                )
                for cand in broll_cands:
                    if reg.has_asset(cand.asset_id, url=cand.video_url):
                        continue
                    thumb_bytes = bytes_getter(cand.thumbnail_url, 10.0) if cand.thumbnail_url else b""
                    decision = gemini_vision_quality_gate(
                        thumb_bytes or b"",
                        query=query,
                        scene_text=sc_text,
                        title=cand.title,
                        description=cand.description,
                        url=cand.video_url,
                        width=cand.width,
                        height=cand.height,
                        is_hook_scene=is_hook,
                        gemini_api_key=gemini_api_key,
                        min_width=0,
                        topic_context=topic_context,
                        vision_caller=vision_caller,
                    )
                    if not decision.accepted:
                        rejected_count += 1
                        rejection_reasons.append(
                            {"asset_id": cand.asset_id, "tier": "tier1_broll", "reason": decision.reason}
                        )
                        continue
                    if reg.register(cand.asset_id, url=cand.video_url):
                        chosen_video = cand
                        tier1_count += 1
                        if cand.provider == "pixabay":
                            pixabay_videos += 1
                            sc_provider = sc_provider or "pixabay_video"
                        break

            # Tier 2: Authentic topic-anchored archival photos & dark classical paintings (ONLY when Wikimedia is permitted)
            if chosen_video is None and sc_allow_wiki:
                arch_queries: list[tuple[str, bool]] = [(query, True)]
                if topic_anchors:
                    fb_start = sc_idx % len(topic_anchors)
                    for fb_off in range(min(3, len(topic_anchors))):
                        fb_q = topic_anchors[(fb_start + fb_off) % len(topic_anchors)]
                        if fb_q.lower() != query.lower():
                            arch_queries.append((fb_q, True))

                for q_idx, (arch_q, use_bitmap_filter) in enumerate(arch_queries):
                    arch_cands = fetch_tier2_wikimedia_archival(
                        arch_q,
                        min_width=TIER2_MIN_ARCHIVAL_WIDTH_PX,
                        limit=10,
                        strict_bitmap_filter=use_bitmap_filter,
                        topic_context=topic_context,
                        http_get_json=http_get_json,
                    )
                    for cand in arch_cands:
                        if reg.has_asset(cand.asset_id, url=cand.image_url):
                            continue
                        img_bytes = bytes_getter(cand.image_url, 12.0) or b""
                        content_hash = hashlib.sha256(img_bytes).hexdigest() if img_bytes else ""
                        if content_hash and reg.has_asset("", content_hash=content_hash):
                            continue
                        decision = gemini_vision_quality_gate(
                            img_bytes,
                            query=arch_q,
                            scene_text=sc_text,
                            title=cand.title,
                            description=cand.description,
                            url=cand.image_url,
                            width=cand.width,
                            height=cand.height,
                            is_hook_scene=is_hook,
                            gemini_api_key=gemini_api_key,
                            min_width=TIER2_MIN_ARCHIVAL_WIDTH_PX,
                            min_relevance_score=VISION_MIN_RELEVANCE_SCORE,
                            topic_context=topic_context,
                            vision_caller=vision_caller,
                        )
                        if not decision.accepted:
                            rejected_count += 1
                            rejection_reasons.append(
                                {"asset_id": cand.asset_id, "tier": "tier2_archival", "reason": decision.reason}
                            )
                            continue
                        if reg.register(cand.asset_id, url=cand.image_url, content_hash=content_hash):
                            chosen_image = cand
                            tier2_count += 1
                            sc_provider = sc_provider or "wikimedia"
                            if q_idx > 0:
                                tier2_fallback_hits += 1
                            break
                    if chosen_image is not None:
                        break
                    if q_idx == 0 and http_get_json is not None and arch_cands and all(
                        reg.has_asset(c.asset_id, url=c.image_url) for c in arch_cands
                    ):
                        break
                    if q_idx == 0 and not arch_cands:
                        tier_errors.append(f"{sid}: primary Tier 2 query returned 0 hits ({query!r})")

            # Tier 2 Unsplash fallback when Wikimedia is banned/empty
            if chosen_video is None and chosen_image is None and eff_unsplash:
                un_res = _run_unsplash_fallback(sid, (beat.get("beat_id") if beat else "main"), query)
                if un_res is not None:
                    m_ref, b_ref = un_res
                    sc["media_url"] = sc.get("media_url") or m_ref
                    sc["mediaPath"] = sc.get("mediaPath") or m_ref
                    sc["imageUrl"] = sc.get("imageUrl") or m_ref
                    if b_ref:
                        sc["bg_blur_url"] = sc.get("bg_blur_url") or b_ref
                    sc_provider = sc_provider or "unsplash"
                    tier2_count += 1

            # Tier 3: Style-locked Athar dark chiaroscuro fallback (optional Gemini key / generator)
            if chosen_video is None and chosen_image is None and not sc.get("media_url"):
                out_file = tier3_dir / f"{sid}-{(beat.get('beat_id') if beat else 'main')}.png"
                gen_cand = try_generate_style_locked_image(
                    query,
                    out_file,
                    gemini_api_key=gemini_api_key,
                    image_generator=style_image_generator,
                )
                if gen_cand is not None and reg.register(gen_cand.asset_id, url=gen_cand.image_url):
                    chosen_image = gen_cand
                    tier3_count += 1
                else:
                    abstract_stage_fallback_count += 1

            if beat is not None:
                payload = beat.setdefault("visual_payload", {})
                if not isinstance(payload, dict):
                    payload = {}
                    beat["visual_payload"] = payload
                if chosen_video is not None:
                    payload["video_url"] = chosen_video.video_url
                    payload["videoUrl"] = chosen_video.video_url
                    payload["asset_id"] = chosen_video.asset_id
                    payload["asset_tier"] = "tier1_broll"
                    if chosen_video.thumbnail_url and not payload.get("media_url"):
                        payload["media_url"] = chosen_video.thumbnail_url
                    if not sc.get("video_url"):
                        sc["video_url"] = chosen_video.video_url
                        sc["brollUrl"] = chosen_video.video_url
                elif chosen_image is not None:
                    payload["media_url"] = chosen_image.image_url
                    payload["mediaUrl"] = chosen_image.image_url
                    payload["asset_id"] = chosen_image.asset_id
                    payload["asset_tier"] = (
                        "tier3_style_locked" if chosen_image.provider == "gemini_style_locked" else "tier2_archival"
                    )
                    if not sc.get("mediaPath"):
                        sc["mediaPath"] = chosen_image.image_url
                        sc["imageUrl"] = chosen_image.image_url
            else:
                if chosen_video is not None:
                    sc["video_url"] = chosen_video.video_url
                    sc["brollUrl"] = chosen_video.video_url
                    sc["asset_id"] = chosen_video.asset_id
                elif chosen_image is not None:
                    sc["mediaPath"] = chosen_image.image_url
                    sc["imageUrl"] = chosen_image.image_url
                    sc["asset_id"] = chosen_image.asset_id

        if sc_provider and not sc.get("source_provider"):
            sc["source_provider"] = sc_provider

        storyboard_entries.append(
            {
                "scene_index": sc_idx,
                "start_sec": round(sc_start, 3),
                "end_sec": round(sc_end, 3),
                "spoken_text": sc_text,
                "visual_mode": sc.get("visual_mode") or "",
                "source_provider": sc.get("source_provider") or "",
                "literal_prop_prompt": sc.get("literal_prop_prompt") or "",
                "broll_query": sc.get("broll_query") or sc.get("visual_search_query_en") or "",
                "media_url": sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or "",
                "cutout_url": sc.get("cutout_url") or "",
                "bg_blur_url": sc.get("bg_blur_url") or "",
                "video_url": sc.get("video_url") or "",
                "collage_accent": sc.get("collage_accent") or "gold",
                "stamp_text": sc.get("stamp_text"),
                "highlight_words": list(sc.get("highlight_words") or sc.get("highlightWords") or []),
                "station_label": sc.get("station_label") or "",
            }
        )
        running_sec += sc_dur

    # Hard final deduplication pass:
    # - Shorts & fast_test_45s: episode-wide zero duplication across ALL scenes
    # - Long-form YouTube: no consecutive asset reuse
    if is_short_episode:
        dedup_cleared = enforce_episode_wide_asset_uniqueness(scenes)
        if dedup_cleared > 0:
            print(
                f"[asset-guard] Cleared {dedup_cleared} episode-wide duplicate Short asset reference(s).",
                flush=True,
            )
    else:
        dedup_cleared = enforce_no_consecutive_asset_reuse(scenes)
        if dedup_cleared > 0:
            print(
                f"[asset-guard] Cleared {dedup_cleared} consecutive duplicate asset reference(s).",
                flush=True,
            )

    empty_scenes = sum(
        1
        for entry in storyboard_entries
        if not (entry.get("media_url") or entry.get("cutout_url") or entry.get("video_url"))
    )

    sb_path_str = ""
    if storyboard_out_path is not None:
        sb_dest = Path(storyboard_out_path)
        sb_dest.parent.mkdir(parents=True, exist_ok=True)
        sb_dest.write_text(
            json.dumps(storyboard_entries, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        sb_path_str = str(sb_dest)

    audit = {
        "used_asset_ids": reg.snapshot_ids(),
        "unique_count": len(reg.used_asset_ids),
        "tier1_broll_count": tier1_count,
        "tier2_archival_count": tier2_count,
        "tier2_fallback_hits": tier2_fallback_hits,
        "tier3_generated_count": tier3_count,
        "flux_cutouts": flux_cutouts,
        "flux_scenes": flux_scenes,
        "flux_api_calls": flux_api_calls,
        "nvidia_flux_count": nvidia_flux_count,
        "flux_budget_cap": flux_budget_cap,
        "cf_quota_exhausted": bool(cf_quota_exhausted),
        "pixabay_videos": pixabay_videos,
        "pixabay_photos": pixabay_photos,
        "unsplash": unsplash_count,
        "empty_scenes": empty_scenes,
        "storyboard_path": sb_path_str,
        "abstract_stage_fallback_count": abstract_stage_fallback_count,
        "rejected_count": rejected_count,
        "rejection_reasons": rejection_reasons[:50],
        "tier_diagnostics": tier_errors[:20],
        "pexels_key_configured": bool((pexels_api_key or os.environ.get("PEXELS_API_KEY", "")).strip()),
        "pixabay_key_configured": bool(eff_pixabay),
        "cloudflare_configured": bool(eff_cf_acct and eff_cf_token),
        "unsplash_key_configured": bool(eff_unsplash),
    }

    print(
        "\n[asset-guard] Summary Table\n"
        "+--------------------+-------+\n"
        "| Provider           | Count |\n"
        "+--------------------+-------+\n"
        f"| flux_cutouts       | {flux_cutouts:<5} |\n"
        f"| flux_scenes        | {flux_scenes:<5} |\n"
        f"| pixabay_videos     | {pixabay_videos:<5} |\n"
        f"| pixabay_photos     | {pixabay_photos:<5} |\n"
        f"| unsplash           | {unsplash_count:<5} |\n"
        f"| empty_scenes       | {empty_scenes:<5} |\n"
        "+--------------------+-------+",
        flush=True,
    )
    if sb_path_str:
        print(f"[asset-guard] Storyboard written -> {sb_path_str}", flush=True)
    if audit["unique_count"] == 0:
        print(
            "[asset-guard] WARNING: unique=0 across all tiers! "
            f"cf={audit['cloudflare_configured']} pixabay={audit['pixabay_key_configured']} "
            f"unsplash={audit['unsplash_key_configured']} pexels={audit['pexels_key_configured']} "
            f"rejected={rejected_count} diagnostics={tier_errors[:5]}",
            flush=True,
        )
    script["episode_asset_audit"] = audit
    return audit


__all__ = [
    # Re-exported deterministic guards from engine.guards.asset_guard
    "AssetGuardResult",
    "BANNED_OFF_TOPIC_LIFESTYLE_RE",
    "BANNED_PLACEHOLDER_PATTERNS",
    "DEFAULT_FRAME_ZERO_MIN_CONTRAST",
    "DEFAULT_FRAME_ZERO_MIN_LUMINANCE",
    "DEFAULT_MIN_IMAGE_HEIGHT_PX",
    "DEFAULT_MIN_IMAGE_WIDTH_PX",
    "_is_oversized_closeup_face_or_mouth",
    "_is_text_heavy_motivational_stock",
    "build_programmatic_visual_beat_fallback",
    "contains_banned_placeholder",
    "inspect_image_asset",
    "validate_remote_image_url",
    "validate_scene_asset",
    # Prompt 3 3-tier sourcing & Gemini Vision gate
    "ATHAR_CHIAROSCURO_STYLE_PROMPT",
    "TIER1_MAX_VIDEO_DURATION_SEC",
    "TIER1_MAX_CLIP_PLAY_SEC",
    "TIER1_MIN_VIDEO_DURATION_SEC",
    "TIER1_MIN_VIDEO_HEIGHT_PX",
    "TIER1_POST_DROP_BROLL_WINDOW_SEC",
    "MAX_SHORT_STOCK_VIDEO_FALLBACKS",
    "MIN_VIDEO_MEAN_LUMINANCE",
    "MIN_VIDEO_STD_DEV",
    "VIDEO_SAMPLE_FRACTIONS",
    "inspect_video_sampled_frames",
    "validate_video_file_quality",
    "MAX_YOUTUBE_FLUX_IMAGES",
    "SHORTS_MAX_FLUX_BEATS",
    "TIER2_MIN_ARCHIVAL_HEIGHT_PX",
    "TIER2_MIN_ARCHIVAL_WIDTH_PX",
    "USER_AGENT",
    "VISION_MIN_RELEVANCE_SCORE",
    "BANNED_ANTIQUE_CLICHE_RULES",
    "BANNED_CARTOON_STYLE_RE",
    "BANNED_VAGUE_DARK_PROMPT_RE",
    "BrollVideoCandidate",
    "BROLL_RERANK_MAX_CANDIDATES",
    "BROLL_RERANK_MIN_SCORE",
    "CLOUDFLARE_FLUX_FALLBACK_MODEL",
    "CLOUDFLARE_FLUX_FALLBACK_NEURONS",
    "CLOUDFLARE_FLUX_MODEL",
    "CLOUDFLARE_FLUX_PRIMARY_MODEL",
    "CLOUDFLARE_FLUX_PRIMARY_NEURONS",
    "CF_QUOTA_EXHAUSTED_WARNING",
    "cf_quota_exhausted",
    "EpisodeAssetRegistry",
    "FLUX_CUTOUT_PROMPT_TEMPLATE",
    "FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE",
    "FLUX_DEPTH_SEPARATION_CUE",
    "FLUX_ANTI_TEXT_SUFFIX",
    "sanitize_flux_anti_text_props",
    "DEFAULT_NVIDIA_FLUX_URL",
    "STOCK_BRIGHT_REJECT_MEAN",
    "STOCK_GRADED_MAX_MEAN",
    "apply_dark_luxury_grade_bytes",
    "enrich_flux_prompt_for_depth",
    "generate_nvidia_nim_flux_image",
    "upscale_image_bytes_lanczos",
    "ImageCandidate",
    "PIXABAY_MAX_VIDEO_BYTES",
    "PIXABAY_MIN_HD_WIDTH_PX",
    "STEP2_COLLAGE_MODES",
    "SYNTH_PROMPT_MODELS",
    "SYNTH_PROMPT_TIMEOUT_SEC",
    "VisionGateDecision",
    "build_athar_chiaroscuro_prompt",
    "build_progressive_stock_queries",
    "check_metadata_rejection",
    "compute_chroma_key_ratios",
    "compute_image_luminance_stats",
    "create_25d_blurred_backdrop",
    "derive_topic_anchor_queries",
    "enforce_episode_wide_asset_uniqueness",
    "enforce_hook_cutout_prompt",
    "enforce_no_consecutive_asset_reuse",
    "extract_paper_cutout",
    "fetch_and_rerank_pixabay_broll",
    "generate_cloudflare_flux_with_ladder",
    "is_banned_antique_cliche_prompt",
    "is_banned_cartoon_style_prompt",
    "is_banned_vague_dark_prompt",
    "is_cf_quota_exhausted",
    "reset_cf_quota_circuit_breaker",
    "resolve_scene_flux_prompt",
    "sanitize_flux_style_prompt",
    "score_broll_candidate_against_5d",
    "strip_negative_phrases_for_flux",
    "strip_or_replace_antique_cliche_prompt",
    "synthesize_flux_prompt_from_arabic_beat",
    "fetch_tier1_broll_candidates",
    "fetch_tier2_wikimedia_archival",
    "gemini_vision_quality_gate",
    "generate_cloudflare_flux_image",
    "is_broll_target_beat",
    "is_pixabay_hit_relevant",
    "search_pexels_videos",
    "search_pixabay_broll_hd",
    "search_pixabay_photos",
    "search_pixabay_videos",
    "search_unsplash_dark_photos",
    "search_wikimedia_videos",
    "source_episode_visual_assets",
    "synthesize_english_visual_query",
    "try_generate_style_locked_image",
    "validate_visual_bytes_or_path",
    "MAX_CHROMA_KEY_RATIO",
    "MAX_CUTOUT_VISIBLE_ALPHA_RATIO",
    "MAX_VISIBLE_MEAN_LUMINANCE",
    "MIN_FLUX_IMAGE_DIM_PX",
    "MIN_VISIBLE_ALPHA_RATIO",
    "MIN_VISIBLE_MEAN_LUMINANCE",
    "MIN_VISIBLE_STD_DEV",
]
