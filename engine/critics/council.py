"""3-Tier Critic Council Orchestrator (`engine/critics/council.py`).

Sequentially runs:
  Tier 1: StoryScriptCritic
  Tier 2: DeterministicCodeGuard ($0, zero LLM)
  Tier 3: VisualDirectorCritic (`npx remotion still` + `Pillow` Contact Sheet 3x3 + 1 Vision call)

Respects `ENABLE_SCRIPT_CRITIC`, `ENABLE_CODE_GUARD`, `ENABLE_VISUAL_CRITIC`,
global/per-stage `max_retries = 2`, and optionally persists reports + Contact Sheet
to Supabase via `SupabaseEditorialClient`.
"""

from __future__ import annotations

import copy
from dataclasses import asdict, dataclass, field
import logging
from pathlib import Path
from typing import Any

from engine.critics.common import (
    ENV_ENABLE_CODE_GUARD,
    ENV_ENABLE_SCRIPT_CRITIC,
    ENV_ENABLE_VISUAL_CRITIC,
    is_critic_enabled,
)
from engine.critics.deterministic_code_guard import (
    CodeGuardReport,
    DeterministicCodeGuard,
)
from engine.critics.story_script_critic import (
    ScriptCriticLLMCaller,
    ScriptCriticReport,
    StoryScriptCritic,
)
from engine.critics.visual_director_critic import (
    StillRunner,
    VisionCaller,
    VisualCriticReport,
    VisualDirectorCritic,
)
from engine.editorial.anti_cliche_memory import SupabaseEditorialClient

_LOGGER = logging.getLogger(__name__)


@dataclass
class CriticCouncilReport:
    """Unified typed report produced by the 3-Tier Critic Council."""

    script_critic: dict[str, Any]
    code_guard: dict[str, Any]
    visual_critic: dict[str, Any]
    retries_used: int
    applied_repairs: list[dict[str, Any]] = field(default_factory=list)
    contact_sheet_url: str | None = None
    contact_sheet_path: str | None = None
    vision_fallback_used: bool = False
    passed: bool = False
    blueprint: str = "athar_tiktok_ar"
    episode_number: int | None = None
    pitch_id: str | None = None
    persisted_report_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def to_supabase_row(self) -> dict[str, Any]:
        return {
            "episode_number": self.episode_number,
            "pitch_id": self.pitch_id,
            "blueprint": self.blueprint,
            "overall_passed": bool(self.passed),
            "retries_used": int(self.retries_used),
            "script_critic_report": self.script_critic,
            "code_guard_report": self.code_guard,
            "visual_critic_report": self.visual_critic,
            "applied_repairs": self.applied_repairs,
            "contact_sheet_url": self.contact_sheet_url,
            "vision_fallback_used": bool(self.vision_fallback_used),
        }


class CriticCouncil:
    """Orchestrates Tier 1 -> Tier 2 -> Tier 3 critics with bounded self-repair."""

    def __init__(
        self,
        *,
        max_retries: int = 2,
        script_llm_caller: ScriptCriticLLMCaller | None = None,
        use_script_llm: bool = True,
        auto_repair_code_guard: bool = True,
        vision_caller: VisionCaller | None = None,
        still_runner: StillRunner | None = None,
        supabase_client: SupabaseEditorialClient | None = None,
    ) -> None:
        self.max_retries = max(0, min(2, int(max_retries)))
        self.script_critic = StoryScriptCritic(
            max_retries=self.max_retries,
            llm_caller=script_llm_caller,
            use_llm=use_script_llm,
        )
        self.code_guard = DeterministicCodeGuard(auto_repair=auto_repair_code_guard)
        self.visual_critic = VisualDirectorCritic(
            max_retries=self.max_retries,
            vision_caller=vision_caller,
            still_runner=still_runner,
        )
        self.supabase_client = supabase_client or SupabaseEditorialClient()

    def run(
        self,
        storyboard: dict[str, Any],
        *,
        timings: dict[str, Any] | None = None,
        audio_path: str | Path | None = None,
        audio_duration_sec: float | None = None,
        base_dir: str | Path | None = None,
        verify_disk_assets: bool = True,
        contact_sheet_path: str | Path | None = None,
        out_dir: str | Path | None = None,
        entry_point: str | None = None,
        composition_id: str | None = None,
        episode_id: str | None = None,
        episode_number: int | None = None,
        pitch_id: str | None = None,
        enable_script_critic: bool | None = None,
        enable_code_guard: bool | None = None,
        enable_visual_critic: bool | None = None,
        persist_to_supabase: bool = True,
    ) -> tuple[CriticCouncilReport, dict[str, Any]]:
        """Execute Tiers 1 -> 2 -> 3 sequentially and return `(CriticCouncilReport, repaired_storyboard)`."""
        working = copy.deepcopy(storyboard)
        blueprint_id = str(
            working.get("blueprint_id")
            or ("athar_youtube_ar" if working.get("platform") == "youtube" else "athar_tiktok_ar")
        ).strip()
        resolved_ep_num = episode_number if episode_number is not None else working.get("file_number")
        if resolved_ep_num is not None:
            try:
                resolved_ep_num = int(resolved_ep_num)
            except (TypeError, ValueError):
                resolved_ep_num = None
        resolved_pitch_id = pitch_id or (str(working.get("pitch_id") or "").strip() or None)

        run_tier1 = is_critic_enabled(ENV_ENABLE_SCRIPT_CRITIC, enable_script_critic)
        run_tier2 = is_critic_enabled(ENV_ENABLE_CODE_GUARD, enable_code_guard)
        run_tier3 = is_critic_enabled(ENV_ENABLE_VISUAL_CRITIC, enable_visual_critic)

        all_repairs: list[dict[str, Any]] = []

        # Tier 1: Story & Script Critic
        script_report, working = self.script_critic.evaluate_and_repair(
            working,
            enabled=run_tier1,
        )
        all_repairs.extend(script_report.patches_applied)

        # Tier 2: Deterministic Code Guard ($0, strict veto & programmatic repair)
        code_report, working = self.code_guard.evaluate_and_repair(
            working,
            audio_path=audio_path,
            audio_duration_sec=audio_duration_sec,
            timings=timings,
            base_dir=base_dir,
            verify_disk_assets=verify_disk_assets,
            enabled=run_tier2,
        )
        all_repairs.extend(code_report.applied_repairs)

        # Tier 3: Final Visual Director Critic (`npx remotion still` + Pillow Contact Sheet 3x3 + 1 Vision call)
        visual_report, working = self.visual_critic.evaluate_and_repair(
            working,
            timings=timings,
            contact_sheet_path=contact_sheet_path,
            out_dir=out_dir,
            entry_point=entry_point,
            composition_id=composition_id,
            enabled=run_tier3,
            supabase_client=self.supabase_client,
            episode_id=episode_id,
        )
        all_repairs.extend(visual_report.applied_repairs)

        retries_used = min(
            self.max_retries,
            max(script_report.retries_used, visual_report.retries_used),
        )
        overall_passed = bool(
            script_report.passed and code_report.passed and visual_report.passed
        )

        # Attach summary metadata back onto repaired storyboard for downstream visibility
        working["critic_council_summary"] = {
            "passed": overall_passed,
            "retries_used": retries_used,
            "vision_fallback_used": visual_report.vision_fallback_used,
            "contact_sheet_path": visual_report.contact_sheet_path,
            "contact_sheet_url": visual_report.contact_sheet_url,
            "repairs_count": len(all_repairs),
        }

        report = CriticCouncilReport(
            script_critic={
                "status": script_report.status,
                "passed": script_report.passed,
                "score": script_report.score,
                "issues": script_report.issues,
                "skipped": script_report.skipped,
                "retries_used": script_report.retries_used,
                "word_count": script_report.word_count,
                "llm_used": script_report.llm_used,
                "llm_fallback_reason": script_report.llm_fallback_reason,
            },
            code_guard={
                "status": code_report.status,
                "passed": code_report.passed,
                "score": code_report.score,
                "violations_found": code_report.violations_found,
                "skipped": code_report.skipped,
                "applied_repairs_count": len(code_report.applied_repairs),
            },
            visual_critic={
                "status": visual_report.status,
                "passed": visual_report.passed,
                "score": visual_report.score,
                "defects": visual_report.defects,
                "skipped": visual_report.skipped,
                "vision_fallback_used": visual_report.vision_fallback_used,
                "fallback_reason": visual_report.fallback_reason,
                "retries_used": visual_report.retries_used,
                "keyframes": visual_report.keyframes,
            },
            retries_used=retries_used,
            applied_repairs=all_repairs,
            contact_sheet_url=visual_report.contact_sheet_url,
            contact_sheet_path=visual_report.contact_sheet_path,
            vision_fallback_used=visual_report.vision_fallback_used,
            passed=overall_passed,
            blueprint=blueprint_id,
            episode_number=resolved_ep_num,
            pitch_id=resolved_pitch_id,
        )

        if persist_to_supabase and self.supabase_client.is_configured:
            if not report.contact_sheet_url and report.contact_sheet_path:
                sheet_p = Path(report.contact_sheet_path)
                if sheet_p.is_file():
                    try:
                        report.contact_sheet_url = self.supabase_client.upload_contact_sheet(
                            sheet_p,
                            slug=str(working.get("slug") or "episode"),
                            episode_id=episode_id,
                            book_slug=str(working.get("book_slug") or "standalone"),
                        )
                        working["critic_council_summary"]["contact_sheet_url"] = report.contact_sheet_url
                    except Exception as exc:
                        _LOGGER.warning("[critic-council] Contact sheet storage upload skipped: %s", exc)
            try:
                inserted = self.supabase_client.save_critic_council_report(report)
                if isinstance(inserted, dict) and inserted.get("id"):
                    report.persisted_report_id = str(inserted["id"])
            except Exception as exc:
                _LOGGER.warning("[critic-council] Supabase critic_council_reports persistence skipped: %s", exc)

        return report, working


def run_critic_council(
    storyboard: dict[str, Any],
    **kwargs: Any,
) -> tuple[CriticCouncilReport, dict[str, Any]]:
    """Convenience entrypoint running the full 3-Tier Critic Council."""
    max_retries = kwargs.pop("max_retries", 2)
    script_llm_caller = kwargs.pop("script_llm_caller", None)
    use_script_llm = kwargs.pop("use_script_llm", True)
    auto_repair_code_guard = kwargs.pop("auto_repair_code_guard", True)
    vision_caller = kwargs.pop("vision_caller", None)
    still_runner = kwargs.pop("still_runner", None)
    supabase_client = kwargs.pop("supabase_client", None)
    council = CriticCouncil(
        max_retries=max_retries,
        script_llm_caller=script_llm_caller,
        use_script_llm=use_script_llm,
        auto_repair_code_guard=auto_repair_code_guard,
        vision_caller=vision_caller,
        still_runner=still_runner,
        supabase_client=supabase_client,
    )
    return council.run(storyboard, **kwargs)
