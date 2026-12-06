import React, { useEffect, useState } from "react";
import { evolvePath } from "@remotion/paths";
import { BookOpen, Layers, Quote, Scale, Sparkles, TrendingUp, Zap } from "lucide-react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useTrackBTheme } from "../theme";
import {
  EDITORIAL_TOKENS,
  type EditorialFonts,
  type ThumbnailBlueprint,
  type VisualSceneNode,
  type WordTimestamp,
  clampNum,
  fitFontSize,
  loadEditorialFonts,
  truncateSafe,
} from "../types";

export interface SceneRenderProps {
  scene: VisualSceneNode;
  amplitude: number;
  assetBaseUrl?: string;
}

const resolveAssetUrl = (assetRef: string | null, assetBaseUrl?: string): string | null => {
  if (!assetRef || !assetRef.trim()) {
    return null;
  }
  const clean = assetRef.trim();
  if (
    clean.indexOf("http://") === 0 ||
    clean.indexOf("https://") === 0 ||
    clean.indexOf("data:") === 0 ||
    clean.indexOf("blob:") === 0 ||
    clean.indexOf("file://") === 0 ||
    clean.indexOf("/") === 0
  ) {
    return clean;
  }
  const normalizedRel = clean.replace(/^\/+/, "");
  if (assetBaseUrl && assetBaseUrl.trim()) {
    const base = assetBaseUrl.trim().replace(/\/+$/, "");
    return `${base}/${normalizedRel}`;
  }
  try {
    return staticFile(normalizedRel);
  } catch {
    return `/${normalizedRel}`;
  }
};

export const SafeAssetImg: React.FC<{
  assetRef: string | null;
  assetBaseUrl?: string;
  alt: string;
  style?: React.CSSProperties;
  fallback: React.ReactNode;
}> = ({ assetRef, assetBaseUrl, alt, style, fallback }) => {
  const src = resolveAssetUrl(assetRef, assetBaseUrl);
  const [failed, setFailed] = useState<boolean>(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  return (
    <Img
      src={src}
      alt={alt}
      maxRetries={1}
      onError={() => setFailed(true)}
      onImageError={() => setFailed(true)}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        display: "block",
        ...style,
      }}
    />
  );
};

export const SubtleGridBackdrop: React.FC<{ accentColor?: string }> = ({
  accentColor,
}) => {
  const theme = useTrackBTheme();
  const resolvedAccent = accentColor || theme.gold || EDITORIAL_TOKENS.crimson;
  const verticalXs = [240, 480, 720, 960, 1200, 1440, 1680];
  const horizontalYs = [180, 360, 540, 720, 900];
  return (
    <svg
      width={1920}
      height={1080}
      viewBox="0 0 1920 1080"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        opacity: 0.45,
      }}
    >
      {verticalXs.map((x) => (
        <line
          key={`vx-${x}`}
          x1={x}
          y1={0}
          x2={x}
          y2={1080}
          stroke={theme.gridLine}
          strokeWidth={1}
        />
      ))}
      {horizontalYs.map((y) => (
        <line
          key={`hy-${y}`}
          x1={0}
          y1={y}
          x2={1920}
          y2={y}
          stroke={theme.gridLine}
          strokeWidth={1}
        />
      ))}
      <circle cx={1580} cy={220} r={320} fill="none" stroke={resolvedAccent} strokeWidth={1.5} opacity={0.14} />
      <circle cx={1580} cy={220} r={210} fill="none" stroke={theme.gold} strokeWidth={1} opacity={0.12} />
    </svg>
  );
};

export const MotifArtwork: React.FC<{ motif: string; accentColor?: string }> = ({
  motif,
  accentColor,
}) => {
  const theme = useTrackBTheme();
  const resolvedAccent = accentColor || theme.gold || EDITORIAL_TOKENS.crimson;
  const lower = (motif || "").toLowerCase();
  return (
    <svg
      width="100%"
      height="100%"
      viewBox="0 0 640 640"
      style={{ display: "block", backgroundColor: theme.bg }}
    >
      <rect width={640} height={640} fill={theme.bg} />
      <circle cx={320} cy={320} r={230} fill="none" stroke={theme.border} strokeWidth={2} />
      {lower.indexOf("scale") !== -1 || lower.indexOf("balance") !== -1 ? (
        <>
          <line x1={320} y1={140} x2={320} y2={500} stroke={theme.textMuted} strokeWidth={4} />
          <line x1={150} y1={240} x2={490} y2={205} stroke={resolvedAccent} strokeWidth={5} />
          <rect x={125} y={295} width={110} height={140} rx={10} fill={theme.card} stroke={resolvedAccent} strokeWidth={2} />
          <rect x={405} y={260} width={110} height={140} rx={10} fill={theme.card} stroke={theme.teal} strokeWidth={2} />
        </>
      ) : lower.indexOf("curve") !== -1 || lower.indexOf("chart") !== -1 ? (
        <>
          <polyline
            points="90,500 200,470 300,420 400,320 550,150"
            fill="none"
            stroke={theme.gold}
            strokeWidth={6}
            strokeLinecap="round"
          />
          <line x1={90} y1={500} x2={550} y2={500} stroke={theme.border} strokeWidth={3} />
          <circle cx={550} cy={150} r={10} fill={resolvedAccent} />
        </>
      ) : (
        <>
          <circle cx={320} cy={320} r={150} fill="none" stroke={resolvedAccent} strokeWidth={2.5} strokeDasharray="10 8" />
          <circle cx={320} cy={320} r={75} fill="none" stroke={theme.teal} strokeWidth={2} />
          <line x1={80} y1={320} x2={560} y2={320} stroke={theme.border} strokeWidth={1.5} />
          <line x1={320} y1={80} x2={320} y2={560} stroke={theme.border} strokeWidth={1.5} />
        </>
      )}
    </svg>
  );
};

export const parseWordTimings = (payload: Record<string, unknown>): WordTimestamp[] => {
  const raw = payload.word_timings;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: WordTimestamp[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.word !== "string" || !rec.word.trim()) {
      continue;
    }
    out.push({
      word: rec.word,
      start_ms: typeof rec.start_ms === "number" ? rec.start_ms : 0,
      end_ms: typeof rec.end_ms === "number" ? rec.end_ms : 0,
      start_frame: typeof rec.start_frame === "number" ? rec.start_frame : 0,
      end_frame: typeof rec.end_frame === "number" ? rec.end_frame : 0,
    });
  }
  return out;
};

export const getStringProp = (payload: Record<string, unknown>, key: string, fallback = ""): string => {
  const val = payload[key];
  return typeof val === "string" && val.trim() ? val.trim() : fallback;
};

export const getStringArrayProp = (payload: Record<string, unknown>, key: string): string[] => {
  const raw = payload[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (typeof raw[i] === "string" && raw[i].trim()) {
      items.push(raw[i].trim());
    }
  }
  return items;
};

export const stripPunctuationKey = (word: string): string =>
  word.toLowerCase().replace(/[^a-z0-9]/g, "");

export const AmplitudeReactiveBar: React.FC<{ amplitude: number; fonts: EditorialFonts }> = ({
  amplitude,
  fonts,
}) => {
  const theme = useTrackBTheme();
  const bars = 24;
  const clampedAmp = clampNum(amplitude, 0, 1);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <span
        style={{
          fontFamily: fonts.mono,
          fontSize: 12,
          letterSpacing: 1.5,
          color: theme.textMuted,
          marginRight: 6,
        }}
      >
        VOICE SIGNAL
      </span>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 22 }}>
        {Array.from({ length: bars }).map((_, idx) => {
          const distanceCenter = Math.abs(idx - (bars - 1) / 2) / (bars / 2);
          const weight = clampNum(1 - distanceCenter * 0.72, 0.2, 1);
          const barHeight = Math.round(4 + clampedAmp * 18 * weight);
          return (
            <div
              key={`bar-${idx}`}
              style={{
                width: 4,
                height: barHeight,
                borderRadius: 2,
                backgroundColor:
                  idx % 3 === 0 ? theme.teal : theme.gold,
                opacity: clampNum(0.35 + clampedAmp * 0.65, 0.35, 1),
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

// 1. ColdOpenHook
export const ColdOpenHook: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const payload = scene.data_payload || {};

  const promiseLabel = truncateSafe(
    getStringProp(payload, "promise_label", "CORE THESIS"),
    56
  );
  const wordTimings = parseWordTimings(payload);

  const entrance = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 120, mass: 0.8 },
  });
  const slideY = interpolate(entrance, [0, 1], [28, 0]);
  const accentRuleWidth = interpolate(frame, [0, 20], [0, 440], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const headlineFontPx = fitFontSize(scene.headline, {
    maxPx: 82,
    minPx: 42,
    boxWidthPx: 1120,
    maxLines: 3,
    charWidthRatio: 0.56,
  });
  const subtextFontPx = fitFontSize(scene.subtext, {
    maxPx: 32,
    minPx: 20,
    boxWidthPx: 1080,
    maxLines: 3,
    charWidthRatio: 0.52,
  });

  const headlineWords = scene.headline.trim().split(/\s+/);
  const fallbackFramesPerWord = Math.max(
    4,
    Math.floor(Math.max(20, scene.duration_frames - 10) / Math.max(1, headlineWords.length))
  );

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: EDITORIAL_TOKENS.bgGradient,
        fontFamily: fonts.sans,
        color: EDITORIAL_TOKENS.textPrimary,
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={EDITORIAL_TOKENS.crimson} />

      {/* Right-side editorial visual frame */}
      <div
        style={{
          position: "absolute",
          right: 84,
          top: 150,
          width: 540,
          height: 680,
          borderRadius: 18,
          overflow: "hidden",
          border: `1px solid ${EDITORIAL_TOKENS.border}`,
          backgroundColor: EDITORIAL_TOKENS.card,
          opacity: interpolate(entrance, [0, 1], [0, 0.92]),
        }}
      >
        <SafeAssetImg
          assetRef={scene.asset_ref}
          assetBaseUrl={assetBaseUrl}
          alt={scene.headline}
          fallback={<MotifArtwork motif={scene.fallback_motif} accentColor={EDITORIAL_TOKENS.crimson} />}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage:
              "linear-gradient(180deg, rgba(10,13,20,0.12) 0%, rgba(10,13,20,0.88) 100%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: 24,
            left: 24,
            right: 24,
            fontFamily: fonts.mono,
            fontSize: 13,
            letterSpacing: 1.4,
            color: EDITORIAL_TOKENS.textSecondary,
          }}
        >
          ARCHIVE // {truncateSafe(scene.fallback_motif.toUpperCase(), 32)}
        </div>
      </div>

      {/* Left-side editorial hook */}
      <div
        style={{
          position: "absolute",
          left: 96,
          top: 148,
          width: 1120,
          transform: `translateY(${slideY}px)`,
          opacity: entrance,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 20px",
            borderRadius: 999,
            backgroundColor: EDITORIAL_TOKENS.crimsonMuted,
            border: `1px solid ${EDITORIAL_TOKENS.crimson}`,
            marginBottom: 30,
          }}
        >
          <Zap size={18} color={EDITORIAL_TOKENS.crimson} />
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: 2,
              color: EDITORIAL_TOKENS.gold,
              textTransform: "uppercase",
            }}
          >
            {promiseLabel}
          </span>
        </div>

        <h1
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: headlineFontPx,
            lineHeight: 1.14,
            fontWeight: 800,
            color: EDITORIAL_TOKENS.textPrimary,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {headlineWords.map((word, idx) => {
            const matchedTiming = wordTimings[idx];
            const activeFrame = matchedTiming ? matchedTiming.start_frame : idx * fallbackFramesPerWord;
            const isHighlighted = frame >= activeFrame && frame <= activeFrame + 24;
            return (
              <span
                key={`hook-w-${idx}`}
                style={{
                  color: isHighlighted ? EDITORIAL_TOKENS.gold : EDITORIAL_TOKENS.textPrimary,
                  marginRight: "0.24em",
                  display: "inline-block",
                }}
              >
                {word}
              </span>
            );
          })}
        </h1>

        <div
          style={{
            width: accentRuleWidth,
            height: 5,
            borderRadius: 3,
            backgroundColor: EDITORIAL_TOKENS.crimson,
            marginTop: 28,
            marginBottom: 28,
          }}
        />

        {scene.subtext.trim() ? (
          <p
            style={{
              margin: 0,
              maxWidth: 1040,
              fontSize: subtextFontPx,
              lineHeight: 1.42,
              color: EDITORIAL_TOKENS.textSecondary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.subtext}
          </p>
        ) : null}
      </div>

      {/* Bottom status bar */}
      <div
        style={{
          position: "absolute",
          left: 96,
          right: 96,
          bottom: 54,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderTop: `1px solid ${EDITORIAL_TOKENS.border}`,
          paddingTop: 18,
        }}
      >
        <span
          style={{
            fontFamily: fonts.mono,
            fontSize: 14,
            color: EDITORIAL_TOKENS.textMuted,
            letterSpacing: 1.5,
          }}
        >
          CHAPTER {String(scene.chapter_index).padStart(2, "0")} // {scene.scene_id.toUpperCase()}
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// 2. KineticQuoteReveal
export const KineticQuoteReveal: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const payload = scene.data_payload || {};

  const rawQuote = getStringProp(payload, "quote_text", scene.headline);
  const emphasisRaw = getStringArrayProp(payload, "emphasis_words");
  const emphasisKeys = emphasisRaw.map((w) => stripPunctuationKey(w));
  const wordTimings = parseWordTimings(payload);

  const words = rawQuote.trim().split(/\s+/);
  const quoteFontPx = fitFontSize(rawQuote, {
    maxPx: 66,
    minPx: 30,
    boxWidthPx: 1460,
    maxLines: 4,
    charWidthRatio: 0.54,
  });
  const headlineFontPx = fitFontSize(scene.headline, {
    maxPx: 32,
    minPx: 20,
    boxWidthPx: 1120,
    maxLines: 1,
    charWidthRatio: 0.54,
  });
  const subtextFontPx = fitFontSize(scene.subtext, {
    maxPx: 28,
    minPx: 18,
    boxWidthPx: 1200,
    maxLines: 2,
    charWidthRatio: 0.52,
  });

  const entrance = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 110 },
  });

  const activeWindowFrames = Math.max(18, scene.duration_frames - 16);
  const framesPerWord = activeWindowFrames / Math.max(1, words.length);

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: EDITORIAL_TOKENS.bgGradient,
        fontFamily: fonts.sans,
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={EDITORIAL_TOKENS.gold} />

      <div
        style={{
          position: "absolute",
          left: 120,
          right: 120,
          top: 96,
          bottom: 96,
          borderRadius: 20,
          backgroundColor: EDITORIAL_TOKENS.card,
          border: `1px solid ${EDITORIAL_TOKENS.border}`,
          padding: "56px 72px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          opacity: entrance,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: `1px solid ${EDITORIAL_TOKENS.border}`,
            paddingBottom: 22,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <Quote size={28} color={EDITORIAL_TOKENS.gold} />
            <span
              style={{
                fontFamily: fonts.mono,
                fontSize: headlineFontPx * 0.65,
                letterSpacing: 1.8,
                color: EDITORIAL_TOKENS.gold,
                textTransform: "uppercase",
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {truncateSafe(scene.headline, 72)}
            </span>
          </div>
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: 13,
              color: EDITORIAL_TOKENS.textMuted,
            }}
          >
            {scene.scene_id.toUpperCase()}
          </span>
        </div>

        <blockquote
          style={{
            margin: "24px 0",
            fontFamily: fonts.serif,
            fontSize: quoteFontPx,
            lineHeight: 1.28,
            fontWeight: 700,
            color: EDITORIAL_TOKENS.textPrimary,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {words.map((word, idx) => {
            const clean = stripPunctuationKey(word);
            const isEmphasized = clean.length > 0 && emphasisKeys.indexOf(clean) !== -1;
            const wt = wordTimings[idx];
            const wordStart = wt ? wt.start_frame : Math.floor(idx * framesPerWord);
            const revealed = frame >= wordStart;
            const isCurrent = frame >= wordStart && frame < wordStart + Math.max(8, framesPerWord + 4);

            const color = isEmphasized
              ? EDITORIAL_TOKENS.gold
              : isCurrent
              ? EDITORIAL_TOKENS.crimson
              : EDITORIAL_TOKENS.textPrimary;

            return (
              <span
                key={`q-${idx}`}
                style={{
                  color,
                  opacity: revealed ? 1 : 0.28,
                  marginRight: "0.26em",
                  display: "inline-block",
                  borderBottom: isEmphasized
                    ? `3px solid ${EDITORIAL_TOKENS.crimson}`
                    : "3px solid transparent",
                }}
              >
                {word}
              </span>
            );
          })}
        </blockquote>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: `1px solid ${EDITORIAL_TOKENS.border}`,
            paddingTop: 22,
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: subtextFontPx,
              color: EDITORIAL_TOKENS.textSecondary,
              maxWidth: 1120,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.subtext || getStringProp(payload, "attribution", "Primary Documentary Record")}
          </p>
          <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

interface ChartPoint {
  label: string;
  value: number;
}

const parseChartSeries = (rawSeries: unknown): ChartPoint[] => {
  if (!Array.isArray(rawSeries)) {
    return [
      { label: "Baseline", value: 35 },
      { label: "Peak", value: 85 },
    ];
  }
  const points: ChartPoint[] = [];
  for (let i = 0; i < rawSeries.length; i += 1) {
    const item = rawSeries[i];
    if (typeof item === "number" && Number.isFinite(item)) {
      points.push({ label: `#${i + 1}`, value: item });
      continue;
    }
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const rawVal =
        typeof rec.value === "number"
          ? rec.value
          : typeof rec.y === "number"
          ? rec.y
          : typeof rec.val === "number"
          ? rec.val
          : typeof rec.score === "number"
          ? rec.score
          : 0;
      const label =
        typeof rec.label === "string" && rec.label.trim()
          ? rec.label.trim()
          : typeof rec.x === "string" && rec.x.trim()
          ? rec.x.trim()
          : `T${i + 1}`;
      points.push({ label: truncateSafe(label, 22), value: Number.isFinite(rawVal) ? rawVal : 0 });
    }
  }
  return points.length >= 2
    ? points.slice(0, 12)
    : [
        { label: "Baseline", value: 35 },
        { label: "Measured", value: 80 },
      ];
};

// 3. AnimatedDataChart
export const AnimatedDataChart: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const payload = scene.data_payload || {};

  const points = parseChartSeries(payload.series);
  const unitSuffix = getStringProp(payload, "unit", "");

  let minVal = 0;
  let maxVal = 1;
  for (let i = 0; i < points.length; i += 1) {
    if (points[i].value < minVal) minVal = points[i].value;
    if (points[i].value > maxVal) maxVal = points[i].value;
  }
  if (maxVal === minVal) {
    maxVal = minVal + 10;
  }
  const valueSpan = maxVal - minVal;

  let peakIdx = 0;
  for (let i = 1; i < points.length; i += 1) {
    if (Math.abs(points[i].value) > Math.abs(points[peakIdx].value)) {
      peakIdx = i;
    }
  }

  const chartProgress = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 16, stiffness: 95 },
  });
  const lineProgress = clampNum(
    interpolate(frame, [8, Math.max(24, Math.floor(scene.duration_frames * 0.55))], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
    0,
    1
  );

  const svgW = 1560;
  const svgH = 520;
  const padL = 110;
  const padR = 70;
  const padT = 64;
  const padB = 82;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const zeroY = padT + ((maxVal - 0) / valueSpan) * plotH;
  const slotW = plotW / points.length;
  const barW = clampNum(slotW * 0.48, 34, 128);

  const coordPoints = points.map((pt, idx) => {
    const cx = padL + slotW * idx + slotW / 2;
    const rawY = padT + ((maxVal - pt.value) / valueSpan) * plotH;
    return { cx, targetY: rawY, pt };
  });

  let lineD = "";
  for (let i = 0; i < coordPoints.length; i += 1) {
    const cmd = i === 0 ? "M" : "L";
    lineD += `${cmd} ${coordPoints[i].cx.toFixed(1)} ${coordPoints[i].targetY.toFixed(1)} `;
  }
  const evolvedLine = lineD.trim() ? evolvePath(lineProgress, lineD.trim()) : null;

  const headlineFontPx = fitFontSize(scene.headline, {
    maxPx: 50,
    minPx: 28,
    boxWidthPx: 1120,
    maxLines: 2,
  });
  const subtextFontPx = fitFontSize(scene.subtext, {
    maxPx: 26,
    minPx: 17,
    boxWidthPx: 1120,
    maxLines: 2,
  });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: EDITORIAL_TOKENS.bgGradient,
        fontFamily: fonts.sans,
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={EDITORIAL_TOKENS.gold} />

      <div
        style={{
          position: "absolute",
          left: 96,
          right: 96,
          top: 72,
          bottom: 72,
          borderRadius: 20,
          backgroundColor: EDITORIAL_TOKENS.card,
          border: `1px solid ${EDITORIAL_TOKENS.border}`,
          padding: "42px 56px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        {/* Header + Peak Callout */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24 }}>
          <div style={{ maxWidth: 1140 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <TrendingUp size={22} color={EDITORIAL_TOKENS.gold} />
              <span
                style={{
                  fontFamily: fonts.mono,
                  fontSize: 14,
                  letterSpacing: 1.6,
                  color: EDITORIAL_TOKENS.gold,
                }}
              >
                EMPIRICAL SERIES
              </span>
            </div>
            <h2
              style={{
                margin: 0,
                fontFamily: fonts.serif,
                fontSize: headlineFontPx,
                lineHeight: 1.15,
                color: EDITORIAL_TOKENS.textPrimary,
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {scene.headline}
            </h2>
            {scene.subtext.trim() ? (
              <p
                style={{
                  margin: "10px 0 0",
                  fontSize: subtextFontPx,
                  color: EDITORIAL_TOKENS.textSecondary,
                  overflow: "hidden",
                  wordBreak: "break-word",
                }}
              >
                {scene.subtext}
              </p>
            ) : null}
          </div>

          <div
            style={{
              padding: "16px 24px",
              borderRadius: 14,
              backgroundColor: EDITORIAL_TOKENS.goldMuted,
              border: `1px solid ${EDITORIAL_TOKENS.gold}`,
              minWidth: 250,
            }}
          >
            <div style={{ fontFamily: fonts.mono, fontSize: 12, color: EDITORIAL_TOKENS.gold, letterSpacing: 1.4 }}>
              PEAK MAGNITUDE
            </div>
            <div style={{ fontSize: 36, fontWeight: 800, color: EDITORIAL_TOKENS.textPrimary, marginTop: 4 }}>
              {Math.round(points[peakIdx].value * chartProgress * 100) / 100}
              {unitSuffix}
            </div>
            <div style={{ fontSize: 15, color: EDITORIAL_TOKENS.textSecondary, marginTop: 2 }}>
              {points[peakIdx].label}
            </div>
          </div>
        </div>

        {/* Widescreen 16:9 SVG Chart */}
        <svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: "100%", height: "auto" }}>
          {[0, 0.25, 0.5, 0.75, 1].map((frac, tIdx) => {
            const y = padT + frac * plotH;
            const tickVal = Math.round((maxVal - frac * valueSpan) * 10) / 10;
            return (
              <g key={`tick-${tIdx}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={EDITORIAL_TOKENS.border}
                  strokeDasharray="6 6"
                  strokeWidth={1.2}
                />
                <text
                  x={padL - 14}
                  y={y + 5}
                  textAnchor="end"
                  fill={EDITORIAL_TOKENS.textMuted}
                  fontSize={16}
                  fontFamily={fonts.mono}
                >
                  {tickVal}
                  {unitSuffix}
                </text>
              </g>
            );
          })}

          <line
            x1={padL}
            y1={zeroY}
            x2={svgW - padR}
            y2={zeroY}
            stroke={EDITORIAL_TOKENS.textMuted}
            strokeWidth={2}
          />

          {coordPoints.map(({ cx, targetY, pt }, idx) => {
            const animY = zeroY + (targetY - zeroY) * chartProgress;
            const barTop = Math.min(zeroY, animY);
            const barHeight = Math.max(2, Math.abs(animY - zeroY));
            const isPeak = idx === peakIdx;
            const barColor =
              pt.value < 0
                ? EDITORIAL_TOKENS.crimson
                : isPeak
                ? EDITORIAL_TOKENS.gold
                : EDITORIAL_TOKENS.teal;

            const counterVal = Math.round(pt.value * chartProgress * 10) / 10;
            const labelY = pt.value >= 0 ? barTop - 12 : barTop + barHeight + 22;

            return (
              <g key={`bar-pt-${idx}`}>
                <rect
                  x={cx - barW / 2}
                  y={barTop}
                  width={barW}
                  height={barHeight}
                  rx={8}
                  fill={barColor}
                  opacity={isPeak ? 0.96 : 0.8}
                />
                <text
                  x={cx}
                  y={labelY}
                  textAnchor="middle"
                  fill={EDITORIAL_TOKENS.textPrimary}
                  fontSize={18}
                  fontWeight={700}
                  fontFamily={fonts.mono}
                >
                  {counterVal}
                  {unitSuffix}
                </text>
                <text
                  x={cx}
                  y={svgH - 26}
                  textAnchor="middle"
                  fill={EDITORIAL_TOKENS.textSecondary}
                  fontSize={18}
                  fontFamily={fonts.sans}
                >
                  {truncateSafe(pt.label, 18)}
                </text>
              </g>
            );
          })}

          {evolvedLine ? (
            <path
              d={lineD.trim()}
              fill="none"
              stroke="#F8FAFC"
              strokeWidth={3.5}
              strokeDasharray={evolvedLine.strokeDasharray}
              strokeDashoffset={evolvedLine.strokeDashoffset}
              opacity={0.75}
            />
          ) : null}
        </svg>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontFamily: fonts.mono, fontSize: 13, color: EDITORIAL_TOKENS.textMuted }}>
            {scene.scene_id.toUpperCase()} // {points.length} OBSERVATIONS
          </span>
          <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// 4. SplitComparison
export const SplitComparison: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const leftTitle = truncateSafe(getStringProp(payload, "left_title", "Option A"), 44);
  const rightTitle = truncateSafe(getStringProp(payload, "right_title", "Option B"), 44);
  const leftPoints = getStringArrayProp(payload, "left_points");
  const rightPoints = getStringArrayProp(payload, "right_points");

  const headerEnter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const dividerHeight = interpolate(frame, [4, 24], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const headlineFontPx = fitFontSize(scene.headline, {
    maxPx: 50,
    minPx: 28,
    boxWidthPx: 1480,
    maxLines: 2,
  });
  const subtextFontPx = fitFontSize(scene.subtext, {
    maxPx: 25,
    minPx: 17,
    boxWidthPx: 1480,
    maxLines: 2,
  });

  const renderPanel = (
    title: string,
    points: string[],
    accent: string,
    badge: string,
    offsetDelay: number
  ) => {
    const titleSize = fitFontSize(title, {
      maxPx: 36,
      minPx: 22,
      boxWidthPx: 660,
      maxLines: 2,
    });
    return (
      <div
        style={{
          flex: 1,
          backgroundColor: theme.card,
          border: `1px solid ${theme.border}`,
          borderTop: `6px solid ${accent}`,
          borderRadius: 18,
          padding: "36px 42px",
          display: "flex",
          flexDirection: "column",
          gap: 20,
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: 13,
              letterSpacing: 1.8,
              color: accent,
              fontWeight: 700,
            }}
          >
            {badge}
          </span>
          <Scale size={20} color={accent} />
        </div>
        <h3
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: titleSize,
            color: theme.textPrimary,
            lineHeight: 1.2,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {title}
        </h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 8 }}>
          {(points.length ? points.slice(0, 5) : ["No items provided"]).map((pt, pIdx) => {
            const revealStart = offsetDelay + pIdx * 10;
            const itemOpacity = interpolate(frame, [revealStart, revealStart + 12], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const ptSize = fitFontSize(pt, {
              maxPx: 28,
              minPx: 18,
              boxWidthPx: 620,
              maxLines: 3,
            });
            return (
              <div
                key={`pt-${pIdx}`}
                style={{
                  opacity: itemOpacity,
                  padding: "16px 20px",
                  borderRadius: 12,
                  backgroundColor: theme.bg,
                  borderLeft: `4px solid ${accent}`,
                  fontSize: ptSize,
                  lineHeight: 1.35,
                  color: theme.textSecondary,
                  overflow: "hidden",
                  wordBreak: "break-word",
                }}
              >
                {pt}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: theme.bg,
        backgroundImage: theme.bgGradient,
        fontFamily: fonts.sans,
        padding: "68px 96px 54px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={theme.teal} />

      <div style={{ opacity: headerEnter, maxWidth: 1520 }}>
        <h2
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: headlineFontPx,
            color: theme.textPrimary,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {scene.headline}
        </h2>
        {scene.subtext.trim() ? (
          <p
            style={{
              margin: "8px 0 0",
              fontSize: subtextFontPx,
              color: theme.textSecondary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.subtext}
          </p>
        ) : null}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 36,
          flex: 1,
          marginTop: 28,
          marginBottom: 24,
        }}
      >
        {renderPanel(leftTitle, leftPoints, theme.teal, "SIDE A", 6)}
        <div
          style={{
            width: 3,
            alignSelf: "center",
            height: `${dividerHeight}%`,
            backgroundColor: theme.border,
            borderRadius: 2,
          }}
        />
        {renderPanel(rightTitle, rightPoints, theme.gold, "SIDE B", 12)}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.textMuted }}>
          {scene.scene_id.toUpperCase()} // CONTRAST MATRIX
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// 5. BookCitationCard
export const BookCitationCard: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const payload = scene.data_payload || {};

  const bookTitle = truncateSafe(
    getStringProp(payload, "book_title", scene.headline),
    72
  );
  const author = truncateSafe(
    getStringProp(payload, "author", "Research Monograph"),
    60
  );
  const citationNote = getStringProp(payload, "citation_note", scene.subtext);

  const entrance = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 105 },
  });
  const bookTitleSize = fitFontSize(bookTitle, {
    maxPx: 36,
    minPx: 20,
    boxWidthPx: 320,
    maxLines: 3,
  });
  const headlineSize = fitFontSize(scene.headline, {
    maxPx: 54,
    minPx: 30,
    boxWidthPx: 980,
    maxLines: 3,
  });
  const subtextSize = fitFontSize(citationNote, {
    maxPx: 30,
    minPx: 18,
    boxWidthPx: 980,
    maxLines: 4,
  });

  const hardcoverFallback = (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "#141D2F",
        backgroundImage: "linear-gradient(135deg, #1E293B 0%, #0F172A 100%)",
        borderLeft: `16px solid ${EDITORIAL_TOKENS.crimson}`,
        padding: "48px 36px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontFamily: fonts.mono, fontSize: 12, color: EDITORIAL_TOKENS.gold, letterSpacing: 1.6 }}>
          MONOGRAPH
        </span>
        <BookOpen size={20} color={EDITORIAL_TOKENS.gold} />
      </div>
      <div>
        <div
          style={{
            fontFamily: fonts.serif,
            fontSize: bookTitleSize,
            fontWeight: 800,
            lineHeight: 1.18,
            color: EDITORIAL_TOKENS.textPrimary,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {bookTitle}
        </div>
        <div
          style={{
            width: 72,
            height: 3,
            backgroundColor: EDITORIAL_TOKENS.gold,
            margin: "20px 0",
          }}
        />
        <div style={{ fontSize: 20, color: EDITORIAL_TOKENS.textSecondary }}>{author}</div>
      </div>
      <div style={{ fontFamily: fonts.mono, fontSize: 12, color: EDITORIAL_TOKENS.textMuted }}>
        TRACK-B ARCHIVAL EDITION
      </div>
    </div>
  );

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: EDITORIAL_TOKENS.bgGradient,
        fontFamily: fonts.sans,
        padding: "88px 110px 56px",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={EDITORIAL_TOKENS.gold} />

      <div
        style={{
          display: "flex",
          gap: 72,
          alignItems: "center",
          height: "calc(100% - 64px)",
          opacity: entrance,
        }}
      >
        {/* 2:3 Portrait Cover Frame */}
        <div
          style={{
            width: 430,
            height: 645,
            flexShrink: 0,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${EDITORIAL_TOKENS.border}`,
            backgroundColor: EDITORIAL_TOKENS.card,
          }}
        >
          <SafeAssetImg
            assetRef={scene.asset_ref}
            assetBaseUrl={assetBaseUrl}
            alt={`${bookTitle} by ${author}`}
            fallback={hardcoverFallback}
          />
        </div>

        {/* Right Citation Dossier */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 24, overflow: "hidden" }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 18px",
              borderRadius: 999,
              backgroundColor: EDITORIAL_TOKENS.goldMuted,
              border: `1px solid ${EDITORIAL_TOKENS.gold}`,
              alignSelf: "flex-start",
            }}
          >
            <BookOpen size={17} color={EDITORIAL_TOKENS.gold} />
            <span
              style={{
                fontFamily: fonts.mono,
                fontSize: 14,
                fontWeight: 700,
                letterSpacing: 1.6,
                color: EDITORIAL_TOKENS.gold,
              }}
            >
              PRIMARY SOURCE CITATION
            </span>
          </div>

          <h2
            style={{
              margin: 0,
              fontFamily: fonts.serif,
              fontSize: headlineSize,
              lineHeight: 1.15,
              color: EDITORIAL_TOKENS.textPrimary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.headline}
          </h2>

          <div
            style={{
              padding: "22px 26px",
              borderRadius: 14,
              backgroundColor: EDITORIAL_TOKENS.card,
              border: `1px solid ${EDITORIAL_TOKENS.border}`,
              borderLeft: `5px solid ${EDITORIAL_TOKENS.crimson}`,
            }}
          >
            <div style={{ fontFamily: fonts.mono, fontSize: 13, color: EDITORIAL_TOKENS.textMuted, letterSpacing: 1.4 }}>
              WORK & AUTHOR
            </div>
            <div style={{ fontSize: 26, fontWeight: 700, color: EDITORIAL_TOKENS.textPrimary, marginTop: 6 }}>
              {bookTitle} — <span style={{ color: EDITORIAL_TOKENS.gold }}>{author}</span>
            </div>
          </div>

          {citationNote.trim() ? (
            <p
              style={{
                margin: 0,
                fontSize: subtextSize,
                lineHeight: 1.45,
                color: EDITORIAL_TOKENS.textSecondary,
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {citationNote}
            </p>
          ) : null}
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: 110,
          right: 110,
          bottom: 44,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderTop: `1px solid ${EDITORIAL_TOKENS.border}`,
          paddingTop: 16,
        }}
      >
        <span style={{ fontFamily: fonts.mono, fontSize: 13, color: EDITORIAL_TOKENS.textMuted }}>
          {scene.scene_id.toUpperCase()} // ARCHIVAL CITATION
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// Graceful fallback for non-MVP expansion components until T9
export const EditorialFallbackScene: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const entrance = spring({ frame, fps, config: { damping: 18, stiffness: 120 } });

  const headlineFontPx = fitFontSize(scene.headline, {
    maxPx: 60,
    minPx: 32,
    boxWidthPx: 1120,
    maxLines: 3,
  });
  const subtextFontPx = fitFontSize(scene.subtext, {
    maxPx: 28,
    minPx: 18,
    boxWidthPx: 1120,
    maxLines: 3,
  });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: EDITORIAL_TOKENS.bgGradient,
        fontFamily: fonts.sans,
        padding: "96px 110px",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={EDITORIAL_TOKENS.teal} />
      <div style={{ display: "flex", gap: 60, alignItems: "center", height: "100%", opacity: entrance }}>
        <div style={{ flex: 1, overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
            <Layers size={20} color={EDITORIAL_TOKENS.teal} />
            <span style={{ fontFamily: fonts.mono, fontSize: 14, color: EDITORIAL_TOKENS.teal, letterSpacing: 1.5 }}>
              {scene.component.toUpperCase()}
            </span>
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: fonts.serif,
              fontSize: headlineFontPx,
              color: EDITORIAL_TOKENS.textPrimary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.headline}
          </h2>
          {scene.subtext.trim() ? (
            <p
              style={{
                margin: "20px 0 0",
                fontSize: subtextFontPx,
                color: EDITORIAL_TOKENS.textSecondary,
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {scene.subtext}
            </p>
          ) : null}
          <div style={{ marginTop: 32 }}>
            <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
          </div>
        </div>
        <div
          style={{
            width: 520,
            height: 520,
            borderRadius: 18,
            overflow: "hidden",
            border: `1px solid ${EDITORIAL_TOKENS.border}`,
            flexShrink: 0,
          }}
        >
          <SafeAssetImg
            assetRef={scene.asset_ref}
            assetBaseUrl={assetBaseUrl}
            alt={scene.headline}
            fallback={<MotifArtwork motif={scene.fallback_motif} accentColor={EDITORIAL_TOKENS.teal} />}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const ThumbnailStill: React.FC<{
  blueprint: ThumbnailBlueprint;
  topic?: string;
}> = ({ blueprint, topic }) => {
  const fonts = loadEditorialFonts();
  const overlayWords = truncateSafe(blueprint.overlay_text || "THE HIDDEN COST", 36);
  const overlaySize = fitFontSize(overlayWords, {
    maxPx: 112,
    minPx: 54,
    boxWidthPx: 660,
    maxLines: 3,
    charWidthRatio: 0.6,
  });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: EDITORIAL_TOKENS.bg,
        backgroundImage: "linear-gradient(125deg, #0A0D14 0%, #151E30 58%, #26121A 100%)",
        fontFamily: fonts.sans,
        padding: 64,
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: 48,
        overflow: "hidden",
      }}
    >
      {/* Left High-Contrast Copy */}
      <div style={{ flex: 1.2, display: "flex", flexDirection: "column", gap: 22, overflow: "hidden" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
          <Sparkles size={22} color={EDITORIAL_TOKENS.gold} />
          <span style={{ fontFamily: fonts.mono, fontSize: 16, letterSpacing: 1.8, color: EDITORIAL_TOKENS.gold }}>
            {truncateSafe(blueprint.concept_name.toUpperCase(), 38)}
          </span>
        </div>
        <h1
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: overlaySize,
            lineHeight: 1.05,
            fontWeight: 800,
            color: EDITORIAL_TOKENS.textPrimary,
            overflow: "hidden",
            wordBreak: "break-word",
          }}
        >
          {overlayWords}
        </h1>
        {topic ? (
          <div style={{ fontSize: 22, color: EDITORIAL_TOKENS.textSecondary, overflow: "hidden", wordBreak: "break-word" }}>
            {truncateSafe(topic, 78)}
          </div>
        ) : null}
      </div>

      {/* Right Focal Subject Zone */}
      <div
        style={{
          flex: 0.9,
          height: 560,
          borderRadius: 20,
          backgroundColor: EDITORIAL_TOKENS.card,
          border: `3px solid ${EDITORIAL_TOKENS.crimson}`,
          padding: 32,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          overflow: "hidden",
        }}
      >
        <div style={{ width: "100%", height: 340, borderRadius: 12, overflow: "hidden" }}>
          <MotifArtwork motif="grid_radar" accentColor={EDITORIAL_TOKENS.crimson} />
        </div>
        <div style={{ fontSize: 20, fontWeight: 700, color: EDITORIAL_TOKENS.textPrimary, overflow: "hidden", wordBreak: "break-word" }}>
          {truncateSafe(blueprint.focal_subject, 80)}
        </div>
        <div style={{ fontFamily: fonts.mono, fontSize: 14, color: EDITORIAL_TOKENS.gold }}>
          {truncateSafe(blueprint.contrast_scheme, 60)}
        </div>
      </div>
    </AbsoluteFill>
  );
};
