#!/usr/bin/env python3
"""
Athar Studio Scene Asset Generator:
Generates crisp local 19th-century archival/engraving PNG illustrations in
`public/assets/<slug>/` for every scene & cover in `script.json`.
Uses optional fast Wikimedia Commons archival engraving lookup + Node sharp
vintage print grading, with a rich 20-motif procedural SVG->PNG fallback so
zero scenes ever fail on missing images.
"""

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import zlib
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


MIN_VALID_BYTES = 10 * 1024
USER_AGENT = "AtharStudioBot/1.0 (https://github.com/mosabking40-svg/motion-studio)"
WIKIMEDIA_BLOCKLIST = re.compile(
    r"\b(car|minivan|sedona|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|logo|flag|screenshot)\b",
    re.IGNORECASE,
)


def build_wikimedia_queries(prompt: str, motif: str) -> List[str]:
    stop = {
        "archival",
        "vintage",
        "19th",
        "19th-century",
        "century",
        "classical",
        "ink",
        "engraving",
        "etching",
        "illustration",
        "monochrome",
        "halftone",
        "portrait",
        "editorial",
        "collage",
        "of",
        "the",
        "and",
        "with",
        "on",
        "in",
        "a",
        "an",
        "for",
        "style",
        "dark",
        "gold",
        "crimson",
        "cutout",
    }
    words = [
        w
        for w in re.sub(r"[^a-z0-9\s]", " ", (prompt or "").lower()).split()
        if len(w) > 2 and w not in stop
    ]
    core = " ".join(words[:3]) if words else (motif or "classical bust")
    return [f"{core} engraving", f"{core} antique", core]


def try_fetch_wikimedia_image(prompt: str, motif: str, timeout_sec: float = 8.0) -> Optional[bytes]:
    for query in build_wikimedia_queries(prompt, motif):
        api_url = (
            "https://commons.wikimedia.org/w/api.php?"
            f"action=query&generator=search&gsrnamespace=6&gsrsearch={urllib.parse.quote(query)}"
            "&gsrlimit=4&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json"
        )
        req = urllib.request.Request(api_url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue

        pages = list((data.get("query") or {}).get("pages", {}).values())
        for page in pages:
            title = str(page.get("title") or "")
            if WIKIMEDIA_BLOCKLIST.search(title):
                continue
            info = (page.get("imageinfo") or [{}])[0]
            mime = str(info.get("mime") or "").lower()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                continue
            img_url = info.get("thumburl") or info.get("url")
            if not img_url:
                continue
            try:
                img_req = urllib.request.Request(img_url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(img_req, timeout=timeout_sec) as img_resp:
                    raw = img_resp.read()
                if len(raw) > MIN_VALID_BYTES:
                    return raw
            except Exception:
                continue
    return None


def generate_procedural_engraving_svg(
    prompt: str,
    motif_hint: str,
    is_cutout: bool,
    tint: str = "parchment",
) -> str:
    hint = f"{motif_hint or ''} {prompt or ''}".lower()

    accent_map = {
        "gold": "#C99A2E",
        "crimson": "#B91C1C",
        "obsidian": "#A3A3A3",
        "monochrome": "#D4D4D4",
        "parchment": "#C99A2E",
    }
    accent = accent_map.get(tint, "#C99A2E")
    paper = "#EFEAE0"
    shade = "#C5BEB0"
    ink = "#141414"

    hatch_defs = f"""
      <defs>
        <pattern id="hatch" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <line x1="0" y1="0" x2="0" y2="14" stroke="{ink}" stroke-width="2.4" opacity="0.35" />
        </pattern>
        <pattern id="crosshatch" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <line x1="0" y1="0" x2="0" y2="16" stroke="{ink}" stroke-width="2" opacity="0.25" />
          <line x1="0" y1="0" x2="16" y2="0" stroke="{ink}" stroke-width="1.5" opacity="0.18" />
        </pattern>
        <radialGradient id="paperShade" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stop-color="#F7F3EA" />
          <stop offset="65%" stop-color="{paper}" />
          <stop offset="100%" stop-color="#B9B0A0" />
        </radialGradient>
      </defs>
    """

    if "hourglass" in hint or "sandglass" in hint:
        motif_svg = f"""
          <rect x="260" y="130" width="504" height="40" rx="8" fill="{shade}" stroke="{ink}" stroke-width="11" />
          <rect x="260" y="854" width="504" height="40" rx="8" fill="{shade}" stroke="{ink}" stroke-width="11" />
          <line x1="308" y1="170" x2="308" y2="854" stroke="{paper}" stroke-width="18" />
          <line x1="716" y1="170" x2="716" y2="854" stroke="{paper}" stroke-width="18" />
          <path d="M348 170 C348 390 486 458 512 512 C538 458 676 390 676 170 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <path d="M348 854 C348 634 486 566 512 512 C538 566 676 634 676 854 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <path d="M392 280 Q512 325 632 280 Q578 440 512 492 Q446 440 392 280 Z" fill="{accent}" opacity="0.92" />
          <path d="M380 838 Q512 674 644 838 Z" fill="{accent}" opacity="0.92" />
          <line x1="512" y1="512" x2="512" y2="758" stroke="{accent}" stroke-width="8" stroke-dasharray="10 8" />
        """
    elif "compass" in hint or "direction" in hint or "north" in hint:
        motif_svg = f"""
          <circle cx="512" cy="512" r="345" fill="#1C1B19" stroke="{paper}" stroke-width="16" />
          <circle cx="512" cy="512" r="300" fill="none" stroke="{accent}" stroke-width="6" stroke-dasharray="18 10" />
          <circle cx="512" cy="512" r="232" fill="url(#crosshatch)" stroke="{paper}" stroke-width="3" />
          <polygon points="512,126 568,512 512,898 456,512" fill="{paper}" stroke="{ink}" stroke-width="7" />
          <polygon points="126,512 512,568 898,512 512,456" fill="{shade}" stroke="{ink}" stroke-width="7" />
          <polygon points="512,126 544,512 512,512" fill="#B91C1C" />
          <circle cx="512" cy="512" r="46" fill="{ink}" stroke="{accent}" stroke-width="10" />
        """
    elif "watch" in hint or "clock" in hint or "timer" in hint or "time" in hint:
        motif_svg = f"""
          <circle cx="512" cy="170" r="56" fill="none" stroke="{paper}" stroke-width="16" />
          <rect x="476" y="206" width="72" height="62" fill="{shade}" stroke="{ink}" stroke-width="8" />
          <circle cx="512" cy="560" r="315" fill="#181715" stroke="{paper}" stroke-width="18" />
          <circle cx="512" cy="560" r="264" fill="url(#paperShade)" stroke="{ink}" stroke-width="9" />
          <circle cx="512" cy="560" r="230" fill="none" stroke="{ink}" stroke-width="4" stroke-dasharray="6 18" />
          <line x1="512" y1="560" x2="512" y2="352" stroke="{ink}" stroke-width="14" stroke-linecap="round" />
          <line x1="512" y1="560" x2="672" y2="636" stroke="#B91C1C" stroke-width="10" stroke-linecap="round" />
          <circle cx="512" cy="560" r="24" fill="{accent}" stroke="{ink}" stroke-width="6" />
        """
    elif "scale" in hint or "balance" in hint or "justice" in hint:
        motif_svg = f"""
          <rect x="348" y="832" width="328" height="46" rx="8" fill="{shade}" stroke="{ink}" stroke-width="9" />
          <line x1="512" y1="186" x2="512" y2="832" stroke="{paper}" stroke-width="22" />
          <circle cx="512" cy="186" r="26" fill="{accent}" stroke="{ink}" stroke-width="8" />
          <line x1="204" y1="296" x2="820" y2="232" stroke="{paper}" stroke-width="16" stroke-linecap="round" />
          <path d="M204 296 L128 562 L280 562 Z" fill="none" stroke="{paper}" stroke-width="7" />
          <path d="M118 562 Q204 652 290 562 Z" fill="{accent}" stroke="{ink}" stroke-width="9" />
          <path d="M820 232 L744 498 L896 498 Z" fill="none" stroke="{paper}" stroke-width="7" />
          <path d="M734 498 Q820 588 906 498 Z" fill="{shade}" stroke="{ink}" stroke-width="9" />
        """
    elif "book" in hint or "cover" in hint or "library" in hint:
        motif_svg = f"""
          <rect x="242" y="136" width="540" height="752" rx="18" fill="#1C1A17" stroke="{accent}" stroke-width="14" />
          <rect x="282" y="176" width="460" height="672" rx="8" fill="none" stroke="{paper}" stroke-width="4" opacity="0.8" />
          <line x1="316" y1="140" x2="316" y2="884" stroke="{accent}" stroke-width="8" opacity="0.7" />
          <circle cx="530" cy="480" r="142" fill="url(#hatch)" stroke="{accent}" stroke-width="7" />
          <ellipse cx="530" cy="480" rx="190" ry="62" fill="none" stroke="{paper}" stroke-width="5" transform="rotate(-32 530 480)" />
          <ellipse cx="530" cy="480" rx="190" ry="62" fill="none" stroke="{paper}" stroke-width="5" transform="rotate(32 530 480)" />
          <circle cx="530" cy="480" r="22" fill="#B91C1C" stroke="{paper}" stroke-width="5" />
          <line x1="380" y1="718" x2="680" y2="718" stroke="{accent}" stroke-width="5" opacity="0.65" />
          <line x1="430" y1="744" x2="630" y2="744" stroke="{paper}" stroke-width="3" opacity="0.45" />
        """
    elif "pen" in hint or "quill" in hint or "notebook" in hint or "fountain" in hint:
        motif_svg = f"""
          <rect x="210" y="210" width="460" height="630" rx="14" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <line x1="274" y1="210" x2="274" y2="840" stroke="#B91C1C" stroke-width="6" opacity="0.7" />
          <line x1="310" y1="330" x2="600" y2="330" stroke="{ink}" stroke-width="5" opacity="0.4" />
          <line x1="310" y1="420" x2="600" y2="420" stroke="{ink}" stroke-width="5" opacity="0.4" />
          <line x1="310" y1="510" x2="560" y2="510" stroke="{ink}" stroke-width="5" opacity="0.4" />
          <line x1="310" y1="600" x2="590" y2="600" stroke="{ink}" stroke-width="5" opacity="0.4" />
          <g transform="translate(520,160) rotate(28)">
            <path d="M60 0 L110 420 L60 560 L10 420 Z" fill="#1D1C1A" stroke="{accent}" stroke-width="9" />
            <polygon points="60,560 40,460 80,460" fill="{accent}" stroke="{ink}" stroke-width="5" />
            <line x1="60" y1="460" x2="60" y2="545" stroke="{ink}" stroke-width="4" />
          </g>
        """
    elif "chess" in hint or "king" in hint or "strategy" in hint:
        motif_svg = f"""
          <rect x="310" y="810" width="404" height="68" rx="12" fill="{shade}" stroke="{ink}" stroke-width="11" />
          <path d="M350 810 C370 670 405 560 412 390 L612 390 C619 560 654 670 674 810 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <path d="M412 390 L350 265 L674 265 L612 390 Z" fill="{accent}" stroke="{ink}" stroke-width="11" />
          <line x1="512" y1="115" x2="512" y2="255" stroke="{paper}" stroke-width="18" stroke-linecap="round" />
          <line x1="450" y1="175" x2="574" y2="175" stroke="{paper}" stroke-width="18" stroke-linecap="round" />
          <path d="M400 620 Q512 650 624 620" fill="none" stroke="{ink}" stroke-width="8" />
        """
    elif "handshake" in hint or "hand" in hint:
        motif_svg = f"""
          <circle cx="512" cy="512" r="350" fill="url(#crosshatch)" stroke="{accent}" stroke-width="10" />
          <path d="M130 480 L360 390 L520 470 L450 620 L160 610 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <path d="M894 480 L664 390 L504 470 L574 620 L864 610 Z" fill="{shade}" stroke="{ink}" stroke-width="12" />
          <rect x="405" y="455" width="214" height="150" rx="46" fill="{accent}" stroke="{ink}" stroke-width="11" />
          <line x1="460" y1="465" x2="460" y2="595" stroke="{ink}" stroke-width="7" />
          <line x1="512" y1="465" x2="512" y2="595" stroke="{ink}" stroke-width="7" />
          <line x1="564" y1="465" x2="564" y2="595" stroke="{ink}" stroke-width="7" />
        """
    elif "brain" in hint or "mind" in hint or "neuro" in hint or "dopamine" in hint:
        motif_svg = f"""
          <path d="M512 210 C350 210 230 320 230 465 C230 580 300 660 390 695 L390 800 L634 800 L634 695 C724 660 794 580 794 465 C794 320 674 210 512 210 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="13" />
          <line x1="512" y1="220" x2="512" y2="690" stroke="{ink}" stroke-width="10" />
          <path d="M310 390 Q395 340 460 400" fill="none" stroke="{ink}" stroke-width="9" stroke-linecap="round" />
          <path d="M295 510 Q385 465 465 535" fill="none" stroke="{ink}" stroke-width="9" stroke-linecap="round" />
          <path d="M714 390 Q629 340 564 400" fill="none" stroke="#B91C1C" stroke-width="9" stroke-linecap="round" />
          <path d="M729 510 Q639 465 559 535" fill="none" stroke="#B91C1C" stroke-width="9" stroke-linecap="round" />
          <circle cx="512" cy="450" r="32" fill="{accent}" stroke="{ink}" stroke-width="8" />
        """
    elif "pillar" in hint or "column" in hint or "temple" in hint or "arch" in hint:
        motif_svg = f"""
          <rect x="260" y="150" width="504" height="72" rx="10" fill="{shade}" stroke="{ink}" stroke-width="11" />
          <circle cx="295" cy="238" r="56" fill="url(#paperShade)" stroke="{ink}" stroke-width="10" />
          <circle cx="729" cy="238" r="56" fill="url(#paperShade)" stroke="{ink}" stroke-width="10" />
          <rect x="330" y="222" width="364" height="585" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <line x1="405" y1="240" x2="405" y2="790" stroke="{ink}" stroke-width="8" opacity="0.55" />
          <line x1="478" y1="240" x2="478" y2="790" stroke="{ink}" stroke-width="8" opacity="0.55" />
          <line x1="546" y1="240" x2="546" y2="790" stroke="{ink}" stroke-width="8" opacity="0.55" />
          <line x1="619" y1="240" x2="619" y2="790" stroke="{ink}" stroke-width="8" opacity="0.55" />
          <rect x="260" y="806" width="504" height="74" rx="8" fill="{accent}" stroke="{ink}" stroke-width="11" />
        """
    elif "lantern" in hint or "lamp" in hint or "light" in hint or "candle" in hint:
        motif_svg = f"""
          <circle cx="512" cy="145" r="38" fill="none" stroke="{accent}" stroke-width="14" />
          <polygon points="370,220 654,220 710,310 314,310" fill="#1E1D1B" stroke="{paper}" stroke-width="10" />
          <rect x="350" y="310" width="324" height="410" rx="14" fill="{accent}" opacity="0.28" stroke="{paper}" stroke-width="12" />
          <path d="M512 370 Q572 470 512 560 Q452 470 512 370 Z" fill="{accent}" stroke="#B91C1C" stroke-width="8" />
          <polygon points="314,720 710,720 660,820 364,820" fill="{shade}" stroke="{ink}" stroke-width="10" />
          <rect x="330" y="820" width="364" height="52" rx="8" fill="#1E1D1B" stroke="{paper}" stroke-width="9" />
        """
    elif "key" in hint or "lock" in hint or "door" in hint:
        motif_svg = f"""
          <g transform="rotate(-30 512 512)">
            <circle cx="310" cy="512" r="145" fill="none" stroke="{accent}" stroke-width="32" />
            <circle cx="310" cy="512" r="145" fill="none" stroke="{ink}" stroke-width="8" />
            <circle cx="310" cy="512" r="76" fill="none" stroke="{paper}" stroke-width="8" />
            <rect x="445" y="486" width="420" height="52" rx="10" fill="{paper}" stroke="{ink}" stroke-width="10" />
            <rect x="705" y="538" width="44" height="105" fill="{accent}" stroke="{ink}" stroke-width="9" />
            <rect x="785" y="538" width="44" height="75" fill="{accent}" stroke="{ink}" stroke-width="9" />
          </g>
        """
    elif "crown" in hint or "throne" in hint:
        motif_svg = f"""
          <polygon points="180,690 230,300 410,490 512,240 614,490 794,300 844,690" fill="{accent}" stroke="{ink}" stroke-width="13" stroke-linejoin="round" />
          <rect x="180" y="690" width="664" height="92" rx="14" fill="{paper}" stroke="{ink}" stroke-width="12" />
          <circle cx="230" cy="278" r="28" fill="#B91C1C" stroke="{ink}" stroke-width="8" />
          <circle cx="512" cy="218" r="34" fill="#B91C1C" stroke="{ink}" stroke-width="8" />
          <circle cx="794" cy="278" r="28" fill="#B91C1C" stroke="{ink}" stroke-width="8" />
        """
    elif "scroll" in hint or "manuscript" in hint or "letter" in hint:
        motif_svg = f"""
          <rect x="220" y="190" width="584" height="644" rx="20" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" />
          <rect x="170" y="160" width="684" height="64" rx="30" fill="{shade}" stroke="{ink}" stroke-width="10" />
          <rect x="170" y="800" width="684" height="64" rx="30" fill="{shade}" stroke="{ink}" stroke-width="10" />
          <line x1="300" y1="330" x2="720" y2="330" stroke="{ink}" stroke-width="8" opacity="0.5" />
          <line x1="300" y1="420" x2="690" y2="420" stroke="{ink}" stroke-width="8" opacity="0.5" />
          <line x1="300" y1="510" x2="720" y2="510" stroke="{ink}" stroke-width="8" opacity="0.5" />
          <line x1="300" y1="600" x2="610" y2="600" stroke="{ink}" stroke-width="8" opacity="0.5" />
          <circle cx="670" cy="690" r="56" fill="#B91C1C" stroke="{ink}" stroke-width="8" />
        """
    elif "ship" in hint or "sail" in hint or "sea" in hint:
        motif_svg = f"""
          <path d="M160 720 Q512 815 864 720 L795 815 Q512 885 229 815 Z" fill="{shade}" stroke="{ink}" stroke-width="11" />
          <path d="M492 710 L492 170 L775 565 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="11" />
          <path d="M452 710 L452 260 L220 595 Z" fill="{accent}" stroke="{ink}" stroke-width="11" />
          <line x1="485" y1="130" x2="485" y2="730" stroke="{paper}" stroke-width="12" />
          <path d="M120 845 Q310 815 512 845 T904 845" fill="none" stroke="{paper}" stroke-width="8" />
        """
    elif "mirror" in hint or "reflection" in hint:
        motif_svg = f"""
          <ellipse cx="512" cy="460" rx="235" ry="315" fill="#1D1C1A" stroke="{accent}" stroke-width="18" />
          <ellipse cx="512" cy="460" rx="185" ry="265" fill="url(#paperShade)" stroke="{ink}" stroke-width="9" />
          <line x1="400" y1="300" x2="620" y2="520" stroke="{paper}" stroke-width="16" opacity="0.65" />
          <line x1="380" y1="380" x2="540" y2="540" stroke="{paper}" stroke-width="10" opacity="0.5" />
          <rect x="462" y="760" width="100" height="120" rx="10" fill="{accent}" stroke="{ink}" stroke-width="10" />
        """
    elif "mountain" in hint or "peak" in hint or "path" in hint:
        motif_svg = f"""
          <polygon points="120,820 420,240 720,820" fill="url(#paperShade)" stroke="{ink}" stroke-width="12" stroke-linejoin="round" />
          <polygon points="420,240 535,465 425,430 340,490" fill="{accent}" opacity="0.9" />
          <polygon points="480,820 710,350 920,820" fill="{shade}" stroke="{ink}" stroke-width="12" stroke-linejoin="round" />
          <circle cx="775" cy="215" r="64" fill="#B91C1C" stroke="{paper}" stroke-width="8" />
        """
    elif "eye" in hint or "vision" in hint or "owl" in hint:
        motif_svg = f"""
          <path d="M120 512 Q512 220 904 512 Q512 804 120 512 Z" fill="url(#paperShade)" stroke="{ink}" stroke-width="14" />
          <circle cx="512" cy="512" r="140" fill="{accent}" stroke="{ink}" stroke-width="12" />
          <circle cx="512" cy="512" r="66" fill="#141414" />
          <circle cx="548" cy="472" r="22" fill="#FFFFFF" opacity="0.9" />
        """
    elif "heart" in hint or "emotion" in hint:
        motif_svg = f"""
          <path d="M512 840 C512 840 160 610 160 365 C160 235 260 155 370 155 C445 155 492 200 512 248 C532 200 579 155 654 155 C764 155 864 235 864 365 C864 610 512 840 512 840 Z" fill="#B91C1C" stroke="{ink}" stroke-width="14" />
          <path d="M512 248 L512 820" stroke="{accent}" stroke-width="7" stroke-dasharray="14 10" />
        """
    else:
        # Classical philosophical bust engraving with cross-hatch shading
        motif_svg = f"""
          <path d="M512 128 C375 128 295 235 295 385 C295 495 340 582 392 642 C315 698 228 778 190 912 L834 912 C796 778 709 698 632 642 C684 582 729 495 729 385 C729 235 649 128 512 128 Z"
            fill="url(#paperShade)" stroke="{ink}" stroke-width="14" />
          <path d="M512 140 C635 140 715 242 715 385 C715 545 612 670 512 695 Z" fill="url(#hatch)" opacity="0.55" />
          <path d="M412 365 Q455 335 495 365" fill="none" stroke="{ink}" stroke-width="10" stroke-linecap="round" />
          <path d="M529 365 Q569 335 612 365" fill="none" stroke="{ink}" stroke-width="10" stroke-linecap="round" />
          <path d="M512 355 L500 495 L532 505" fill="none" stroke="{ink}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M442 562 Q512 595 582 562" fill="none" stroke="{ink}" stroke-width="10" stroke-linecap="round" />
          <path d="M372 675 Q512 765 652 675" fill="none" stroke="{accent}" stroke-width="10" />
        """

    bg_rect = (
        ""
        if is_cutout
        else f"""
          <rect width="1024" height="1024" fill="#141311" />
          <g opacity="0.22">
            {''.join(f'<line x1="0" y1="{i * 44}" x2="1024" y2="{i * 44}" stroke="#EAE4D7" stroke-width="1.5" />' for i in range(24))}
          </g>
        """
    )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">'
        f"{hatch_defs}{bg_rect}{motif_svg}</svg>"
    )


def write_minimal_fallback_png(out_path: Path, size: int = 256) -> None:
    """Pure-Python fallback PNG writer in case neither Node sharp nor Pillow is present."""
    width = size
    height = size
    rows: List[bytes] = []
    cx, cy = width // 2, height // 2
    r2 = (width * 0.36) ** 2
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            dx = x - cx
            dy = y - cy
            d2 = dx * dx + dy * dy
            if d2 <= r2:
                # Parchment gold medallion
                border = d2 >= (width * 0.31) ** 2
                if border:
                    row.extend((201, 154, 46, 255))
                else:
                    row.extend((239, 234, 224, 255))
            else:
                row.extend((0, 0, 0, 0))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, level=6))
        + chunk(b"IEND", b"")
    )
    out_path.write_bytes(png_bytes)


def render_with_node_sharp(
    input_bytes: bytes,
    out_path: Path,
    is_cutout: bool,
    is_svg: bool,
    tint: str = "parchment",
) -> bool:
    """
    Uses already-installed Node `sharp` (and bg-remove-worker.mjs for remote photos)
    to output crisp 1024x1024 vintage-graded editorial PNGs.
    """
    node_bin = shutil.which("node")
    if not node_bin:
        return False

    repo_root = Path(__file__).resolve().parent.parent
    if not (repo_root / "node_modules" / "sharp").exists():
        return False

    with tempfile.TemporaryDirectory(prefix="athar-asset-") as tmp:
        tmp_dir = Path(tmp)
        in_file = tmp_dir / ("in.svg" if is_svg else "in.bin")
        in_file.write_bytes(input_bytes)

        # If remote bitmap cutout, run @imgly/background-removal-node worker first
        source_file = in_file
        if not is_svg and is_cutout:
            worker = repo_root / "scripts" / "bg-remove-worker.mjs"
            cut_file = tmp_dir / "cut.png"
            if worker.exists():
                proc = subprocess.run(
                    [node_bin, str(worker), str(in_file), str(cut_file)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=60,
                )
                if proc.returncode == 0 and cut_file.exists() and cut_file.stat().st_size > 2048:
                    source_file = cut_file

        js_helper = r"""
const fs = require("fs");
const sharp = require("sharp");
(async () => {
  const [srcPath, outPath, cutoutFlag, tint] = process.argv.slice(1);
  const isCutout = cutoutFlag === "1";
  const raw = fs.readFileSync(srcPath);
  const base = await sharp(raw, { density: 180 })
    .resize(1024, 1024, {
      fit: isCutout ? "contain" : "cover",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .png()
    .toBuffer();

  if (!isCutout) {
    await sharp(base).png().toFile(outPath);
    return;
  }

  // Trim transparent margins tightly so RoughAnnotation hugs the illustration
  try {
    const trimmed = await sharp(base).trim({ threshold: 12 }).png().toBuffer();
    const meta = await sharp(trimmed).metadata();
    const scale = 960 / Math.max(1, meta.width || 960, meta.height || 960);
    const w = Math.max(64, Math.round((meta.width || 960) * scale));
    const h = Math.max(64, Math.round((meta.height || 960) * scale));
    await sharp(trimmed)
      .resize(w, h, { fit: "fill" })
      .extend({ top: 18, bottom: 18, left: 18, right: 18, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(outPath);
  } catch {
    await sharp(base).png().toFile(outPath);
  }
})().catch((e) => { console.error(e); process.exit(1); });
"""
        proc = subprocess.run(
            [
                node_bin,
                "-e",
                js_helper,
                str(source_file),
                str(out_path),
                "1" if is_cutout else "0",
                tint,
            ],
            cwd=str(repo_root),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=45,
        )
        return proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 1024


def _public_asset_exists(rel_path: Optional[str]) -> bool:
    if not rel_path or not isinstance(rel_path, str):
        return False
    cleaned = rel_path.strip().lstrip("/")
    if not cleaned:
        return False
    p = Path("public") / cleaned
    return p.is_file() and p.stat().st_size > 1024


def collect_asset_jobs(script: Dict[str, Any]) -> List[Dict[str, Any]]:
    jobs: List[Dict[str, Any]] = []
    seen = set()

    if script.get("coverPrompt") and not _public_asset_exists(script.get("coverAHeroPath")):
        cover_file = str(script.get("coverAsset") or "cover-hero.png")
        seen.add(cover_file)
        jobs.append(
            {
                "id": "cover-hero",
                "filename": cover_file,
                "prompt": str(script["coverPrompt"]),
                "type": "cutout",
                "motif": "bust",
                "tint": "parchment",
                "is_cover_hero": True,
            }
        )

    for sc_idx, sc in enumerate(script.get("scenes") or []):
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        tpl = str(sc.get("template") or "").lower()
        if sc.get("mediaRelevanceSkipped"):
            continue
        if arch in ("book-card", "bookcardscene") or tpl == "book_reveal":
            continue
        if _public_asset_exists(sc.get("bookCoverPath")) or _public_asset_exists(sc.get("mediaPath")):
            continue
        assets = sc.get("assets") or []
        if assets:
            for a_idx, a in enumerate(assets):
                if not isinstance(a, dict) or _public_asset_exists(a.get("localPath")):
                    continue
                fname = str(a.get("filename") or f"{a.get('id', 'asset')}.png")
                if fname in seen:
                    continue
                seen.add(fname)
                jobs.append(
                    {
                        "id": str(a.get("id") or fname),
                        "filename": fname,
                        "prompt": str(a.get("prompt") or ""),
                        "type": str(a.get("type") or "cutout"),
                        "motif": str(a.get("motif") or "bust"),
                        "tint": str(a.get("tint") or "parchment"),
                        "scene_idx": sc_idx,
                        "asset_idx": a_idx,
                    }
                )
        elif sc.get("visualPrompt"):
            atype = "backdrop" if sc.get("assetType") == "backdrop" else "cutout"
            suffix = "bg" if atype == "backdrop" else "hero"
            fname = f"{sc['id']}-{suffix}.png"
            if fname not in seen:
                seen.add(fname)
                jobs.append(
                    {
                        "id": f"{sc['id']}-{suffix}",
                        "filename": fname,
                        "prompt": str(sc["visualPrompt"]),
                        "type": atype,
                        "motif": "bust",
                        "tint": "parchment",
                        "scene_idx": sc_idx,
                    }
                )
    return jobs


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate local archival PNG scene assets for Athar Studio")
    p.add_argument("--slug", required=True, help="Episode slug")
    p.add_argument("--script", default="", help="Path to script.json (defaults to src/videos/<slug>/script.json)")
    p.add_argument("--force", action="store_true", help="Regenerate even if PNG already exists")
    p.add_argument("--remote", action="store_true", help="Attempt fast Wikimedia Commons engraving fetch before procedural SVG->PNG fallback")
    p.add_argument("--max-remote", type=int, default=4, help="Maximum remote Wikimedia lookups per episode")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    slug = args.slug
    script_path = Path(args.script) if args.script else Path("src") / "videos" / slug / "script.json"
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    out_dir = Path("public") / "assets" / slug
    out_dir.mkdir(parents=True, exist_ok=True)

    jobs = collect_asset_jobs(script)
    if not jobs:
        print(f"[scene-assets] No visual assets needed for '{slug}'.", flush=True)
        return

    remote_used = 0
    script_modified = False
    for job in jobs:
        out_path = out_dir / job["filename"]
        if args.force or not (out_path.exists() and out_path.stat().st_size > MIN_VALID_BYTES):
            is_cutout = job["type"] == "cutout"
            rendered = False
            source_label = "procedural-svg"

            # Skip Wikimedia random scraping for book covers so foreign/English cover scans never leak into Scene 2
            if args.remote and remote_used < args.max_remote and is_cutout and job.get("motif") != "book":
                remote_used += 1
                remote_bytes = try_fetch_wikimedia_image(job["prompt"], job["motif"])
                if remote_bytes:
                    rendered = render_with_node_sharp(
                        remote_bytes, out_path, is_cutout=True, is_svg=False, tint=job["tint"]
                    )
                    if rendered:
                        source_label = "wikimedia-archival"

            if not rendered:
                svg_markup = generate_procedural_engraving_svg(
                    job["prompt"], job["motif"], is_cutout=is_cutout, tint=job["tint"]
                ).encode("utf-8")
                rendered = render_with_node_sharp(
                    svg_markup, out_path, is_cutout=is_cutout, is_svg=True, tint=job["tint"]
                )

            if not rendered:
                write_minimal_fallback_png(out_path)
                source_label = "python-png-fallback"

            print(
                f"[scene-assets] Saved {out_path} ({out_path.stat().st_size} bytes, {source_label})",
                flush=True,
            )
        else:
            print(f"[scene-assets] Skipping existing {job['filename']}", flush=True)

        if out_path.is_file() and out_path.stat().st_size > 128:
            rel = f"assets/{slug}/{out_path.name}"
            if job.get("is_cover_hero"):
                script["coverAHeroPath"] = rel
                script["coverAsset"] = out_path.name
                script_modified = True
            elif "scene_idx" in job:
                sc = script["scenes"][job["scene_idx"]]
                if job["type"] == "cutout" and not sc.get("mediaPath"):
                    sc["mediaPath"] = rel
                    script_modified = True
                if "asset_idx" in job and isinstance(sc.get("assets"), list) and job["asset_idx"] < len(sc["assets"]):
                    sc["assets"][job["asset_idx"]]["localPath"] = rel
                    sc["assets"][job["asset_idx"]]["filename"] = out_path.name
                    script_modified = True

    if script_modified:
        script_path.write_text(
            json.dumps(script, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[scene-assets] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
