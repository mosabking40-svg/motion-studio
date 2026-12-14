import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  DotMatrixBrainIcon,
  DotMatrixCouncilIcon,
  MicroLedDot,
  type MicroLedStatus,
} from "../icons/DotMatrixIcons";
import type {
  AtharBlueprint,
  LiveNeuralPipelineCanvasProps,
} from "../../types/atharStudio";
import {
  PORT_Y_RATIOS,
  buildNeuralPipelineGraph,
  getConnectedEdgeIds,
  getConnectedPeerIds,
  type NeuralBezierEdge,
  type NeuralNodeDescriptor,
  type NeuralNodeStatus,
} from "./neuralPipelineGraph";

const MAX_AMBIENT_PULSES = 12;
const MAX_LIVE_PULSES = 14;

function getStaticEdgeStroke(edge: NeuralBezierEdge): string {
  if (edge.pulse === "retrying") return "rgba(224, 79, 51, 0.42)";
  if (edge.pulse === "active") return "rgba(201, 168, 106, 0.34)";
  if (edge.layer === "primary") return "rgba(201, 168, 106, 0.22)";
  if (edge.kind === "repair_loop") return "rgba(255, 255, 255, 0.08)";
  return "rgba(201, 168, 106, 0.11)";
}

/**
 * Memoized static 80-110 Cubic Bezier wire mesh.
 * Never re-renders on hover or selection; dimmed via parent <g> opacity only.
 */
const StaticBezierMeshLayer = React.memo<{ edges: NeuralBezierEdge[] }>(
  ({ edges }) => (
    <>
      {edges.map((edge) => (
        <path
          key={edge.id}
          d={edge.d}
          fill="none"
          stroke={getStaticEdgeStroke(edge)}
          strokeWidth={edge.layer === "primary" ? 1.4 : 1.05}
          strokeDasharray={edge.kind === "repair_loop" ? "4 5" : undefined}
          opacity={0.9}
        />
      ))}
    </>
  ),
);
StaticBezierMeshLayer.displayName = "StaticBezierMeshLayer";

function statusToLed(status: NeuralNodeStatus): MicroLedStatus {
  if (status === "running") return "thinking";
  if (status === "retrying") return "warning";
  if (status === "passed") return "active";
  return "idle";
}

function statusBorderColor(
  status: NeuralNodeStatus,
  isFocused: boolean,
  isConnectedPeer: boolean,
): string {
  if (isFocused) return status === "retrying" ? "#E04F33" : "#C9A86A";
  if (isConnectedPeer) return "rgba(201, 168, 106, 0.52)";
  if (status === "retrying") return "rgba(224, 79, 51, 0.58)";
  if (status === "running") return "rgba(201, 168, 106, 0.58)";
  if (status === "passed") return "rgba(201, 168, 106, 0.30)";
  return "rgba(255, 255, 255, 0.09)";
}

function statusTagStyle(status: NeuralNodeStatus): {
  bg: string;
  border: string;
  text: string;
} {
  if (status === "retrying") {
    return {
      bg: "rgba(224, 79, 51, 0.16)",
      border: "rgba(224, 79, 51, 0.55)",
      text: "#FFE4DF",
    };
  }
  if (status === "running") {
    return {
      bg: "rgba(201, 168, 106, 0.18)",
      border: "rgba(201, 168, 106, 0.55)",
      text: "#D8B97F",
    };
  }
  if (status === "passed") {
    return {
      bg: "rgba(201, 168, 106, 0.12)",
      border: "rgba(201, 168, 106, 0.34)",
      text: "#C9A86A",
    };
  }
  return {
    bg: "rgba(255, 255, 255, 0.04)",
    border: "rgba(255, 255, 255, 0.1)",
    text: "#8E939C",
  };
}

function pinAccentColor(status: NeuralNodeStatus): string {
  if (status === "retrying") return "#E04F33";
  if (status === "running") return "#D8B97F";
  if (status === "passed") return "#C9A86A";
  return "#555A63";
}

export const LiveNeuralPipelineCanvas: React.FC<LiveNeuralPipelineCanvasProps> = ({
  telemetry,
  pendingPitch,
  latestCriticReport,
  recentEpisodes,
  pipelineFlags,
  activeRuns,
  loading,
  error,
  onRefresh,
  onSelectEpisode,
  onTriggerHunt,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [triggering, setTriggering] = useState(false);
  const [huntError, setHuntError] = useState<string | null>(null);
  const [huntBlueprint, setHuntBlueprint] = useState<AtharBlueprint>("athar_tiktok_ar");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [tabHidden, setTabHidden] = useState<boolean>(
    () => typeof document !== "undefined" && document.visibilityState === "hidden",
  );

  const hasLiveRuns =
    activeRuns.length > 0 || telemetry?.production_queue?.state === "LIVE";

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisChange = () => {
      setTabHidden(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => document.removeEventListener("visibilitychange", onVisChange);
  }, []);

  useEffect(() => {
    if (!hasLiveRuns || tabHidden) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveRuns, tabHidden]);

  const graph = useMemo(
    () =>
      buildNeuralPipelineGraph({
        telemetry,
        pendingPitch,
        latestCriticReport,
        recentEpisodes,
        pipelineFlags,
        activeRuns,
        nowMs,
      }),
    [
      telemetry,
      pendingPitch,
      latestCriticReport,
      recentEpisodes,
      pipelineFlags,
      activeRuns,
      nowMs,
    ],
  );

  const selectedNode: NeuralNodeDescriptor | null = useMemo(
    () => graph.allNodes.find((n) => n.id === selectedNodeId) || null,
    [graph.allNodes, selectedNodeId],
  );

  // Hover takes visual priority for real-time wire illumination; falls back to clicked selection
  const activeFocusNodeId = hoveredNodeId || selectedNodeId;

  const illuminatedEdgeIds = useMemo(
    () => getConnectedEdgeIds(graph.edges, activeFocusNodeId),
    [graph.edges, activeFocusNodeId],
  );

  const illuminatedPeerIds = useMemo(
    () => getConnectedPeerIds(graph.edges, activeFocusNodeId),
    [graph.edges, activeFocusNodeId],
  );

  const illuminatedEdges = useMemo(() => {
    if (!activeFocusNodeId || illuminatedEdgeIds.size === 0) return [];
    return graph.edges.filter((edge) => illuminatedEdgeIds.has(edge.id));
  }, [graph.edges, activeFocusNodeId, illuminatedEdgeIds]);

  // Strictly capped animated pulse subset (<= 12 ambient in standby, <= 14 active/retrying live)
  const pulseEdges = useMemo(() => {
    const liveEdges = graph.edges.filter(
      (edge) => edge.pulse === "retrying" || edge.pulse === "active",
    );
    if (liveEdges.length > 0) {
      const retrying = liveEdges.filter((edge) => edge.pulse === "retrying");
      const active = liveEdges.filter((edge) => edge.pulse === "active");
      if (retrying.length > 0 && active.length > 0) {
        const half = Math.floor(MAX_LIVE_PULSES / 2);
        const retryingTake = Math.min(retrying.length, Math.max(half, MAX_LIVE_PULSES - active.length));
        const activeTake = Math.min(active.length, MAX_LIVE_PULSES - retryingTake);
        return [
          ...retrying.slice(0, retryingTake),
          ...active.slice(0, activeTake),
        ];
      }
      return [...retrying, ...active].slice(0, MAX_LIVE_PULSES);
    }
    const ambientPrimary = graph.edges.filter(
      (edge) => edge.pulse === "ambient" && edge.layer === "primary",
    );
    const ambientRest = graph.edges.filter(
      (edge) => edge.pulse === "ambient" && edge.layer !== "primary",
    );
    return [...ambientPrimary, ...ambientRest].slice(0, MAX_AMBIENT_PULSES);
  }, [graph.edges]);

  const selectedPeers = useMemo(() => {
    if (!selectedNodeId) return [];
    const peerIds = getConnectedPeerIds(graph.edges, selectedNodeId);
    return graph.allNodes.filter((n) => peerIds.has(n.id));
  }, [graph.allNodes, graph.edges, selectedNodeId]);

  const handleTriggerHunt = async () => {
    setTriggering(true);
    setHuntError(null);
    try {
      await onTriggerHunt(huntBlueprint);
    } catch (err) {
      setHuntError(
        err instanceof Error ? err.message : "تعذر إطلاق جولة الصيد الجديدة.",
      );
    } finally {
      setTriggering(false);
    }
  };

  const pipelineLed: MicroLedStatus =
    graph.metrics.pipelineState === "RETRYING"
      ? "warning"
      : graph.metrics.pipelineState === "RUNNING" || graph.metrics.pipelineState === "HUNTING"
        ? "thinking"
        : graph.metrics.pipelineState === "PASSED"
          ? "active"
          : "idle";

  const busPct = {
    left: `${(graph.busBox.x / graph.width) * 100}%`,
    top: `${(graph.busBox.y / graph.height) * 100}%`,
    width: `${(graph.busBox.width / graph.width) * 100}%`,
    height: `${(graph.busBox.height / graph.height) * 100}%`,
  };

  return (
    <div
      className={`space-y-5 ${tabHidden ? "athar-animations-paused" : ""}`}
      data-component="LiveNeuralPipelineCanvas"
    >
      {/* Page Title & Live Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
          الشبكة العصبية الحية
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-xl athar-recessed-well gap-1">
            {(
              [
                { id: "athar_tiktok_ar", label: "9:16" },
                { id: "athar_youtube_ar", label: "16:9" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setHuntBlueprint(opt.id)}
                className={`athar-mono h-7 px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  huntBlueprint === opt.id
                    ? "bg-[#C9A86A] text-[#0A0B0D]"
                    : "text-[#8E939C] hover:text-[#F3F0E8]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={triggering}
            onClick={() => void handleTriggerHunt()}
            className="h-9 px-3.5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {triggering ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>تشغيل جولة صيد</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {error || huntError ? (
        <div className="athar-hardware-card p-4 border-[#E04F33]/50 text-xs text-[#FFE4DF] flex items-center justify-between gap-3">
          <span>{huntError || error}</span>
          {huntError ? (
            <button
              type="button"
              onClick={() => setHuntError(null)}
              className="text-[#E04F33] hover:underline cursor-pointer shrink-0"
            >
              إخفاء
            </button>
          ) : null}
        </div>
      ) : null}

      {/* A) Top Technical Telemetry Bar (JetBrains Mono) */}
      <section
        aria-label="شريط قياس الشبكة العصبية"
        className="athar-hardware-card p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <div className="flex items-center gap-2">
            <MicroLedDot status={pipelineLed} size="md" />
            <div className="space-y-0.5">
              <div className="athar-mono text-[10px] text-[#8E939C] uppercase tracking-wider">
                STATE
              </div>
              <div
                className={`athar-mono text-xs font-semibold ${
                  graph.metrics.pipelineState === "RETRYING"
                    ? "text-[#E04F33]"
                    : graph.metrics.pipelineState === "RUNNING" ||
                        graph.metrics.pipelineState === "HUNTING"
                      ? "text-[#D8B97F]"
                      : "text-[#F3F0E8]"
                }`}
              >
                {graph.metrics.pipelineState}
              </div>
            </div>
          </div>

          <span className="hidden sm:inline-block h-7 w-px bg-white/[0.08]" />

          <div className="space-y-0.5">
            <div className="athar-mono text-[10px] text-[#8E939C] uppercase tracking-wider">
              RUN ID
            </div>
            <div className="athar-mono text-xs font-semibold text-[#C9A86A]">
              {graph.metrics.runId}
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="athar-mono text-[10px] text-[#8E939C] uppercase tracking-wider">
              NODES
            </div>
            <div className="athar-mono text-xs font-semibold text-[#F3F0E8]">
              {String(graph.metrics.activeNodesCount).padStart(2, "0")}/
              {String(graph.metrics.totalNodes).padStart(2, "0")}
              <span className="text-[#8E939C] ms-1.5">(5+8)</span>
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="athar-mono text-[10px] text-[#8E939C] uppercase tracking-wider">
              EDGES
            </div>
            <div className="athar-mono text-xs font-semibold text-[#F3F0E8]">
              {String(graph.metrics.totalEdges).padStart(2, "0")} BEZIER
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="athar-mono text-[10px] text-[#8E939C] uppercase tracking-wider">
              DURATION
            </div>
            <div className="athar-mono text-xs font-semibold text-[#F3F0E8]">
              {graph.metrics.durationLabel}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="athar-mono text-[11px] px-2.5 py-1 rounded-lg athar-recessed-well text-[#8E939C]">
            APPROVAL: {pipelineFlags.APPROVAL_MODE.toUpperCase()}
          </span>
          <DotMatrixBrainIcon
            className="w-6 h-6"
            thinking={
              graph.metrics.pipelineState === "HUNTING" ||
              graph.metrics.pipelineState === "RUNNING"
            }
          />
        </div>
      </section>

      {/* B & C) Hybrid HTML + SVG Interactive Multi-Port Topology + Side Node Inspector */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          selectedNode ? "xl:grid-cols-[minmax(0,1fr)_330px]" : ""
        }`}
      >
        <section
          aria-label="مخطط الشبكة العصبية التفاعلي"
          className="athar-hardware-card athar-hardware-card-gold p-3 sm:p-5 space-y-3 overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8E939C]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 rounded-full bg-[#C9A86A]" />
                <span>تدفق نشط / نبض حي</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 rounded-full bg-[#E04F33]" />
                <span>حلقة إصلاح ذاتي (Retry)</span>
              </span>
            </div>
            <span className="text-[11px] text-[#8E939C]">
              مرّر المؤشر لإضاءة المسارات المتصلة أو انقر على أي عقدة لفحصها
            </span>
          </div>

          <div className="athar-recessed-well p-2 sm:p-3 overflow-x-auto athar-scrollbar">
            {/* Shared Coordinate Container: Bottom SVG Wires + Top RTL HTML Node Cards */}
            <div
              className="relative w-full min-w-[1100px] select-none rounded-[14px] overflow-hidden athar-neural-canvas-contain"
              style={{ aspectRatio: `${graph.width} / ${graph.height}` }}
              data-hybrid-canvas="html-svg"
            >
              {/* BOTTOM LAYER: Pure SVG Shared Context Bus Geometry, Ports & 80-110 Cubic Bezier Wires */}
              <svg
                viewBox={`0 0 ${graph.width} ${graph.height}`}
                className="absolute inset-0 w-full h-full block pointer-events-none"
                role="img"
                aria-label="الشبكة العصبية الحية لإنتاج أثر"
              >
                <defs>
                  <linearGradient id="atharBusGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#171A20" />
                    <stop offset="50%" stopColor="#121418" />
                    <stop offset="100%" stopColor="#0E1014" />
                  </linearGradient>
                  <pattern
                    id="atharDotGrid"
                    width="24"
                    height="24"
                    patternUnits="userSpaceOnUse"
                  >
                    <circle cx="2" cy="2" r="0.85" fill="rgba(255,255,255,0.06)" />
                  </pattern>
                </defs>

                {/* Subtle hardware desk dot-grid substrate */}
                <rect
                  x={0}
                  y={0}
                  width={graph.width}
                  height={graph.height}
                  rx={14}
                  fill="url(#atharDotGrid)"
                />

                {/* Memoized Base Cubic Bezier Wire Mesh (80-110 Wires; group-level opacity dim on hover) */}
                <g
                  data-layer="bezier-base"
                  style={{
                    opacity: activeFocusNodeId ? 0.24 : 1,
                    transition: "opacity 160ms ease",
                  }}
                >
                  <StaticBezierMeshLayer edges={graph.edges} />
                </g>

                {/* Lightweight Hover/Selected Illumination Overlay (8-16 connected paths only) */}
                {illuminatedEdges.length > 0 ? (
                  <g data-layer="bezier-hover">
                    {illuminatedEdges.map((edge) => {
                      const isRetrying = edge.pulse === "retrying";
                      return (
                        <path
                          key={`hover-${edge.id}`}
                          d={edge.d}
                          fill="none"
                          stroke={isRetrying ? "#E04F33" : "#C9A86A"}
                          strokeWidth={2.2}
                          strokeDasharray={edge.kind === "repair_loop" ? "4 5" : undefined}
                        />
                      );
                    })}
                  </g>
                ) : null}

                {/* Ultra-Light Capped Animated Pulse Overlay (<= 12 ambient or <= 14 live, zero SVG blur filters) */}
                <g data-layer="bezier-pulses">
                  {pulseEdges.map((edge) => {
                    const isConnected = illuminatedEdgeIds.has(edge.id);
                    const dimmed = Boolean(activeFocusNodeId) && !isConnected;
                    const isRetrying = edge.pulse === "retrying";
                    const isAmbient = edge.pulse === "ambient";
                    const baseOpacity = isAmbient ? 0.42 : 0.92;

                    return (
                      <path
                        key={`pulse-${edge.id}`}
                        d={edge.d}
                        fill="none"
                        stroke={isRetrying ? "#E04F33" : "#C9A86A"}
                        strokeWidth={isConnected ? 2.5 : isAmbient ? 1.75 : 2.15}
                        className={
                          isRetrying
                            ? "athar-bezier-pulse-signal"
                            : isAmbient
                              ? "athar-bezier-pulse-ambient"
                              : "athar-bezier-pulse-gold"
                        }
                        opacity={dimmed ? 0.14 : isConnected ? 1 : baseOpacity}
                      />
                    );
                  })}
                </g>

                {/* Central Vertical Column: Shared Context Bus Geometry */}
                <g data-node="shared_context_bus">
                  <rect
                    x={graph.busBox.x}
                    y={graph.busBox.y}
                    width={graph.busBox.width}
                    height={graph.busBox.height}
                    rx={16}
                    fill="url(#atharBusGrad)"
                    stroke="rgba(201, 168, 106, 0.36)"
                    strokeWidth={1.3}
                  />
                  <line
                    x1={graph.busBox.x + 14}
                    y1={graph.busBox.y + 1}
                    x2={graph.busBox.x + graph.busBox.width - 14}
                    y2={graph.busBox.y + 1}
                    stroke="rgba(255, 255, 255, 0.16)"
                    strokeWidth={1}
                  />
                  {/* Vertical internal conductor rails */}
                  <line
                    x1={graph.busBox.centerX - 20}
                    y1={graph.busBox.y + 74}
                    x2={graph.busBox.centerX - 20}
                    y2={graph.busBox.y + graph.busBox.height - 44}
                    stroke="rgba(201, 168, 106, 0.22)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={graph.busBox.centerX}
                    y1={graph.busBox.y + 74}
                    x2={graph.busBox.centerX}
                    y2={graph.busBox.y + graph.busBox.height - 44}
                    stroke={
                      graph.metrics.pipelineState === "RETRYING"
                        ? "rgba(224, 79, 51, 0.45)"
                        : "rgba(201, 168, 106, 0.42)"
                    }
                    strokeWidth={2}
                    strokeDasharray="6 6"
                  />
                  <line
                    x1={graph.busBox.centerX + 20}
                    y1={graph.busBox.y + 74}
                    x2={graph.busBox.centerX + 20}
                    y2={graph.busBox.y + graph.busBox.height - 44}
                    stroke="rgba(201, 168, 106, 0.22)"
                    strokeWidth={1.5}
                  />

                  {/* Bus Matrix Pin Grid Accent in Middle */}
                  {[0, 1, 2, 3, 4, 5, 6].map((row) =>
                    [0, 1, 2].map((col) => (
                      <circle
                        key={`bus-pin-${row}-${col}`}
                        cx={graph.busBox.centerX - 20 + col * 20}
                        cy={graph.busBox.y + 260 + row * 28}
                        r={2.1}
                        fill={
                          graph.metrics.pipelineState === "RETRYING" && col === 1
                            ? "#E04F33"
                            : col === 1
                              ? "#C9A86A"
                              : "rgba(255,255,255,0.16)"
                        }
                      />
                    )),
                  )}

                  {/* Precision Connector Port Glow Halos on Bus Edges */}
                  {graph.busPorts.map((port) => {
                    const pinFill =
                      port.tone === "signal"
                        ? "#E04F33"
                        : port.tone === "gold"
                          ? "#C9A86A"
                          : "#555A63";
                    return (
                      <g key={port.id}>
                        <circle
                          cx={port.x}
                          cy={port.y}
                          r={6.5}
                          fill={
                            port.tone === "signal"
                              ? "rgba(224, 79, 51, 0.14)"
                              : port.tone === "gold"
                                ? "rgba(201, 168, 106, 0.12)"
                                : "transparent"
                          }
                        />
                        <circle
                          cx={port.x}
                          cy={port.y}
                          r={4.2}
                          fill="#0B0C0F"
                          stroke={pinFill}
                          strokeWidth={1.6}
                        />
                        <circle cx={port.x} cy={port.y} r={1.6} fill={pinFill} />
                      </g>
                    );
                  })}
                </g>
              </svg>

              {/* TOP LAYER: Genuine RTL HTML/CSS Cards (Zero SVG text clipping) */}
              <div className="absolute inset-0">
                {/* Column Header Labels */}
                <div
                  dir="rtl"
                  className="absolute top-2 inset-x-0 pointer-events-none flex items-center text-[11px] font-semibold text-[#8E939C]"
                >
                  <span
                    className="absolute text-center"
                    style={{ left: "1.5%", width: "15.5%" }}
                  >
                    الطور ٣ · الرؤية والرندر
                  </span>
                  <span
                    className="absolute text-center"
                    style={{ left: "21.1%", width: "16.1%" }}
                  >
                    الطور ٢ · الحراسة والنقّاد
                  </span>
                  <span
                    className="absolute text-center"
                    style={{ left: "41.6%", width: "16.1%" }}
                  >
                    الطور ١ · الاستكشاف والتوجيه
                  </span>
                  <span
                    className="absolute text-center athar-mono text-[#C9A86A]"
                    style={{ left: busPct.left, width: busPct.width }}
                  >
                    SHARED CONTEXT BUS
                  </span>
                  <span
                    className="absolute text-center"
                    style={{ left: "79.5%", width: "18.8%" }}
                  >
                    المدخلات والذاكرة (5)
                  </span>
                </div>

                {/* Shared Context Bus HTML Label Overlay */}
                <div
                  dir="rtl"
                  className="absolute pointer-events-none flex flex-col justify-between items-center py-2.5 px-2 text-center"
                  style={busPct}
                >
                  <div className="space-y-0.5">
                    <div className="text-[11px] font-bold text-[#F3F0E8] leading-tight">
                      ناقل السياق المشترك
                    </div>
                    <div className="athar-mono text-[9.5px] text-[#C9A86A]">
                      Shared Context Bus
                    </div>
                  </div>
                  <div className="athar-mono text-[9.5px] text-[#8E939C]">
                    SYNC · {graph.metrics.totalEdges} LINKS
                  </div>
                </div>

                {/* All 5 Source Nodes + 8 Tiered Execution Nodes */}
                {graph.allNodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const isHovered = hoveredNodeId === node.id;
                  const isFocused = isSelected || isHovered;
                  const isConnectedPeer = illuminatedPeerIds.has(node.id);
                  const dimmed =
                    Boolean(activeFocusNodeId) && !isFocused && !isConnectedPeer;
                  const tag = statusTagStyle(node.status);
                  const pinColor = pinAccentColor(node.status);
                  const isSource = node.zone === "source";

                  return (
                    <button
                      key={node.id}
                      type="button"
                      dir="rtl"
                      aria-label={`${node.labelAr} (${node.status})`}
                      aria-pressed={isSelected}
                      data-node-id={node.id}
                      data-node-zone={node.zone}
                      onClick={() =>
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                      }
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() =>
                        setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                      }
                      onFocus={() => setHoveredNodeId(node.id)}
                      onBlur={() =>
                        setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                      }
                      className="absolute text-start rounded-[13px] cursor-pointer outline-none transition-[border-color,opacity] duration-150"
                      style={{
                        left: `${(node.x / graph.width) * 100}%`,
                        top: `${(node.y / graph.height) * 100}%`,
                        width: `${(node.width / graph.width) * 100}%`,
                        height: `${(node.height / graph.height) * 100}%`,
                        background:
                          "linear-gradient(168deg, #16191E 0%, #121417 65%, #0F1114 100%)",
                        border: `1.3px solid ${statusBorderColor(
                          node.status,
                          isFocused,
                          isConnectedPeer,
                        )}`,
                        boxShadow: isFocused
                          ? node.status === "retrying"
                            ? "0 0 18px rgba(224, 79, 51, 0.34), inset 0 1px 0 rgba(255,255,255,0.12)"
                            : "0 0 18px rgba(201, 168, 106, 0.30), inset 0 1px 0 rgba(255,255,255,0.12)"
                          : "inset 0 1px 0 rgba(255,255,255,0.08), 0 10px 24px -10px rgba(0,0,0,0.75)",
                        opacity: dimmed ? 0.56 : 1,
                      }}
                    >
                      {/* Top Header Row (0%..35% height) */}
                      <div className="h-[35%] px-2.5 flex items-center justify-between gap-1.5 border-b border-white/[0.06]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <MicroLedDot status={statusToLed(node.status)} size="xs" />
                          <span className="text-[11.5px] font-bold text-[#F3F0E8] leading-tight whitespace-nowrap">
                            {node.labelAr}
                          </span>
                        </div>

                        <span
                          className="athar-mono text-[9px] font-semibold px-1.5 py-0.5 rounded shrink-0"
                          style={{
                            backgroundColor: tag.bg,
                            border: `1px solid ${tag.border}`,
                            color: tag.text,
                          }}
                        >
                          {node.status}
                        </span>
                      </div>

                      {/* 3 Live Technical Telemetry Rows (35%..97% height, aligned with pins) */}
                      <div className="h-[62%] px-2.5 py-1 flex flex-col justify-around">
                        {node.telemetryRows.map((row, rIdx) => (
                          <div
                            key={`${node.id}-row-${rIdx}`}
                            dir="ltr"
                            className="athar-mono flex items-center justify-between gap-2 text-[9.5px] leading-none"
                          >
                            <span className="text-[#8E939C]">{row.key}:</span>
                            <span
                              className={`font-semibold truncate ${
                                row.tone === "signal"
                                  ? "text-[#E04F33]"
                                  : row.tone === "gold"
                                    ? "text-[#C9A86A]"
                                    : "text-[#F3F0E8]"
                              }`}
                            >
                              {row.value}
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* 3 Precision Dot Connector Pins on Card Edges aligned with the 3 rows */}
                      {PORT_Y_RATIOS.map((ratio, pIdx) => (
                        <React.Fragment key={`${node.id}-pins-${pIdx}`}>
                          {/* Left Edge Pin (Output for sources & execs) */}
                          <span
                            aria-hidden="true"
                            data-port-pin={`${node.id}-out-${pIdx}`}
                            className="absolute w-2 h-2 rounded-full pointer-events-none"
                            style={{
                              left: "-4px",
                              top: `${ratio * 100}%`,
                              transform: "translateY(-50%)",
                              backgroundColor: "#0B0C0F",
                              border: `1.5px solid ${pinColor}`,
                              boxShadow: isFocused ? `0 0 6px ${pinColor}` : undefined,
                            }}
                          />
                          {/* Right Edge Pin (Input for execution nodes) */}
                          {!isSource ? (
                            <span
                              aria-hidden="true"
                              data-port-pin={`${node.id}-in-${pIdx}`}
                              className="absolute w-2 h-2 rounded-full pointer-events-none"
                              style={{
                                right: "-4px",
                                top: `${ratio * 100}%`,
                                transform: "translateY(-50%)",
                                backgroundColor: "#0B0C0F",
                                border: `1.5px solid ${pinColor}`,
                                boxShadow: isFocused ? `0 0 6px ${pinColor}` : undefined,
                              }}
                            />
                          ) : null}
                        </React.Fragment>
                      ))}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Node Inspector Drawer / Panel */}
        {selectedNode ? (
          <aside
            aria-label="لوحة فحص العقدة المختارة"
            className="athar-hardware-card p-5 space-y-4 self-start"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.08]">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="athar-mono text-[11px] px-2 py-0.5 rounded bg-[#C9A86A]/15 border border-[#C9A86A]/35 text-[#C9A86A]">
                    {selectedNode.code}
                  </span>
                  <MicroLedDot
                    status={statusToLed(selectedNode.status)}
                    size="xs"
                    label={selectedNode.status}
                  />
                </div>
                <h2 className="text-base font-bold text-[#F3F0E8] truncate">
                  {selectedNode.labelAr}
                </h2>
                <div className="athar-mono text-[10px] text-[#8E939C]">
                  {selectedNode.subLabelMono} ·{" "}
                  {selectedNode.zone === "source" ? "INPUT_SOURCE" : `EXEC_TIER_${selectedNode.tier ?? 1}`}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="إغلاق لوحة فحص العقدة"
                className="w-8 h-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="athar-recessed-well p-3 space-y-0.5">
                <div className="athar-mono text-[10px] text-[#8E939C]">TIMING</div>
                <div className="athar-mono text-xs font-semibold text-[#F3F0E8]">
                  {selectedNode.durationLabel}
                </div>
              </div>
              <div className="athar-recessed-well p-3 space-y-0.5">
                <div className="athar-mono text-[10px] text-[#8E939C]">RETRIES</div>
                <div
                  className={`athar-mono text-xs font-semibold ${
                    selectedNode.retryCount > 0 ? "text-[#E04F33]" : "text-[#C9A86A]"
                  }`}
                >
                  {selectedNode.retryCount}
                </div>
              </div>
            </div>

            <div className="athar-recessed-well p-3.5 space-y-2">
              <div className="text-[11px] font-semibold text-[#C9A86A]">
                ملخص الحمولة والمخرجات الحية
              </div>
              <p className="text-xs text-[#F3F0E8] leading-relaxed">
                {selectedNode.summary}
              </p>
              <ul className="space-y-1.5 pt-1 border-t border-white/[0.06] text-[11px] text-[#8E939C]">
                {selectedNode.payloadLines.map((line, idx) => (
                  <li key={idx} className="leading-relaxed">
                    • {line}
                  </li>
                ))}
              </ul>
            </div>

            {selectedPeers.length > 0 ? (
              <div className="space-y-2">
                <div className="athar-mono text-[10px] text-[#8E939C]">
                  CONNECTED BEZIER NODES ({selectedPeers.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedPeers.map((peer) => (
                    <button
                      key={peer.id}
                      type="button"
                      onClick={() => setSelectedNodeId(peer.id)}
                      className="h-7 px-2.5 rounded-lg athar-btn-hardware text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <MicroLedDot status={statusToLed(peer.status)} size="xs" />
                      <span>{peer.labelAr}</span>
                      <ChevronLeft className="w-3 h-3 text-[#8E939C]" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {selectedNode.linkedEpisodeId ? (
              <button
                type="button"
                onClick={() => onSelectEpisode(selectedNode.linkedEpisodeId!)}
                className="w-full h-9 px-3 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>فتح أحدث ملف في غرفة المونتاج</span>
              </button>
            ) : null}
          </aside>
        ) : null}
      </div>

      {/* D) Balanced 3-Column Bottom Technical Console */}
      <section
        aria-label="وحدة التحكم السفلية للشبكة"
        className="grid grid-cols-1 lg:grid-cols-3 gap-4"
      >
        {/* 1. RUN LOG */}
        <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
            <span className="athar-mono text-xs font-semibold text-[#C9A86A]">
              RUN LOG
            </span>
            <span className="athar-mono text-[10px] text-[#8E939C]">
              {graph.runLog.length} EVENTS
            </span>
          </div>
          <div className="athar-recessed-well athar-scrollbar p-3 space-y-2 max-h-[250px] overflow-y-auto">
            {graph.runLog.map((entry) => {
              const dotStatus: MicroLedStatus =
                entry.level === "error"
                  ? "error"
                  : entry.level === "warning"
                    ? "warning"
                    : entry.level === "success"
                      ? "active"
                      : "thinking";
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => entry.nodeId && setSelectedNodeId(entry.nodeId)}
                  className="w-full text-start flex items-start gap-2 text-[11px] hover:bg-white/[0.03] p-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  <MicroLedDot status={dotStatus} size="xs" className="mt-1" />
                  <span className="athar-mono text-[10px] text-[#8E939C] shrink-0 pt-0.5">
                    {entry.timestamp}
                  </span>
                  <span className="text-[#F3F0E8]/90 leading-snug">
                    {entry.message}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. DISPATCH */}
        <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
            <span className="athar-mono text-xs font-semibold text-[#C9A86A]">
              DISPATCH
            </span>
            <span className="athar-mono text-[10px] text-[#8E939C]">
              {graph.executionNodes.length} STAGES
            </span>
          </div>
          <div className="athar-recessed-well athar-scrollbar p-2.5 space-y-1.5 max-h-[250px] overflow-y-auto">
            {graph.executionNodes.map((node) => {
              const selected = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() =>
                    setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                  }
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() =>
                    setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                  }
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors cursor-pointer ${
                    selected
                      ? "bg-[#C9A86A]/15 border border-[#C9A86A]/45"
                      : "hover:bg-white/[0.04] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MicroLedDot status={statusToLed(node.status)} size="xs" />
                    <span className="text-[#F3F0E8] font-medium truncate">
                      {node.labelAr}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`athar-mono text-[10px] px-1.5 py-0.5 rounded ${
                        node.status === "retrying"
                          ? "bg-[#E04F33]/15 text-[#E04F33]"
                          : node.status === "running"
                            ? "bg-[#C9A86A]/20 text-[#D8B97F]"
                            : node.status === "passed"
                              ? "bg-[#C9A86A]/10 text-[#C9A86A]"
                              : "bg-white/[0.04] text-[#8E939C]"
                      }`}
                    >
                      {node.status}
                    </span>

                    {/* Dot-Matrix Progress Bar (8 micro LED dots) */}
                    <span className="inline-flex items-center gap-0.5" dir="ltr" aria-hidden="true">
                      {Array.from({ length: 8 }).map((_, dotIdx) => {
                        const lit = dotIdx < node.progressDots;
                        return (
                          <span
                            key={dotIdx}
                            className="w-1.5 h-1.5 rounded-full"
                            style={{
                              backgroundColor: lit
                                ? node.status === "retrying"
                                  ? "#E04F33"
                                  : "#C9A86A"
                                : "#2A2E36",
                            }}
                          />
                        );
                      })}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. PIPELINE METRICS */}
        <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
            <span className="athar-mono text-xs font-semibold text-[#C9A86A]">
              PIPELINE METRICS
            </span>
            <DotMatrixCouncilIcon
              className="w-5 h-5"
              active={graph.metrics.overallPassed === true}
              tone={graph.metrics.overallPassed === false ? "signal" : "gold"}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="athar-recessed-well p-3 space-y-1">
              <div className="athar-mono text-[10px] text-[#8E939C]">TOTAL NODES</div>
              <div className="athar-mono text-base font-bold text-[#F3F0E8]">
                {graph.metrics.totalNodes}
                <span className="text-[11px] font-normal text-[#8E939C] ms-1">
                  (5+8)
                </span>
              </div>
            </div>
            <div className="athar-recessed-well p-3 space-y-1">
              <div className="athar-mono text-[10px] text-[#8E939C]">BEZIER EDGES</div>
              <div className="athar-mono text-base font-bold text-[#C9A86A]">
                {graph.metrics.totalEdges}
              </div>
            </div>
            <div className="athar-recessed-well p-3 space-y-1">
              <div className="athar-mono text-[10px] text-[#8E939C]">RETRIES USED</div>
              <div
                className={`athar-mono text-base font-bold ${
                  graph.metrics.retriesUsed > 0 ? "text-[#E04F33]" : "text-[#F3F0E8]"
                }`}
              >
                {graph.metrics.retriesUsed}
                <span className="text-[11px] font-normal text-[#8E939C] ms-1">
                  ({graph.metrics.repairsCount} rep)
                </span>
              </div>
            </div>
            <div className="athar-recessed-well p-3 space-y-1">
              <div className="athar-mono text-[10px] text-[#8E939C]">CRITIC PASS</div>
              <div
                className={`athar-mono text-xs font-bold pt-1 ${
                  graph.metrics.overallPassed === true
                    ? "text-[#C9A86A]"
                    : graph.metrics.overallPassed === false
                      ? "text-[#E04F33]"
                      : "text-[#8E939C]"
                }`}
              >
                {graph.metrics.overallPassed === true
                  ? "OVERALL PASSED"
                  : graph.metrics.overallPassed === false
                    ? "REPAIR / FAIL"
                    : "PENDING"}
              </div>
            </div>
          </div>
          <div className="athar-recessed-well px-3 py-2 flex items-center justify-between text-[11px]">
            <span className="athar-mono text-[#8E939C]">vision_fallback_used</span>
            <span
              className={`athar-mono font-semibold ${
                graph.metrics.visionFallbackUsed ? "text-[#E04F33]" : "text-[#C9A86A]"
              }`}
            >
              {graph.metrics.visionFallbackUsed ? "TRUE (FALLBACK)" : "FALSE (PRIMARY)"}
            </span>
          </div>
        </div>
      </section>

      {/* Quick Recent Episodes Jump Strip */}
      {recentEpisodes.length > 0 ? (
        <section className="athar-hardware-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#8E939C]">
              أحدث الملفات المارة عبر الشبكة (انقر للفتح في غرفة المونتاج)
            </span>
            <span className="athar-mono text-[10px] text-[#C9A86A]">
              {recentEpisodes.length} FILES
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {recentEpisodes.slice(0, 4).map((ep) => (
              <button
                key={ep.id}
                type="button"
                onClick={() => onSelectEpisode(ep.id)}
                className="athar-recessed-well p-2.5 text-start hover:border-[#C9A86A]/45 transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <MicroLedDot
                      status={
                        ep.status === "completed"
                          ? "active"
                          : ep.status === "failed"
                            ? "error"
                            : "warning"
                      }
                      size="xs"
                    />
                    <span className="athar-mono text-[10px] text-[#C9A86A]">
                      #{String(ep.file_number || 0).padStart(3, "0")}
                    </span>
                    <span className="athar-mono text-[10px] text-[#8E939C]">
                      {ep.platform === "youtube" ? "16:9" : "9:16"}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[#F3F0E8] truncate">
                    {ep.title || ep.user_prompt || ep.slug}
                  </div>
                </div>
                <ArrowLeft className="w-3.5 h-3.5 text-[#8E939C] shrink-0" />
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
};
