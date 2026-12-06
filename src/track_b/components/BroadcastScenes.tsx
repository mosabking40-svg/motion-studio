import React from "react";
import { evolvePath } from "@remotion/paths";
import {
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  FileText,
  Lightbulb,
  Quote,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useTrackBTheme } from "../theme";
import {
  type ResolvedTrackBTheme,
  type VisualSceneNode,
  clampNum,
  fitFontSize,
  loadEditorialFonts,
  truncateSafe,
} from "../types";
import {
  AmplitudeReactiveBar,
  MotifArtwork,
  SafeAssetImg,
  type SceneRenderProps,
  SplitComparison,
  SubtleGridBackdrop,
  getStringArrayProp,
  getStringProp,
  parseWordTimings,
  stripPunctuationKey,
} from "./MvpScenes";

export { SplitComparison };

interface SeriesPoint {
  label: string;
  value: number;
}

const parseSeriesArray = (
  payload: Record<string, unknown>,
  key: string,
  fallback: SeriesPoint[]
): SeriesPoint[] => {
  const raw = payload[key];
  const parsed: SeriesPoint[] = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i];
      if (!item || typeof item !== "object") {
        continue;
      }
      const rec = item as Record<string, unknown>;
      const numVal = Number(rec.value);
      if (!Number.isFinite(numVal)) {
        continue;
      }
      const lbl =
        typeof rec.label === "string" && rec.label.trim()
          ? rec.label.trim()
          : `Item ${i + 1}`;
      parsed.push({ label: truncateSafe(lbl, 18), value: numVal });
    }
  }
  return parsed.length >= 2 ? parsed.slice(0, 7) : fallback;
};

const formatScaledNumber = (current: number, target: number): string => {
  const targetStr = String(target);
  const dotIdx = targetStr.indexOf(".");
  const decimals = dotIdx !== -1 ? Math.min(2, targetStr.length - dotIdx - 1) : 0;
  const fixed =
    decimals > 0 ? current.toFixed(decimals) : String(Math.round(current));
  const parts = fixed.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
};

const SceneShell: React.FC<{
  scene: VisualSceneNode;
  amplitude: number;
  tag: string;
  badgeLabel?: string;
  accentColor?: string;
  theme: ResolvedTrackBTheme;
  children: React.ReactNode;
}> = ({ scene, amplitude, tag, badgeLabel, accentColor, theme, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const accent = accentColor || theme.gold;

  const headlinePx = fitFontSize(scene.headline, {
    maxPx: 50,
    minPx: 28,
    boxWidthPx: 1460,
    maxLines: 2,
  });
  const subtextPx = fitFontSize(scene.subtext, {
    maxPx: 24,
    minPx: 17,
    boxWidthPx: 1460,
    maxLines: 2,
  });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: theme.bg,
        backgroundImage: theme.bgGradient,
        fontFamily: fonts.sans,
        padding: "62px 92px 50px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={accent} />

      <div style={{ opacity: enter, zIndex: 2, maxWidth: 1560 }}>
        {badgeLabel ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "6px 16px",
              borderRadius: 999,
              backgroundColor: theme.card,
              border: `1px solid ${accent}`,
              marginBottom: 14,
            }}
          >
            <Zap size={15} color={accent} />
            <span
              style={{
                fontFamily: fonts.mono,
                fontSize: 13,
                fontWeight: 700,
                letterSpacing: 1.8,
                color: accent,
              }}
            >
              {truncateSafe(badgeLabel.toUpperCase(), 38)}
            </span>
          </div>
        ) : null}
        <h2
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: headlinePx,
            lineHeight: 1.12,
            fontWeight: 800,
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
              fontSize: subtextPx,
              lineHeight: 1.35,
              color: theme.textSecondary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.subtext}
          </p>
        ) : null}
      </div>

      <div style={{ flex: 1, zIndex: 2, display: "flex", alignItems: "center", margin: "22px 0" }}>
        {children}
      </div>

      <div
        style={{
          zIndex: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.textMuted }}>
          {scene.scene_id.toUpperCase()} // {tag}
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// 1. KineticTitleCard
export const KineticTitleCard: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};
  const promiseLabel = truncateSafe(
    getStringProp(payload, "promise_label", "CORE INVESTIGATION"),
    38
  );
  const wordTimings = parseWordTimings(payload);

  const heroEnter = spring({ frame, fps, config: { damping: 15, stiffness: 120 } });
  const slideY = interpolate(heroEnter, [0, 1], [34, 0]);
  const barWidth = interpolate(frame, [0, 22], [0, 132], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const headlineSize = fitFontSize(scene.headline, {
    maxPx: 86,
    minPx: 42,
    boxWidthPx: 1020,
    maxLines: 3,
    charWidthRatio: 0.58,
  });
  const subtextSize = fitFontSize(scene.subtext, {
    maxPx: 30,
    minPx: 18,
    boxWidthPx: 980,
    maxLines: 3,
  });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: theme.bg,
        backgroundImage: theme.bgGradient,
        fontFamily: fonts.sans,
        padding: "72px 96px 56px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={theme.gold} />

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 56,
          zIndex: 2,
        }}
      >
        <div
          style={{
            flex: 1.35,
            display: "flex",
            flexDirection: "column",
            gap: 24,
            opacity: heroEnter,
            transform: `translateY(${slideY}px)`,
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: barWidth, height: 5, backgroundColor: theme.gold, borderRadius: 3 }} />
            <span
              style={{
                fontFamily: fonts.mono,
                fontSize: 15,
                fontWeight: 700,
                letterSpacing: 2.2,
                color: theme.gold,
              }}
            >
              {promiseLabel.toUpperCase()}
            </span>
          </div>

          <h1
            style={{
              margin: 0,
              fontFamily: fonts.serif,
              fontSize: headlineSize,
              lineHeight: 1.07,
              fontWeight: 800,
              color: theme.textPrimary,
              overflow: "hidden",
              wordBreak: "break-word",
            }}
          >
            {scene.headline}
          </h1>

          {scene.subtext.trim() ? (
            <p
              style={{
                margin: 0,
                fontSize: subtextSize,
                lineHeight: 1.45,
                color: theme.textSecondary,
                maxWidth: 940,
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {scene.subtext}
            </p>
          ) : null}

          {wordTimings.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
              {wordTimings.slice(0, 12).map((wt, idx) => {
                const spoken = frame >= wt.start_frame;
                const active = frame >= wt.start_frame && frame <= wt.end_frame;
                return (
                  <span
                    key={`wt-${idx}-${wt.start_frame}`}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      fontSize: 18,
                      fontWeight: active ? 700 : 500,
                      backgroundColor: active ? theme.gold : "transparent",
                      color: active ? theme.bg : spoken ? theme.textPrimary : theme.textMuted,
                    }}
                  >
                    {wt.word}
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>

        <div
          style={{
            flex: 0.9,
            height: 540,
            borderRadius: 22,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            padding: 18,
            display: "flex",
            flexDirection: "column",
            gap: 14,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              flex: 1,
              borderRadius: 14,
              overflow: "hidden",
              border: `1px solid ${theme.border}`,
            }}
          >
            <SafeAssetImg
              assetRef={scene.asset_ref}
              assetBaseUrl={assetBaseUrl}
              alt={scene.headline}
              fallback={<MotifArtwork motif={scene.fallback_motif} accentColor={theme.gold} />}
            />
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontFamily: fonts.mono,
              fontSize: 13,
              color: theme.textMuted,
            }}
          >
            <span>{theme.channelName ? theme.channelName.toUpperCase() : "EDITORIAL 16:9"}</span>
            <span style={{ color: theme.teal }}>CH {String(scene.chapter_index).padStart(2, "0")}</span>
          </div>
        </div>
      </div>

      <div
        style={{
          zIndex: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.textMuted }}>
          {scene.scene_id.toUpperCase()} // KINETIC TITLE CARD
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// 3. AnimatedStatCounter
export const AnimatedStatCounter: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const rawTarget = Number(payload.value ?? payload.target_value ?? 87);
  const targetValue = Number.isFinite(rawTarget) ? rawTarget : 87;
  const prefix = truncateSafe(getStringProp(payload, "prefix", ""), 6);
  const unit = truncateSafe(getStringProp(payload, "unit", "%"), 14);
  const statLabel = truncateSafe(
    getStringProp(payload, "label", getStringProp(payload, "metric_label", scene.headline)),
    64
  );
  const contextText = truncateSafe(getStringProp(payload, "context", scene.subtext), 140);

  const countProgress = interpolate(frame, [4, 48], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const eased = 1 - Math.pow(1 - countProgress, 3);
  const animatedValue = targetValue * eased;
  const cardSpring = spring({ frame, fps, config: { damping: 16, stiffness: 110 } });
  const ringRadius = 190 + clampNum(amplitude, 0, 1) * 34;

  const formattedNum = `${prefix}${formatScaledNumber(animatedValue, targetValue)}`;
  const numberPx = fitFontSize(formattedNum + unit, {
    maxPx: 148,
    minPx: 72,
    boxWidthPx: 1100,
    maxLines: 1,
    charWidthRatio: 0.62,
  });

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="ANIMATED STAT COUNTER"
      badgeLabel="KEY METRIC TELEMETRY"
      accentColor={theme.gold}
      theme={theme}
    >
      <div
        style={{
          width: "100%",
          height: 540,
          backgroundColor: theme.card,
          border: `1.5px solid ${theme.border}`,
          borderRadius: 24,
          position: "relative",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "42px 64px",
          overflow: "hidden",
          opacity: cardSpring,
        }}
      >
        <svg
          width={520}
          height={520}
          viewBox="0 0 520 520"
          style={{ position: "absolute", opacity: 0.24, pointerEvents: "none" }}
        >
          <circle cx={260} cy={260} r={ringRadius} fill="none" stroke={theme.gold} strokeWidth={2.5} />
          <circle cx={260} cy={260} r={145} fill="none" stroke={theme.teal} strokeWidth={1.5} strokeDasharray="8 6" />
        </svg>

        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "center",
            gap: 16,
            zIndex: 2,
          }}
        >
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: numberPx,
              fontWeight: 800,
              color: theme.gold,
              letterSpacing: -2,
            }}
          >
            {formattedNum}
          </span>
          {unit ? (
            <span
              style={{
                fontFamily: fonts.sans,
                fontSize: Math.max(36, Math.round(numberPx * 0.44)),
                fontWeight: 700,
                color: theme.teal,
              }}
            >
              {unit}
            </span>
          ) : null}
        </div>

        <div
          style={{
            marginTop: 18,
            fontFamily: fonts.serif,
            fontSize: 36,
            fontWeight: 700,
            color: theme.textPrimary,
            textAlign: "center",
            zIndex: 2,
          }}
        >
          {statLabel}
        </div>

        {contextText ? (
          <div
            style={{
              marginTop: 16,
              padding: "12px 24px",
              borderRadius: 12,
              backgroundColor: theme.bg,
              border: `1px solid ${theme.border}`,
              fontSize: 22,
              color: theme.textSecondary,
              maxWidth: 1120,
              textAlign: "center",
              zIndex: 2,
            }}
          >
            {contextText}
          </div>
        ) : null}
      </div>
    </SceneShell>
  );
};

// 4. TimelineFlow
export const TimelineFlow: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const rawEvents = Array.isArray(payload.events) ? payload.events : [];
  const events: Array<{ year: string; label: string; detail: string }> = [];
  for (let i = 0; i < rawEvents.length && events.length < 5; i += 1) {
    const ev = rawEvents[i];
    if (ev && typeof ev === "object") {
      const rec = ev as Record<string, unknown>;
      events.push({
        year: truncateSafe(String(rec.year || rec.date || `PHASE ${i + 1}`), 16),
        label: truncateSafe(String(rec.label || rec.title || `Milestone ${i + 1}`), 44),
        detail: truncateSafe(String(rec.detail || rec.description || ""), 88),
      });
    }
  }
  if (events.length < 2) {
    events.push(
      { year: "ORIGIN", label: "Baseline State", detail: scene.headline },
      { year: "SHIFT", label: "Inflection Point", detail: scene.subtext || "Key mechanism triggered." }
    );
  }

  const spinePct = interpolate(frame, [4, 34], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="TIMELINE FLOW"
      badgeLabel="CHRONOLOGICAL ARC"
      accentColor={theme.teal}
      theme={theme}
    >
      <div
        style={{
          width: "100%",
          height: 520,
          position: "relative",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            position: "relative",
            width: "100%",
            height: 6,
            backgroundColor: theme.border,
            borderRadius: 4,
            marginBottom: 42,
          }}
        >
          <div
            style={{
              width: `${spinePct}%`,
              height: "100%",
              backgroundColor: theme.gold,
              borderRadius: 4,
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 24, alignItems: "stretch" }}>
          {events.map((ev, idx) => {
            const delay = idx * 10;
            const nodeEnter = spring({
              frame: Math.max(0, frame - delay),
              fps,
              config: { damping: 15, stiffness: 120 },
            });
            const cardTitlePx = fitFontSize(ev.label, {
              maxPx: 26,
              minPx: 18,
              boxWidthPx: 290,
              maxLines: 2,
            });
            return (
              <div
                key={`tl-${idx}`}
                style={{
                  flex: 1,
                  opacity: nodeEnter,
                  transform: `translateY(${interpolate(nodeEnter, [0, 1], [24, 0])}px)`,
                  backgroundColor: theme.card,
                  border: `1.5px solid ${idx === events.length - 1 ? theme.gold : theme.border}`,
                  borderTop: `5px solid ${idx % 2 === 0 ? theme.gold : theme.teal}`,
                  borderRadius: 16,
                  padding: "24px 22px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  minHeight: 310,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span
                    style={{
                      fontFamily: fonts.mono,
                      fontSize: 18,
                      fontWeight: 800,
                      color: theme.gold,
                    }}
                  >
                    {ev.year}
                  </span>
                  <Clock size={18} color={theme.teal} />
                </div>
                <div
                  style={{
                    fontFamily: fonts.serif,
                    fontSize: cardTitlePx,
                    fontWeight: 700,
                    color: theme.textPrimary,
                    lineHeight: 1.25,
                  }}
                >
                  {ev.label}
                </div>
                {ev.detail ? (
                  <div style={{ fontSize: 19, lineHeight: 1.4, color: theme.textSecondary }}>
                    {ev.detail}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </SceneShell>
  );
};

// 5. MindMapDiagram
export const MindMapDiagram: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const centerNode = truncateSafe(
    getStringProp(payload, "center_node", getStringProp(payload, "center_label", scene.headline)),
    42
  );
  const rawBranchesList = payload.branches !== undefined ? payload.branches : payload.nodes;
  const rawBranches = Array.isArray(rawBranchesList) ? rawBranchesList : [];
  const branches: Array<{ label: string; detail: string }> = [];
  for (let i = 0; i < rawBranches.length && branches.length < 6; i += 1) {
    const item = rawBranches[i];
    if (typeof item === "string" && item.trim()) {
      branches.push({ label: truncateSafe(item.trim(), 34), detail: "" });
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      branches.push({
        label: truncateSafe(String(rec.label || rec.title || `Node ${i + 1}`), 34),
        detail: truncateSafe(String(rec.detail || rec.description || ""), 70),
      });
    }
  }
  while (branches.length < 2) {
    branches.push({
      label: branches.length === 0 ? "Primary Driver" : "Secondary Effect",
      detail: scene.subtext || "Causal mechanism",
    });
  }

  const leftBranches = branches.filter((_, idx) => idx % 2 === 0);
  const rightBranches = branches.filter((_, idx) => idx % 2 === 1);

  const lineProgress = interpolate(frame, [6, 30], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const coreScale = spring({ frame, fps, config: { damping: 14, stiffness: 120 } });

  const renderBranchCard = (b: { label: string; detail: string }, idx: number, accent: string) => {
    const enter = spring({
      frame: Math.max(0, frame - 8 - idx * 6),
      fps,
      config: { damping: 15, stiffness: 120 },
    });
    return (
      <div
        key={`br-${idx}-${b.label}`}
        style={{
          opacity: enter,
          backgroundColor: theme.card,
          border: `1.5px solid ${theme.border}`,
          borderLeft: `5px solid ${accent}`,
          borderRadius: 16,
          padding: "20px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div
          style={{
            fontFamily: fonts.serif,
            fontSize: 24,
            fontWeight: 700,
            color: theme.textPrimary,
          }}
        >
          {b.label}
        </div>
        {b.detail ? (
          <div style={{ fontSize: 18, lineHeight: 1.35, color: theme.textSecondary }}>
            {b.detail}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="MIND MAP DIAGRAM"
      badgeLabel="SYSTEM CONSTELLATION"
      accentColor={theme.teal}
      theme={theme}
    >
      <div
        style={{
          width: "100%",
          height: 540,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 36,
        }}
      >
        <svg
          width={1736}
          height={540}
          viewBox="0 0 1736 540"
          style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
        >
          {[140, 270, 400].map((yPos, idx) => {
            const leftEvo = evolvePath(lineProgress, `M 868 270 C 680 270, 620 ${yPos}, 480 ${yPos}`);
            const rightEvo = evolvePath(lineProgress, `M 868 270 C 1056 270, 1116 ${yPos}, 1256 ${yPos}`);
            return (
              <g key={`curve-${idx}`}>
                <path
                  d={`M 868 270 C 680 270, 620 ${yPos}, 480 ${yPos}`}
                  fill="none"
                  stroke={theme.teal}
                  strokeWidth={2.5}
                  strokeDasharray={leftEvo.strokeDasharray}
                  strokeDashoffset={leftEvo.strokeDashoffset}
                  opacity={0.75}
                />
                <path
                  d={`M 868 270 C 1056 270, 1116 ${yPos}, 1256 ${yPos}`}
                  fill="none"
                  stroke={theme.gold}
                  strokeWidth={2.5}
                  strokeDasharray={rightEvo.strokeDasharray}
                  strokeDashoffset={rightEvo.strokeDashoffset}
                  opacity={0.75}
                />
              </g>
            );
          })}
        </svg>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 22, zIndex: 2 }}>
          {leftBranches.map((b, i) => renderBranchCard(b, i * 2, theme.teal))}
        </div>

        <div
          style={{
            width: 340,
            minHeight: 190,
            borderRadius: 24,
            backgroundColor: theme.bg,
            border: `3px solid ${theme.gold}`,
            padding: "28px 26px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            transform: `scale(${coreScale})`,
            zIndex: 3,
          }}
        >
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: 12,
              letterSpacing: 1.8,
              color: theme.gold,
              marginBottom: 10,
            }}
          >
            CORE MECHANISM
          </span>
          <div
            style={{
              fontFamily: fonts.serif,
              fontSize: fitFontSize(centerNode, {
                maxPx: 32,
                minPx: 20,
                boxWidthPx: 280,
                maxLines: 3,
              }),
              fontWeight: 800,
              color: theme.textPrimary,
              lineHeight: 1.18,
            }}
          >
            {centerNode}
          </div>
        </div>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 22, zIndex: 2 }}>
          {rightBranches.map((b, i) => renderBranchCard(b, i * 2 + 1, theme.gold))}
        </div>
      </div>
    </SceneShell>
  );
};

// 6. QuoteSpotlight
export const QuoteSpotlight: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const quoteText = getStringProp(payload, "quote_text", scene.headline);
  const attribution = truncateSafe(
    getStringProp(payload, "attribution", scene.subtext || "Primary Source"),
    70
  );
  const emphasisSet = getStringArrayProp(payload, "emphasis_words").map(stripPunctuationKey);
  const wordTimings = parseWordTimings(payload);
  const words = quoteText.split(/\s+/).filter(Boolean);

  const cardEnter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const quoteFontPx = fitFontSize(quoteText, {
    maxPx: 66,
    minPx: 32,
    boxWidthPx: 1420,
    maxLines: 5,
  });

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="QUOTE SPOTLIGHT"
      badgeLabel="VERBATIM STATEMENT"
      accentColor={theme.crimson}
      theme={theme}
    >
      <div
        style={{
          width: "100%",
          minHeight: 490,
          backgroundColor: theme.card,
          border: `1.5px solid ${theme.border}`,
          borderLeft: `8px solid ${theme.gold}`,
          borderRadius: 22,
          padding: "48px 64px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          opacity: cardEnter,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 24 }}>
          <Quote size={54} color={theme.gold} style={{ flexShrink: 0, marginTop: 8 }} />
          <div style={{ display: "flex", flexWrap: "wrap", columnGap: 14, rowGap: 10 }}>
            {words.map((word, idx) => {
              const timed = wordTimings[idx];
              const isSpoken = timed
                ? frame >= timed.start_frame
                : frame >= Math.round(idx * 2.5);
              const isActive = timed
                ? frame >= timed.start_frame && frame <= timed.end_frame
                : Math.floor(frame / 4) === idx;
              const isEmphasized =
                emphasisSet.indexOf(stripPunctuationKey(word)) !== -1;
              return (
                <span
                  key={`q-${idx}-${word}`}
                  style={{
                    fontFamily: fonts.serif,
                    fontSize: quoteFontPx,
                    lineHeight: 1.24,
                    fontWeight: isEmphasized || isActive ? 800 : 600,
                    color: isActive
                      ? theme.gold
                      : isEmphasized
                        ? theme.teal
                        : isSpoken
                          ? theme.textPrimary
                          : theme.textMuted,
                    borderBottom: isEmphasized ? `3px solid ${theme.gold}` : "none",
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </div>

        <div
          style={{
            marginTop: 28,
            paddingTop: 20,
            borderTop: `1px solid ${theme.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span
            style={{
              fontFamily: fonts.mono,
              fontSize: 20,
              fontWeight: 700,
              color: theme.gold,
            }}
          >
            — {attribution}
          </span>
          <Sparkles size={22} color={theme.teal} />
        </div>
      </div>
    </SceneShell>
  );
};

// 7. DataBarChart
export const DataBarChart: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const series = parseSeriesArray(payload, "series", [
    { label: "Control", value: 38 },
    { label: "Intervention", value: 84 },
  ]);
  const unit = truncateSafe(getStringProp(payload, "unit", ""), 12);
  let maxAbs = 1;
  let peakItem = series[0];
  for (let i = 0; i < series.length; i += 1) {
    const absVal = Math.abs(series[i].value);
    if (absVal > maxAbs) {
      maxAbs = absVal;
      peakItem = series[i];
    }
  }

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="DATA BAR CHART"
      badgeLabel="EMPIRICAL BREAKDOWN"
      accentColor={theme.teal}
      theme={theme}
    >
      <div style={{ width: "100%", height: 530, display: "flex", gap: 36 }}>
        <div
          style={{
            flex: 1.5,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderRadius: 20,
            padding: "36px 40px",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-around",
            gap: 24,
          }}
        >
          {series.map((pt, idx) => {
            const grow = interpolate(frame, [idx * 4, idx * 4 + 24], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const barHeight = Math.max(16, Math.round((Math.abs(pt.value) / maxAbs) * 320 * grow));
            const isNeg = pt.value < 0;
            const barColor = isNeg ? theme.crimson : idx % 2 === 0 ? theme.gold : theme.teal;
            return (
              <div
                key={`bar-${idx}-${pt.label}`}
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  height: "100%",
                  gap: 12,
                }}
              >
                <span
                  style={{
                    fontFamily: fonts.mono,
                    fontSize: 22,
                    fontWeight: 700,
                    color: barColor,
                  }}
                >
                  {pt.value}
                  {unit}
                </span>
                <div
                  style={{
                    width: "70%",
                    maxWidth: 112,
                    height: barHeight,
                    borderRadius: "10px 10px 4px 4px",
                    backgroundColor: barColor,
                  }}
                />
                <span
                  style={{
                    fontSize: 18,
                    fontWeight: 600,
                    color: theme.textSecondary,
                    textAlign: "center",
                  }}
                >
                  {pt.label}
                </span>
              </div>
            );
          })}
        </div>

        <div
          style={{
            flex: 0.65,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderTop: `6px solid ${theme.gold}`,
            borderRadius: 20,
            padding: "32px 30px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.gold, letterSpacing: 1.6 }}>
              PEAK OBSERVATION
            </span>
            <div
              style={{
                marginTop: 14,
                fontFamily: fonts.mono,
                fontSize: 58,
                fontWeight: 800,
                color: theme.textPrimary,
              }}
            >
              {peakItem.value}
              {unit}
            </div>
            <div style={{ marginTop: 8, fontSize: 24, fontWeight: 700, color: theme.teal }}>
              {peakItem.label}
            </div>
          </div>
          <div style={{ fontSize: 19, lineHeight: 1.45, color: theme.textSecondary }}>
            {truncateSafe(scene.subtext || "Comparative quantitative evidence across sampled cohorts.", 110)}
          </div>
        </div>
      </div>
    </SceneShell>
  );
};

// 8. LineTrendGraph
export const LineTrendGraph: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const seriesKey = Array.isArray(payload.points) ? "points" : "series";
  const points = parseSeriesArray(payload, seriesKey, [
    { label: "Start", value: 22 },
    { label: "Mid", value: 49 },
    { label: "Peak", value: 86 },
  ]);
  const unit = truncateSafe(getStringProp(payload, "unit", ""), 10);

  let minV = points[0].value;
  let maxV = points[0].value;
  for (let i = 1; i < points.length; i += 1) {
    if (points[i].value < minV) minV = points[i].value;
    if (points[i].value > maxV) maxV = points[i].value;
  }
  const spanV = Math.max(1, maxV - minV);

  const svgW = 1100;
  const svgH = 400;
  const padX = 76;
  const padY = 48;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padY * 2;

  const coords = points.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, points.length - 1)) * plotW;
    const y = padY + plotH - ((pt.value - minV) / spanV) * plotH;
    return { x, y, pt };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const traceProgress = interpolate(frame, [4, 42], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const evolved = evolvePath(traceProgress, linePath);
  const delta = Math.round((points[points.length - 1].value - points[0].value) * 10) / 10;

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="LINE TREND GRAPH"
      badgeLabel="TRAJECTORY CURVE"
      accentColor={theme.gold}
      theme={theme}
    >
      <div style={{ width: "100%", height: 530, display: "flex", gap: 36 }}>
        <div
          style={{
            flex: 1.55,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderRadius: 20,
            padding: "24px 28px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <svg width="100%" height={400} viewBox={`0 0 ${svgW} ${svgH}`}>
            {[0, 0.33, 0.66, 1].map((t, i) => {
              const y = padY + t * plotH;
              return (
                <line
                  key={`grid-${i}`}
                  x1={padX}
                  y1={y}
                  x2={svgW - padX}
                  y2={y}
                  stroke={theme.border}
                  strokeDasharray="6 6"
                  strokeWidth={1.5}
                />
              );
            })}
            <path
              d={linePath}
              fill="none"
              stroke={theme.gold}
              strokeWidth={6}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={evolved.strokeDasharray}
              strokeDashoffset={evolved.strokeDashoffset}
            />
            {coords.map((c, idx) => {
              const threshold = idx / Math.max(1, coords.length - 1);
              const visible = traceProgress >= threshold - 0.05;
              return visible ? (
                <g key={`pt-${idx}`}>
                  <circle cx={c.x} cy={c.y} r={9} fill={theme.teal} stroke={theme.bg} strokeWidth={3} />
                  <text
                    x={c.x}
                    y={Math.max(24, c.y - 18)}
                    textAnchor="middle"
                    fill={theme.textPrimary}
                    fontSize={18}
                    fontFamily={fonts.mono}
                    fontWeight="bold"
                  >
                    {c.pt.value}
                    {unit}
                  </text>
                </g>
              ) : null;
            })}
          </svg>
          <div style={{ display: "flex", justifyContent: "space-between", padding: "0 44px" }}>
            {points.map((pt, idx) => (
              <span key={`xl-${idx}`} style={{ fontFamily: fonts.mono, fontSize: 16, color: theme.textMuted }}>
                {pt.label}
              </span>
            ))}
          </div>
        </div>

        <div
          style={{
            flex: 0.6,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderTop: `6px solid ${theme.teal}`,
            borderRadius: 20,
            padding: "32px 28px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <TrendingUp size={22} color={theme.teal} />
              <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.teal, letterSpacing: 1.5 }}>
                NET SHIFT
              </span>
            </div>
            <div
              style={{
                marginTop: 18,
                fontFamily: fonts.mono,
                fontSize: 58,
                fontWeight: 800,
                color: delta >= 0 ? theme.gold : theme.crimson,
              }}
            >
              {delta >= 0 ? `+${delta}` : delta}
              {unit}
            </div>
          </div>
          <div style={{ fontSize: 19, lineHeight: 1.45, color: theme.textSecondary }}>
            {truncateSafe(scene.subtext || "Longitudinal shift mapped cleanly across time.", 110)}
          </div>
        </div>
      </div>
    </SceneShell>
  );
};

// 9. HighlightedDocument
export const HighlightedDocument: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const excerpt = truncateSafe(
    getStringProp(payload, "excerpt", scene.subtext || scene.headline),
    260
  );
  const sourceTitle = truncateSafe(
    getStringProp(
      payload,
      "source_title",
      getStringProp(
        payload,
        "document_title",
        getStringProp(payload, "book_title", scene.headline)
      )
    ),
    56
  );
  const author = truncateSafe(
    getStringProp(payload, "author", getStringProp(payload, "source_author", "Archival Record")),
    44
  );
  const highlights = getStringArrayProp(payload, "highlight_phrases").map((p) => p.toLowerCase());
  const sweepProgress = interpolate(frame, [8, 34], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });

  const excerptWords = excerpt.split(/\s+/).filter(Boolean);
  const excerptSize = fitFontSize(excerpt, {
    maxPx: 30,
    minPx: 20,
    boxWidthPx: 860,
    maxLines: 7,
  });

  const isHighlightedWord = (word: string): boolean => {
    const clean = stripPunctuationKey(word);
    if (!clean) return false;
    for (let i = 0; i < highlights.length; i += 1) {
      if (highlights[i].indexOf(clean) !== -1) {
        return true;
      }
    }
    return false;
  };

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="HIGHLIGHTED DOCUMENT"
      badgeLabel="PRIMARY SOURCE ARCHIVE"
      accentColor={theme.gold}
      theme={theme}
    >
      <div style={{ width: "100%", height: 530, display: "flex", gap: 36, opacity: enter }}>
        <div
          style={{
            flex: 1.45,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderTop: `6px solid ${theme.gold}`,
            borderRadius: 20,
            padding: "36px 42px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <FileText size={22} color={theme.gold} />
              <span style={{ fontFamily: fonts.mono, fontSize: 16, fontWeight: 700, color: theme.gold }}>
                {sourceTitle}
              </span>
            </div>
            <span style={{ fontFamily: fonts.mono, fontSize: 14, color: theme.textMuted }}>
              {author}
            </span>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              columnGap: 10,
              rowGap: 10,
              padding: "24px 0",
            }}
          >
            {excerptWords.map((w, idx) => {
              const matched = isHighlightedWord(w);
              const lit = matched && sweepProgress > idx / Math.max(1, excerptWords.length);
              return (
                <span
                  key={`doc-${idx}-${w}`}
                  style={{
                    fontFamily: fonts.serif,
                    fontSize: excerptSize,
                    lineHeight: 1.42,
                    padding: matched ? "2px 7px" : "2px 0",
                    borderRadius: 6,
                    backgroundColor: lit ? theme.gold : "transparent",
                    color: lit ? theme.bg : theme.textPrimary,
                    fontWeight: matched ? 700 : 500,
                  }}
                >
                  {w}
                </span>
              );
            })}
          </div>

          <div style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.teal }}>
            EXCERPT VERIFIED // DIRECT SOURCE CITATION
          </div>
        </div>

        <div
          style={{
            flex: 0.75,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderRadius: 20,
            padding: 20,
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <div style={{ flex: 1, borderRadius: 14, overflow: "hidden" }}>
            <SafeAssetImg
              assetRef={scene.asset_ref}
              assetBaseUrl={assetBaseUrl}
              alt={sourceTitle}
              fallback={<MotifArtwork motif={scene.fallback_motif || "book_emblem"} accentColor={theme.gold} />}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BookOpen size={18} color={theme.gold} />
            <span style={{ fontFamily: fonts.mono, fontSize: 14, color: theme.textSecondary }}>
              {truncateSafe(author, 32)}
            </span>
          </div>
        </div>
      </div>
    </SceneShell>
  );
};

// 10. ProcessSteps
export const ProcessSteps: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const rawSteps = Array.isArray(payload.steps) ? payload.steps : [];
  const steps: Array<{ title: string; detail: string }> = [];
  for (let i = 0; i < rawSteps.length && steps.length < 4; i += 1) {
    const st = rawSteps[i];
    if (typeof st === "string" && st.trim()) {
      steps.push({ title: truncateSafe(st.trim(), 38), detail: "" });
    } else if (st && typeof st === "object") {
      const rec = st as Record<string, unknown>;
      steps.push({
        title: truncateSafe(String(rec.title || rec.label || `Step ${i + 1}`), 38),
        detail: truncateSafe(String(rec.detail || rec.description || ""), 96),
      });
    }
  }
  while (steps.length < 2) {
    steps.push({
      title: steps.length === 0 ? "Initial Trigger" : "Resulting Outcome",
      detail: scene.subtext || "Core mechanism step.",
    });
  }

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="PROCESS STEPS"
      badgeLabel="MECHANISM SEQUENCE"
      accentColor={theme.teal}
      theme={theme}
    >
      <div style={{ width: "100%", height: 500, display: "flex", alignItems: "stretch", gap: 18 }}>
        {steps.map((step, idx) => {
          const stepEnter = spring({
            frame: Math.max(0, frame - idx * 8),
            fps,
            config: { damping: 16, stiffness: 120 },
          });
          const isLit = frame >= idx * 14 + 4;
          return (
            <React.Fragment key={`step-${idx}`}>
              <div
                style={{
                  flex: 1,
                  opacity: stepEnter,
                  transform: `translateY(${interpolate(stepEnter, [0, 1], [20, 0])}px)`,
                  backgroundColor: theme.card,
                  border: `1.5px solid ${isLit ? theme.gold : theme.border}`,
                  borderTop: `6px solid ${isLit ? theme.gold : theme.teal}`,
                  borderRadius: 18,
                  padding: "30px 26px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 16,
                }}
              >
                <span
                  style={{
                    fontFamily: fonts.mono,
                    fontSize: 42,
                    fontWeight: 800,
                    color: isLit ? theme.gold : theme.textMuted,
                  }}
                >
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <div
                  style={{
                    fontFamily: fonts.serif,
                    fontSize: 28,
                    fontWeight: 700,
                    color: theme.textPrimary,
                    lineHeight: 1.2,
                  }}
                >
                  {step.title}
                </div>
                {step.detail ? (
                  <div style={{ fontSize: 20, lineHeight: 1.4, color: theme.textSecondary }}>
                    {step.detail}
                  </div>
                ) : null}
              </div>
              {idx < steps.length - 1 ? (
                <div style={{ display: "flex", alignItems: "center", opacity: stepEnter }}>
                  <ArrowRight size={28} color={theme.gold} />
                </div>
              ) : null}
            </React.Fragment>
          );
        })}
      </div>
    </SceneShell>
  );
};

// 11. ContrastCallout
export const ContrastCallout: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const mythText = truncateSafe(
    getStringProp(
      payload,
      "myth",
      getStringProp(payload, "expected_text", getStringProp(payload, "before", "Conventional assumption"))
    ),
    120
  );
  const realityText = truncateSafe(
    getStringProp(
      payload,
      "reality",
      getStringProp(payload, "actual_text", getStringProp(payload, "after", scene.headline))
    ),
    120
  );
  const takeaway = truncateSafe(
    getStringProp(payload, "takeaway", scene.subtext || "Evidence overrides intuition."),
    130
  );

  const strikePct = interpolate(frame, [10, 26], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const realityEnter = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: { damping: 15, stiffness: 120 },
  });

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="CONTRAST CALLOUT"
      badgeLabel="PARADIGM SHIFT"
      accentColor={theme.crimson}
      theme={theme}
    >
      <div style={{ width: "100%", height: 520, display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ flex: 1, display: "flex", gap: 32 }}>
          <div
            style={{
              flex: 1,
              backgroundColor: theme.card,
              border: `1.5px solid ${theme.crimson}`,
              borderRadius: 18,
              padding: "32px 36px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 16,
              position: "relative",
            }}
          >
            <span style={{ fontFamily: fonts.mono, fontSize: 15, fontWeight: 800, color: theme.crimson, letterSpacing: 1.8 }}>
              ASSUMPTION / MYTH
            </span>
            <div style={{ position: "relative" }}>
              <div style={{ fontFamily: fonts.serif, fontSize: 34, color: theme.textSecondary, lineHeight: 1.28 }}>
                {mythText}
              </div>
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: "52%",
                  width: `${strikePct}%`,
                  height: 4,
                  backgroundColor: theme.crimson,
                  borderRadius: 2,
                }}
              />
            </div>
          </div>

          <div
            style={{
              flex: 1.15,
              opacity: realityEnter,
              transform: `translateY(${interpolate(realityEnter, [0, 1], [22, 0])}px)`,
              backgroundColor: theme.card,
              border: `2px solid ${theme.gold}`,
              borderRadius: 18,
              padding: "32px 36px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 16,
            }}
          >
            <span style={{ fontFamily: fonts.mono, fontSize: 15, fontWeight: 800, color: theme.gold, letterSpacing: 1.8 }}>
              VERIFIED REALITY
            </span>
            <div style={{ fontFamily: fonts.serif, fontSize: 38, fontWeight: 800, color: theme.textPrimary, lineHeight: 1.24 }}>
              {realityText}
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: theme.card,
            border: `1px solid ${theme.border}`,
            borderLeft: `6px solid ${theme.teal}`,
            borderRadius: 14,
            padding: "18px 28px",
            display: "flex",
            alignItems: "center",
            gap: 14,
          }}
        >
          <Lightbulb size={24} color={theme.teal} />
          <span style={{ fontSize: 22, fontWeight: 600, color: theme.textPrimary }}>
            {takeaway}
          </span>
        </div>
      </div>
    </SceneShell>
  );
};

// 12. ChapterDivider
export const ChapterDivider: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const chNumRaw = payload.chapter_number ?? scene.chapter_index;
  const chNumLabel = String(chNumRaw).padStart(2, "0");
  const chapterTitle = truncateSafe(
    getStringProp(payload, "chapter_title", getStringProp(payload, "title", scene.headline)),
    68
  );
  const openLoop = truncateSafe(
    getStringProp(payload, "open_loop", scene.subtext || "What changes next?"),
    120
  );

  const ruleWidth = interpolate(frame, [0, 20], [0, 260], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const titleEnter = spring({ frame, fps, config: { damping: 15, stiffness: 120 } });

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        backgroundColor: theme.bg,
        backgroundImage: theme.bgGradient,
        fontFamily: fonts.sans,
        padding: "88px 112px 58px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
      }}
    >
      <SubtleGridBackdrop accentColor={theme.gold} />

      <div
        style={{
          position: "absolute",
          right: 90,
          top: 90,
          fontFamily: fonts.mono,
          fontSize: 380,
          fontWeight: 800,
          color: theme.gold,
          opacity: 0.08,
          lineHeight: 1,
          pointerEvents: "none",
        }}
      >
        {chNumLabel}
      </div>

      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 24, zIndex: 2, opacity: titleEnter }}>
        <span style={{ fontFamily: fonts.mono, fontSize: 18, fontWeight: 700, letterSpacing: 3, color: theme.gold }}>
          CHAPTER {chNumLabel}
        </span>
        <div style={{ width: ruleWidth, height: 6, backgroundColor: theme.gold, borderRadius: 3 }} />
        <h1
          style={{
            margin: 0,
            fontFamily: fonts.serif,
            fontSize: fitFontSize(chapterTitle, {
              maxPx: 86,
              minPx: 44,
              boxWidthPx: 1460,
              maxLines: 2,
            }),
            fontWeight: 800,
            color: theme.textPrimary,
            maxWidth: 1460,
            lineHeight: 1.08,
          }}
        >
          {chapterTitle}
        </h1>
        <div
          style={{
            marginTop: 12,
            alignSelf: "flex-start",
            padding: "14px 26px",
            borderRadius: 12,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.teal}`,
            fontSize: 24,
            color: theme.textSecondary,
          }}
        >
          <span style={{ fontFamily: fonts.mono, fontSize: 14, color: theme.teal, marginRight: 12 }}>
            OPEN LOOP:
          </span>
          {openLoop}
        </div>
      </div>

      <div style={{ zIndex: 2, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.textMuted }}>
          {scene.scene_id.toUpperCase()} // CHAPTER DIVIDER
        </span>
        <AmplitudeReactiveBar amplitude={amplitude} fonts={fonts} />
      </div>
    </AbsoluteFill>
  );
};

// 13. FocusChecklist
export const FocusChecklist: React.FC<SceneRenderProps> = ({
  scene,
  amplitude,
  assetBaseUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const items: Array<{ text: string; checked: boolean }> = [];
  for (let i = 0; i < rawItems.length && items.length < 5; i += 1) {
    const it = rawItems[i];
    if (typeof it === "string" && it.trim()) {
      items.push({ text: truncateSafe(it.trim(), 78), checked: true });
    } else if (it && typeof it === "object") {
      const rec = it as Record<string, unknown>;
      items.push({
        text: truncateSafe(String(rec.text || rec.label || `Factor ${i + 1}`), 78),
        checked: rec.checked !== false,
      });
    }
  }
  while (items.length < 2) {
    items.push({ text: scene.subtext || "Verified factor", checked: true });
  }

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="FOCUS CHECKLIST"
      badgeLabel="DIAGNOSTIC CRITERIA"
      accentColor={theme.gold}
      theme={theme}
    >
      <div style={{ width: "100%", height: 520, display: "flex", gap: 36 }}>
        <div
          style={{
            flex: 0.7,
            backgroundColor: theme.card,
            border: `1.5px solid ${theme.border}`,
            borderRadius: 20,
            padding: 20,
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <div style={{ flex: 1, borderRadius: 14, overflow: "hidden" }}>
            <SafeAssetImg
              assetRef={scene.asset_ref}
              assetBaseUrl={assetBaseUrl}
              alt={scene.headline}
              fallback={<MotifArtwork motif={scene.fallback_motif || "dossier_frame"} accentColor={theme.gold} />}
            />
          </div>
          <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.gold }}>
            ACTIVE CHECKPOINTS ({items.length})
          </span>
        </div>

        <div style={{ flex: 1.5, display: "flex", flexDirection: "column", justifyContent: "center", gap: 16 }}>
          {items.map((item, idx) => {
            const enter = spring({
              frame: Math.max(0, frame - idx * 7),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            const isCheckedNow = item.checked && frame >= idx * 8 + 8;
            return (
              <div
                key={`chk-${idx}`}
                style={{
                  opacity: enter,
                  backgroundColor: theme.card,
                  border: `1.5px solid ${isCheckedNow ? theme.gold : theme.border}`,
                  borderRadius: 14,
                  padding: "18px 24px",
                  display: "flex",
                  alignItems: "center",
                  gap: 18,
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                    backgroundColor: isCheckedNow ? theme.gold : theme.bg,
                    border: `2px solid ${isCheckedNow ? theme.gold : theme.textMuted}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {isCheckedNow ? <Check size={20} color={theme.bg} strokeWidth={3} /> : null}
                </div>
                <span style={{ fontSize: 25, fontWeight: 600, color: theme.textPrimary, lineHeight: 1.3 }}>
                  {item.text}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </SceneShell>
  );
};

// 14. SummaryTakeawayCard
export const SummaryTakeawayCard: React.FC<SceneRenderProps> = ({ scene, amplitude }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const payload = scene.data_payload || {};

  const rawTakeaways = Array.isArray(payload.takeaways) ? payload.takeaways : [];
  const takeaways: string[] = [];
  for (let i = 0; i < rawTakeaways.length && takeaways.length < 4; i += 1) {
    const tk = rawTakeaways[i];
    if (typeof tk === "string" && tk.trim()) {
      takeaways.push(truncateSafe(tk.trim(), 96));
    } else if (tk && typeof tk === "object") {
      const rec = tk as Record<string, unknown>;
      const txt = String(rec.text || rec.title || "");
      if (txt.trim()) takeaways.push(truncateSafe(txt.trim(), 96));
    }
  }
  while (takeaways.length < 2) {
    takeaways.push(scene.subtext || scene.headline);
  }
  const actionPrompt = truncateSafe(
    getStringProp(payload, "action_prompt", scene.subtext || "Apply the core principle consciously."),
    120
  );

  return (
    <SceneShell
      scene={scene}
      amplitude={amplitude}
      tag="SUMMARY TAKEAWAY CARD"
      badgeLabel="CORE SYNTHESIS"
      accentColor={theme.gold}
      theme={theme}
    >
      <div style={{ width: "100%", height: 520, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 22 }}>
        <div style={{ flex: 1, display: "flex", gap: 24, alignItems: "stretch" }}>
          {takeaways.map((txt, idx) => {
            const enter = spring({
              frame: Math.max(0, frame - idx * 8),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            return (
              <div
                key={`tk-${idx}`}
                style={{
                  flex: 1,
                  opacity: enter,
                  transform: `translateY(${interpolate(enter, [0, 1], [18, 0])}px)`,
                  backgroundColor: theme.card,
                  border: `1.5px solid ${theme.border}`,
                  borderTop: `6px solid ${idx % 2 === 0 ? theme.gold : theme.teal}`,
                  borderRadius: 18,
                  padding: "28px 26px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                }}
              >
                <span style={{ fontFamily: fonts.mono, fontSize: 16, fontWeight: 800, color: theme.gold }}>
                  TAKEAWAY 0{idx + 1}
                </span>
                <div style={{ fontFamily: fonts.serif, fontSize: 27, fontWeight: 700, color: theme.textPrimary, lineHeight: 1.3 }}>
                  {txt}
                </div>
                <div style={{ height: 3, width: 56, backgroundColor: theme.teal, borderRadius: 2 }} />
              </div>
            );
          })}
        </div>

        <div
          style={{
            backgroundColor: theme.card,
            border: `2px solid ${theme.gold}`,
            borderRadius: 16,
            padding: "20px 30px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ fontFamily: fonts.mono, fontSize: 15, fontWeight: 700, color: theme.gold, letterSpacing: 1.4 }}>
            BOTTOM LINE
          </span>
          <span style={{ fontSize: 24, fontWeight: 700, color: theme.textPrimary }}>
            {actionPrompt}
          </span>
        </div>
      </div>
    </SceneShell>
  );
};
