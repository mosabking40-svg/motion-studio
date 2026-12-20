"""Zero-cost Rare-Fact Hunter using Wikipedia REST API + arXiv + PsycArXiv.

Never substitutes hardcoded static topic lists for live API queries. Uses `httpx`
with descriptive `User-Agent`, explicit timeouts, bounded retries with backoff,
and clean HTML/XML sanitization returning typed `FactSeed` objects.
"""

from __future__ import annotations

from datetime import datetime, timezone
import html
import logging
import re
import time
from typing import Any, Callable, Literal, Sequence
import urllib.parse
import xml.etree.ElementTree as ET

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine.editorial.content_constitution import (
    PillarTag,
    get_pillar_definition,
    validate_pillar_tag,
)

_LOGGER = logging.getLogger(__name__)

FACT_HUNTER_USER_AGENT: str = (
    "AtharEditorialEngine/2.0 (https://github.com/mosabking40-svg/motion-studio; "
    "research-fact-hunter)"
)

WIKIPEDIA_REST_SEARCH_URL = "https://en.wikipedia.org/w/rest.php/v1/search/page"
WIKIPEDIA_REST_SUMMARY_URL = "https://en.wikipedia.org/api/rest_v1/page/summary"
WIKIPEDIA_ACTION_API_URL = "https://en.wikipedia.org/w/api.php"
WIKIQUOTE_ACTION_API_URL = "https://en.wikiquote.org/w/api.php"
WIKIMEDIA_COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php"
ARXIV_API_URL = "https://export.arxiv.org/api/query"
PSYCARXIV_API_URL = "https://api.osf.io/v2/preprints/"

DEFAULT_TIMEOUT_SEC = 12.0
DEFAULT_MAX_RETRIES = 3
DEFAULT_BACKOFF_SCHEDULE: tuple[float, ...] = (0.75, 2.0, 4.5)
TRANSIENT_HTTP_STATUSES = frozenset({429, 500, 502, 503, 504})

_ATOM_NS = {"atom": "http://www.w3.org/2005/Atom"}
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\s+")
_PERCENT_OR_METRIC_RE = re.compile(
    r"\b(\d{1,4}(?:[.,]\d+)?(?:\s*%|\s+(?:percent|volts?|ms|seconds?|minutes?|hours?|days?|years?|participants?|subjects?|people|million|billion|guilders?|pounds?|dollars?)\b))",
    re.IGNORECASE,
)
_CURRENCY_RE = re.compile(
    r"(?:[$£€]\s*\d+(?:[.,]\d+)?(?:\s*(?:thousand|million|billion|trillion|[BMK]))?|\b\d+(?:[.,]\d+)?\s*(?:million|billion|thousand|trillion)?\s*(?:dollars?|pounds?|euros?|guilders?|florins?|percent|%)\b)",
    re.IGNORECASE,
)
_YEAR_RE = re.compile(r"\b(1[4-9]\d{2}|20[0-2]\d)\b")
_UNSAFE_XML_RE = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


SourceProvider = Literal["wikipedia", "arxiv", "psycarxiv", "wikiquote", "wikimedia"]


class NumericalContrast(BaseModel):
    """Exact numerical figure, date, currency, or ratio extracted from a primary source."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    value: str = Field(..., min_length=1)
    context: str = Field(..., min_length=5)
    source_url: str = Field(..., min_length=8)
    source_provider: SourceProvider


class HistoricalQuoteRecord(BaseModel):
    """Verified historical quote or archival record from Wikiquote / Wikimedia."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    quote: str = Field(..., min_length=10)
    attribution: str = Field(..., min_length=2)
    source_url: str = Field(..., min_length=8)
    year_or_context: str = ""
    source_provider: Literal["wikiquote", "wikimedia"] = "wikiquote"


class SourceDossier(BaseModel):
    """Structured primary-source dossier handed to the Hunter -> Writer -> Executioner loop."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    topic_query: str = Field(..., min_length=2)
    pillar_tag: PillarTag
    generated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    )
    verified_facts: list[FactSeed] = Field(default_factory=list)
    numerical_contrasts: list[NumericalContrast] = Field(default_factory=list)
    historical_quotes: list[HistoricalQuoteRecord] = Field(default_factory=list)
    authoritative_anchors: list[FactSeed] = Field(default_factory=list)
    source_urls: list[str] = Field(default_factory=list)
    provider_counts: dict[str, int] = Field(default_factory=dict)
    has_authoritative_anchor: bool = False

    @field_validator("pillar_tag", mode="before")
    @classmethod
    def _validate_dossier_pillar(cls, value: Any) -> PillarTag:
        return validate_pillar_tag(str(value or ""))


class FactSeed(BaseModel):
    """Validated, typed documentary fact seed sourced from free public APIs."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    title: str = Field(..., min_length=2)
    verified_summary: str = Field(..., min_length=20)
    source_url: str = Field(..., min_length=8)
    source_provider: SourceProvider
    year_or_figure: str = Field(..., min_length=1)
    pillar_tag: PillarTag
    authors: list[str] = Field(default_factory=list)
    image_url: str | None = None
    raw_tags: list[str] = Field(default_factory=list)

    @field_validator("pillar_tag", mode="before")
    @classmethod
    def _validate_pillar(cls, value: Any) -> PillarTag:
        return validate_pillar_tag(str(value or ""))

    @field_validator("source_url")
    @classmethod
    def _validate_url(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned.startswith(("http://", "https://")):
            raise ValueError(f"source_url must be http(s), got {cleaned!r}")
        return cleaned


def sanitize_markup_text(raw: str | None) -> str:
    """Strip HTML/XML tags, decode entities, and normalize whitespace cleanly."""
    if not raw:
        return ""
    unescaped = html.unescape(str(raw))
    no_tags = _HTML_TAG_RE.sub(" ", unescaped)
    no_ctrl = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", no_tags)
    return _WHITESPACE_RE.sub(" ", no_ctrl).strip()


def extract_year_or_figure(*texts: str | None, fallback_date: str | None = None) -> str:
    """Extract a concrete year or empirical figure from text/metadata."""
    combined = " ".join(sanitize_markup_text(t) for t in texts if t)
    m_fig = _PERCENT_OR_METRIC_RE.search(combined)
    if m_fig:
        return _WHITESPACE_RE.sub(" ", m_fig.group(1)).strip()
    m_year = _YEAR_RE.search(combined)
    if m_year:
        return m_year.group(1)
    if fallback_date:
        m_fb = _YEAR_RE.search(str(fallback_date))
        if m_fb:
            return m_fb.group(1)
    return "documented-study"


def parse_wikipedia_summary_response(
    payload: dict[str, Any],
    pillar_tag: str,
) -> FactSeed | None:
    """Deterministically parse a Wikimedia REST `/page/summary/{title}` JSON payload."""
    validated_pillar = validate_pillar_tag(pillar_tag)
    if not isinstance(payload, dict):
        return None
    if payload.get("type") == "disambiguation":
        return None

    title = sanitize_markup_text(payload.get("title") or payload.get("displaytitle"))
    extract = sanitize_markup_text(payload.get("extract") or payload.get("description"))
    if not title or len(extract) < 20:
        return None

    content_urls = payload.get("content_urls") if isinstance(payload.get("content_urls"), dict) else {}
    desktop = content_urls.get("desktop") if isinstance(content_urls.get("desktop"), dict) else {}
    mobile = content_urls.get("mobile") if isinstance(content_urls.get("mobile"), dict) else {}
    encoded_title = urllib.parse.quote(title.replace(" ", "_"), safe="()_-'")
    source_url = str(
        desktop.get("page")
        or mobile.get("page")
        or f"https://en.wikipedia.org/wiki/{encoded_title}"
    ).strip()

    thumb = payload.get("originalimage") if isinstance(payload.get("originalimage"), dict) else payload.get("thumbnail")
    image_url = str(thumb.get("source") or "").strip() if isinstance(thumb, dict) else None
    if image_url and not image_url.startswith(("http://", "https://")):
        image_url = None

    year_or_figure = extract_year_or_figure(
        payload.get("description"),
        extract,
        fallback_date=str(payload.get("timestamp") or ""),
    )
    return FactSeed(
        title=title,
        verified_summary=extract,
        source_url=source_url,
        source_provider="wikipedia",
        year_or_figure=year_or_figure,
        pillar_tag=validated_pillar,
        image_url=image_url,
        raw_tags=[sanitize_markup_text(payload.get("description"))] if payload.get("description") else [],
    )


def parse_wikipedia_search_response(
    payload: dict[str, Any],
    pillar_tag: str,
) -> list[FactSeed]:
    """Deterministically parse a Wikimedia REST `/v1/search/page` JSON payload."""
    validated_pillar = validate_pillar_tag(pillar_tag)
    if not isinstance(payload, dict):
        return []
    pages = payload.get("pages")
    if not isinstance(pages, list):
        return []

    seeds: list[FactSeed] = []
    for page in pages:
        if not isinstance(page, dict):
            continue
        title = sanitize_markup_text(page.get("title"))
        excerpt = sanitize_markup_text(page.get("excerpt"))
        desc = sanitize_markup_text(page.get("description"))
        summary = f"{desc}. {excerpt}".strip(". ") if desc and excerpt else (excerpt or desc)
        if not title or len(summary) < 20:
            continue
        key = str(page.get("key") or title.replace(" ", "_")).strip()
        encoded_key = urllib.parse.quote(key, safe="()_-'/")
        source_url = f"https://en.wikipedia.org/wiki/{encoded_key}"
        thumb = page.get("thumbnail") if isinstance(page.get("thumbnail"), dict) else {}
        thumb_url = str(thumb.get("url") or "").strip()
        if thumb_url.startswith("//"):
            thumb_url = f"https:{thumb_url}"
        seeds.append(
            FactSeed(
                title=title,
                verified_summary=summary,
                source_url=source_url,
                source_provider="wikipedia",
                year_or_figure=extract_year_or_figure(desc, excerpt),
                pillar_tag=validated_pillar,
                image_url=thumb_url if thumb_url.startswith(("http://", "https://")) else None,
                raw_tags=[desc] if desc else [],
            )
        )
    return seeds


def extract_numerical_contrasts(
    seeds: Sequence[FactSeed],
    *,
    max_items: int = 16,
) -> list[NumericalContrast]:
    """Extract concrete years, percentages, currencies, and quantitative deltas from verified facts."""
    contrasts: list[NumericalContrast] = []
    seen_keys: set[tuple[str, str]] = set()
    sentence_split_re = re.compile(r"(?<=[.!?])\s+")

    for seed in seeds:
        sentences = [s.strip() for s in sentence_split_re.split(seed.verified_summary) if s.strip()]
        for sentence in sentences:
            candidates: list[str] = []
            for m in _CURRENCY_RE.finditer(sentence):
                candidates.append(_WHITESPACE_RE.sub(" ", m.group(0)).strip())
            for m in _PERCENT_OR_METRIC_RE.finditer(sentence):
                candidates.append(_WHITESPACE_RE.sub(" ", m.group(1)).strip())
            for m in _YEAR_RE.finditer(sentence):
                candidates.append(m.group(1))

            for val in candidates:
                key = (val.lower(), seed.source_url)
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                contrasts.append(
                    NumericalContrast(
                        value=val,
                        context=sentence[:260],
                        source_url=seed.source_url,
                        source_provider=seed.source_provider,
                    )
                )
                if len(contrasts) >= max_items:
                    return contrasts
    return contrasts


def parse_wikipedia_deep_extract_response(
    payload: dict[str, Any],
    pillar_tag: str,
) -> list[FactSeed]:
    """Deterministically parse MediaWiki Action API `prop=extracts&explaintext=1` deep page extracts."""
    validated_pillar = validate_pillar_tag(pillar_tag)
    if not isinstance(payload, dict):
        return []
    query = payload.get("query")
    if not isinstance(query, dict):
        return []
    pages = query.get("pages")
    if isinstance(pages, dict):
        page_iter = list(pages.values())
    elif isinstance(pages, list):
        page_iter = pages
    else:
        return []

    seeds: list[FactSeed] = []
    for page in page_iter:
        if not isinstance(page, dict) or page.get("missing") is not None:
            continue
        title = sanitize_markup_text(page.get("title"))
        extract = sanitize_markup_text(page.get("extract"))
        if not title or len(extract) < 80:
            continue
        encoded_title = urllib.parse.quote(title.replace(" ", "_"), safe="()_-'")
        source_url = str(page.get("fullurl") or f"https://en.wikipedia.org/wiki/{encoded_title}").strip()
        trimmed_extract = extract[:3200]
        seeds.append(
            FactSeed(
                title=title,
                verified_summary=trimmed_extract,
                source_url=source_url,
                source_provider="wikipedia",
                year_or_figure=extract_year_or_figure(title, trimmed_extract),
                pillar_tag=validated_pillar,
                raw_tags=["deep_extract"],
            )
        )
    return seeds


def parse_wikimedia_quotes_response(
    payload: dict[str, Any],
    pillar_tag: str,
    *,
    provider: Literal["wikiquote", "wikimedia"] = "wikiquote",
) -> list[HistoricalQuoteRecord]:
    """Deterministically parse Wikiquote / Wikimedia Commons historical quotes & archival records."""
    _ = validate_pillar_tag(pillar_tag)
    if not isinstance(payload, dict):
        return []
    query = payload.get("query")
    if not isinstance(query, dict):
        return []
    pages = query.get("pages")
    if isinstance(pages, dict):
        page_iter = list(pages.values())
    elif isinstance(pages, list):
        page_iter = pages
    else:
        return []

    records: list[HistoricalQuoteRecord] = []
    for page in page_iter:
        if not isinstance(page, dict) or page.get("missing") is not None:
            continue
        attribution = sanitize_markup_text(page.get("title")) or "Historical Record"
        extract = str(page.get("extract") or "")
        ext_meta = ""
        image_info = page.get("imageinfo")
        if not extract and isinstance(image_info, list) and image_info and isinstance(image_info[0], dict):
            md = image_info[0].get("extmetadata") if isinstance(image_info[0].get("extmetadata"), dict) else {}
            desc_val = (md.get("ImageDescription") or {}).get("value") if isinstance(md.get("ImageDescription"), dict) else ""
            date_val = (md.get("DateTimeOriginal") or {}).get("value") if isinstance(md.get("DateTimeOriginal"), dict) else ""
            ext_meta = sanitize_markup_text(date_val)
            extract = sanitize_markup_text(desc_val)

        if not extract:
            continue

        encoded_title = urllib.parse.quote(attribution.replace(" ", "_"), safe="()_-':")
        default_base = (
            "https://en.wikiquote.org/wiki/" if provider == "wikiquote" else "https://commons.wikimedia.org/wiki/"
        )
        source_url = str(page.get("fullurl") or f"{default_base}{encoded_title}").strip()
        if not source_url.startswith(("http://", "https://")):
            continue

        # Extract meaningful quote/record lines (filtering section headings & tiny fragments)
        lines = [
            sanitize_markup_text(ln.lstrip("*-• \t"))
            for ln in extract.splitlines()
            if ln.strip() and not ln.strip().startswith("==")
        ]
        if not lines:
            lines = [sanitize_markup_text(extract)]
        for ln in lines:
            if len(ln) < 25 or len(ln) > 360:
                continue
            if ln.lower().startswith(("see also", "external links", "references", "category:")):
                continue
            year_match = _YEAR_RE.search(ln) or _YEAR_RE.search(ext_meta)
            records.append(
                HistoricalQuoteRecord(
                    quote=ln,
                    attribution=attribution,
                    source_url=source_url,
                    year_or_context=year_match.group(1) if year_match else ext_meta[:60],
                    source_provider=provider,
                )
            )
            if len(records) >= 8:
                return records
    return records


def parse_wikipedia_rest_response(
    payload: dict[str, Any],
    pillar_tag: str,
) -> list[FactSeed]:
    """Parse either a Wikipedia REST summary JSON object or REST search JSON payload."""
    if not isinstance(payload, dict):
        return []
    if "pages" in payload:
        return parse_wikipedia_search_response(payload, pillar_tag)
    single = parse_wikipedia_summary_response(payload, pillar_tag)
    return [single] if single is not None else []


def parse_arxiv_atom_xml(xml_text: str, pillar_tag: str) -> list[FactSeed]:
    """Deterministically parse an arXiv Atom XML response into FactSeed objects."""
    validated_pillar = validate_pillar_tag(pillar_tag)
    raw = (xml_text or "").strip()
    if not raw or _UNSAFE_XML_RE.search(raw):
        return []

    root = ET.fromstring(raw)
    seeds: list[FactSeed] = []
    for entry in root.findall("atom:entry", _ATOM_NS):
        title = sanitize_markup_text(entry.findtext("atom:title", default="", namespaces=_ATOM_NS))
        summary = sanitize_markup_text(entry.findtext("atom:summary", default="", namespaces=_ATOM_NS))
        if not title or len(summary) < 20:
            continue

        source_url = ""
        for link in entry.findall("atom:link", _ATOM_NS):
            href = str(link.attrib.get("href") or "").strip()
            rel = str(link.attrib.get("rel") or "").strip()
            if href.startswith(("http://", "https://")) and (rel == "alternate" or not source_url):
                source_url = href
                if rel == "alternate":
                    break
        if not source_url:
            raw_id = sanitize_markup_text(entry.findtext("atom:id", default="", namespaces=_ATOM_NS))
            if raw_id.startswith(("http://", "https://")):
                source_url = raw_id
        if not source_url:
            continue

        published = sanitize_markup_text(entry.findtext("atom:published", default="", namespaces=_ATOM_NS))
        authors = [
            sanitize_markup_text(a.findtext("atom:name", default="", namespaces=_ATOM_NS))
            for a in entry.findall("atom:author", _ATOM_NS)
        ]
        authors = [a for a in authors if a]
        categories = [
            str(cat.attrib.get("term") or "").strip()
            for cat in entry.findall("atom:category", _ATOM_NS)
            if str(cat.attrib.get("term") or "").strip()
        ]
        seeds.append(
            FactSeed(
                title=title,
                verified_summary=summary,
                source_url=source_url,
                source_provider="arxiv",
                year_or_figure=extract_year_or_figure(title, summary, fallback_date=published),
                pillar_tag=validated_pillar,
                authors=authors,
                raw_tags=categories,
            )
        )
    return seeds


def parse_psycarxiv_json(payload: dict[str, Any], pillar_tag: str) -> list[FactSeed]:
    """Deterministically parse a PsycArXiv / OSF v2 preprints JSON response."""
    validated_pillar = validate_pillar_tag(pillar_tag)
    if not isinstance(payload, dict):
        return []
    items = payload.get("data")
    if not isinstance(items, list):
        return []

    seeds: list[FactSeed] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        attrs = item.get("attributes") if isinstance(item.get("attributes"), dict) else {}
        links = item.get("links") if isinstance(item.get("links"), dict) else {}
        title = sanitize_markup_text(attrs.get("title"))
        summary = sanitize_markup_text(attrs.get("description") or attrs.get("abstract"))
        if not title or len(summary) < 20:
            continue

        item_id = str(item.get("id") or "").strip()
        source_url = str(
            links.get("html")
            or links.get("preprint_doi")
            or (f"https://osf.io/preprints/psyarxiv/{item_id}" if item_id else "")
        ).strip()
        if not source_url.startswith(("http://", "https://")):
            continue

        date_pub = str(attrs.get("date_published") or attrs.get("date_created") or "")
        raw_tags = [
            sanitize_markup_text(str(t))
            for t in (attrs.get("tags") or [])
            if sanitize_markup_text(str(t))
        ]
        seeds.append(
            FactSeed(
                title=title,
                verified_summary=summary,
                source_url=source_url,
                source_provider="psycarxiv",
                year_or_figure=extract_year_or_figure(title, summary, fallback_date=date_pub),
                pillar_tag=validated_pillar,
                raw_tags=raw_tags[:8],
            )
        )
    return seeds


class RareFactHunter:
    """Resilient $0 public-API fact hunter querying Wikipedia REST, arXiv, and PsycArXiv."""

    def __init__(
        self,
        *,
        timeout_sec: float = DEFAULT_TIMEOUT_SEC,
        max_retries: int = DEFAULT_MAX_RETRIES,
        backoff_schedule: tuple[float, ...] = DEFAULT_BACKOFF_SCHEDULE,
        user_agent: str = FACT_HUNTER_USER_AGENT,
        transport: httpx.BaseTransport | None = None,
        sleep_fn: Callable[[float], None] | None = None,
    ) -> None:
        self.timeout_sec = max(1.0, float(timeout_sec))
        self.max_retries = max(1, int(max_retries))
        self.backoff_schedule = tuple(float(x) for x in backoff_schedule)
        self.user_agent = user_agent
        self._transport = transport
        self._sleep_fn = sleep_fn if sleep_fn is not None else time.sleep

    def _build_client(self) -> httpx.Client:
        timeout = httpx.Timeout(
            connect=min(5.0, self.timeout_sec),
            read=self.timeout_sec,
            write=min(5.0, self.timeout_sec),
            pool=min(5.0, self.timeout_sec),
        )
        headers = {
            "User-Agent": self.user_agent,
            "Accept-Encoding": "gzip, deflate",
        }
        return httpx.Client(
            timeout=timeout,
            headers=headers,
            follow_redirects=True,
            transport=self._transport,
        )

    def _get_with_retry(
        self,
        client: httpx.Client,
        url: str,
        *,
        params: dict[str, Any] | None = None,
        accept: str = "application/json",
    ) -> httpx.Response:
        last_exc: Exception | None = None
        for attempt in range(self.max_retries):
            try:
                resp = client.get(url, params=params, headers={"Accept": accept})
                if resp.status_code in TRANSIENT_HTTP_STATUSES:
                    last_exc = httpx.HTTPStatusError(
                        f"Transient HTTP {resp.status_code} from {url}",
                        request=resp.request,
                        response=resp,
                    )
                    if attempt < self.max_retries - 1:
                        retry_after = resp.headers.get("Retry-After")
                        delay = (
                            min(10.0, float(retry_after))
                            if retry_after and retry_after.replace(".", "", 1).isdigit()
                            else self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                        )
                        self._sleep_fn(max(0.0, delay))
                        continue
                    raise last_exc
                resp.raise_for_status()
                return resp
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_exc = exc
                if attempt < self.max_retries - 1:
                    delay = self.backoff_schedule[min(attempt, len(self.backoff_schedule) - 1)]
                    self._sleep_fn(max(0.0, delay))
                    continue
                raise
        raise last_exc or RuntimeError(f"GET failed for {url}")

    def fetch_wikipedia_facts(
        self,
        pillar_tag: str,
        *,
        query_override: str | None = None,
        limit: int = 5,
    ) -> list[FactSeed]:
        """Query Wikipedia REST search + REST page summary endpoints."""
        pillar = get_pillar_definition(pillar_tag)
        queries = (query_override.strip(),) if (query_override and query_override.strip()) else pillar.wikipedia_search_queries[:2]
        collected: list[FactSeed] = []
        seen_urls: set[str] = set()

        with self._build_client() as client:
            for query in queries:
                try:
                    search_resp = self._get_with_retry(
                        client,
                        WIKIPEDIA_REST_SEARCH_URL,
                        params={"q": query, "limit": max(1, min(10, int(limit)))},
                        accept="application/json",
                    )
                    search_payload = search_resp.json()
                    pages = search_payload.get("pages") if isinstance(search_payload, dict) else []
                    if not isinstance(pages, list):
                        continue

                    for page in pages[:limit]:
                        if not isinstance(page, dict):
                            continue
                        key = str(page.get("key") or "").strip()
                        seed: FactSeed | None = None
                        if key:
                            encoded_key = urllib.parse.quote(key, safe="()_-'")
                            try:
                                summary_resp = self._get_with_retry(
                                    client,
                                    f"{WIKIPEDIA_REST_SUMMARY_URL}/{encoded_key}",
                                    accept="application/json",
                                )
                                seed = parse_wikipedia_summary_response(summary_resp.json(), pillar.tag)
                            except Exception as exc:
                                _LOGGER.debug("Wikipedia summary lookup warning for %s: %s", key, exc)
                        if seed is None:
                            fallback_seeds = parse_wikipedia_search_response({"pages": [page]}, pillar.tag)
                            seed = fallback_seeds[0] if fallback_seeds else None
                        if seed is not None and seed.source_url not in seen_urls:
                            seen_urls.add(seed.source_url)
                            collected.append(seed)
                except Exception as exc:
                    _LOGGER.warning("Wikipedia REST query failed for '%s': %s", query, exc)
        return collected

    def fetch_arxiv_facts(
        self,
        pillar_tag: str,
        *,
        query_override: str | None = None,
        max_results: int = 5,
    ) -> list[FactSeed]:
        """Query arXiv Atom API for behavioral/cognitive/economic research."""
        pillar = get_pillar_definition(pillar_tag)
        queries = (
            (f"all:{query_override.strip()}",)
            if (query_override and query_override.strip())
            else pillar.arxiv_search_queries[:1]
        )
        collected: list[FactSeed] = []
        seen_urls: set[str] = set()

        with self._build_client() as client:
            for query in queries:
                try:
                    resp = self._get_with_retry(
                        client,
                        ARXIV_API_URL,
                        params={
                            "search_query": query,
                            "start": 0,
                            "max_results": max(1, min(15, int(max_results))),
                            "sortBy": "relevance",
                            "sortOrder": "descending",
                        },
                        accept="application/atom+xml,application/xml,text/xml",
                    )
                    for seed in parse_arxiv_atom_xml(resp.text, pillar.tag):
                        if seed.source_url not in seen_urls:
                            seen_urls.add(seed.source_url)
                            collected.append(seed)
                except Exception as exc:
                    _LOGGER.warning("arXiv query failed for '%s': %s", query, exc)
        return collected

    def fetch_psycarxiv_facts(
        self,
        pillar_tag: str,
        *,
        query_override: str | None = None,
        page_size: int = 5,
    ) -> list[FactSeed]:
        """Query PsycArXiv (OSF Preprints API v2) for psychology preprints."""
        pillar = get_pillar_definition(pillar_tag)
        queries = (
            (query_override.strip(),)
            if (query_override and query_override.strip())
            else pillar.psycarxiv_search_queries[:1]
        )
        collected: list[FactSeed] = []
        seen_urls: set[str] = set()

        with self._build_client() as client:
            for query in queries:
                try:
                    resp = self._get_with_retry(
                        client,
                        PSYCARXIV_API_URL,
                        params={
                            "filter[provider]": "psyarxiv",
                            "filter[title,description]": query,
                            "page[size]": max(1, min(15, int(page_size))),
                        },
                        accept="application/vnd.api+json,application/json",
                    )
                    for seed in parse_psycarxiv_json(resp.json(), pillar.tag):
                        if seed.source_url not in seen_urls:
                            seen_urls.add(seed.source_url)
                            collected.append(seed)
                except Exception as exc:
                    _LOGGER.warning("PsycArXiv query failed for '%s': %s", query, exc)
        return collected

    def fetch_wikipedia_deep_extracts(
        self,
        pillar_tag: str,
        *,
        titles: Sequence[str] = (),
        query_override: str | None = None,
        limit: int = 3,
    ) -> list[FactSeed]:
        """Query English Wikipedia Action API for deep plain-text extracts with dates, names, and figures."""
        pillar = get_pillar_definition(pillar_tag)
        resolved_titles: list[str] = [str(t).strip() for t in titles if str(t or "").strip()]
        collected: list[FactSeed] = []
        seen_urls: set[str] = set()

        with self._build_client() as client:
            if not resolved_titles:
                search_q = (query_override or "").strip() or pillar.wikipedia_search_queries[0]
                try:
                    sr = self._get_with_retry(
                        client,
                        WIKIPEDIA_REST_SEARCH_URL,
                        params={"q": search_q, "limit": max(1, min(6, int(limit)))},
                        accept="application/json",
                    )
                    pages = (sr.json() or {}).get("pages") or []
                    for p in pages:
                        if isinstance(p, dict) and p.get("title"):
                            resolved_titles.append(str(p["title"]).strip())
                except Exception as exc:
                    _LOGGER.warning("Wikipedia deep-extract search failed for '%s': %s", search_q, exc)

            if not resolved_titles:
                return []

            try:
                resp = self._get_with_retry(
                    client,
                    WIKIPEDIA_ACTION_API_URL,
                    params={
                        "action": "query",
                        "format": "json",
                        "prop": "extracts|info",
                        "inprop": "url",
                        "explaintext": "1",
                        "exintro": "0",
                        "exchars": "3500",
                        "redirects": "1",
                        "titles": "|".join(resolved_titles[: max(1, min(5, int(limit)))]),
                    },
                    accept="application/json",
                )
                for seed in parse_wikipedia_deep_extract_response(resp.json(), pillar.tag):
                    if seed.source_url not in seen_urls:
                        seen_urls.add(seed.source_url)
                        collected.append(seed)
            except Exception as exc:
                _LOGGER.warning("Wikipedia deep-extract fetch failed for %s: %s", resolved_titles[:3], exc)
        return collected

    def fetch_wikimedia_quotes(
        self,
        pillar_tag: str,
        *,
        query_override: str | None = None,
        limit: int = 3,
    ) -> list[HistoricalQuoteRecord]:
        """Query free Wikiquote & Wikimedia Commons archival APIs for historical quotes & records."""
        pillar = get_pillar_definition(pillar_tag)
        search_q = (query_override or "").strip() or pillar.wikipedia_search_queries[0]
        records: list[HistoricalQuoteRecord] = []
        seen_quotes: set[str] = set()

        with self._build_client() as client:
            # 1. Wikiquote primary historical quotes
            try:
                search_resp = self._get_with_retry(
                    client,
                    WIKIQUOTE_ACTION_API_URL,
                    params={
                        "action": "query",
                        "format": "json",
                        "list": "search",
                        "srsearch": search_q,
                        "srlimit": max(1, min(4, int(limit))),
                    },
                    accept="application/json",
                )
                hits = ((search_resp.json() or {}).get("query") or {}).get("search") or []
                titles = [str(h["title"]).strip() for h in hits if isinstance(h, dict) and h.get("title")]
                if titles:
                    q_resp = self._get_with_retry(
                        client,
                        WIKIQUOTE_ACTION_API_URL,
                        params={
                            "action": "query",
                            "format": "json",
                            "prop": "extracts|info",
                            "inprop": "url",
                            "explaintext": "1",
                            "exchars": "2200",
                            "redirects": "1",
                            "titles": "|".join(titles[:3]),
                        },
                        accept="application/json",
                    )
                    for rec in parse_wikimedia_quotes_response(q_resp.json(), pillar.tag, provider="wikiquote"):
                        norm_q = rec.quote.lower()[:80]
                        if norm_q not in seen_quotes:
                            seen_quotes.add(norm_q)
                            records.append(rec)
            except Exception as exc:
                _LOGGER.warning("Wikiquote lookup failed for '%s': %s", search_q, exc)

            # 2. Wikimedia Commons historical records metadata fallback/supplement
            if len(records) < 3:
                try:
                    c_resp = self._get_with_retry(
                        client,
                        WIKIMEDIA_COMMONS_API_URL,
                        params={
                            "action": "query",
                            "format": "json",
                            "generator": "search",
                            "gsrnamespace": "6",
                            "gsrsearch": search_q,
                            "gsrlimit": max(1, min(4, int(limit))),
                            "prop": "imageinfo|info",
                            "inprop": "url",
                            "iiprop": "extmetadata",
                        },
                        accept="application/json",
                    )
                    for rec in parse_wikimedia_quotes_response(c_resp.json(), pillar.tag, provider="wikimedia"):
                        norm_q = rec.quote.lower()[:80]
                        if norm_q not in seen_quotes:
                            seen_quotes.add(norm_q)
                            records.append(rec)
                except Exception as exc:
                    _LOGGER.warning("Wikimedia Commons record lookup failed for '%s': %s", search_q, exc)

        return records[:8]

    def build_source_dossier(
        self,
        pillar_tag: str,
        *,
        topic_query: str | None = None,
        per_provider_limit: int = 4,
        require_anchor: bool = False,
    ) -> SourceDossier:
        """
        Assemble a complete verified `SourceDossier` BEFORE script writing by combining:
        - English Wikipedia deep extracts (exact dates, names, financial/historical figures)
        - arXiv behavioral/psychology abstracts
        - PsycArXiv preprints
        - Wikimedia / Wikiquote historical quotes & archival records
        """
        validated = validate_pillar_tag(pillar_tag)
        pillar = get_pillar_definition(validated)
        resolved_topic = (topic_query or "").strip() or pillar.wikipedia_search_queries[0]

        deep_wiki = self.fetch_wikipedia_deep_extracts(
            validated,
            query_override=resolved_topic,
            limit=max(2, min(4, per_provider_limit)),
        )
        base_seeds = self.hunt(
            validated,
            query_override=resolved_topic,
            per_provider_limit=per_provider_limit,
        )
        quotes = self.fetch_wikimedia_quotes(
            validated,
            query_override=resolved_topic,
            limit=max(2, min(4, per_provider_limit)),
        )

        # Prioritize deep extracts first while deduplicating by URL & normalized title
        merged_facts: list[FactSeed] = []
        seen_keys: set[str] = set()
        for seed in [*deep_wiki, *base_seeds]:
            norm_title = re.sub(r"\W+", " ", seed.title.lower()).strip()
            if seed.source_url in seen_keys or (norm_title and norm_title in seen_keys):
                continue
            seen_keys.add(seed.source_url)
            if norm_title:
                seen_keys.add(norm_title)
            merged_facts.append(seed)

        contrasts = extract_numerical_contrasts(merged_facts, max_items=18)

        # Authoritative anchors: deep Wikipedia extracts, arXiv papers, or PsycArXiv studies
        anchors: list[FactSeed] = [
            s
            for s in merged_facts
            if s.source_provider in ("arxiv", "psycarxiv")
            or ("deep_extract" in s.raw_tags)
            or (s.source_provider == "wikipedia" and len(s.verified_summary) >= 120)
        ]

        provider_counts: dict[str, int] = {}
        source_urls: list[str] = []
        seen_urls: set[str] = set()
        for s in merged_facts:
            provider_counts[s.source_provider] = provider_counts.get(s.source_provider, 0) + 1
            if s.source_url not in seen_urls:
                seen_urls.add(s.source_url)
                source_urls.append(s.source_url)
        for q in quotes:
            provider_counts[q.source_provider] = provider_counts.get(q.source_provider, 0) + 1
            if q.source_url not in seen_urls:
                seen_urls.add(q.source_url)
                source_urls.append(q.source_url)

        has_anchor = len(anchors) >= 1
        if require_anchor and not has_anchor:
            raise RuntimeError(
                f"SourceDossier for topic '{resolved_topic}' ({validated}) lacked any authoritative "
                "historical/scientific anchor from Wikipedia, arXiv, or PsycArXiv."
            )

        return SourceDossier(
            topic_query=resolved_topic,
            pillar_tag=validated,
            verified_facts=merged_facts,
            numerical_contrasts=contrasts,
            historical_quotes=quotes,
            authoritative_anchors=anchors[:6],
            source_urls=source_urls,
            provider_counts=provider_counts,
            has_authoritative_anchor=has_anchor,
        )

    def hunt(
        self,
        pillar_tag: str,
        *,
        query_override: str | None = None,
        per_provider_limit: int = 4,
    ) -> list[FactSeed]:
        """
        Query all free providers (Wikipedia REST + arXiv + PsycArXiv) for the requested
        pillar_tag and return deduplicated `FactSeed` objects.
        """
        validated = validate_pillar_tag(pillar_tag)
        wiki_seeds = self.fetch_wikipedia_facts(
            validated, query_override=query_override, limit=per_provider_limit
        )
        arxiv_seeds = self.fetch_arxiv_facts(
            validated, query_override=query_override, max_results=per_provider_limit
        )
        psyc_seeds = self.fetch_psycarxiv_facts(
            validated, query_override=query_override, page_size=per_provider_limit
        )

        merged: list[FactSeed] = []
        seen_keys: set[str] = set()
        for seed in [*wiki_seeds, *arxiv_seeds, *psyc_seeds]:
            norm_title = re.sub(r"\W+", " ", seed.title.lower()).strip()
            if seed.source_url in seen_keys or (norm_title and norm_title in seen_keys):
                continue
            seen_keys.add(seed.source_url)
            if norm_title:
                seen_keys.add(norm_title)
            merged.append(seed)
        return merged


def build_source_dossier(
    pillar_tag: str,
    *,
    topic_query: str | None = None,
    per_provider_limit: int = 4,
    require_anchor: bool = False,
    hunter: RareFactHunter | None = None,
) -> SourceDossier:
    """Convenience entrypoint building a structured primary-source `SourceDossier`."""
    instance = hunter or RareFactHunter()
    return instance.build_source_dossier(
        pillar_tag,
        topic_query=topic_query,
        per_provider_limit=per_provider_limit,
        require_anchor=require_anchor,
    )


def hunt_rare_facts(
    pillar_tag: str,
    *,
    query_override: str | None = None,
    per_provider_limit: int = 4,
    hunter: RareFactHunter | None = None,
) -> list[FactSeed]:
    """Convenience entrypoint for hunting rare verified facts across free public APIs."""
    instance = hunter or RareFactHunter()
    return instance.hunt(
        pillar_tag,
        query_override=query_override,
        per_provider_limit=per_provider_limit,
    )
