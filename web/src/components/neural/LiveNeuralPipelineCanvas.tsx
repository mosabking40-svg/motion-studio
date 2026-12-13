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
  buildNeuralPipelineGraph,
  type NeuralNodeDescriptor,
  type NeuralNodeStatus,
} from "./neuralPipelineGraph";

function statusToLed(status: NeuralNodeStatus): MicroLedStatus {
  if (status === "running") return "thinking";
  if (status === "retrying") return "warning";
  if (status === "passed") return "active";
  return "idle";
}

function statusStrokeColor(status: NeuralNodeStatus, isSelected: boolean): string {
  if (isSelected) return status === "retrying" ? "#E04F33" : "#C9A86A";
  if (status === "retrying") return "rgba(224, 79, 51, 0.58)";
  if (status === "running") return "rgba(201, 168, 106, 0.62)";
  if (status === "passed") return "rgba(201, 168, 106, 0.28)";
  return "rgba(255, 255, 255, 0.09)";
}

function statusTagColors(status: NeuralNodeStatus): {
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

function ledDotFill(status: NeuralNodeStatus): string {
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
  const [triggering, setTriggering] = useState(false);
  const [huntBlueprint, setHuntBlueprint] = useState<AtharBlueprint>("athar_tiktok_ar");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const hasLiveRuns =
    activeRuns.length > 0 || telemetry?.production_queue?.state === "LIVE";

  useEffect(() => {
    if (!hasLiveRuns) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveRuns]);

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

  const connectedEdgeIds = useMemo(() => {
    if (!selectedNodeId) return new Set<string>();
    const set = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.fromId === selectedNodeId || edge.toId === selectedNodeId) {
        set.add(edge.id);
      }
    }
    return set;
  }, [graph.edges, selectedNodeId]);

  const connectedPeers = useMemo(() => {
    if (!selectedNodeId) return [];
    const ids = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.fromId === selectedNodeId && edge.toId !== "shared_context_bus") {
        ids.add(edge.toId);
      }
      if (edge.toId === selectedNodeId && edge.fromId !== "shared_context_bus") {
        ids.add(edge.fromId);
      }
    }
    return graph.allNodes.filter((n) => ids.has(n.id));
  }, [graph.allNodes, graph.edges, selectedNodeId]);

  const handleTriggerHunt = async () => {
    setTriggering(true);
    try {
      await onTriggerHunt(huntBlueprint);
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

  return (
    <div className="space-y-5" data-component="LiveNeuralPipelineCanvas">
      {/* Page Title & Live Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
              الشبكة العصبية الحية
            </h1>
            <span className="athar-mono text-[11px] px-2.5 py-0.5 rounded-md bg-[#C9A86A]/15 border border-[#C9A86A]/35 text-[#C9A86A]">
              NEURAL TOPOLOGY · 5×BUS×8
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#8E939C]">
            مراقبة حية لتدفق البذور والذاكرة عبر الناقل المركزي إلى محكمة الأفكار ومجلس النقّاد الثلاثي.
          </p>
        </div>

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

      {error ? (
        <div className="athar-hardware-card p-4 border-[#E04F33]/50 text-xs text-[#FFE4DF]">
          {error}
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

      {/* B & C) 3-Layer Interactive SVG Topology + Side Node Inspector */}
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
            <div className="flex items-center gap-3 text-[11px] text-[#8E939C]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 rounded-full bg-[#C9A86A]" />
                <span>تدفق نشط</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 rounded-full bg-[#E04F33]" />
                <span>حلقة إصلاح ذاتي (Retry)</span>
              </span>
            </div>
            <span className="text-[11px] text-[#8E939C]">
              انقر على أي عقدة لفحص المخرجات والمسارات المتصلة
            </span>
          </div>

          <div className="athar-recessed-well p-2 sm:p-3 overflow-x-auto">
            <svg
              viewBox={`0 0 ${graph.width} ${graph.height}`}
              className="w-full min-w-[760px] h-auto block select-none"
              role="img"
              aria-label="الشبكة العصبية الحية لإنتاج أثر"
            >
              <defs>
                <linearGradient id="atharBusGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#171A20" />
                  <stop offset="50%" stopColor="#121418" />
                  <stop offset="100%" stopColor="#0E1014" />
                </linearGradient>
                <linearGradient id="atharNodeGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#16191E" />
                  <stop offset="100%" stopColor="#121417" />
                </linearGradient>
                <filter id="atharGoldGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <filter id="atharSignalGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <pattern
                  id="atharDotGrid"
                  width="24"
                  height="24"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="2" cy="2" r="0.8" fill="rgba(255,255,255,0.06)" />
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

              {/* Column Header Telemetry Captions */}
              <text
                x={183}
                y={24}
                textAnchor="middle"
                fill="#8E939C"
                fontSize="11.5"
                fontWeight="600"
                style={{ fontFamily: "var(--athar-font-sans)" }}
              >
                عقد التنفيذ المتتابعة (8)
              </text>
              <text
                x={graph.busBox.centerX}
                y={24}
                textAnchor="middle"
                fill="#C9A86A"
                fontSize="11"
                fontWeight="600"
                style={{ fontFamily: "var(--athar-font-mono)" }}
              >
                SHARED CONTEXT BUS
              </text>
              <text
                x={973}
                y={24}
                textAnchor="middle"
                fill="#8E939C"
                fontSize="11.5"
                fontWeight="600"
                style={{ fontFamily: "var(--athar-font-sans)" }}
              >
                المدخلات والذاكرة (5)
              </text>

              {/* Base Cubic Bezier Wire Mesh */}
              <g data-layer="bezier-base">
                {graph.edges.map((edge) => {
                  const isConnected = connectedEdgeIds.has(edge.id);
                  const dimmed = Boolean(selectedNodeId) && !isConnected;
                  const baseStroke =
                    edge.pulse === "retrying"
                      ? "rgba(224, 79, 51, 0.36)"
                      : edge.pulse === "active"
                        ? "rgba(201, 168, 106, 0.28)"
                        : edge.kind === "repair_loop"
                          ? "rgba(255, 255, 255, 0.06)"
                          : "rgba(201, 168, 106, 0.16)";
                  return (
                    <path
                      key={edge.id}
                      d={edge.d}
                      fill="none"
                      stroke={
                        isConnected
                          ? edge.pulse === "retrying"
                            ? "#E04F33"
                            : "#C9A86A"
                          : baseStroke
                      }
                      strokeWidth={isConnected ? 2.4 : edge.kind === "repair_loop" ? 1.25 : 1.5}
                      strokeDasharray={edge.kind === "repair_loop" ? "4 5" : undefined}
                      opacity={dimmed ? 0.28 : 1}
                    />
                  );
                })}
              </g>

              {/* 60fps Animated Cubic Bezier Pulse Overlay */}
              <g data-layer="bezier-pulses">
                {graph.edges
                  .filter((edge) => edge.pulse !== "none")
                  .map((edge) => {
                    const isConnected = connectedEdgeIds.has(edge.id);
                    const dimmed = Boolean(selectedNodeId) && !isConnected;
                    const isRetrying = edge.pulse === "retrying";
                    return (
                      <path
                        key={`pulse-${edge.id}`}
                        d={edge.d}
                        fill="none"
                        stroke={isRetrying ? "#E04F33" : "#C9A86A"}
                        strokeWidth={isConnected ? 3.2 : 2.4}
                        filter={isRetrying ? "url(#atharSignalGlow)" : "url(#atharGoldGlow)"}
                        className={
                          isRetrying
                            ? "athar-bezier-pulse-signal"
                            : "athar-bezier-pulse-gold"
                        }
                        opacity={dimmed ? 0.3 : 0.95}
                      />
                    );
                  })}
              </g>

              {/* Central Vertical Column: Shared Context Bus */}
              <g data-node="shared_context_bus">
                <rect
                  x={graph.busBox.x}
                  y={graph.busBox.y}
                  width={graph.busBox.width}
                  height={graph.busBox.height}
                  rx={16}
                  fill="url(#atharBusGrad)"
                  stroke="rgba(201, 168, 106, 0.34)"
                  strokeWidth={1.3}
                />
                {/* Inner top hairline */}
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
                  x1={graph.busBox.centerX - 18}
                  y1={graph.busBox.y + 72}
                  x2={graph.busBox.centerX - 18}
                  y2={graph.busBox.y + graph.busBox.height - 46}
                  stroke="rgba(201, 168, 106, 0.22)"
                  strokeWidth={1.5}
                />
                <line
                  x1={graph.busBox.centerX}
                  y1={graph.busBox.y + 72}
                  x2={graph.busBox.centerX}
                  y2={graph.busBox.y + graph.busBox.height - 46}
                  stroke={
                    graph.metrics.pipelineState === "RETRYING"
                      ? "rgba(224, 79, 51, 0.45)"
                      : "rgba(201, 168, 106, 0.4)"
                  }
                  strokeWidth={2}
                  strokeDasharray="6 6"
                />
                <line
                  x1={graph.busBox.centerX + 18}
                  y1={graph.busBox.y + 72}
                  x2={graph.busBox.centerX + 18}
                  y2={graph.busBox.y + graph.busBox.height - 46}
                  stroke="rgba(201, 168, 106, 0.22)"
                  strokeWidth={1.5}
                />

                {/* Bus Header Label */}
                <text
                  x={graph.busBox.centerX}
                  y={graph.busBox.y + 28}
                  textAnchor="middle"
                  fill="#F3F0E8"
                  fontSize="11.5"
                  fontWeight="700"
                  style={{ fontFamily: "var(--athar-font-sans)" }}
                >
                  ناقل السياق المشترك
                </text>
                <text
                  x={graph.busBox.centerX}
                  y={graph.busBox.y + 46}
                  textAnchor="middle"
                  fill="#C9A86A"
                  fontSize="9.5"
                  style={{ fontFamily: "var(--athar-font-mono)" }}
                >
                  Shared Context Bus
                </text>

                {/* Bus Matrix Pin Grid Accent in Middle */}
                {[0, 1, 2, 3, 4, 5].map((row) =>
                  [0, 1, 2].map((col) => (
                    <circle
                      key={`bus-pin-${row}-${col}`}
                      cx={graph.busBox.centerX - 18 + col * 18}
                      cy={graph.busBox.y + 230 + row * 24}
                      r={2}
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

                {/* Bus Footer Telemetry */}
                <text
                  x={graph.busBox.centerX}
                  y={graph.busBox.y + graph.busBox.height - 18}
                  textAnchor="middle"
                  fill="#8E939C"
                  fontSize="9.5"
                  style={{ fontFamily: "var(--athar-font-mono)" }}
                >
                  SYNC · {graph.metrics.totalEdges} LINKS
                </text>

                {/* Precision Dot-Matrix Micro Connector Ports on Bus Edges */}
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

              {/* 5 Source Nodes (Right Column) */}
              <g data-layer="source-nodes">
                {graph.sourceNodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const tag = statusTagColors(node.status);
                  return (
                    <g
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.labelAr} (${node.status})`}
                      onClick={() =>
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx={14}
                        fill="url(#atharNodeGrad)"
                        stroke={statusStrokeColor(node.status, isSelected)}
                        strokeWidth={isSelected ? 2 : 1.2}
                        filter={
                          node.status === "running" || isSelected
                            ? "url(#atharGoldGlow)"
                            : undefined
                        }
                      />
                      <line
                        x1={node.x + 12}
                        y1={node.y + 1}
                        x2={node.x + node.width - 12}
                        y2={node.y + 1}
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth={1}
                      />
                      {/* Status LED dot */}
                      <circle
                        cx={node.x + node.width - 18}
                        cy={node.y + 24}
                        r={4}
                        fill={ledDotFill(node.status)}
                      />
                      {/* Arabic Label */}
                      <text
                        x={node.x + node.width - 30}
                        y={node.y + 28}
                        textAnchor="end"
                        fill="#F3F0E8"
                        fontSize="13.5"
                        fontWeight="700"
                        style={{ fontFamily: "var(--athar-font-sans)" }}
                      >
                        {node.labelAr}
                      </text>
                      {/* Summary Snippet */}
                      <text
                        x={node.x + node.width - 16}
                        y={node.y + 49}
                        textAnchor="end"
                        fill="#8E939C"
                        fontSize="10.5"
                        style={{ fontFamily: "var(--athar-font-sans)" }}
                      >
                        {node.summary.length > 34
                          ? `${node.summary.slice(0, 33)}…`
                          : node.summary}
                      </text>
                      {/* Mono Code & Status Pill */}
                      <text
                        x={node.x + node.width - 16}
                        y={node.y + 70}
                        textAnchor="end"
                        fill="#C9A86A"
                        fontSize="9.5"
                        style={{ fontFamily: "var(--athar-font-mono)" }}
                      >
                        {node.code} · {node.subLabelMono}
                      </text>
                      <rect
                        x={node.x + 12}
                        y={node.y + 56}
                        width={64}
                        height={18}
                        rx={6}
                        fill={tag.bg}
                        stroke={tag.border}
                        strokeWidth={0.9}
                      />
                      <text
                        x={node.x + 44}
                        y={node.y + 68}
                        textAnchor="middle"
                        fill={tag.text}
                        fontSize="9.5"
                        fontWeight="600"
                        style={{ fontFamily: "var(--athar-font-mono)" }}
                      >
                        {node.status}
                      </text>
                      {/* Output Port Pin */}
                      <circle
                        cx={node.portOutX}
                        cy={node.portOutY}
                        r={4}
                        fill="#0B0C0F"
                        stroke={ledDotFill(node.status)}
                        strokeWidth={1.6}
                      />
                    </g>
                  );
                })}
              </g>

              {/* 8 Sequential Execution Nodes (Left Column) */}
              <g data-layer="execution-nodes">
                {graph.executionNodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const tag = statusTagColors(node.status);
                  return (
                    <g
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.labelAr} (${node.status})`}
                      onClick={() =>
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx={12}
                        fill="url(#atharNodeGrad)"
                        stroke={statusStrokeColor(node.status, isSelected)}
                        strokeWidth={isSelected ? 2 : 1.2}
                        filter={
                          node.status === "retrying"
                            ? "url(#atharSignalGlow)"
                            : node.status === "running" || isSelected
                              ? "url(#atharGoldGlow)"
                              : undefined
                        }
                      />
                      <line
                        x1={node.x + 12}
                        y1={node.y + 1}
                        x2={node.x + node.width - 12}
                        y2={node.y + 1}
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth={1}
                      />
                      {/* Status LED dot */}
                      <circle
                        cx={node.x + node.width - 16}
                        cy={node.y + 22}
                        r={3.8}
                        fill={ledDotFill(node.status)}
                      />
                      {/* Arabic Execution Label */}
                      <text
                        x={node.x + node.width - 28}
                        y={node.y + 26}
                        textAnchor="end"
                        fill="#F3F0E8"
                        fontSize="13.5"
                        fontWeight="700"
                        style={{ fontFamily: "var(--athar-font-sans)" }}
                      >
                        {node.labelAr}
                      </text>
                      {/* Mono Subtitle */}
                      <text
                        x={node.x + node.width - 16}
                        y={node.y + 45}
                        textAnchor="end"
                        fill="#8E939C"
                        fontSize="9.5"
                        style={{ fontFamily: "var(--athar-font-mono)" }}
                      >
                        {node.code} · {node.subLabelMono}
                      </text>
                      {/* Status Tag Badge */}
                      <rect
                        x={node.x + 12}
                        y={node.y + 14}
                        width={68}
                        height={20}
                        rx={6}
                        fill={tag.bg}
                        stroke={tag.border}
                        strokeWidth={0.9}
                      />
                      <text
                        x={node.x + 46}
                        y={node.y + 27}
                        textAnchor="middle"
                        fill={tag.text}
                        fontSize="9.5"
                        fontWeight="600"
                        style={{ fontFamily: "var(--athar-font-mono)" }}
                      >
                        {node.status}
                      </text>
                      {/* Optional retry badge */}
                      {node.retryCount > 0 ? (
                        <text
                          x={node.x + 14}
                          y={node.y + 46}
                          textAnchor="start"
                          fill="#E04F33"
                          fontSize="9"
                          fontWeight="600"
                          style={{ fontFamily: "var(--athar-font-mono)" }}
                        >
                          RETRY ×{node.retryCount}
                        </text>
                      ) : null}
                      {/* Right Input Port Pin (from Shared Context Bus) */}
                      <circle
                        cx={node.portInX}
                        cy={node.portInY}
                        r={3.8}
                        fill="#0B0C0F"
                        stroke={ledDotFill(node.status)}
                        strokeWidth={1.6}
                      />
                      {/* Left Spine Port Pin */}
                      <circle
                        cx={node.portOutX}
                        cy={node.portOutY}
                        r={3.2}
                        fill="#0B0C0F"
                        stroke={ledDotFill(node.status)}
                        strokeWidth={1.4}
                      />
                    </g>
                  );
                })}
              </g>
            </svg>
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
                  {selectedNode.zone === "source" ? "INPUT_SOURCE" : "EXECUTION_STAGE"}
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

            {connectedPeers.length > 0 ? (
              <div className="space-y-2">
                <div className="athar-mono text-[10px] text-[#8E939C]">
                  CONNECTED BEZIER NODES ({connectedPeers.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {connectedPeers.map((peer) => (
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
          <div className="athar-recessed-well p-3 space-y-2 max-h-[250px] overflow-y-auto">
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
          <div className="athar-recessed-well p-2.5 space-y-1.5 max-h-[250px] overflow-y-auto">
            {graph.executionNodes.map((node) => {
              const selected = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() =>
                    setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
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
