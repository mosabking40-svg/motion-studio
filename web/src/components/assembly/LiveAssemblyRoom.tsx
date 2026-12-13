import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Film,
  Grid3X3,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MicroLedDot, type MicroLedStatus } from "../icons/DotMatrixIcons";
import type { LiveAssemblyRoomProps } from "../../types/atharStudio";
import {
  buildAssemblyTimelineModel,
  clampPlayheadTime,
  formatTimecode,
  resolveSceneAtTime,
  type AssemblySceneItem,
} from "./assemblyRoomModel";

type ViewportMode = "scene" | "contact_sheet" | "video";

function tierLed(
  block: { passed?: boolean; skipped?: boolean } | undefined | null,
  enabledFlag: boolean,
): MicroLedStatus {
  if (!enabledFlag || block?.skipped) return "warning";
  if (block?.passed === true) return "active";
  if (block?.passed === false) return "error";
  return "idle";
}

function tierSummaryText(
  block: { passed?: boolean; skipped?: boolean } | undefined | null,
  enabledFlag: boolean,
  fallbackText: string,
): string {
  if (!enabledFlag || block?.skipped) return "معطّل من غرفة المحرك";
  return fallbackText;
}

export const LiveAssemblyRoom: React.FC<LiveAssemblyRoomProps> = ({
  episodeId,
  episode,
  criticReport,
  contactSheetUrl,
  scriptJson,
  pipelineFlags,
  loading,
  error,
  onBackToArchive,
  onRefresh,
  onOpenLegacyWorkspace,
}) => {
  const model = useMemo(
    () =>
      buildAssemblyTimelineModel({
        episodeId,
        episode,
        scriptJson,
        criticReport,
      }),
    [episodeId, episode, scriptJson, criticReport],
  );

  const [viewportMode, setViewportMode] = useState<ViewportMode>("scene");
  const [selectedSceneIndex, setSelectedSceneIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [sheetZoom, setSheetZoom] = useState<number>(1);
  const [showFocalOverlay, setShowFocalOverlay] = useState<boolean>(true);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);

  // Direct-DOM refs for 60fps requestAnimationFrame Playhead without React tree re-renders
  const playheadSecRef = useRef<number>(0);
  const playheadElRef = useRef<HTMLDivElement | null>(null);
  const timecodeElRef = useRef<HTMLSpanElement | null>(null);
  const trackSurfaceRef = useRef<HTMLDivElement | null>(null);
  const trackWidthRef = useRef<number>(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number | null>(null);
  const activeSceneIdxRef = useRef<number>(0);

  // Keep selectedSceneIndex within bounds when episode switches
  useEffect(() => {
    setSelectedSceneIndex(0);
    activeSceneIdxRef.current = 0;
    playheadSecRef.current = 0;
    setIsPlaying(false);
    setSheetZoom(1);
    if (playheadElRef.current) {
      playheadElRef.current.style.transform = "translateX(0px)";
    }
    if (timecodeElRef.current) {
      timecodeElRef.current.textContent = formatTimecode(0, model.fps);
    }
  }, [episodeId, model.fps]);

  const syncPlayheadDom = useCallback(
    (timeSec: number) => {
      const clamped = clampPlayheadTime(timeSec, model.totalDurationSec);
      playheadSecRef.current = clamped;

      const width = trackWidthRef.current || trackSurfaceRef.current?.clientWidth || 0;
      const px = model.totalDurationSec > 0 ? (clamped / model.totalDurationSec) * width : 0;

      if (playheadElRef.current) {
        playheadElRef.current.style.transform = `translateX(${px.toFixed(2)}px)`;
      }
      if (timecodeElRef.current) {
        timecodeElRef.current.textContent = formatTimecode(clamped, model.fps);
      }

      const resolved = resolveSceneAtTime(model.scenes, clamped);
      if (resolved.index !== activeSceneIdxRef.current) {
        activeSceneIdxRef.current = resolved.index;
        setSelectedSceneIndex(resolved.index);
      }
    },
    [model.totalDurationSec, model.fps, model.scenes],
  );

  // Observe timeline width cleanly for responsive translateX mapping
  useEffect(() => {
    const el = trackSurfaceRef.current;
    if (!el) return;
    const updateWidth = () => {
      trackWidthRef.current = el.clientWidth;
      syncPlayheadDom(playheadSecRef.current);
    };
    updateWidth();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, [syncPlayheadDom]);

  const seekPlayhead = useCallback(
    (targetSec: number, syncVideoElement = true) => {
      const clamped = clampPlayheadTime(targetSec, model.totalDurationSec);
      syncPlayheadDom(clamped);
      const resolved = resolveSceneAtTime(model.scenes, clamped);
      activeSceneIdxRef.current = resolved.index;
      setSelectedSceneIndex(resolved.index);

      if (syncVideoElement && videoRef.current && model.videoInlineUrl) {
        try {
          if (Math.abs(videoRef.current.currentTime - clamped) > 0.08) {
            videoRef.current.currentTime = clamped;
          }
        } catch {
          // ignore if video metadata not loaded yet
        }
      }
    },
    [model.totalDurationSec, model.scenes, model.videoInlineUrl, syncPlayheadDom],
  );

  const handleSelectScene = useCallback(
    (scene: AssemblySceneItem) => {
      activeSceneIdxRef.current = scene.index;
      setSelectedSceneIndex(scene.index);
      seekPlayhead(scene.startSec, true);
    },
    [seekPlayhead],
  );

  // Smooth 60fps requestAnimationFrame Playhead Loop
  useEffect(() => {
    if (!isPlaying) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameTsRef.current = null;
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      return;
    }

    if (viewportMode === "video" && videoRef.current && model.videoInlineUrl) {
      if (videoRef.current.paused) {
        void videoRef.current.play().catch(() => {
          // fallback to timeline clock if autoplay blocked
        });
      }
    }

    const tick = (nowTs: number) => {
      if (
        viewportMode === "video" &&
        videoRef.current &&
        model.videoInlineUrl &&
        !videoRef.current.paused &&
        Number.isFinite(videoRef.current.currentTime)
      ) {
        syncPlayheadDom(videoRef.current.currentTime);
        if (videoRef.current.ended) {
          setIsPlaying(false);
          return;
        }
      } else {
        const prev = lastFrameTsRef.current ?? nowTs;
        const deltaSec = Math.min(0.12, Math.max(0, (nowTs - prev) / 1000));
        lastFrameTsRef.current = nowTs;
        const nextSec = playheadSecRef.current + deltaSec;
        if (nextSec >= model.totalDurationSec) {
          syncPlayheadDom(0);
          activeSceneIdxRef.current = 0;
          setSelectedSceneIndex(0);
          setIsPlaying(false);
          return;
        }
        syncPlayheadDom(nextSec);
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameTsRef.current = null;
    };
  }, [isPlaying, viewportMode, model.totalDurationSec, model.videoInlineUrl, syncPlayheadDom]);

  // Scrubbing pointer math on LTR timeline track
  const scrubFromClientX = useCallback(
    (clientX: number) => {
      const surface = trackSurfaceRef.current;
      if (!surface) return;
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      seekPlayhead(ratio * model.totalDurationSec, true);
    },
    [model.totalDurationSec, seekPlayhead],
  );

  useEffect(() => {
    if (!isScrubbing) return;
    const onMove = (e: PointerEvent) => scrubFromClientX(e.clientX);
    const onUp = () => setIsScrubbing(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [isScrubbing, scrubFromClientX]);

  const activeScene: AssemblySceneItem =
    model.scenes[selectedSceneIndex] || model.scenes[0];

  const episodeLed: MicroLedStatus =
    episode?.status === "completed"
      ? "active"
      : episode?.status === "failed"
        ? "error"
        : "warning";

  const statusLabelAr =
    episode?.status === "completed"
      ? "جاهز للتصدير"
      : episode?.status === "rendering"
        ? "جاري الرندر المباشر"
        : episode?.status === "drafting"
          ? "قيد التجهيز"
          : episode?.status === "failed"
            ? "متوقف للمراجعة"
            : loading
              ? "جاري التحميل"
              : "معاينة";

  const confidencePct = Math.round((activeScene?.confidenceScore ?? 0) * 100);
  const clearsThreshold = (activeScene?.confidenceScore ?? 0) >= 0.8;

  return (
    <div className="space-y-4" data-component="LiveAssemblyRoom">
      {/* A) Top Assembly Bar */}
      <header className="athar-hardware-card p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToArchive}
            className="h-9 px-3 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowRight className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span>العودة للأرشيف</span>
          </button>

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="athar-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-[#C9A86A]/15 border border-[#C9A86A]/40 text-[#C9A86A]">
                {model.fileBadge}
              </span>
              <span className="athar-mono text-[11px] px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[#F3F0E8]">
                {model.aspectRatio}
              </span>
              <MicroLedDot status={episodeLed} size="sm" label={statusLabelAr} />
              {model.isStreamingPartial ? (
                <span className="athar-mono text-[10px] px-2 py-0.5 rounded bg-[#E04F33]/15 border border-[#E04F33]/40 text-[#FFE4DF]">
                  LIVE STREAMING STAGES
                </span>
              ) : null}
            </div>
            <h1 className="text-sm sm:text-base font-bold text-[#F3F0E8] truncate">
              {model.episodeTitle}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {episode && onOpenLegacyWorkspace ? (
            <button
              type="button"
              onClick={() => onOpenLegacyWorkspace(episode)}
              className="h-9 px-3 rounded-xl athar-btn-hardware text-xs font-medium text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#C9A86A]" />
              <span className="hidden sm:inline">محرر الوسائط المتقدم</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="h-9 px-3 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>

          {model.videoDownloadUrl ? (
            <a
              href={model.videoDownloadUrl}
              download
              className="h-9 px-3.5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تحميل / تصدير</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="يصبح التصدير متاحاً فور اكتمال الرندر النهائي"
              className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold text-[#8E939C] inline-flex items-center gap-1.5 opacity-65 cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير · {model.isInProgress ? "قيد الرندر" : "غير متاح"}</span>
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div className="athar-hardware-card p-4 border-[#E04F33]/50 text-xs text-[#FFE4DF]">
          {error}
        </div>
      ) : null}

      {!episode && !loading ? (
        <div className="athar-hardware-card p-8 text-center space-y-3">
          <Layers className="w-8 h-8 text-[#8E939C] mx-auto" />
          <p className="text-sm font-semibold text-[#F3F0E8]">
            لم يتم العثور على الحلقة المطلوبة ({episodeId})
          </p>
          <button
            type="button"
            onClick={onBackToArchive}
            className="h-10 px-4 rounded-xl athar-btn-gold text-xs font-bold cursor-pointer"
          >
            العودة إلى أرشيف أثر
          </button>
        </div>
      ) : (
        <>
          {/* B, C, D) 3-Panel Assembly Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-[245px_minmax(0,1fr)_295px] xl:grid-cols-[265px_minmax(0,1fr)_320px] gap-4 items-start">
            {/* B) First Side Panel — Asset Library (Asset Guard Bin) */}
            <aside
              aria-label="مكتبة الأصول وحارس الصور"
              className="athar-hardware-card p-3.5 space-y-3 order-2 lg:order-1"
            >
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                <div className="space-y-0.5">
                  <h2 className="text-xs font-bold text-[#F3F0E8]">مكتبة الأصول</h2>
                  <div className="athar-mono text-[10px] text-[#8E939C]">
                    Asset Guard Bin
                  </div>
                </div>
                <span className="athar-mono text-[10px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#C9A86A]">
                  {model.scenes.length}
                </span>
              </div>

              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pe-1">
                {model.scenes.map((scene) => {
                  const isSelected = activeScene?.index === scene.index;
                  const isOk = scene.assetGuardBadge === "OK";
                  return (
                    <button
                      key={scene.id}
                      type="button"
                      onClick={() => handleSelectScene(scene)}
                      className={`w-full text-start rounded-xl p-2 transition-all cursor-pointer border ${
                        isSelected
                          ? "bg-[#C9A86A]/12 border-[#C9A86A]/55"
                          : "bg-[#0B0C0F] border-white/[0.07] hover:border-white/[0.18]"
                      }`}
                    >
                      {/* Thumbnail with focalPoint Reticle */}
                      <div className="relative h-24 w-full rounded-lg overflow-hidden bg-[#121417] border border-white/[0.08] mb-2">
                        {scene.imageUrl && !scene.isCleanTypography ? (
                          <>
                            <img
                              src={scene.imageUrl}
                              alt={scene.title}
                              style={{ objectPosition: scene.objectPosition }}
                              className="w-full h-full object-cover"
                            />
                            {scene.focalPoint ? (
                              <span
                                title={`FocalPoint (${scene.focalPoint.x}%, ${scene.focalPoint.y}%)`}
                                style={{
                                  left: `${scene.focalPoint.x}%`,
                                  top: `${scene.focalPoint.y}%`,
                                  transform: "translate(-50%, -50%)",
                                }}
                                className="absolute pointer-events-none w-6 h-6 rounded-full border border-[#E04F33] bg-[#E04F33]/15 flex items-center justify-center shadow"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-[#E04F33]" />
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-gradient-to-b from-[#15181E] to-[#0B0C0F] px-2 text-center">
                            <span className="athar-mono text-xs font-bold text-[#C9A86A]">
                              Aa · TYPOGRAPHY
                            </span>
                            <span className="text-[10px] text-[#8E939C] line-clamp-1">
                              {scene.cardHeadline}
                            </span>
                          </div>
                        )}

                        {/* Top-left scene index & top-right asset_guard badge */}
                        <span className="athar-mono absolute top-1.5 left-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#0A0B0D]/85 text-[#F3F0E8] border border-white/[0.1]">
                          #{String(scene.sceneNumber).padStart(2, "0")}
                        </span>
                        <span
                          className={`athar-mono absolute top-1.5 right-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                            isOk
                              ? "bg-[#C9A86A]/20 border-[#C9A86A]/55 text-[#C9A86A]"
                              : "bg-[#16191E]/90 border-white/[0.14] text-[#8E939C]"
                          }`}
                        >
                          {scene.assetGuardBadge}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#F3F0E8] truncate">
                          {scene.title}
                        </span>
                        <span className="athar-mono text-[10px] text-[#8E939C] shrink-0">
                          {scene.durationSec.toFixed(1)}s
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* C) Center Panel — Master Viewport */}
            <section
              aria-label="شاشة المعاينة الرئيسية"
              className="athar-hardware-card athar-hardware-card-gold p-4 space-y-4 order-1 lg:order-2"
            >
              {/* 3-Button Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
                <div
                  role="tablist"
                  aria-label="أوضاع المعاينة"
                  className="inline-flex flex-wrap items-center p-1 rounded-xl athar-recessed-well gap-1"
                >
                  {(
                    [
                      { id: "scene", label: "المعاينة الحية للمشهد المختار" },
                      { id: "contact_sheet", label: "لوحة الفحص Contact Sheet 3x3" },
                      { id: "video", label: "الفيديو النهائي" },
                    ] as const
                  ).map((mode) => {
                    const active = viewportMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setViewportMode(mode.id)}
                        className={`h-8 px-3 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? "bg-[#C9A86A] text-[#0A0B0D]"
                            : "text-[#8E939C] hover:text-[#F3F0E8]"
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>

                {viewportMode === "scene" && activeScene?.imageUrl && !activeScene.isCleanTypography ? (
                  <button
                    type="button"
                    onClick={() => setShowFocalOverlay((prev) => !prev)}
                    className="athar-mono h-8 px-2.5 rounded-lg athar-btn-hardware text-[10px] text-[#C9A86A] cursor-pointer"
                  >
                    {showFocalOverlay ? "FOCAL: ON" : "FOCAL: OFF"}
                  </button>
                ) : null}
              </div>

              {/* Viewport Canvas Area */}
              <div className="athar-recessed-well p-3 sm:p-4 min-h-[380px] flex items-center justify-center">
                {viewportMode === "scene" && activeScene ? (
                  <div
                    className={`relative overflow-hidden bg-[#0A0B0D] border border-white/[0.12] shadow-2xl ${
                      model.aspectRatio === "16:9"
                        ? "w-full max-w-[660px] aspect-video rounded-2xl"
                        : "w-full max-w-[270px] aspect-[9/16] rounded-[24px] border-2"
                    }`}
                  >
                    {activeScene.imageUrl && !activeScene.isCleanTypography ? (
                      <>
                        <img
                          src={activeScene.imageUrl}
                          alt={activeScene.title}
                          style={{ objectPosition: activeScene.objectPosition }}
                          className="w-full h-full object-cover"
                        />
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background:
                              "linear-gradient(180deg, rgba(10,11,13,0.45) 0%, rgba(10,11,13,0.2) 45%, rgba(10,11,13,0.88) 100%)",
                          }}
                        />
                        {showFocalOverlay && activeScene.focalPoint ? (
                          <div
                            style={{
                              left: `${activeScene.focalPoint.x}%`,
                              top: `${activeScene.focalPoint.y}%`,
                              transform: "translate(-50%, -50%)",
                            }}
                            className="absolute pointer-events-none w-8 h-8 rounded-full border border-[#E04F33] bg-[#E04F33]/10 flex items-center justify-center"
                          >
                            <span className="w-2 h-2 rounded-full bg-[#E04F33]" />
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="absolute inset-0 bg-gradient-to-b from-[#14171C] via-[#0E1014] to-[#0A0B0D] flex flex-col items-center justify-center px-5">
                        <div className="w-12 h-0.5 bg-[#C9A86A]/65 mb-3" />
                        <span className="athar-mono text-[10px] text-[#C9A86A] tracking-widest mb-2">
                          CLEAN TYPOGRAPHY PLATE
                        </span>
                      </div>
                    )}

                    {/* Top Meta Overlay */}
                    <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 z-10">
                      <span className="athar-mono text-[10px] px-2 py-0.5 rounded bg-[#0A0B0D]/80 border border-[#C9A86A]/45 text-[#C9A86A]">
                        {activeScene.id} · {activeScene.techniqueId}
                      </span>
                      {activeScene.surgicalRepairs.length > 0 ? (
                        <span className="athar-mono text-[10px] px-2 py-0.5 rounded bg-[#E04F33]/20 border border-[#E04F33]/60 text-[#FFE4DF]">
                          REPAIRED ({activeScene.surgicalRepairs.length})
                        </span>
                      ) : null}
                    </div>

                    {/* Card Copy Overlay */}
                    <div className="absolute inset-x-4 top-14 z-10 pointer-events-none">
                      <div className="rounded-xl bg-[#121417]/82 backdrop-blur-md border border-[#C9A86A]/35 p-3 space-y-1.5">
                        <div className="text-xs sm:text-sm font-bold text-[#F3F0E8] leading-snug">
                          {activeScene.cardHeadline}
                        </div>
                        {activeScene.cardBullets.length > 0 ? (
                          <ul className="space-y-0.5 text-[11px] text-[#C9A86A]">
                            {activeScene.cardBullets.slice(0, 3).map((b, i) => (
                              <li key={i} className="leading-snug">
                                • {b}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </div>

                    {/* Synced Arabic Subtitle */}
                    <div className="absolute bottom-4 inset-x-4 z-10 text-center">
                      <div className="inline-block rounded-xl bg-[#0A0B0D]/88 border border-white/[0.12] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#F3F0E8] leading-relaxed">
                        {activeScene.subtitleText}
                      </div>
                    </div>
                  </div>
                ) : viewportMode === "contact_sheet" ? (
                  contactSheetUrl ? (
                    <div className="w-full space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="athar-mono text-[11px] text-[#C9A86A] inline-flex items-center gap-1.5">
                          <Grid3X3 className="w-3.5 h-3.5" />
                          <span>CONTACT SHEET 3×3 · ZOOM {Math.round(sheetZoom * 100)}%</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSheetZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                            aria-label="تصغير لوحة الفحص"
                            className="h-7 px-2 rounded-lg athar-btn-hardware text-xs inline-flex items-center cursor-pointer"
                          >
                            <ZoomOut className="w-3.5 h-3.5" />
                          </button>
                          {([1, 1.5, 2, 2.5] as const).map((z) => (
                            <button
                              key={z}
                              type="button"
                              onClick={() => setSheetZoom(z)}
                              className={`athar-mono h-7 px-2 rounded-lg text-[10px] cursor-pointer ${
                                sheetZoom === z
                                  ? "bg-[#C9A86A] text-[#0A0B0D] font-bold"
                                  : "athar-btn-hardware text-[#8E939C]"
                              }`}
                            >
                              {z}×
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setSheetZoom((z) => Math.min(2.5, Number((z + 0.5).toFixed(1))))}
                            aria-label="تكبير لوحة الفحص"
                            className="h-7 px-2 rounded-lg athar-btn-hardware text-xs inline-flex items-center cursor-pointer"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="max-h-[420px] overflow-auto rounded-xl border border-white/[0.1] bg-[#090A0D]">
                        <img
                          src={contactSheetUrl}
                          alt={`Contact Sheet 3x3 — ${model.fileBadge}`}
                          style={{
                            width: `${sheetZoom * 100}%`,
                            maxWidth: "none",
                          }}
                          className="h-auto block transition-[width] duration-150"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="text-center space-y-2 p-6">
                      <Grid3X3 className="w-8 h-8 text-[#555A63] mx-auto" />
                      <p className="text-xs font-semibold text-[#F3F0E8]">
                        لوحة الفحص البصري Contact Sheet 3×3 غير متوفرة بعد
                      </p>
                      <p className="text-[11px] text-[#8E939C]">
                        تظهر تلقائياً عند إتمام الناقد البصري لالتقاط الإطارات الـ 9.
                      </p>
                    </div>
                  )
                ) : model.videoInlineUrl ? (
                  <div
                    className={`overflow-hidden bg-black border border-white/[0.12] shadow-2xl ${
                      model.aspectRatio === "16:9"
                        ? "w-full max-w-[660px] aspect-video rounded-2xl"
                        : "w-full max-w-[270px] aspect-[9/16] rounded-[24px] border-2"
                    }`}
                  >
                    <video
                      ref={videoRef}
                      src={model.videoInlineUrl}
                      controls
                      playsInline
                      poster={episode?.cover_url || episode?.cover_a_url || undefined}
                      onLoadedMetadata={(e) => {
                        if (playheadSecRef.current > 0) {
                          try {
                            e.currentTarget.currentTime = playheadSecRef.current;
                          } catch {
                            // ignore seek error before playable range
                          }
                        }
                      }}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onSeeked={(e) => seekPlayhead(e.currentTarget.currentTime, false)}
                      onTimeUpdate={(e) => {
                        if (!e.currentTarget.paused) {
                          syncPlayheadDom(e.currentTarget.currentTime);
                        }
                      }}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="text-center space-y-2 p-6">
                    <Film className="w-8 h-8 text-[#C9A86A] mx-auto" />
                    <p className="text-xs font-semibold text-[#F3F0E8]">
                      الفيديو النهائي قيد الإنتاج ({statusLabelAr})
                    </p>
                    <p className="text-[11px] text-[#8E939C]">
                      يمكنك معاينة المشاهد والتوقيت والسكربت في وضع المعاينة الحية أثناء استمرار الرندر.
                    </p>
                  </div>
                )}
              </div>

              {/* Sleek Bottom Transport Bar */}
              <div className="athar-recessed-well px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="h-8 px-3 rounded-lg athar-btn-gold text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>إيقاف</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>تشغيل</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      seekPlayhead(0, true);
                    }}
                    aria-label="العودة لبداية المسار الزمني"
                    className="h-8 w-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Live Numeric Timecode (Updated via direct DOM ref at 60fps) */}
                <span
                  ref={timecodeElRef}
                  dir="ltr"
                  className="athar-mono text-xs sm:text-sm font-semibold text-[#E04F33] tracking-wide"
                >
                  {formatTimecode(0, model.fps)}
                </span>

                <div className="flex items-center gap-2 text-[11px]">
                  <span className="athar-mono text-[#8E939C]">
                    SCENE {String((activeScene?.sceneNumber ?? 1)).padStart(2, "0")}/
                    {String(model.scenes.length).padStart(2, "0")}
                  </span>
                  <span className="athar-mono px-2 py-0.5 rounded bg-white/[0.05] text-[#C9A86A]">
                    {model.aspectRatio}
                  </span>
                </div>
              </div>
            </section>

            {/* D) Second Side Panel — Director & Critic Inspector */}
            <aside
              aria-label="مفتش الإخراج ومجلس النقّاد"
              className="athar-hardware-card p-3.5 sm:p-4 space-y-4 order-3"
            >
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                <div className="space-y-0.5">
                  <h2 className="text-xs font-bold text-[#F3F0E8]">
                    مفتش الإخراج والنقاد
                  </h2>
                  <div className="athar-mono text-[10px] text-[#8E939C]">
                    Director & Critic Inspector
                  </div>
                </div>
                <span className="athar-mono text-[10px] text-[#C9A86A]">
                  {activeScene?.id}
                </span>
              </div>

              {/* TechniqueRouter Telemetry */}
              {activeScene ? (
                <div className="athar-recessed-well p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#8E939C]">
                      التقنية الإخراجية
                    </span>
                    <span className="athar-mono text-[11px] px-2 py-0.5 rounded bg-[#C9A86A]/15 border border-[#C9A86A]/40 text-[#C9A86A]">
                      {activeScene.techniqueId}
                    </span>
                  </div>

                  {/* Confidence Gauge with 0.80 threshold mark */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#8E939C]">درجة الثقة</span>
                      <span
                        className={`athar-mono font-semibold ${
                          clearsThreshold ? "text-[#C9A86A]" : "text-[#E04F33]"
                        }`}
                      >
                        {activeScene.confidenceScore.toFixed(2)} ({confidencePct}%)
                      </span>
                    </div>
                    <div
                      dir="ltr"
                      className="relative h-2 rounded-full bg-[#181B21] overflow-visible"
                    >
                      <div
                        className="h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${confidencePct}%`,
                          backgroundColor: clearsThreshold ? "#C9A86A" : "#E04F33",
                        }}
                      />
                      {/* 0.80 Threshold Marker */}
                      <span
                        title="عتبة الأمان 0.80"
                        style={{ left: "80%" }}
                        className="absolute -top-1 -bottom-1 w-0.5 bg-[#F3F0E8]/75"
                      />
                    </div>
                    <div className="flex justify-between athar-mono text-[9px] text-[#555A63]">
                      <span>0.00</span>
                      <span className="text-[#8E939C]">GATE 0.80</span>
                      <span>1.00</span>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#F3F0E8]/85 leading-relaxed">
                    {activeScene.selectionReason}
                  </p>

                  {activeScene.focalPoint ? (
                    <div className="athar-mono text-[10px] text-[#8E939C] pt-1 border-t border-white/[0.06]">
                      FOCAL POINT: X={activeScene.focalPoint.x}% · Y={activeScene.focalPoint.y}%
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Card Copy */}
              {activeScene ? (
                <div className="athar-recessed-well p-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#C9A86A]">
                    محتوى البطاقة (Card Copy)
                  </div>
                  <div className="text-xs font-bold text-[#F3F0E8]">
                    {activeScene.cardHeadline}
                  </div>
                  {activeScene.cardBullets.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-[#8E939C]">
                      {activeScene.cardBullets.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {/* 3-Tier Critic Council Verdicts & Scene Surgical Repairs */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>مجلس النقّاد الثلاثي</span>
                  </span>
                  {criticReport ? (
                    <span
                      className={`athar-mono text-[10px] px-2 py-0.5 rounded border ${
                        criticReport.overall_passed
                          ? "bg-[#C9A86A]/15 border-[#C9A86A]/45 text-[#C9A86A]"
                          : "bg-[#C83E37]/20 border-[#E04F33]/55 text-[#FFE4DF]"
                      }`}
                    >
                      {criticReport.overall_passed ? "PASSED" : "FAILED"}
                    </span>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  {[
                    {
                      label: "1. الناقد اللغوي",
                      led: tierLed(
                        criticReport?.script_critic_report,
                        pipelineFlags.ENABLE_SCRIPT_CRITIC,
                      ),
                      text: tierSummaryText(
                        criticReport?.script_critic_report,
                        pipelineFlags.ENABLE_SCRIPT_CRITIC,
                        criticReport?.script_critic_report?.issues?.join(" • ") ||
                          (criticReport?.script_critic_report?.word_count
                            ? `${criticReport.script_critic_report.word_count} كلمة`
                            : criticReport
                              ? "سلامة لغوية"
                              : "بانتظار الفحص"),
                      ),
                    },
                    {
                      label: "2. الحارس الهندسي",
                      led: tierLed(
                        criticReport?.code_guard_report,
                        pipelineFlags.ENABLE_CODE_GUARD,
                      ),
                      text: tierSummaryText(
                        criticReport?.code_guard_report,
                        pipelineFlags.ENABLE_CODE_GUARD,
                        criticReport?.code_guard_report?.violations_found?.length
                          ? `${criticReport.code_guard_report.violations_found.length} مخالفات`
                          : criticReport
                            ? "صفر مخالفات ($0)"
                            : "بانتظار الفحص",
                      ),
                    },
                    {
                      label: "3. الناقد البصري 3x3",
                      led: tierLed(
                        criticReport?.visual_critic_report,
                        pipelineFlags.ENABLE_VISUAL_CRITIC,
                      ),
                      text: tierSummaryText(
                        criticReport?.visual_critic_report,
                        pipelineFlags.ENABLE_VISUAL_CRITIC,
                        criticReport?.visual_critic_report?.defects?.length
                          ? `${criticReport.visual_critic_report.defects.length} عيوب مرصودة`
                          : criticReport
                            ? criticReport.vision_fallback_used
                              ? "سليم (Fallback)"
                              : "تباين وإطار سليم"
                            : "بانتظار الفحص",
                      ),
                    },
                  ].map((tier) => (
                    <div
                      key={tier.label}
                      className="athar-recessed-well px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MicroLedDot status={tier.led} size="xs" />
                        <span className="font-semibold text-[#F3F0E8] shrink-0">
                          {tier.label}
                        </span>
                      </div>
                      <span className="text-[#8E939C] truncate">{tier.text}</span>
                    </div>
                  ))}
                </div>

                {/* Scene-Scoped Surgical Repairs Highlight */}
                {activeScene?.surgicalRepairs.length ? (
                  <div className="rounded-xl p-3 bg-[#E04F33]/12 border border-[#E04F33]/55 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#FFE4DF] inline-flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5 text-[#E04F33]" />
                        <span>إصلاح جراحي لهذا المشهد ({activeScene.surgicalRepairs.length})</span>
                      </span>
                      <span className="athar-mono text-[10px] text-[#E04F33]">
                        {activeScene.id}
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-[11px] text-[#F3F0E8]/90">
                      {activeScene.surgicalRepairs.map((rep, idx) => (
                        <li key={idx} className="leading-relaxed">
                          <span className="athar-mono text-[#E04F33]">
                            [{String(rep.recommended_action || rep.rule || rep.stage || "repair")}]
                          </span>{" "}
                          {String(rep.summary || rep.detail || rep.reason || "Surgical repair applied")}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : criticReport ? (
                  <div className="athar-recessed-well px-3 py-2 flex items-center gap-2 text-[11px] text-[#8E939C]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#C9A86A] shrink-0" />
                    <span>لم يحتج هذا المشهد إلى إصلاح جراحي.</span>
                  </div>
                ) : null}
              </div>
            </aside>
          </div>

          {/* E) Bottom Area — Live Multi-Track Timeline */}
          <section
            aria-label="المسار الزمني متعدد الطبقات"
            className="athar-hardware-card p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[#F3F0E8]">
                  المسار الزمني المتزامن
                </span>
                <span className="athar-mono text-[10px] text-[#C9A86A]">
                  MULTI-TRACK TIMELINE · {model.totalDurationSec.toFixed(1)}s
                </span>
              </div>
              <span className="text-[11px] text-[#8E939C]">
                اسحب رأس التشغيل البرتقالي أو انقر على أي مشهد للتنقل الفوري
              </span>
            </div>

            <div className="athar-recessed-well p-2.5 overflow-x-auto">
              <div className="min-w-[680px] flex gap-2.5">
                {/* Right-side RTL Track Headers Column */}
                <div className="w-36 shrink-0 space-y-1.5 pt-7">
                  <div className="h-14 px-2.5 rounded-lg bg-[#121417] border border-white/[0.07] flex flex-col justify-center">
                    <span className="athar-mono text-[10px] font-semibold text-[#C9A86A]">
                      VISUALS
                    </span>
                    <span className="text-[11px] text-[#F3F0E8]">المشاهد البصرية</span>
                  </div>
                  <div className="h-11 px-2.5 rounded-lg bg-[#121417] border border-white/[0.07] flex flex-col justify-center">
                    <span className="athar-mono text-[10px] font-semibold text-[#8E939C]">
                      AUDIO
                    </span>
                    <span className="text-[11px] text-[#F3F0E8]">الصوت والموسيقى</span>
                  </div>
                  <div className="h-12 px-2.5 rounded-lg bg-[#121417] border border-white/[0.07] flex flex-col justify-center">
                    <span className="athar-mono text-[10px] font-semibold text-[#C9A86A]">
                      CAPTIONS
                    </span>
                    <span className="text-[11px] text-[#F3F0E8]">النصوص والترجمة</span>
                  </div>
                </div>

                {/* LTR Timeline Surface with Ruler, 3 Parallel Tracks & 60fps Orange Playhead */}
                <div
                  ref={trackSurfaceRef}
                  dir="ltr"
                  className="relative flex-1 athar-timeline-grid rounded-xl bg-[#090A0D] border border-white/[0.08] select-none overflow-hidden"
                >
                  {/* Time Ruler (Click / Drag to Scrub) */}
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="شريط وقت المونتاج"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(model.totalDurationSec)}
                    aria-valuenow={Math.round(activeScene?.startSec ?? 0)}
                    onPointerDown={(e) => {
                      setIsScrubbing(true);
                      scrubFromClientX(e.clientX);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight") {
                        e.preventDefault();
                        seekPlayhead(playheadSecRef.current + 1, true);
                      } else if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        seekPlayhead(playheadSecRef.current - 1, true);
                      }
                    }}
                    className="relative h-7 border-b border-white/[0.08] bg-[#101216] cursor-ew-resize"
                  >
                    {model.rulerTicks.map((tick) => (
                      <div
                        key={tick.timeSec}
                        style={{ left: `${tick.leftPct}%` }}
                        className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                      >
                        <span className="w-px h-2 bg-white/25" />
                        <span className="athar-mono text-[9.5px] text-[#8E939C] -translate-x-1/2 px-1">
                          {tick.label}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* 3 Parallel Tracks */}
                  <div className="space-y-1.5 py-1.5">
                    {/* Track 1: VISUALS */}
                    <div className="relative h-14">
                      {model.scenes.map((scene) => {
                        const leftPct = (scene.startSec / model.totalDurationSec) * 100;
                        const widthPct = Math.max(
                          2.5,
                          (scene.durationSec / model.totalDurationSec) * 100,
                        );
                        const isSelected = activeScene?.index === scene.index;
                        const hasRepair = scene.surgicalRepairs.length > 0;
                        return (
                          <button
                            key={`vis-${scene.id}`}
                            type="button"
                            onClick={() => handleSelectScene(scene)}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              background: isSelected
                                ? "rgba(201, 168, 106, 0.3)"
                                : "rgba(201, 168, 106, 0.22)",
                              border: isSelected
                                ? "1px solid #D8B97F"
                                : "1px solid #C9A86A",
                            }}
                            className="absolute top-0 bottom-0 rounded-lg px-1.5 py-1 flex items-center gap-1.5 overflow-hidden text-start cursor-pointer transition-colors"
                          >
                            {scene.imageUrl && !scene.isCleanTypography ? (
                              <img
                                src={scene.imageUrl}
                                alt=""
                                style={{ objectPosition: scene.objectPosition }}
                                className="w-8 h-10 rounded object-cover shrink-0 border border-black/40"
                              />
                            ) : (
                              <span className="athar-mono text-[9px] px-1 py-0.5 rounded bg-[#0A0B0D]/70 text-[#C9A86A] shrink-0">
                                Aa
                              </span>
                            )}
                            <div dir="rtl" className="min-w-0 flex-1">
                              <div className="text-[10.5px] font-bold text-[#F3F0E8] truncate">
                                #{scene.sceneNumber} {scene.title}
                              </div>
                              <div className="athar-mono text-[9px] text-[#C9A86A] truncate">
                                {scene.techniqueId}
                              </div>
                            </div>
                            {hasRepair ? (
                              <span
                                title="تم تطبيق إصلاح جراحي"
                                className="athar-mono text-[9px] px-1 py-0.5 rounded bg-[#E04F33] text-[#F3F0E8] font-bold shrink-0"
                              >
                                FIX
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>

                    {/* Track 2: AUDIO Waveform */}
                    <div
                      onPointerDown={(e) => {
                        setIsScrubbing(true);
                        scrubFromClientX(e.clientX);
                      }}
                      className="relative h-11 rounded-lg bg-[#111317] border border-white/[0.06] px-1 flex items-center justify-between gap-0.5 cursor-pointer"
                    >
                      {model.audioWaveformBars.map((val, idx) => (
                        <span
                          key={idx}
                          style={{ height: `${Math.max(18, val)}%` }}
                          className={`flex-1 rounded-full ${
                            idx % 7 === 0 ? "bg-[#C9A86A]/55" : "bg-[#8E939C]/45"
                          }`}
                        />
                      ))}
                    </div>

                    {/* Track 3: CAPTIONS */}
                    <div className="relative h-12">
                      {model.scenes.map((scene) => {
                        const leftPct = (scene.startSec / model.totalDurationSec) * 100;
                        const widthPct = Math.max(
                          2.5,
                          (scene.durationSec / model.totalDurationSec) * 100,
                        );
                        const isSelected = activeScene?.index === scene.index;
                        return (
                          <button
                            key={`cap-${scene.id}`}
                            type="button"
                            onClick={() => handleSelectScene(scene)}
                            dir="rtl"
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                            }}
                            className={`absolute top-0 bottom-0 rounded-lg px-2 py-1 text-start overflow-hidden border cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[#1A1D24] border-[#C9A86A]/70 text-[#F3F0E8]"
                                : "bg-[#14161B] border-white/[0.09] text-[#8E939C] hover:text-[#F3F0E8]"
                            }`}
                          >
                            <div className="text-[10.5px] leading-tight line-clamp-2">
                              {scene.subtitleText}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Glowing Signal-Orange Animated Playhead (#E04F33) */}
                  <div
                    ref={playheadElRef}
                    data-testid="assembly-playhead"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setIsScrubbing(true);
                    }}
                    style={{ left: 0, transform: "translateX(0px)" }}
                    className="absolute top-0 bottom-0 z-20 w-0.5 -ml-[1px] bg-[#E04F33] athar-playhead-beam cursor-ew-resize"
                  >
                    {/* Tactile Playhead Cap / Diamond */}
                    <div className="w-3.5 h-3.5 -ml-[6px] mt-1 rotate-45 rounded-[2px] bg-[#E04F33] border border-[#F3F0E8]/80 shadow" />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
