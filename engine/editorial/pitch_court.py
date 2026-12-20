"""5-to-1 Pitch Court, Ruthless Critic Scoring & Supabase Approval Gate.

Generates 5 story-first documentary angles from live `FactSeed`s, scores all 5
through a ruthless Arabic TikTok viewer critic across 3 `/10` criteria, keeps ONLY
Winner #1 while persisting all 4 rejected alternatives, enforces `athar_youtube_ar`
<= 3-word `thumbnail_concept`, feeds past approved/rejected `rejection_note` taste
history back into the court, and enforces `APPROVAL_MODE=manual | auto`.
"""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Callable, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from engine.core.blueprints import BlueprintId, ProductionBlueprint, get_blueprint
from engine.core.gemini_models import call_gemini_generate_content
from engine.editorial.anti_cliche_memory import (
    AntiClicheMemory,
    SupabaseEditorialClient,
    is_blacklisted,
)
from engine.editorial.content_constitution import (
    PillarTag,
    build_constitution_prompt_block,
    validate_editorial_angle,
    validate_pillar_tag,
)
from engine.editorial.fact_hunter import FactSeed

_LOGGER = logging.getLogger(__name__)

ApprovalMode = Literal["manual", "auto"]
PitchStatus = Literal["pending_approval", "approved", "rejected"]

LLMJsonCaller = Callable[[str, str], dict[str, Any]]


def validate_thumbnail_concept(concept: str | None, *, required: bool = False) -> str | None:
    """
    Validate YouTube thumbnail overlay concept text: strictly 1..3 words max when provided
    (and mandatory when `required=True`, e.g., for `athar_youtube_ar`).
    """
    cleaned = re.sub(r"\s+", " ", str(concept or "")).strip()
    if not cleaned:
        if required:
            raise ValueError(
                "athar_youtube_ar requires a non-empty `thumbnail_concept` (1-3 words max)."
            )
        return None
    words = cleaned.split()
    if len(words) > 3:
        raise ValueError(
            f"thumbnail_concept exceeds strict 3-word maximum (got {len(words)} words: {cleaned!r})."
        )
    return cleaned


_TH_AR_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED]")
_TH_NUMERIC_BADGE_RE = re.compile(r"([£$€]?\s*\d+(?:[.,]\d+)?\s*(?:%|مليون|مليار|ألف|سنة|عام|سنوات|جنيه|دولار|[BMK])?)", re.IGNORECASE)


def build_curiosity_gap_thumbnail_hook(
    title: str,
    *,
    subtitle: str = "",
    narration_hook: str = "",
    raw_hook: str = "",
    book_title_ar: str = "",
) -> str:
    """
    Produce a punchy 2..4 word Arabic curiosity-gap `thumbnail_hook` that creates an open loop
    complementary to (NEVER verbatim identical to) the video title.
    """
    clean_title = _TH_AR_DIACRITICS_RE.sub("", str(title or "")).strip()
    clean_title_norm = re.sub(r"[^\w\u0600-\u06FF]+", " ", clean_title).strip()

    def _tokenize(text: str) -> list[str]:
        cleaned = _TH_AR_DIACRITICS_RE.sub("", str(text or ""))
        cleaned = re.sub(r"[«»\"'`()،؛]", " ", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        return [w for w in cleaned.split() if w]

    # Prefer explicit raw_hook or subtitle contrast if 2..4 words and distinct from full title
    candidates = [
        _tokenize(raw_hook),
        _tokenize(subtitle),
        _tokenize(narration_hook),
    ]
    for words in candidates:
        if 2 <= len(words) <= 4:
            cand = " ".join(words)
            cand_norm = re.sub(r"[^\w\u0600-\u06FF]+", " ", cand).strip()
            if cand_norm and cand_norm != clean_title_norm:
                return cand
        elif len(words) > 4:
            # Prefer phrase with dramatic number/question or concise first 3-4 words
            trimmed = " ".join(words[:4]).rstrip("،:")
            cand_norm = re.sub(r"[^\w\u0600-\u06FF]+", " ", trimmed).strip()
            if len(words[:4]) >= 2 and cand_norm != clean_title_norm:
                return trimmed

    # Synthesize from striking numeric/stakes token or contrasting curiosity frame
    combined = f"{subtitle} {narration_hook} {title}".strip()
    num_m = _TH_NUMERIC_BADGE_RE.search(combined)
    if num_m:
        token = re.sub(r"\s+", " ", num_m.group(1)).strip()
        cand = f"فخ الـ {token}"
        words = cand.split()
        if 2 <= len(words) <= 4 and cand != clean_title:
            return cand

    title_words = _tokenize(clean_title)
    if len(title_words) >= 5:
        pivot = " ".join(title_words[-3:])
        if pivot != clean_title:
            return f"سر {pivot}" if len(pivot.split()) <= 3 else pivot
    if len(title_words) >= 2:
        # Contrasting angle different from verbatim title
        core = title_words[0] if len(title_words[0]) >= 3 else "الحقيقة"
        return f"لماذا سقط {core}؟"[:48]
    _ = book_title_ar
    return "السر الذي أخفوه!"


def build_thumbnail_concept_blueprint(
    hook_text: str,
    *,
    title: str = "",
    topic: str = "",
    accent_word: str = "",
    numeric_badge: str = "",
    contrast_cue: str = "paradox",
    dominant_focal_visual: str = "",
) -> dict[str, Any]:
    """
    Build structured psychological thumbnail composition metadata obeying Rule of Thirds
    (max 3 elements, bottom-right YouTube timestamp safe zone clear, zero duplicate watermark).
    """
    hook = build_curiosity_gap_thumbnail_hook(title or hook_text, raw_hook=hook_text)
    words = hook.split()
    chosen_accent = (accent_word or "").strip()
    if not chosen_accent or chosen_accent not in words:
        chosen_accent = words[-1] if words else ""
    inferred_badge = (numeric_badge or "").strip()
    if not inferred_badge:
        m = _TH_NUMERIC_BADGE_RE.search(f"{hook} {topic} {title}")
        if m:
            inferred_badge = re.sub(r"\s+", " ", m.group(1)).strip()
    cue = str(contrast_cue or "paradox").strip().lower()
    if cue not in ("shock", "paradox", "collapse", "secret_file"):
        cue = "collapse" if re.search(r"سقوط|انهيار|خسارة|إفلاس|collapse|crash", f"{title} {topic}", re.I) else "paradox"
    focal = (dominant_focal_visual or "").strip() or (
        "Archival high-contrast focal silhouette with signal-red trajectory fracture"
        if cue == "collapse"
        else "Moody editorial silhouette on deep charcoal dossier backdrop with archival gold rim light"
    )
    trigger = (
        "arrow_red"
        if cue in ("collapse", "shock")
        else ("value_contrast" if inferred_badge else "marker_circle")
    )
    return {
        "thumbnail_hook": hook,
        "highlight_word": chosen_accent,
        "numeric_badge": inferred_badge or None,
        "dominant_focal_visual": focal,
        "emotional_contrast_cue": cue,
        "directional_trigger": trigger,
        "safe_zone_reserved": "bottom_right",
    }


class PitchScoreBreakdown(BaseModel):
    """Three-criterion /10 scoring from the ruthless Arabic TikTok viewer critic."""

    model_config = ConfigDict(extra="ignore")

    story_realism: float = Field(..., ge=0.0, le=10.0)
    counterintuitive_shock: float = Field(..., ge=0.0, le=10.0)
    hook_3s_strength: float = Field(..., ge=0.0, le=10.0)

    @property
    def average_score(self) -> float:
        return round(
            (self.story_realism + self.counterintuitive_shock + self.hook_3s_strength) / 3.0,
            2,
        )


class PitchCandidate(BaseModel):
    """Single story-first angle candidate evaluated by the Pitch Court."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    angle_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=4)
    thumbnail_concept: str | None = None
    story_source: str = Field(..., min_length=6)
    angle: str = Field(..., min_length=15)
    hook_3s: str = Field(..., min_length=6)
    outro_question: str = Field(..., min_length=5)
    scores: PitchScoreBreakdown
    critic_note: str = Field(..., min_length=5)

    @field_validator("angle")
    @classmethod
    def _reject_lecture_style(cls, value: str) -> str:
        ok, reasons = validate_editorial_angle(value)
        if not ok:
            raise ValueError(f"Angle violated anti-lecture constitution: {'; '.join(reasons)}")
        return value


class RejectedAlternative(BaseModel):
    """One of the 4 eliminated candidate angles persisted for audit & learning."""

    model_config = ConfigDict(extra="ignore")

    angle_id: str
    title: str
    story_source: str
    angle: str
    hook_3s: str
    outro_question: str
    thumbnail_concept: str | None = None
    story_realism: float
    counterintuitive_shock: float
    hook_3s_strength: float
    court_score: float
    elimination_reason: str


class WinningPitch(BaseModel):
    """Winner #1 selected out of 5 candidates by the Pitch Court."""

    model_config = ConfigDict(extra="ignore")

    blueprint: BlueprintId
    pillar_tag: PillarTag
    title: str
    thumbnail_concept: str | None = None
    story_source: str
    angle: str
    hook_3s: str
    outro_question: str
    court_score: float = Field(..., ge=0.0, le=10.0)
    court_reasoning: str = Field(..., min_length=5)
    winner_scores: PitchScoreBreakdown
    rejected_alternatives: list[RejectedAlternative] = Field(..., min_length=4, max_length=4)

    @model_validator(mode="after")
    def _validate_blueprint_rules(self) -> "WinningPitch":
        if self.blueprint == "athar_youtube_ar":
            validate_thumbnail_concept(self.thumbnail_concept, required=True)
        elif self.thumbnail_concept:
            validate_thumbnail_concept(self.thumbnail_concept, required=False)
        if self.blueprint == "athar_tiktok_ar":
            if not (self.outro_question or "").strip().endswith("؟"):
                raise ValueError(
                    "athar_tiktok_ar winning pitch requires `outro_question` ending with '؟'."
                )
        if len(self.rejected_alternatives) != 4:
            raise ValueError(
                f"Pitch Court must eliminate exactly 4 alternatives, got {len(self.rejected_alternatives)}"
            )
        return self

    def to_supabase_row(self, *, status: PitchStatus = "pending_approval") -> dict[str, Any]:
        return {
            "blueprint": self.blueprint,
            "pillar_tag": self.pillar_tag,
            "title": self.title,
            "thumbnail_concept": self.thumbnail_concept,
            "story_source": self.story_source,
            "angle": self.angle,
            "hook_3s": self.hook_3s,
            "outro_question": self.outro_question,
            "court_score": round(float(self.court_score), 2),
            "court_reasoning": self.court_reasoning,
            "rejected_alternatives": [alt.model_dump() for alt in self.rejected_alternatives],
            "status": status,
        }


class ApprovalGateResult(BaseModel):
    """Structured outcome of the Pitch Court + Supabase Approval Gate."""

    model_config = ConfigDict(extra="ignore")

    approval_mode: ApprovalMode
    status: PitchStatus
    halted: bool
    pitch_id: str | None = None
    reason: str
    pitch: WinningPitch


def resolve_approval_mode(explicit: str | None = None) -> ApprovalMode:
    """Resolve `APPROVAL_MODE` (`manual` or `auto`), defaulting safely to `manual`."""
    raw = (explicit if explicit is not None else os.environ.get("APPROVAL_MODE", "manual")).strip().lower()
    if raw == "auto":
        return "auto"
    if raw in ("manual", ""):
        return "manual"
    raise ValueError(f"Invalid APPROVAL_MODE {raw!r}. Expected 'manual' or 'auto'.")


def fetch_pitch_feedback(
    client: SupabaseEditorialClient | None = None,
    *,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """
    Fetch recent `'approved'` and `'rejected'` pitches from Supabase `editorial_pitches`,
    extracting `rejection_note` so the next Pitch Court learns channel taste.
    """
    supa = client or SupabaseEditorialClient()
    if not supa.is_configured:
        return []
    try:
        rows = supa.request(
            "GET",
            "rest/v1/editorial_pitches",
            params={
                "status": "in.(approved,rejected)",
                "select": "id,blueprint,pillar_tag,title,angle,status,rejection_note,court_score,created_at",
                "order": "created_at.desc",
                "limit": str(max(1, min(50, int(limit)))),
            },
        )
        return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    except Exception as exc:
        _LOGGER.warning("Could not fetch editorial_pitches feedback: %s", exc)
        return []


def build_feedback_prompt_block(feedback_rows: Sequence[dict[str, Any]]) -> str:
    """Format approved and rejected pitch history (including `rejection_note`) for prompt injection."""
    if not feedback_rows:
        return ""
    approved_lines: list[str] = []
    rejected_lines: list[str] = []
    for row in feedback_rows:
        status = str(row.get("status") or "").strip().lower()
        title = str(row.get("title") or "").strip()
        pillar = str(row.get("pillar_tag") or "").strip()
        note = str(row.get("rejection_note") or "").strip()
        if status == "approved" and title:
            approved_lines.append(f"- [{pillar}] {title}")
        elif status == "rejected":
            detail = f" — سبب الرفض (rejection_note): {note}" if note else ""
            rejected_lines.append(f"- [{pillar}] {title}{detail}")

    blocks: list[str] = []
    if approved_lines:
        blocks.append(
            "PREVIOUSLY APPROVED CHANNEL TASTE (REPLICATE THIS DEPTH):\n"
            + "\n".join(approved_lines[:8])
        )
    if rejected_lines:
        blocks.append(
            "PREVIOUSLY REJECTED PITCHES & REJECTION NOTES (STRICTLY AVOID THESE PATTERNS):\n"
            + "\n".join(rejected_lines[:10])
        )
    return ("\n\n" + "\n\n".join(blocks)) if blocks else ""


def _default_gemini_json_caller(system_prompt: str, user_prompt: str) -> dict[str, Any]:
    """
    Reuse the repository's configured free-tier Gemini / Groq credentials without
    introducing any paid APIs.
    """
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        return call_gemini_generate_content(
            api_key=api_key,
            parts=[{"text": user_prompt}],
            system_prompt=system_prompt,
            temperature=0.45,
            timeout_sec=150.0,
            connect_timeout_sec=15.0,
            max_output_tokens=16384,
            response_mime_type="application/json",
            log_prefix="[pitch-court]",
        )

    # Fallback to TrackB failover vault reader if GEMINI_API_KEY wasn't directly set in env
    from track_b.llm_client import TrackBLLMClient
    from track_b.vault_reader import load_failover_credentials

    creds = load_failover_credentials(allow_vault=True)
    if not creds:
        raise RuntimeError(
            "GEMINI_API_KEY (or Track-B failover credentials) is required to run Pitch Court."
        )
    client = TrackBLLMClient(creds, min_interval_sec=0.0, request_timeout_sec=150.0)

    class _RawDictModel(BaseModel):
        model_config = ConfigDict(extra="allow")

    res = client.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=_RawDictModel,
    )
    return res.model_dump()


def build_pitch_court_prompts(
    seeds: Sequence[FactSeed],
    blueprint: ProductionBlueprint,
    pillar_tag: PillarTag,
    feedback_rows: Sequence[dict[str, Any]] = (),
    blacklist_terms: Sequence[str] = (),
) -> tuple[str, str]:
    """Construct system & user prompts for the 5-to-1 Pitch Court."""
    constitution_block = build_constitution_prompt_block(pillar_tag, blueprint.blueprint_id)
    feedback_block = build_feedback_prompt_block(feedback_rows)
    blacklist_str = "، ".join(blacklist_terms[:18]) if blacklist_terms else "قوانين القوة الـ 48، روبرت غرين، ميكافيلي، كريس فوس"

    yt_rule = (
        "- BLUEPRINT RULE (`athar_youtube_ar`): You MUST output BOTH a high-curiosity Arabic `title` AND "
        "`thumbnail_concept` (strictly 1 to 3 Arabic words MAX for thumbnail overlay text — NEVER > 3 words!)."
        if blueprint.blueprint_id == "athar_youtube_ar"
        else "- BLUEPRINT RULE (`athar_tiktok_ar`): `outro_question` MUST be a sharp, provocative Arabic debate question ending with `؟` targeting viewer comments."
    )

    system_prompt = (
        "You are the Athar Editorial Pitch Court & Ruthless Arabic TikTok Viewer Critic "
        "(«مشاهد عربي ملول يقلّب تيك توك»). "
        "Your job is to propose 5 distinct story-first angles grounded strictly in verified real facts "
        "(real documented event/study first ⬅ psychological mechanism at the end), brutally score all 5 out of 10 "
        "on 3 criteria (story_realism, counterintuitive_shock, hook_3s_strength), eliminate the weakest 4, "
        "and crown ONLY Winner #1. Output strictly valid JSON."
    )

    seed_items = [
        {
            "title": s.title,
            "source_provider": s.source_provider,
            "year_or_figure": s.year_or_figure,
            "verified_summary": s.verified_summary[:600],
            "source_url": s.source_url,
        }
        for s in seeds[:8]
    ]

    user_prompt = f"""{constitution_block}
{feedback_block}

BLACKLISTED CLICHÉS (STRICTLY FORBIDDEN IN ALL 5 CANDIDATES):
{blacklist_str}

VERIFIED LIVE FACT SEEDS (USE ONLY THESE DOCUMENTED FACTS — ZERO INVENTED MYTHS):
{json.dumps(seed_items, ensure_ascii=False, indent=2)}

REQUIREMENTS:
1. Generate EXACTLY 5 distinct candidate angles (`candidates` array of length 5).
2. Every candidate MUST follow: Real documented story/experiment/case FIRST ⬅ psychological/scientific mechanism at the end. NEVER textbook rule lecturing or motivational self-help.
3. Score ALL 5 candidates honestly out of 10 via the ruthless critic persona («مشاهد عربي ملول يقلّب تيك توك») on:
   - `story_realism` (واقعية القصة 0..10)
   - `counterintuitive_shock` (الصدمة عكس المتوقع 0..10)
   - `hook_3s_strength` (قوة أول 3 ثوانٍ 0..10)
4. Select `winner_angle_id` (the single highest-scoring candidate), explain `court_reasoning`, and provide `elimination_reason` for each of the other 4 candidates.
{yt_rule}

OUTPUT STRICTLY VALID JSON MATCHING THIS SCHEMA:
{{
  "candidates": [
    {{
      "angle_id": "A1",
      "title": "عنوان عربي عالي الفضول",
      "thumbnail_concept": "3 كلمات كحد أقصى",
      "story_source": "اسم الواقعة أو الدراسة الموثّقة + المصدر/السنة",
      "angle": "لغز/واقعة حقيقية أولاً ثم التفسير النفسي ثم الأداة العملية",
      "hook_3s": "جملة خطاف أول 3 ثوانٍ صادمة",
      "outro_question": "سؤال جدلي ختامي قصير للتعليقات ينتهي بعلامة استفهام؟",
      "scores": {{
        "story_realism": 8.5,
        "counterintuitive_shock": 9.0,
        "hook_3s_strength": 8.8
      }},
      "critic_note": "تقييم الناقد القاسي لهذه الزاوية وسبب نجاحها أو سقوطها"
    }}
  ],
  "winner_angle_id": "A1",
  "court_reasoning": "لماذا فازت هذه الزاوية تحديداً على البدائل الأربعة الأخرى"
}}"""
    return system_prompt, user_prompt


def run_pitch_court(
    fact_seeds: Sequence[FactSeed],
    *,
    blueprint_id: BlueprintId | str = "athar_tiktok_ar",
    pillar_tag: str = "rare_cases",
    feedback_rows: Sequence[dict[str, Any]] | None = None,
    blacklist_terms: Sequence[str] | None = None,
    supabase_client: SupabaseEditorialClient | None = None,
    llm_caller: LLMJsonCaller | None = None,
) -> WinningPitch:
    """
    Execute the 5-to-1 Pitch Court over filtered `FactSeed`s and return Winner #1
    with all 4 `rejected_alternatives` and 3-criterion `/10` scores.
    """
    if not fact_seeds:
        raise ValueError("Pitch Court requires at least 1 filtered FactSeed.")
    blueprint = get_blueprint(blueprint_id)
    validated_pillar = validate_pillar_tag(pillar_tag)

    fb_rows = (
        list(feedback_rows)
        if feedback_rows is not None
        else fetch_pitch_feedback(supabase_client)
    )
    bl_terms = list(blacklist_terms) if blacklist_terms is not None else []

    system_prompt, user_prompt = build_pitch_court_prompts(
        fact_seeds,
        blueprint,
        validated_pillar,
        feedback_rows=fb_rows,
        blacklist_terms=bl_terms,
    )
    caller = llm_caller or _default_gemini_json_caller
    raw_response = caller(system_prompt, user_prompt)
    if not isinstance(raw_response, dict):
        raise ValueError("Pitch Court LLM response must be a JSON object.")

    raw_candidates = raw_response.get("candidates")
    if not isinstance(raw_candidates, list) or len(raw_candidates) != 5:
        raise ValueError(
            f"Pitch Court must return exactly 5 candidate angles, got {len(raw_candidates) if isinstance(raw_candidates, list) else type(raw_candidates).__name__}."
        )

    parsed_candidates: list[PitchCandidate] = []
    for idx, item in enumerate(raw_candidates):
        if not isinstance(item, dict):
            raise ValueError(f"Candidate #{idx + 1} is not a JSON object.")
        cand_data = dict(item)
        cand_data.setdefault("angle_id", f"A{idx + 1}")
        cand = PitchCandidate.model_validate(cand_data)

        # Enforce blacklist across all candidates
        bl_hit, bl_matches = is_blacklisted(
            f"{cand.title} {cand.story_source} {cand.angle} {cand.hook_3s}",
            bl_terms or None,
        )
        if bl_hit:
            raise ValueError(
                f"Candidate {cand.angle_id} contains blacklisted cliché(s): {', '.join(bl_matches)}"
            )
        if blueprint.blueprint_id == "athar_youtube_ar":
            validate_thumbnail_concept(cand.thumbnail_concept, required=True)
        elif cand.thumbnail_concept:
            validate_thumbnail_concept(cand.thumbnail_concept, required=False)

        parsed_candidates.append(cand)

    # Sort deterministically by 3-criterion average score descending
    ranked = sorted(
        parsed_candidates,
        key=lambda c: (
            c.scores.average_score,
            c.scores.hook_3s_strength,
            c.scores.counterintuitive_shock,
            c.scores.story_realism,
        ),
        reverse=True,
    )

    winner = ranked[0]
    losers = ranked[1:]
    if len(losers) != 4:
        raise ValueError(f"Expected 4 rejected alternatives, got {len(losers)}")

    rejected_list = [
        RejectedAlternative(
            angle_id=loser.angle_id,
            title=loser.title,
            story_source=loser.story_source,
            angle=loser.angle,
            hook_3s=loser.hook_3s,
            outro_question=loser.outro_question,
            thumbnail_concept=loser.thumbnail_concept,
            story_realism=loser.scores.story_realism,
            counterintuitive_shock=loser.scores.counterintuitive_shock,
            hook_3s_strength=loser.scores.hook_3s_strength,
            court_score=loser.scores.average_score,
            elimination_reason=loser.critic_note,
        )
        for loser in losers
    ]

    court_reasoning = str(raw_response.get("court_reasoning") or "").strip() or winner.critic_note

    return WinningPitch(
        blueprint=blueprint.blueprint_id,
        pillar_tag=validated_pillar,
        title=winner.title,
        thumbnail_concept=winner.thumbnail_concept,
        story_source=winner.story_source,
        angle=winner.angle,
        hook_3s=winner.hook_3s,
        outro_question=winner.outro_question,
        court_score=winner.scores.average_score,
        court_reasoning=court_reasoning,
        winner_scores=winner.scores,
        rejected_alternatives=rejected_list,
    )


def persist_pitch_to_supabase(
    pitch: WinningPitch,
    *,
    status: PitchStatus,
    client: SupabaseEditorialClient | None = None,
) -> dict[str, Any]:
    """Persist the winning pitch row into Supabase `editorial_pitches`."""
    supa = client or SupabaseEditorialClient()
    row_payload = pitch.to_supabase_row(status=status)
    res = supa.request(
        "POST",
        "rest/v1/editorial_pitches",
        json_body=row_payload,
        extra_headers={"Prefer": "return=representation"},
    )
    if isinstance(res, list) and res and isinstance(res[0], dict):
        return res[0]
    if isinstance(res, dict):
        return res
    raise RuntimeError(f"Unexpected response inserting into editorial_pitches: {res!r}")


def run_pitch_court_and_gate(
    fact_seeds: Sequence[FactSeed],
    *,
    blueprint_id: BlueprintId | str = "athar_tiktok_ar",
    pillar_tag: str = "rare_cases",
    approval_mode: str | None = None,
    memory: AntiClicheMemory | None = None,
    supabase_client: SupabaseEditorialClient | None = None,
    llm_caller: LLMJsonCaller | None = None,
) -> ApprovalGateResult:
    """
    Full editorial decision gate:
    1) Filters FactSeeds via AntiClicheMemory (blacklist + last-15 episodes)
    2) Loads recent approved/rejected feedback + `rejection_note` from Supabase
    3) Runs 5-to-1 Pitch Court
    4) Persists Winner #1 to `editorial_pitches`
    5) In `manual` mode: saves `status='pending_approval'` and HALTS downstream production
       In `auto` mode: saves `status='approved'` and proceeds
    """
    supa = supabase_client or SupabaseEditorialClient()
    mem = memory or AntiClicheMemory(client=supa)
    mode = resolve_approval_mode(approval_mode)

    blacklist_terms = mem.load_blacklist()
    filtered_seeds, _blocked = mem.filter_fact_seeds(fact_seeds)
    if not filtered_seeds:
        raise ValueError(
            "All candidate FactSeeds were blocked by editorial_blacklist or last-15 episode memory."
        )

    feedback_rows = fetch_pitch_feedback(supa)
    winner = run_pitch_court(
        filtered_seeds,
        blueprint_id=blueprint_id,
        pillar_tag=pillar_tag,
        feedback_rows=feedback_rows,
        blacklist_terms=blacklist_terms,
        supabase_client=supa,
        llm_caller=llm_caller,
    )

    target_status: PitchStatus = "pending_approval" if mode == "manual" else "approved"
    pitch_id: str | None = None
    if supa.is_configured:
        inserted = persist_pitch_to_supabase(winner, status=target_status, client=supa)
        pitch_id = str(inserted.get("id") or "") or None

    halted = mode == "manual"
    reason = (
        "APPROVAL_MODE=manual: Pitch persisted with status='pending_approval'; downstream production halted awaiting human approval."
        if halted
        else "APPROVAL_MODE=auto: Pitch persisted with status='approved'; cleared for downstream production."
    )
    return ApprovalGateResult(
        approval_mode=mode,
        status=target_status,
        halted=halted,
        pitch_id=pitch_id,
        reason=reason,
        pitch=winner,
    )
