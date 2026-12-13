"""Editable Cliché Blacklist, Last-15 Episodes Anti-Repetition Memory & Atomic Numbering.

Backed by Supabase REST & RPC (`editorial_blacklist`, `episodes`, `next_episode_number()`),
with resilient `httpx` retries/timeouts and deterministic similarity/URL matching.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
import os
from pathlib import Path
import re
import threading
import time
from typing import Any, Callable, Iterable, Sequence
import urllib.parse

import httpx

from engine.editorial.fact_hunter import FactSeed

_LOGGER = logging.getLogger(__name__)

ANTI_CLICHE_USER_AGENT: str = (
    "AtharEditorialEngine/2.0 (https://github.com/mosabking40-svg/motion-studio; "
    "anti-cliche-memory)"
)

DEFAULT_TIMEOUT_SEC = 12.0
DEFAULT_MAX_RETRIES = 3
DEFAULT_BACKOFF_SCHEDULE: tuple[float, ...] = (0.5, 1.5, 3.0)
TRANSIENT_HTTP_STATUSES = frozenset({429, 500, 502, 503, 504})

DEFAULT_BLACKLIST_TERMS: tuple[str, ...] = (
    "قوانين القوة الـ 48",
    "48 قانوناً للقوة",
    "48 قانونا للقوة",
    "48 Laws of Power",
    "The 48 Laws of Power",
    "روبرت غرين",
    "Robert Greene",
    "ميكافيلي",
    "مكيافيلي",
    "نيكولو مكيافيلي",
    "Machiavelli",
    "Niccolo Machiavelli",
    "كريس فوس",
    "Chris Voss",
    "نصائح الصمت المعلّبة",
    "نصائح الصمت المعلبة",
    "الصمت التكتيكي",
    "canned silence advice",
)

_STOP_WORDS: frozenset[str] = frozenset(
    {
        "في", "من", "على", "الى", "إلى", "عن", "ان", "أن", "إن", "ما", "لا", "لم", "لن",
        "او", "أو", "ثم", "لكن", "و", "هذا", "هذه", "التي", "الذي", "عندما", "لماذا",
        "كيف", "كل", "بين", "مع", "هو", "هي", "كان", "قد", "انه", "انها", "كتاب", "قصة",
        "تجربة", "دراسة", "the", "and", "for", "with", "that", "this", "from", "into",
        "about", "how", "why", "what", "when", "study", "experiment", "effect", "theory",
    }
)

_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_PUNCT_RE = re.compile(r"[^\w\u0600-\u06FF\s]")
_LOCAL_SEQ_LOCK = threading.Lock()
_LOCAL_SEQ_COUNTER = 0


def normalize_editorial_text(text: str | None) -> str:
    """Normalize Arabic and English editorial text for reliable comparison."""
    s = _DIACRITICS_RE.sub("", str(text or ""))
    s = re.sub(r"[أإآ]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    s = _PUNCT_RE.sub(" ", s).lower()
    return re.sub(r"\s+", " ", s).strip()


def _meaningful_tokens(text: str | None) -> set[str]:
    norm = normalize_editorial_text(text)
    if not norm:
        return set()
    return {
        tok
        for tok in norm.split()
        if len(tok) >= 3 and tok not in _STOP_WORDS
    }


def _token_similarity(a: str | None, b: str | None) -> float:
    toks_a = _meaningful_tokens(a)
    toks_b = _meaningful_tokens(b)
    if not toks_a or not toks_b:
        return 0.0
    inter = toks_a & toks_b
    if len(inter) < 2 and not (len(inter) == 1 and len(toks_a) == 1 and len(toks_b) == 1):
        return 0.0
    jaccard = len(inter) / float(len(toks_a | toks_b))
    containment = len(inter) / float(min(len(toks_a), len(toks_b)))
    return max(jaccard, containment * 0.85)


def normalize_image_url(url: str | None) -> str:
    """Normalize an image URL for deduplication against the last 15 episodes."""
    raw = str(url or "").strip()
    if not raw:
        return ""
    if raw.startswith(("http://", "https://")):
        parsed = urllib.parse.urlsplit(raw)
        # Strip cache-busting query params like ?v=12345 while keeping real asset paths intact
        query_pairs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
        filtered_q = [(k, v) for k, v in query_pairs if k.lower() not in {"v", "cb", "t", "_"}]
        clean_q = urllib.parse.urlencode(filtered_q)
        return urllib.parse.urlunsplit(
            (parsed.scheme.lower(), parsed.netloc.lower(), parsed.path.rstrip("/"), clean_q, "")
        )
    return raw.lstrip("./").replace("\\", "/").strip().lower()


def is_blacklisted(
    text: str | None,
    blacklist_terms: Sequence[str] | None = None,
) -> tuple[bool, list[str]]:
    """Check whether `text` matches any active cliché blacklist term."""
    norm_text = normalize_editorial_text(text)
    if not norm_text:
        return False, []
    padded = f" {norm_text} "
    terms = list(blacklist_terms) if blacklist_terms is not None else list(DEFAULT_BLACKLIST_TERMS)
    matched: list[str] = []
    for term in terms:
        norm_term = normalize_editorial_text(term)
        if not norm_term:
            continue
        if f" {norm_term} " in padded or (len(norm_term) >= 6 and norm_term in norm_text):
            if term not in matched:
                matched.append(term)
    return (len(matched) > 0), matched


@dataclass
class EpisodeMemoryRecord:
    """Normalized summary of one of the last 15 episodes for anti-repetition."""

    episode_id: str
    title: str = ""
    story_or_book: str = ""
    person_or_author: str = ""
    core_thesis: str = ""
    file_number: int | None = None
    image_urls: list[str] = field(default_factory=list)


@dataclass
class RepetitionCheckResult:
    """Structured result from checking a candidate seed/pitch against blacklist + memory."""

    blocked: bool
    reasons: list[str] = field(default_factory=list)
    matched_blacklist: list[str] = field(default_factory=list)
    matched_episodes: list[str] = field(default_factory=list)
    matched_image_urls: list[str] = field(default_factory=list)


class SupabaseEditorialClient:
    """Resilient REST/RPC client for Athar editorial memory & approval gate."""

    def __init__(
        self,
        supabase_url: str | None = None,
        service_role_key: str | None = None,
        *,
        timeout_sec: float = DEFAULT_TIMEOUT_SEC,
        max_retries: int = DEFAULT_MAX_RETRIES,
        backoff_schedule: tuple[float, ...] = DEFAULT_BACKOFF_SCHEDULE,
        transport: httpx.BaseTransport | None = None,
        sleep_fn: Callable[[float], None] | None = None,
    ) -> None:
        self.supabase_url = (
            supabase_url
            if supabase_url is not None
            else os.environ.get("SUPABASE_URL", "")
        ).strip().rstrip("/")
        self.service_role_key = (
            service_role_key
            if service_role_key is not None
            else os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        ).strip()
        self.timeout_sec = max(1.0, float(timeout_sec))
        self.max_retries = max(1, int(max_retries))
        self.backoff_schedule = tuple(float(x) for x in backoff_schedule)
        self._transport = transport
        self._sleep_fn = sleep_fn if sleep_fn is not None else time.sleep

    @property
    def is_configured(self) -> bool:
        return bool(self.supabase_url and self.service_role_key)

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "apikey": self.service_role_key,
            "Authorization": f"Bearer {self.service_role_key}",
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "application/json",
            "User-Agent": ANTI_CLICHE_USER_AGENT,
        }
        if extra:
            headers.update(extra)
        return headers

    def request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: Any = None,
        extra_headers: dict[str, str] | None = None,
    ) -> Any:
        if not self.is_configured:
            raise RuntimeError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured."
            )
        url = f"{self.supabase_url}/{path.lstrip('/')}"
        timeout = httpx.Timeout(
            connect=min(5.0, self.timeout_sec),
            read=self.timeout_sec,
            write=min(5.0, self.timeout_sec),
            pool=min(5.0, self.timeout_sec),
        )
        last_exc: Exception | None = None
        with httpx.Client(timeout=timeout, transport=self._transport) as client:
            for attempt in range(self.max_retries):
                try:
                    resp = client.request(
                        method=method.upper(),
                        url=url,
                        params=params,
                        json=json_body,
                        headers=self._headers(extra_headers),
                    )
                    if resp.status_code in TRANSIENT_HTTP_STATUSES:
                        last_exc = RuntimeError(
                            f"Supabase {method} {path} transient HTTP {resp.status_code}: {resp.text[:300]}"
                        )
                        if attempt < self.max_retries - 1:
                            delay = self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                            self._sleep_fn(max(0.0, delay))
                            continue
                        raise last_exc
                    if resp.status_code >= 400:
                        raise RuntimeError(
                            f"Supabase {method} {path} failed ({resp.status_code}): {resp.text[:400]}"
                        )
                    if not resp.text.strip():
                        return None
                    return resp.json()
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    last_exc = exc
                    if attempt < self.max_retries - 1:
                        delay = self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                        self._sleep_fn(max(0.0, delay))
                        continue
                    raise RuntimeError(f"Supabase {method} {path} network error: {exc}") from exc
        raise last_exc or RuntimeError(f"Supabase {method} {path} failed")

    def upload_storage_file(
        self,
        local_file: str | Path,
        object_path: str,
        *,
        bucket: str = "athar-outputs",
        content_type: str = "image/png",
    ) -> str:
        """Upload a local artifact (such as Contact Sheet 3x3 PNG) to Supabase Storage."""
        if not self.is_configured:
            raise RuntimeError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured."
            )
        file_path = Path(local_file)
        if not file_path.is_file():
            raise FileNotFoundError(f"Storage upload file not found: {file_path}")
        raw_bytes = file_path.read_bytes()
        quoted_obj = urllib.parse.quote(object_path.lstrip("/"), safe="/")
        url = f"{self.supabase_url}/storage/v1/object/{bucket}/{quoted_obj}"
        timeout = httpx.Timeout(
            connect=min(5.0, self.timeout_sec),
            read=max(30.0, self.timeout_sec),
            write=max(30.0, self.timeout_sec),
            pool=min(5.0, self.timeout_sec),
        )
        headers = {
            "apikey": self.service_role_key,
            "Authorization": f"Bearer {self.service_role_key}",
            "Content-Type": content_type,
            "x-upsert": "true",
            "cache-control": "60",
            "User-Agent": ANTI_CLICHE_USER_AGENT,
        }
        last_exc: Exception | None = None
        with httpx.Client(timeout=timeout, transport=self._transport) as client:
            for attempt in range(self.max_retries):
                try:
                    resp = client.post(url, content=raw_bytes, headers=headers)
                    if resp.status_code in TRANSIENT_HTTP_STATUSES:
                        last_exc = RuntimeError(
                            f"Storage upload transient HTTP {resp.status_code}: {resp.text[:300]}"
                        )
                        if attempt < self.max_retries - 1:
                            delay = self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                            self._sleep_fn(max(0.0, delay))
                            continue
                        raise last_exc
                    if resp.status_code >= 400:
                        raise RuntimeError(
                            f"Storage upload failed ({resp.status_code}): {resp.text[:400]}"
                        )
                    return f"{self.supabase_url}/storage/v1/object/public/{bucket}/{quoted_obj}"
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    last_exc = exc
                    if attempt < self.max_retries - 1:
                        delay = self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                        self._sleep_fn(max(0.0, delay))
                        continue
                    raise RuntimeError(f"Storage upload network error: {exc}") from exc
        raise last_exc or RuntimeError(f"Storage upload failed for {object_path}")

    def upload_contact_sheet(
        self,
        local_file: str | Path,
        *,
        slug: str,
        episode_id: str | None = None,
        book_slug: str = "standalone",
        bucket: str = "athar-outputs",
    ) -> str:
        """Upload Contact Sheet 3x3 PNG under `episodes/<book_slug>/<episode_id>/renders/`."""
        safe_book = re.sub(r"[^a-z0-9._-]+", "-", (book_slug or "standalone").lower()).strip("-") or "standalone"
        safe_ep = re.sub(r"[^a-zA-Z0-9._-]+", "-", str(episode_id or slug or "episode").strip()).strip("-") or "episode"
        obj_path = f"episodes/{safe_book}/{safe_ep}/renders/contact_sheet_3x3.png"
        return self.upload_storage_file(
            local_file,
            obj_path,
            bucket=bucket,
            content_type="image/png",
        )

    def save_critic_council_report(self, report: Any) -> dict[str, Any] | None:
        """Persist a 3-Tier Critic Council report into `public.critic_council_reports`."""
        if not self.is_configured:
            return None
        if hasattr(report, "to_supabase_row") and callable(report.to_supabase_row):
            row = report.to_supabase_row()
        elif isinstance(report, dict):
            row = {
                "episode_number": report.get("episode_number"),
                "pitch_id": report.get("pitch_id"),
                "blueprint": str(report.get("blueprint") or "athar_tiktok_ar"),
                "overall_passed": bool(report.get("overall_passed", report.get("passed", False))),
                "retries_used": int(report.get("retries_used") or 0),
                "script_critic_report": report.get("script_critic_report") or report.get("script_critic") or {},
                "code_guard_report": report.get("code_guard_report") or report.get("code_guard") or {},
                "visual_critic_report": report.get("visual_critic_report") or report.get("visual_critic") or {},
                "applied_repairs": report.get("applied_repairs") or [],
                "contact_sheet_url": report.get("contact_sheet_url"),
                "vision_fallback_used": bool(report.get("vision_fallback_used", False)),
            }
        else:
            raise TypeError(f"Unsupported critic council report type: {type(report).__name__}")

        if not isinstance(row, dict):
            raise TypeError(f"Unsupported critic council report row type: {type(row).__name__}")

        import uuid as _uuid

        try:
            res = self.request(
                "POST",
                "rest/v1/critic_council_reports",
                json_body=row,
                extra_headers={"Prefer": "return=representation"},
            )
        except RuntimeError as exc:
            err_low = str(exc).lower()
            raw_pitch_id = row.get("pitch_id")
            is_invalid_uuid = False
            if raw_pitch_id is not None:
                try:
                    _uuid.UUID(str(raw_pitch_id).strip())
                except Exception:
                    is_invalid_uuid = True
            if row.get("pitch_id") is not None and (
                is_invalid_uuid
                or "pitch_id" in err_low
                or "foreign key" in err_low
                or "23503" in err_low
                or "22p02" in err_low
                or "invalid input syntax for type uuid" in err_low
            ):
                fallback_row = dict(row)
                fallback_row["pitch_id"] = None
                res = self.request(
                    "POST",
                    "rest/v1/critic_council_reports",
                    json_body=fallback_row,
                    extra_headers={"Prefer": "return=representation"},
                )
            else:
                raise
        if isinstance(res, list) and res and isinstance(res[0], dict):
            return res[0]
        if isinstance(res, dict):
            return res
        return None


def extract_image_urls_from_episode(ep: dict[str, Any]) -> list[str]:
    """Collect all image URLs/paths referenced by an episode row."""
    urls: list[str] = []
    seen: set[str] = set()

    def _add(val: Any) -> None:
        raw = str(val or "").strip()
        if not raw:
            return
        if raw.startswith(("http://", "https://")) or "/" in raw:
            norm = normalize_image_url(raw)
            if norm and norm not in seen:
                seen.add(norm)
                urls.append(raw)

    for top_key in ("cover_url", "cover_a_url", "cover_b_url"):
        _add(ep.get(top_key))

    sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
    _add(sj.get("coverAHeroPath"))
    _add(sj.get("bookCoverPath"))
    covers = sj.get("covers") if isinstance(sj.get("covers"), dict) else {}
    for ck in ("coverAUrl", "coverBUrl", "coverUrl"):
        _add(covers.get(ck))

    for url_item in sj.get("used_image_urls") or []:
        _add(url_item)

    for sc in sj.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        for sk in ("mediaUrl", "source_url", "image_url", "mediaPath", "bookCoverPath"):
            _add(sc.get(sk))
        for asset in sc.get("assets") or []:
            if isinstance(asset, dict):
                for ak in ("source_url", "url", "mediaUrl", "localPath"):
                    _add(asset.get(ak))

    for tm in ep.get("timeline_map") or sj.get("timeline_map") or []:
        if isinstance(tm, dict):
            _add(tm.get("image_asset_path"))

    return urls


def _episode_row_to_memory_record(ep: dict[str, Any]) -> EpisodeMemoryRecord:
    sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
    dna = ep.get("episode_dna") if isinstance(ep.get("episode_dna"), dict) else (
        sj.get("episode_dna") if isinstance(sj.get("episode_dna"), dict) else {}
    )
    meta = sj.get("metadata") if isinstance(sj.get("metadata"), dict) else {}

    title = str(ep.get("title") or sj.get("title") or "").strip()
    story_or_book = " ".join(
        part
        for part in (
            str(dna.get("book_title_ar") or sj.get("book_title_ar") or "").strip(),
            str(sj.get("book_title_en") or "").strip(),
            str(sj.get("story_source") or dna.get("story_source") or "").strip(),
            str(ep.get("book_slug") or sj.get("book_slug") or "").strip(),
        )
        if part and part != "أفكار ومفاهيم مستقلة" and part != "standalone"
    ).strip()

    scene_entities = [
        str(sc.get("entity_name") or "").strip()
        for sc in (sj.get("scenes") or [])
        if isinstance(sc, dict) and str(sc.get("entity_name") or "").strip()
    ]
    person_or_author = " ".join(
        part
        for part in (
            str(meta.get("author") or "").strip(),
            str(sj.get("author_ar") or "").strip(),
            str(sj.get("author_en") or "").strip(),
            *scene_entities,
        )
        if part
    ).strip()

    core_thesis = " ".join(
        part
        for part in (
            title,
            str(dna.get("psychological_angle") or "").strip(),
            str(dna.get("topic_summary") or "").strip(),
            str(ep.get("user_prompt") or "").strip(),
        )
        if part
    ).strip()

    raw_fn = ep.get("file_number") or sj.get("file_number") or dna.get("file_number")
    try:
        fn_int = int(raw_fn) if raw_fn is not None and int(raw_fn) > 0 else None
    except Exception:
        fn_int = None

    return EpisodeMemoryRecord(
        episode_id=str(ep.get("id") or ep.get("slug") or ""),
        title=title,
        story_or_book=story_or_book,
        person_or_author=person_or_author,
        core_thesis=core_thesis,
        file_number=fn_int,
        image_urls=extract_image_urls_from_episode(ep),
    )


class AntiClicheMemory:
    """Loads active blacklist + last-15 episodes from Supabase and blocks repetition."""

    def __init__(
        self,
        client: SupabaseEditorialClient | None = None,
        *,
        blacklist_terms: Sequence[str] | None = None,
        recent_episodes: Sequence[EpisodeMemoryRecord] | None = None,
        episode_window: int = 15,
    ) -> None:
        self.client = client or SupabaseEditorialClient()
        self.episode_window = max(1, int(episode_window))
        self._explicit_blacklist = list(blacklist_terms) if blacklist_terms is not None else None
        self._explicit_episodes = list(recent_episodes) if recent_episodes is not None else None
        self._cached_blacklist: list[str] | None = None
        self._cached_episodes: list[EpisodeMemoryRecord] | None = None

    def load_blacklist(self, *, force_refresh: bool = False) -> list[str]:
        """Load active blacklist terms from Supabase `editorial_blacklist` with seed fallback."""
        if self._explicit_blacklist is not None:
            return list(self._explicit_blacklist)
        if self._cached_blacklist is not None and not force_refresh:
            return list(self._cached_blacklist)

        merged: list[str] = list(DEFAULT_BLACKLIST_TERMS)
        seen_norm = {normalize_editorial_text(t) for t in merged}

        if self.client.is_configured:
            try:
                rows = self.client.request(
                    "GET",
                    "rest/v1/editorial_blacklist",
                    params={"active": "eq.true", "select": "id,term,category,active,notes"},
                )
                if isinstance(rows, list):
                    for row in rows:
                        if not isinstance(row, dict):
                            continue
                        if row.get("active") is False:
                            continue
                        term = str(row.get("term") or "").strip()
                        norm = normalize_editorial_text(term)
                        if term and norm and norm not in seen_norm:
                            seen_norm.add(norm)
                            merged.append(term)
            except Exception as exc:
                _LOGGER.warning(
                    "editorial_blacklist query failed transiently; enforcing default blacklist (%s)",
                    exc,
                )

        self._cached_blacklist = merged
        return list(merged)

    def load_last_episodes(self, *, force_refresh: bool = False) -> list[EpisodeMemoryRecord]:
        """Load the last N (default 15) episodes from Supabase `episodes`."""
        if self._explicit_episodes is not None:
            return list(self._explicit_episodes[: self.episode_window])
        if self._cached_episodes is not None and not force_refresh:
            return list(self._cached_episodes)

        records: list[EpisodeMemoryRecord] = []
        if self.client.is_configured:
            for select_cols in (
                "id,slug,title,user_prompt,book_slug,file_number,cover_url,script_json,episode_dna,timeline_map,created_at",
                "id,slug,title,user_prompt,script_json,created_at",
            ):
                try:
                    rows = self.client.request(
                        "GET",
                        "rest/v1/episodes",
                        params={
                            "select": select_cols,
                            "order": "created_at.desc",
                            "limit": str(self.episode_window),
                        },
                    )
                    if isinstance(rows, list):
                        records = [
                            _episode_row_to_memory_record(row)
                            for row in rows[: self.episode_window]
                            if isinstance(row, dict)
                        ]
                        break
                except Exception as exc:
                    _LOGGER.warning("Last-15 episodes query attempt failed: %s", exc)
                    continue

        self._cached_episodes = records
        return list(records)

    def get_used_image_urls(self) -> set[str]:
        """Return normalized set of all image URLs used in the last 15 episodes."""
        used: set[str] = set()
        for ep in self.load_last_episodes():
            for url in ep.image_urls:
                norm = normalize_image_url(url)
                if norm:
                    used.add(norm)
        return used

    def is_image_url_used(self, url: str | None) -> bool:
        norm = normalize_image_url(url)
        if not norm:
            return False
        return norm in self.get_used_image_urls()

    def filter_unused_image_urls(self, candidate_urls: Iterable[str]) -> list[str]:
        used = self.get_used_image_urls()
        return [
            u for u in candidate_urls
            if normalize_image_url(u) and normalize_image_url(u) not in used
        ]

    def check_candidate(
        self,
        *,
        title: str = "",
        summary: str = "",
        story_source: str = "",
        author: str = "",
        image_urls: Iterable[str] = (),
    ) -> RepetitionCheckResult:
        """
        Check a candidate FactSeed or Pitch against:
        1) Active cliché blacklist
        2) Last 15 episodes (story/book, person/author, core thesis, image URLs)
        """
        blacklist = self.load_blacklist()
        combined_text = " ".join(p for p in (title, summary, story_source, author) if p).strip()
        is_bl, matched_bl = is_blacklisted(combined_text, blacklist)

        reasons: list[str] = []
        if is_bl:
            reasons.append(f"Blocked by editorial_blacklist: {', '.join(matched_bl)}")

        matched_eps: list[str] = []
        matched_imgs: list[str] = []

        episodes = self.load_last_episodes()
        cand_norm_story = normalize_editorial_text(story_source or title)
        cand_norm_author = normalize_editorial_text(author)
        cand_thesis = f"{title} {summary}".strip()

        used_img_norm = set()
        for ep in episodes:
            for u in ep.image_urls:
                nu = normalize_image_url(u)
                if nu:
                    used_img_norm.add(nu)

            ep_label = ep.title or ep.episode_id or "previous-episode"
            ep_story_norm = normalize_editorial_text(ep.story_or_book or ep.title)
            ep_author_norm = normalize_editorial_text(ep.person_or_author)

            # 1) Story / book overlap
            if cand_norm_story and ep_story_norm:
                if (
                    cand_norm_story == ep_story_norm
                    or (len(ep_story_norm) >= 6 and ep_story_norm in cand_norm_story)
                    or (len(cand_norm_story) >= 6 and cand_norm_story in ep_story_norm)
                    or _token_similarity(cand_norm_story, ep_story_norm) >= 0.55
                ):
                    reasons.append(f"Repeats story/book from recent episode '{ep_label}'")
                    matched_eps.append(ep.episode_id or ep_label)
                    continue

            # 2) Person / author overlap
            if cand_norm_author and ep_author_norm:
                author_tokens = _meaningful_tokens(cand_norm_author)
                ep_author_tokens = _meaningful_tokens(ep_author_norm)
                if (
                    cand_norm_author == ep_author_norm
                    or (len(cand_norm_author) >= 5 and cand_norm_author in ep_author_norm)
                    or (len(ep_author_norm) >= 5 and ep_author_norm in cand_norm_author)
                    or (author_tokens and ep_author_tokens and len(author_tokens & ep_author_tokens) >= min(2, len(author_tokens)))
                ):
                    reasons.append(f"Repeats person/author '{author}' from recent episode '{ep_label}'")
                    matched_eps.append(ep.episode_id or ep_label)
                    continue

            # 3) Core thesis / main idea overlap
            sim = _token_similarity(cand_thesis, ep.core_thesis)
            if sim >= 0.48:
                reasons.append(
                    f"Repeats core idea (similarity={sim:.2f}) from recent episode '{ep_label}'"
                )
                matched_eps.append(ep.episode_id or ep_label)

        for img_url in image_urls:
            norm_u = normalize_image_url(img_url)
            if norm_u and norm_u in used_img_norm:
                matched_imgs.append(img_url)
                reasons.append(f"Image URL already used in last {self.episode_window} episodes: {img_url}")

        return RepetitionCheckResult(
            blocked=bool(reasons),
            reasons=reasons,
            matched_blacklist=matched_bl,
            matched_episodes=matched_eps,
            matched_image_urls=matched_imgs,
        )

    def filter_fact_seeds(
        self,
        seeds: Sequence[FactSeed],
    ) -> tuple[list[FactSeed], list[dict[str, Any]]]:
        """Filter FactSeeds through blacklist and last-15 episodes memory."""
        accepted: list[FactSeed] = []
        rejected: list[dict[str, Any]] = []
        for seed in seeds:
            check = self.check_candidate(
                title=seed.title,
                summary=seed.verified_summary,
                story_source=seed.title,
                author=" ".join(seed.authors),
                image_urls=[seed.image_url] if seed.image_url else (),
            )
            if check.blocked:
                rejected.append(
                    {
                        "title": seed.title,
                        "source_url": seed.source_url,
                        "reasons": check.reasons,
                    }
                )
            else:
                accepted.append(seed)
        return accepted, rejected


def allocate_next_episode_number(
    client: SupabaseEditorialClient | None = None,
    *,
    offline_baseline: int | None = None,
) -> int:
    """
    Concurrency-safe sequential episode/file number allocation via Supabase RPC
    `next_episode_number()`. Uses PostgreSQL sequence `episode_file_number_seq`
    so parallel workflow runs never collide.
    """
    supa = client or SupabaseEditorialClient()
    if supa.is_configured:
        raw = supa.request("POST", "rest/v1/rpc/next_episode_number", json_body={})
        if isinstance(raw, int):
            if raw > 0:
                return raw
        elif isinstance(raw, dict):
            val = raw.get("next_episode_number")
            if isinstance(val, int) and val > 0:
                return val
        elif isinstance(raw, list) and raw:
            first = raw[0]
            if isinstance(first, int) and first > 0:
                return first
            if isinstance(first, dict) and isinstance(first.get("next_episode_number"), int):
                return int(first["next_episode_number"])
        raise RuntimeError(f"Unexpected response from next_episode_number() RPC: {raw!r}")

    global _LOCAL_SEQ_COUNTER
    with _LOCAL_SEQ_LOCK:
        if offline_baseline is not None and offline_baseline > _LOCAL_SEQ_COUNTER:
            _LOCAL_SEQ_COUNTER = int(offline_baseline)
        _LOCAL_SEQ_COUNTER += 1
        return _LOCAL_SEQ_COUNTER
