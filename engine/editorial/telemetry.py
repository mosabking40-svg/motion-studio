"""Real-Time Pipeline Stage Telemetry for Athar Studio (`engine.editorial.telemetry`).

Emits chronological, real-transition progress events into `script_json.pipeline_telemetry`
and non-fatally persists them to Supabase (`episodes` table), falling back cleanly if
optional schema columns (`pipeline_stage`, `pipeline_telemetry`, `github_run_id`) have not
been migrated yet or if running offline in unit tests.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import re
from typing import Any, Callable
import urllib.error
import urllib.parse
import urllib.request

PIPELINE_STAGE_LABELS: dict[str, str] = {
    "fact_hunting": "صيد الوقائع والتحقق من المصادر الحقيقية",
    "jury_selection": "محكمة الأفكار واختيار زاوية الحلقة",
    "script_drafting": "كتابة السكربت العربي وضبط الإيقاع",
    "critic_audit": "تدقيق مجلس النقّاد وإصلاح المشاهد",
    "asset_collection": "جلب وتصفية الأصول البصرية والأغلفة",
    "script_synced": "حفظ السكربت وإرسال المشروع للرندر السحابي",
}

_UNKNOWN_COLUMN_RE = re.compile(
    r"['\"]([a-zA-Z0-9_]+)['\"]\s+column|column\s+['\"]?([a-zA-Z0-9_]+)['\"]?",
    re.IGNORECASE,
)
_OPTIONAL_TELEMETRY_COLUMNS = ("pipeline_stage", "pipeline_telemetry", "github_run_id")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _is_uuid_like(val: str) -> bool:
    return bool(
        re.fullmatch(
            r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
            val.strip(),
            re.IGNORECASE,
        )
    )


def _default_patch_supabase(url: str, key: str, payload: dict[str, Any]) -> tuple[bool, int, str]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="PATCH",
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json; charset=utf-8",
            "Prefer": "return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            return 200 <= resp.status < 300, resp.status, ""
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", errors="ignore")
        except Exception:
            detail = str(err)
        return False, err.code, detail
    except Exception as exc:
        return False, 0, str(exc)


class PipelineTelemetryTracker:
    """Tracks ordered real backend transitions and mirrors them safely to Supabase."""

    def __init__(
        self,
        *,
        episode_id: str | None = None,
        script_json: dict[str, Any] | None = None,
        github_run_id: str | int | None = None,
        supabase_url: str | None = None,
        supabase_key: str | None = None,
        patch_fn: Callable[[str, str, dict[str, Any]], tuple[bool, int, str]] | None = None,
    ) -> None:
        self.episode_id = str(episode_id or "").strip()
        self.script_json: dict[str, Any] = script_json if isinstance(script_json, dict) else {}
        raw_run_id = github_run_id if github_run_id is not None else os.environ.get("GITHUB_RUN_ID", "")
        try:
            self.github_run_id: int | None = int(str(raw_run_id).strip()) if str(raw_run_id).strip() else None
        except ValueError:
            self.github_run_id = None

        self.supabase_url = (
            str(
                supabase_url
                if supabase_url is not None
                else (os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or "")
            )
            .strip()
            .rstrip("/")
        )
        self.supabase_key = str(
            supabase_key
            if supabase_key is not None
            else (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_KEY") or "")
        ).strip()
        self._patch_fn = patch_fn or _default_patch_supabase

        existing = self.script_json.get("pipeline_telemetry")
        raw_events = (
            existing.get("events")
            if isinstance(existing, dict) and isinstance(existing.get("events"), list)
            else []
        )
        self.events: list[dict[str, Any]] = [
            dict(ev) for ev in raw_events if isinstance(ev, dict) and ev.get("key")
        ]
        self.current_stage: str = (
            str(existing.get("current_stage") or "").strip()
            if isinstance(existing, dict)
            else str(self.script_json.get("pipeline_stage") or "").strip()
        )
        self.started_at: str = (
            str(existing.get("started_at") or "").strip()
            if isinstance(existing, dict) and existing.get("started_at")
            else _utc_now_iso()
        )
        self._stripped_columns: set[str] = set()

    def bind_script_json(self, script_json: dict[str, Any]) -> None:
        """Attach updated `script_json` object while retaining recorded telemetry events."""
        self.script_json = script_json
        self.sync_into_script_json()

    def build_payload(self) -> dict[str, Any]:
        """Build JSON-serializable telemetry summary."""
        payload: dict[str, Any] = {
            "started_at": self.started_at,
            "updated_at": _utc_now_iso(),
            "current_stage": self.current_stage or None,
            "events": [dict(ev) for ev in self.events],
        }
        if self.github_run_id is not None:
            payload["github_run_id"] = self.github_run_id
        return payload

    def sync_into_script_json(self) -> dict[str, Any]:
        """Write latest telemetry state onto `self.script_json` cleanly."""
        telemetry_payload = self.build_payload()
        self.script_json["pipeline_telemetry"] = telemetry_payload
        if self.current_stage:
            self.script_json["pipeline_stage"] = self.current_stage
        if self.github_run_id is not None:
            self.script_json["github_run_id"] = self.github_run_id
        return telemetry_payload

    def start_stage(
        self,
        key: str,
        *,
        label_ar: str | None = None,
        flush: bool = True,
    ) -> dict[str, Any]:
        """Mark earlier running stages done and record this real stage transition as `running`."""
        now_iso = _utc_now_iso()
        resolved_label = (label_ar or PIPELINE_STAGE_LABELS.get(key) or key).strip()
        for ev in self.events:
            if ev.get("status") == "running" and ev.get("key") != key:
                ev["status"] = "done"

        target_ev = None
        for ev in self.events:
            if ev.get("key") == key:
                target_ev = ev
                break
        if target_ev is None:
            target_ev = {
                "key": key,
                "label_ar": resolved_label,
                "status": "running",
                "ts": now_iso,
            }
            self.events.append(target_ev)
        else:
            target_ev["label_ar"] = resolved_label
            target_ev["status"] = "running"
            target_ev["ts"] = now_iso

        self.current_stage = key
        payload = self.sync_into_script_json()
        if flush:
            self.flush()
        return payload

    def complete_stage(
        self,
        key: str,
        *,
        label_ar: str | None = None,
        flush: bool = True,
    ) -> dict[str, Any]:
        """Mark stage as `done` with transition timestamp."""
        now_iso = _utc_now_iso()
        resolved_label = (label_ar or PIPELINE_STAGE_LABELS.get(key) or key).strip()
        target_ev = None
        for ev in self.events:
            if ev.get("key") == key:
                target_ev = ev
                break
        if target_ev is None:
            target_ev = {
                "key": key,
                "label_ar": resolved_label,
                "status": "done",
                "ts": now_iso,
            }
            self.events.append(target_ev)
        else:
            target_ev["label_ar"] = resolved_label
            target_ev["status"] = "done"
            target_ev["ts"] = now_iso

        payload = self.sync_into_script_json()
        if flush:
            self.flush()
        return payload

    def fail_stage(self, key: str, *, error_message: str = "", flush: bool = True) -> dict[str, Any]:
        """Mark stage as `failed` cleanly without crashing caller."""
        now_iso = _utc_now_iso()
        resolved_label = PIPELINE_STAGE_LABELS.get(key) or key
        target_ev = None
        for ev in self.events:
            if ev.get("key") == key:
                target_ev = ev
                break
        if target_ev is None:
            target_ev = {
                "key": key,
                "label_ar": resolved_label,
                "status": "failed",
                "ts": now_iso,
            }
            self.events.append(target_ev)
        else:
            target_ev["status"] = "failed"
            target_ev["ts"] = now_iso
        if error_message:
            target_ev["error"] = error_message[:300]
        self.current_stage = key
        payload = self.sync_into_script_json()
        if flush:
            self.flush()
        return payload

    def flush(self) -> bool:
        """Persist telemetry non-fatally to Supabase `episodes` row when configured."""
        telemetry_payload = self.sync_into_script_json()
        if not self.supabase_url or not self.supabase_key or not _is_uuid_like(self.episode_id):
            return False

        q = urllib.parse.urlencode({"id": f"eq.{self.episode_id}"})
        endpoint = f"{self.supabase_url}/rest/v1/episodes?{q}"

        patch_body: dict[str, Any] = {"script_json": self.script_json}
        if "pipeline_stage" not in self._stripped_columns and self.current_stage:
            patch_body["pipeline_stage"] = self.current_stage
        if "pipeline_telemetry" not in self._stripped_columns:
            patch_body["pipeline_telemetry"] = telemetry_payload
        if "github_run_id" not in self._stripped_columns and self.github_run_id is not None:
            patch_body["github_run_id"] = self.github_run_id

        try:
            ok, status, detail = self._patch_fn(endpoint, self.supabase_key, patch_body)
            if ok:
                return True
            if status in (400, 404) or "PGRST204" in detail or "column" in detail.lower():
                stripped_any = False
                for col in _OPTIONAL_TELEMETRY_COLUMNS:
                    if col in patch_body and (
                        f"'{col}'" in detail
                        or f'"{col}"' in detail
                        or col in detail
                    ):
                        patch_body.pop(col, None)
                        self._stripped_columns.add(col)
                        stripped_any = True
                if not stripped_any:
                    for col in _OPTIONAL_TELEMETRY_COLUMNS:
                        if col in patch_body:
                            patch_body.pop(col, None)
                            self._stripped_columns.add(col)
                ok2, _, _ = self._patch_fn(endpoint, self.supabase_key, patch_body)
                return ok2
            return False
        except Exception:
            return False
