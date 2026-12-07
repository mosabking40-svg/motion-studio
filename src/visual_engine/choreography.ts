import type React from "react";
import { interpolate } from "remotion";
import type { TemplateLayoutSlot } from "./types";

/**
 * Passive read-only word timing metadata (#93) used strictly for visual cue snapping.
 */
export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface MicroStaggerFrames {
  headline: number;
  media: number;
  body: number;
  annotation: number;
  stamp: number;
}

export type ExitChoreographyStyle = Pick<
  React.CSSProperties,
  "opacity" | "transform"
>;

export type DualCodingGlyphType =
  | "brain"
  | "clock"
  | "money"
  | "warning"
  | "crowd"
  | "chart"
  | "shield"
  | "document"
  | "target";

export const SPATIAL_BALANCE_ROTATION: readonly TemplateLayoutSlot[] = [
  "right",
  "left",
  "center",
  "split",
  "full_bleed",
] as const;

const normalizeWordToken = (raw: string): string =>
  String(raw || "")
    .toLowerCase()
    .replace(/[^\w\u0600-\u06FF]/g, "")
    .trim();

/**
 * Enhancement #93 — Read-Only Word-Timestamp Cue Snapping:
 * Searches pre-existing word timestamps read-only to return the local scene frame
 * when `keyword` is spoken so stamps, highlighter sweeps, or reveals snap visually
 * to speech. Returns `fallbackFrame` cleanly when timestamps or keyword are absent.
 */
export const resolveKeywordTriggerFrame = (
  wordTimestamps: readonly WordTimestamp[] | null | undefined,
  keyword: string | null | undefined,
  sceneStartSec = 0,
  fps = 30,
  fallbackFrame = 12,
): number => {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const safeFallback = Number.isFinite(fallbackFrame)
    ? Math.max(0, Math.round(fallbackFrame))
    : 12;
  const safeStartSec = Number.isFinite(sceneStartSec) ? sceneStartSec : 0;

  if (!Array.isArray(wordTimestamps) || wordTimestamps.length === 0) {
    return safeFallback;
  }

  const rawKeyword = String(keyword || "").trim();
  if (!rawKeyword) {
    return safeFallback;
  }

  const targetTokens = rawKeyword
    .split(/\s+/)
    .map(normalizeWordToken)
    .filter((t) => t.length > 0);

  if (targetTokens.length === 0) {
    return safeFallback;
  }

  const minAllowedSec = safeStartSec - 0.05;

  // 1. Multi-word phrase exact sequence match at or after sceneStartSec
  if (targetTokens.length > 1) {
    for (let i = 0; i <= wordTimestamps.length - targetTokens.length; i += 1) {
      const head = wordTimestamps[i];
      if (!head || !Number.isFinite(head.startSec) || head.startSec < minAllowedSec) {
        continue;
      }
      let allMatch = true;
      for (let j = 0; j < targetTokens.length; j += 1) {
        const candidate = wordTimestamps[i + j];
        if (!candidate || normalizeWordToken(candidate.word) !== targetTokens[j]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        return Math.max(0, Math.round((head.startSec - safeStartSec) * safeFps));
      }
    }
  }

  const primaryToken = targetTokens[0];

  // 2. Exact single-word normalized match at or after sceneStartSec
  for (let i = 0; i < wordTimestamps.length; i += 1) {
    const entry = wordTimestamps[i];
    if (!entry || !Number.isFinite(entry.startSec) || entry.startSec < minAllowedSec) {
      continue;
    }
    if (normalizeWordToken(entry.word) === primaryToken) {
      return Math.max(0, Math.round((entry.startSec - safeStartSec) * safeFps));
    }
  }

  // 3. Substring token match for inflected words (>= 3 chars) at or after sceneStartSec
  if (primaryToken.length >= 3) {
    for (let i = 0; i < wordTimestamps.length; i += 1) {
      const entry = wordTimestamps[i];
      if (!entry || !Number.isFinite(entry.startSec) || entry.startSec < minAllowedSec) {
        continue;
      }
      const normalizedWord = normalizeWordToken(entry.word);
      if (
        normalizedWord.length >= 3 &&
        (normalizedWord.indexOf(primaryToken) !== -1 ||
          primaryToken.indexOf(normalizedWord) !== -1)
      ) {
        return Math.max(0, Math.round((entry.startSec - safeStartSec) * safeFps));
      }
    }
  }

  return safeFallback;
};

/**
 * Enhancement #94 — Crisp 4–6 Frame Micro-Stagger Choreography:
 * Returns deterministic sequential entrance offsets (at 30fps: 0, 5, 10, 15, 20).
 */
export const getMicroStaggerFrames = (fps = 30): MicroStaggerFrames => {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const rawStep = Math.round((5 / 30) * safeFps);
  const step = Math.max(4, Math.min(6, rawStep));
  return {
    headline: 0,
    media: step,
    body: step * 2,
    annotation: step * 3,
    stamp: step * 4,
  };
};

/**
 * Enhancement #95 — Intentional Exit Choreography:
 * Fast, clean fade + subtle upward Y/scale settle in the final 8–10 frames so
 * consecutive shots never collide visually.
 */
export const getExitChoreographyStyle = (
  frame: number,
  durationInFrames: number,
): ExitChoreographyStyle => {
  const safeDuration = Math.max(12, Math.round(durationInFrames));
  const exitFrames =
    safeDuration >= 24 ? 9 : Math.max(3, Math.floor(safeDuration / 3));
  const exitStart = Math.max(0, safeDuration - exitFrames);
  const exitEnd = Math.max(exitStart + 1, safeDuration - 1);

  if (frame <= exitStart) {
    return {
      opacity: 1,
      transform: "translate3d(0px, 0px, 0px) scale(1)",
    };
  }

  const linearProgress = interpolate(frame, [exitStart, exitEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  // Snappy quadratic ease-in so exits feel crisper than entrances
  const eased = linearProgress * linearProgress;
  const opacity = interpolate(eased, [0, 1], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const translateY = interpolate(eased, [0, 1], [0, -10], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale = interpolate(eased, [0, 1], [1, 0.975], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return {
    opacity: Number(opacity.toFixed(4)),
    transform: `translate3d(0px, ${translateY.toFixed(2)}px, 0px) scale(${scale.toFixed(4)})`,
  };
};

/**
 * Enhancement #74 — Spatial Visual Balance Rotation:
 * Rotates center of visual gravity (right -> left -> center -> split -> full_bleed)
 * so consecutive scenes never trap the viewer's eye in the same quadrant.
 */
export const enforceSpatialBalanceSlot = (
  previousSlots: readonly TemplateLayoutSlot[] | null | undefined,
  preferredSlot?: TemplateLayoutSlot,
): TemplateLayoutSlot => {
  const history = Array.isArray(previousSlots) ? previousSlots : [];
  if (history.length === 0) {
    return preferredSlot ?? SPATIAL_BALANCE_ROTATION[0];
  }

  const lastSlot = history[history.length - 1];
  if (preferredSlot && preferredSlot !== lastSlot) {
    return preferredSlot;
  }

  const currentIdx = SPATIAL_BALANCE_ROTATION.indexOf(lastSlot);
  const nextIdx =
    currentIdx === -1 ? 0 : (currentIdx + 1) % SPATIAL_BALANCE_ROTATION.length;
  return SPATIAL_BALANCE_ROTATION[nextIdx];
};

const GLYPH_KEYWORD_RULES: ReadonlyArray<{
  type: DualCodingGlyphType;
  patterns: readonly string[];
}> = [
  {
    type: "brain",
    patterns: [
      "brain",
      "mind",
      "cognitive",
      "psychology",
      "memory",
      "bias",
      "neuro",
      "attention",
      "perception",
      "habit",
      "عقل",
      "نفس",
      "إدراك",
      "ذاكرة",
      "انحياز",
    ],
  },
  {
    type: "money",
    patterns: [
      "money",
      "dollar",
      "cost",
      "price",
      "profit",
      "revenue",
      "wealth",
      "debt",
      "market",
      "invest",
      "cash",
      "$",
      "€",
      "مال",
      "تكلفة",
      "سعر",
    ],
  },
  {
    type: "warning",
    patterns: [
      "warning",
      "danger",
      "risk",
      "alert",
      "critical",
      "trap",
      "threat",
      "error",
      "loss",
      "pain",
      "تحذير",
      "خطر",
      "خسارة",
    ],
  },
  {
    type: "clock",
    patterns: [
      "clock",
      "time",
      "hour",
      "minute",
      "second",
      "year",
      "decade",
      "deadline",
      "delay",
      "timeline",
      "urgency",
      "وقت",
      "ساعة",
      "تاريخ",
      "زمن",
    ],
  },
  {
    type: "crowd",
    patterns: [
      "crowd",
      "people",
      "human",
      "society",
      "public",
      "audience",
      "group",
      "social",
      "population",
      "tribe",
      "جمهور",
      "مجتمع",
      "ناس",
    ],
  },
  {
    type: "chart",
    patterns: [
      "chart",
      "graph",
      "data",
      "stat",
      "percent",
      "%",
      "trend",
      "growth",
      "spike",
      "ratio",
      "metric",
      "نسبة",
      "بيانات",
      "مؤشر",
    ],
  },
  {
    type: "shield",
    patterns: [
      "shield",
      "protect",
      "defense",
      "security",
      "safe",
      "guard",
      "trust",
      "privacy",
      "immunity",
      "حماية",
      "أمان",
      "درع",
    ],
  },
  {
    type: "target",
    patterns: [
      "target",
      "goal",
      "focus",
      "aim",
      "precision",
      "choice",
      "decision",
      "anchor",
      "هدف",
      "تركيز",
      "قرار",
    ],
  },
  {
    type: "document",
    patterns: [
      "document",
      "dossier",
      "archive",
      "study",
      "paper",
      "report",
      "record",
      "evidence",
      "proof",
      "book",
      "وثيقة",
      "ملف",
      "دراسة",
      "أرشيف",
    ],
  },
];

/**
 * Enhancement #22 — Dual Coding Theory Classifier:
 * Deterministically maps abstract documentary concepts to crisp symbolic glyph types.
 */
export const getDualCodingGlyphType = (
  text: string | null | undefined,
): DualCodingGlyphType => {
  const normalized = String(text || "").toLowerCase().trim();
  if (!normalized) {
    return "document";
  }

  let bestType: DualCodingGlyphType = "document";
  let bestScore = 0;

  for (let i = 0; i < GLYPH_KEYWORD_RULES.length; i += 1) {
    const rule = GLYPH_KEYWORD_RULES[i];
    let score = 0;
    for (let j = 0; j < rule.patterns.length; j += 1) {
      if (normalized.indexOf(rule.patterns[j]) !== -1) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestType = rule.type;
    }
  }

  return bestType;
};
