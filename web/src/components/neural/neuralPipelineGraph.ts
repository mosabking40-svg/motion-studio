import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharBlueprint,
  type AtharEpisode,
  type AtharPillarTag,
  type CriticCouncilReportRow,
  type DashboardTelemetry,
  type EditorialPitch,
  type GitHubWorkflowRunSummary,
  type PipelineControlFlags,
} from "../../types/atharStudio.ts";

export type NeuralNodeZone = "source" | "execution";
export type NeuralNodeStatus = "running" | "passed" | "retrying" | "idle";
export type NeuralPulseState = "active" | "retrying" | "ambient" | "none";

export interface NeuralTelemetryRow {
  key: string;
  value: string;
  tone?: "gold" | "signal" | "neutral";
}

export interface NeuralNodePort {
  index: 0 | 1 | 2;
  x: number;
  y: number;
}

export interface NeuralNodeDescriptor {
  id: string;
  code: string;
  zone: NeuralNodeZone;
  tier?: 1 | 2 | 3;
  labelAr: string;
  subLabelMono: string;
  status: NeuralNodeStatus;
  x: number;
  y: number;
  width: number;
  height: number;
  portInX: number;
  portInY: number;
  portOutX: number;
  portOutY: number;
  portsIn: [NeuralNodePort, NeuralNodePort, NeuralNodePort];
  portsOut: [NeuralNodePort, NeuralNodePort, NeuralNodePort];
  telemetryRows: [NeuralTelemetryRow, NeuralTelemetryRow, NeuralTelemetryRow];
  summary: string;
  payloadLines: string[];
  durationLabel: string;
  retryCount: number;
  progressDots: number; // 0..8 dots lit in DISPATCH
  linkedEpisodeId?: string | null;
}

export interface NeuralBusPort {
  id: string;
  side: "right" | "left";
  x: number;
  y: number;
  tone: "gold" | "signal" | "idle";
}

export interface NeuralBezierEdge {
  id: string;
  fromId: string;
  toId: string;
  linkedNodeIds?: string[];
  layer?: "primary" | "mesh";
  kind:
    | "input_to_bus"
    | "bus_internal"
    | "bus_to_exec"
    | "stage_handoff"
    | "repair_loop";
  d: string;
  pulse: NeuralPulseState;
}

export interface NeuralRunLogEntry {
  id: string;
  timestamp: string;
  level: "info" | "success" | "warning" | "error";
  message: string;
  nodeId?: string;
}

export interface NeuralPipelineMetrics {
  runId: string;
  pipelineState: "RUNNING" | "RETRYING" | "HUNTING" | "PASSED" | "IDLE";
  totalNodes: number;
  sourceNodeCount: number;
  executionNodeCount: number;
  activeNodesCount: number;
  totalEdges: number;
  retriesUsed: number;
  repairsCount: number;
  overallPassed: boolean | null;
  visionFallbackUsed: boolean;
  firstPassRatePct: number | null;
  activeRunsCount: number;
  durationSec: number | null;
  durationLabel: string;
}

export interface NeuralPipelineGraphModel {
  width: number;
  height: number;
  busBox: {
    x: number;
    y: number;
    width: number;
    height: number;
    centerX: number;
  };
  busPorts: NeuralBusPort[];
  sourceNodes: NeuralNodeDescriptor[];
  executionNodes: NeuralNodeDescriptor[];
  allNodes: NeuralNodeDescriptor[];
  edges: NeuralBezierEdge[];
  runLog: NeuralRunLogEntry[];
  metrics: NeuralPipelineMetrics;
}

export interface NeuralGraphInput {
  telemetry: DashboardTelemetry | null;
  pendingPitch: EditorialPitch | null;
  latestCriticReport: CriticCouncilReportRow | null;
  recentEpisodes: AtharEpisode[];
  pipelineFlags: PipelineControlFlags;
  activeRuns: GitHubWorkflowRunSummary[];
  nowMs?: number;
}

export const NEURAL_SVG_WIDTH = 1440;
export const NEURAL_SVG_HEIGHT = 780;

export const PORT_Y_RATIOS = [0.46, 0.66, 0.86] as const;

export const BUS_GEOMETRY = {
  x: 916,
  y: 44,
  width: 140,
  height: 696,
  centerX: 986,
};

export function buildCubicBezierPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: NeuralBezierEdge["kind"],
  curveOffset = 0,
): string {
  if (kind === "stage_handoff" && Math.abs(x1 - x2) < 40) {
    // Intra-tier vertical spine curve along the left edge of the column
    const bulgeX = Math.max(8, Math.round(Math.min(x1, x2) - 34 - curveOffset * 12));
    return `M ${x1} ${y1} C ${bulgeX} ${y1}, ${bulgeX} ${y2}, ${x2} ${y2}`;
  }
  if (kind === "repair_loop") {
    const arcY = Math.round(Math.max(y1, y2) + 64 + curveOffset * 24);
    const c1x = Math.round(x1 + 36);
    const c2x = Math.round(x2 - 24);
    return `M ${x1} ${y1} C ${c1x} ${arcY}, ${c2x} ${arcY}, ${x2} ${y2}`;
  }
  const dx = x2 - x1;
  const c1x = Math.round(x1 + dx * 0.52);
  const c2x = Math.round(x2 - dx * 0.52);
  const c1y = Math.round(y1 + curveOffset);
  const c2y = Math.round(y2 - curveOffset);
  return `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
}

export function getConnectedEdgeIds(
  edges: NeuralBezierEdge[],
  nodeId: string | null | undefined,
): Set<string> {
  const connected = new Set<string>();
  if (!nodeId) return connected;
  for (const edge of edges) {
    if (
      edge.fromId === nodeId ||
      edge.toId === nodeId ||
      (edge.linkedNodeIds && edge.linkedNodeIds.includes(nodeId))
    ) {
      connected.add(edge.id);
    }
  }
  return connected;
}

export function getConnectedPeerIds(
  edges: NeuralBezierEdge[],
  nodeId: string | null | undefined,
): Set<string> {
  const peers = new Set<string>();
  if (!nodeId) return peers;
  for (const edge of edges) {
    const touchesNode =
      edge.fromId === nodeId ||
      edge.toId === nodeId ||
      Boolean(edge.linkedNodeIds && edge.linkedNodeIds.includes(nodeId));
    if (!touchesNode) continue;

    if (edge.fromId !== nodeId && edge.fromId !== "shared_context_bus") {
      peers.add(edge.fromId);
    }
    if (edge.toId !== nodeId && edge.toId !== "shared_context_bus") {
      peers.add(edge.toId);
    }
    if (edge.linkedNodeIds) {
      for (const linked of edge.linkedNodeIds) {
        if (linked !== nodeId && linked !== "shared_context_bus") {
          peers.add(linked);
        }
      }
    }
  }
  return peers;
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "--:--:--";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "--:--:--";
  return dt.toISOString().slice(11, 19);
}

function formatElapsedMmSs(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "--:--";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function statusToProgressDots(status: NeuralNodeStatus): number {
  if (status === "passed") return 8;
  if (status === "running") return 5;
  if (status === "retrying") return 6;
  return 1;
}

function buildPorts(
  x: number,
  y: number,
  width: number,
  height: number,
): {
  portsIn: [NeuralNodePort, NeuralNodePort, NeuralNodePort];
  portsOut: [NeuralNodePort, NeuralNodePort, NeuralNodePort];
} {
  const ys = PORT_Y_RATIOS.map((r) => Math.round(y + height * r)) as [
    number,
    number,
    number,
  ];
  return {
    portsIn: [
      { index: 0, x: x + width, y: ys[0] },
      { index: 1, x: x + width, y: ys[1] },
      { index: 2, x: x + width, y: ys[2] },
    ],
    portsOut: [
      { index: 0, x, y: ys[0] },
      { index: 1, x, y: ys[1] },
      { index: 2, x, y: ys[2] },
    ],
  };
}

export function buildNeuralPipelineGraph(input: NeuralGraphInput): NeuralPipelineGraphModel {
  const {
    telemetry,
    pendingPitch,
    latestCriticReport,
    recentEpisodes,
    pipelineFlags,
    activeRuns,
    nowMs = Date.now(),
  } = input;

  const isBrainThinking = telemetry?.editorial_brain?.status === "THINKING";
  const hasActiveQueue =
    activeRuns.length > 0 || telemetry?.production_queue?.state === "LIVE";
  const newestEpisode = recentEpisodes[0] || null;
  const renderingEpisode =
    recentEpisodes.find((ep) => ep.status === "rendering" || ep.status === "drafting") ||
    null;
  const completedEpisodes = recentEpisodes.filter((ep) => ep.status === "completed");
  const report = latestCriticReport || newestEpisode?.critic_report || null;

  const activeBlueprint = (pendingPitch?.blueprint ||
    (newestEpisode?.platform === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar")) as AtharBlueprint;
  const activePillar = (pendingPitch?.pillar_tag ||
    newestEpisode?.script_json?.pillar_tag ||
    "decision_biases") as AtharPillarTag;

  const totalRetries = report?.retries_used ?? 0;
  const allRepairs = Array.isArray(report?.applied_repairs) ? report!.applied_repairs : [];
  const hasAssetRepair = allRepairs.some((r) => {
    const rule = String(r?.rule || r?.stage || r?.recommended_action || "").toLowerCase();
    return (
      rule.includes("asset") ||
      rule.includes("clean_typography") ||
      rule.includes("focal") ||
      rule.includes("visual")
    );
  });

  // 1. Derive 5 Real Source Nodes (Right Column in RTL flow)
  const sourceCoords = [
    { y: 52, h: 118 },
    { y: 192, h: 118 },
    { y: 332, h: 118 },
    { y: 472, h: 118 },
    { y: 612, h: 118 },
  ];

  const rejectedCount = pendingPitch?.rejected_alternatives?.length ?? 0;
  const memoryCount = Math.min(15, recentEpisodes.length);
  const newestFileLabel = newestEpisode?.file_number
    ? `#${String(newestEpisode.file_number).padStart(3, "0")}`
    : newestEpisode?.slug?.slice(-6) || "—";
  const nextEpPreview = `#${String(
    telemetry?.archive?.next_episode_number_preview ?? 1,
  ).padStart(3, "0")}`;

  const sourceDefs: Array<{
    id: string;
    code: string;
    labelAr: string;
    subLabelMono: string;
    status: NeuralNodeStatus;
    telemetryRows: [NeuralTelemetryRow, NeuralTelemetryRow, NeuralTelemetryRow];
    summary: string;
    payloadLines: string[];
    durationLabel: string;
  }> = [
    {
      id: "src_topic_seed",
      code: "SRC-01",
      labelAr: "الموضوع / البذرة",
      subLabelMono: "SEED_INPUT",
      status: isBrainThinking
        ? "running"
        : pendingPitch || newestEpisode
          ? "passed"
          : "idle",
      telemetryRows: [
        {
          key: "bp",
          value: activeBlueprint === "athar_youtube_ar" ? "16:9 YT" : "9:16 TT",
          tone: "gold",
        },
        { key: "mode", value: pipelineFlags.APPROVAL_MODE.toUpperCase(), tone: "neutral" },
        {
          key: "queue",
          value: pendingPitch ? "1 PENDING" : newestEpisode ? "READY" : "STANDBY",
          tone: pendingPitch ? "gold" : "neutral",
        },
      ],
      summary:
        pendingPitch?.title ||
        newestEpisode?.title ||
        newestEpisode?.user_prompt ||
        "بانتظار بذرة جديدة",
      payloadLines: [
        `العنوان: ${pendingPitch?.title || newestEpisode?.title || "لا يوجد ترشيح معلّق"}`,
        `النمط: ${BLUEPRINT_LABELS_AR[activeBlueprint] || activeBlueprint}`,
        `وضع القبول: ${pipelineFlags.APPROVAL_MODE.toUpperCase()}`,
      ],
      durationLabel: pendingPitch ? "0.2s" : "READY",
    },
    {
      id: "src_fact_sources",
      code: "SRC-02",
      labelAr: "مصادر الوقائع (Wiki/arXiv)",
      subLabelMono: "WIKI · ARXIV",
      status: isBrainThinking
        ? "running"
        : pendingPitch?.story_source || recentEpisodes.length > 0
          ? "passed"
          : "idle",
      telemetryRows: [
        { key: "feeds", value: "wiki+arxiv", tone: "gold" },
        { key: "brain", value: isBrainThinking ? "THINKING" : "READY", tone: isBrainThinking ? "gold" : "neutral" },
        {
          key: "score",
          value: pendingPitch ? `${pendingPitch.court_score.toFixed(1)}/10` : "—",
          tone: "gold",
        },
      ],
      summary: pendingPitch?.story_source || "تغذية موثّقة Wikipedia + arXiv + PsycArXiv",
      payloadLines: [
        `المصدر المرجعي: ${pendingPitch?.story_source || "فهرس الأبحاث الحية"}`,
        `الزاوية النفسية: ${pendingPitch?.angle || "آلية سلوكية موثقة"}`,
        `حالة العقل: ${isBrainThinking ? "THINKING" : "READY"}`,
      ],
      durationLabel: isBrainThinking ? "LIVE" : "1.8s",
    },
    {
      id: "src_blacklist",
      code: "SRC-03",
      labelAr: "القائمة السوداء (Blacklist)",
      subLabelMono: "ANTI_CLICHE",
      status: pendingPitch || recentEpisodes.length > 0 ? "passed" : "idle",
      telemetryRows: [
        { key: "filter", value: "anti-cliche", tone: "gold" },
        { key: "dropped", value: String(rejectedCount), tone: rejectedCount > 0 ? "signal" : "neutral" },
        { key: "guard", value: "STRICT", tone: "neutral" },
      ],
      summary:
        rejectedCount > 0
          ? `تم استبعاد ${rejectedCount} بدائل مكررة أو وعظية`
          : "مرشح حظر الكليشيهات والمحاضرات نشط",
      payloadLines: [
        `مرفوضات المحكمة الأخيرة: ${rejectedCount}`,
        "حظر التنمية البشرية المباشرة والمؤلفين المستهلكين",
        "التحقق من الهوية الصارمة لأثر قبل العرض",
      ],
      durationLabel: "0.1s",
    },
    {
      id: "src_episodes_memory",
      code: "SRC-04",
      labelAr: "ذاكرة آخر 15 حلقة",
      subLabelMono: "MEMORY_15",
      status: memoryCount > 0 ? "passed" : "idle",
      telemetryRows: [
        { key: "window", value: `${memoryCount}/15ep`, tone: "gold" },
        { key: "latest", value: newestFileLabel, tone: "neutral" },
        {
          key: "archive",
          value: `${telemetry?.archive?.completed_count ?? completedEpisodes.length} done`,
          tone: "neutral",
        },
      ],
      summary: `${memoryCount} / 15 حلقة في الذاكرة التراكمية`,
      payloadLines: [
        `الحلقات المفهرسة: ${memoryCount} من أصل 15`,
        `أحدث ملف: ${newestFileLabel}`,
        `إجمالي الأرشيف المكتمل: ${telemetry?.archive?.completed_count ?? completedEpisodes.length}`,
      ],
      durationLabel: "0.3s",
    },
    {
      id: "src_constitution",
      code: "SRC-05",
      labelAr: "دستور الأعمدة الـ 4",
      subLabelMono: "4_PILLARS",
      status: isBrainThinking
        ? "running"
        : pendingPitch || recentEpisodes.length > 0
          ? "passed"
          : "idle",
      telemetryRows: [
        { key: "pillars", value: "4", tone: "gold" },
        { key: "tag", value: activePillar, tone: "neutral" },
        { key: "next", value: nextEpPreview, tone: "gold" },
      ],
      summary: PILLAR_LABELS_AR[activePillar] || "عادات الدماغ والانحيازات",
      payloadLines: [
        `العمود النشط: ${PILLAR_LABELS_AR[activePillar] || activePillar}`,
        "المعادلة: واقعة موثّقة ⬅ تفسير نفسي ⬅ أداة وعي",
        `الحلقة القادمة: ${nextEpPreview}`,
      ],
      durationLabel: "LOCKED",
    },
  ];

  const sourceNodes: NeuralNodeDescriptor[] = sourceDefs.map((def, idx) => {
    const geom = sourceCoords[idx];
    const width = 270;
    const x = 1146;
    const { portsIn, portsOut } = buildPorts(x, geom.y, width, geom.h);
    return {
      ...def,
      zone: "source",
      x,
      y: geom.y,
      width,
      height: geom.h,
      portInX: portsIn[1].x,
      portInY: portsIn[1].y,
      portOutX: portsOut[1].x,
      portOutY: portsOut[1].y,
      portsIn,
      portsOut,
      retryCount: 0,
      progressDots: statusToProgressDots(def.status),
      linkedEpisodeId: newestEpisode?.id || null,
    };
  });

  // 2. Derive 8 Real Execution Nodes in 3 Structured Progression Tiers (Left of Bus)
  const scriptReport = report?.script_critic_report;
  const codeReport = report?.code_guard_report;
  const visualReport = report?.visual_critic_report;

  const factHunterStatus: NeuralNodeStatus =
    isBrainThinking && !pendingPitch
      ? "running"
      : pendingPitch || recentEpisodes.length > 0
        ? "passed"
        : "idle";

  const pitchCourtStatus: NeuralNodeStatus =
    isBrainThinking && !pendingPitch
      ? "running"
      : pendingPitch || recentEpisodes.length > 0
        ? "passed"
        : "idle";

  const directorHasScenes = recentEpisodes.some(
    (ep) => (ep.script_json?.scenes?.length ?? 0) > 0,
  );
  const directorStatus: NeuralNodeStatus =
    renderingEpisode && !report
      ? "running"
      : directorHasScenes || Boolean(report)
        ? "passed"
        : hasActiveQueue
          ? "running"
          : "idle";

  const assetGuardStatus: NeuralNodeStatus =
    hasAssetRepair && report && !report.overall_passed
      ? "retrying"
      : renderingEpisode && hasActiveQueue && !report
        ? "running"
        : Boolean(report) || completedEpisodes.length > 0
          ? "passed"
          : "idle";

  const scriptCriticRetries = scriptReport?.retries_used ?? 0;
  const scriptCriticStatus: NeuralNodeStatus =
    !pipelineFlags.ENABLE_SCRIPT_CRITIC || scriptReport?.skipped
      ? "idle"
      : scriptReport?.passed === false
        ? "retrying"
        : scriptReport?.passed === true
          ? "passed"
          : renderingEpisode
            ? "running"
            : "idle";

  const codeGuardRepairs = codeReport?.applied_repairs_count ?? 0;
  const codeGuardStatus: NeuralNodeStatus =
    !pipelineFlags.ENABLE_CODE_GUARD || codeReport?.skipped
      ? "idle"
      : codeReport?.passed === false
        ? "retrying"
        : codeReport?.passed === true
          ? "passed"
          : renderingEpisode
            ? "running"
            : "idle";

  const visualCriticRetries = visualReport?.retries_used ?? 0;
  const visualCriticStatus: NeuralNodeStatus =
    !pipelineFlags.ENABLE_VISUAL_CRITIC || visualReport?.skipped
      ? "idle"
      : visualReport?.passed === false
        ? "retrying"
        : visualReport?.passed === true
          ? "passed"
          : renderingEpisode
            ? "running"
            : "idle";

  const renderEngineStatus: NeuralNodeStatus =
    hasActiveQueue || renderingEpisode?.status === "rendering"
      ? "running"
      : newestEpisode?.status === "failed"
        ? "retrying"
        : newestEpisode?.status === "completed"
          ? "passed"
          : "idle";

  const execTierCoords: Array<{ tier: 1 | 2 | 3; x: number; y: number; w: number; h: number }> = [
    // Tier 1: Discovery & Routing (closest to Shared Context Bus)
    { tier: 1, x: 600, y: 90, w: 232, h: 122 },
    { tier: 1, x: 600, y: 314, w: 232, h: 122 },
    { tier: 1, x: 600, y: 538, w: 232, h: 122 },
    // Tier 2: Asset Guard & Language/Code Critics
    { tier: 2, x: 304, y: 90, w: 232, h: 122 },
    { tier: 2, x: 304, y: 314, w: 232, h: 122 },
    { tier: 2, x: 304, y: 538, w: 232, h: 122 },
    // Tier 3: Visual Critic 3x3 & Remotion Render Engine
    { tier: 3, x: 22, y: 186, w: 224, h: 126 },
    { tier: 3, x: 22, y: 456, w: 224, h: 126 },
  ];

  const scenesCount = newestEpisode?.script_json?.scenes?.length ?? 0;

  const execDefs: Array<{
    id: string;
    code: string;
    labelAr: string;
    subLabelMono: string;
    status: NeuralNodeStatus;
    telemetryRows: [NeuralTelemetryRow, NeuralTelemetryRow, NeuralTelemetryRow];
    summary: string;
    payloadLines: string[];
    durationLabel: string;
    retryCount: number;
  }> = [
    {
      id: "exec_fact_hunter",
      code: "EXEC-01",
      labelAr: "صائد الوقائع",
      subLabelMono: "FACT_HUNTER",
      status: factHunterStatus,
      telemetryRows: [
        { key: "status", value: factHunterStatus, tone: factHunterStatus === "passed" ? "gold" : "neutral" },
        {
          key: "score",
          value: pendingPitch ? `${pendingPitch.court_score.toFixed(1)}/10` : "—",
          tone: "gold",
        },
        { key: "time", value: factHunterStatus === "running" ? "LIVE" : "2.4s", tone: "neutral" },
      ],
      summary: pendingPitch
        ? `وثّق واقعة: ${pendingPitch.story_source}`
        : "جاهز لصيد الوقائع من المصادر العلمية",
      payloadLines: [
        `المصدر النشط: ${pendingPitch?.story_source || "Wikipedia / arXiv / PsycArXiv"}`,
        `الدرجة الميدانية: ${pendingPitch ? `${pendingPitch.court_score}/10` : "—"}`,
        `الحالة: ${factHunterStatus}`,
      ],
      durationLabel: factHunterStatus === "running" ? "LIVE" : "2.4s",
      retryCount: 0,
    },
    {
      id: "exec_pitch_court",
      code: "EXEC-02",
      labelAr: "محكمة الأفكار",
      subLabelMono: "PITCH_COURT",
      status: pitchCourtStatus,
      telemetryRows: [
        { key: "funnel", value: "5->1", tone: "gold" },
        { key: "dropped", value: String(rejectedCount), tone: "neutral" },
        {
          key: "status",
          value: pitchCourtStatus,
          tone: pitchCourtStatus === "passed" ? "gold" : "neutral",
        },
      ],
      summary: pendingPitch
        ? `فازت 5→1 بنتيجة ${pendingPitch.court_score.toFixed(1)}`
        : "محكمة التصفية التنافسية 5 إلى 1",
      payloadLines: [
        `الفكرة الفائزة: ${pendingPitch?.title || newestEpisode?.title || "—"}`,
        `بدائل مرفوضة: ${rejectedCount}`,
        `التعليل: ${pendingPitch?.court_reasoning || "انتقاء أعلى صدمة معرفية"}`,
      ],
      durationLabel: pitchCourtStatus === "running" ? "LIVE" : "1.9s",
      retryCount: 0,
    },
    {
      id: "exec_director_router",
      code: "EXEC-03",
      labelAr: "الموجّه الإخراجي",
      subLabelMono: "TECH_ROUTER",
      status: directorStatus,
      telemetryRows: [
        { key: "cutoff", value: "0.80", tone: "gold" },
        { key: "scenes", value: String(scenesCount), tone: "neutral" },
        { key: "fallback", value: "clean_type", tone: "neutral" },
      ],
      summary: scenesCount
        ? `${scenesCount} مشاهد موزعة دلالياً`
        : "توزيع التقنيات الـ 17 وعَتبة الثقة 0.80",
      payloadLines: [
        `المشاهد: ${scenesCount}`,
        `عتبة السقوط الآمن: confidence < 0.80 → clean_typography`,
        `الهدف: ${BLUEPRINT_LABELS_AR[activeBlueprint] || activeBlueprint}`,
      ],
      durationLabel: directorStatus === "running" ? "LIVE" : "1.1s",
      retryCount: 0,
    },
    {
      id: "exec_asset_guard",
      code: "EXEC-04",
      labelAr: "حارس الصور",
      subLabelMono: "ASSET_GUARD",
      status: assetGuardStatus,
      telemetryRows: [
        { key: "lum", value: ">=45", tone: "gold" },
        { key: "contrast", value: ">=22", tone: "neutral" },
        {
          key: "repairs",
          value: hasAssetRepair ? "1" : "0",
          tone: hasAssetRepair ? "signal" : "neutral",
        },
      ],
      summary:
        assetGuardStatus === "retrying"
          ? "رصد صورة مرفوضة وتحويل آمن إلى clean_typography"
          : "فحص السطوع والتباين وبؤرة الوجوه OpenCV",
      payloadLines: [
        "عتبة الإطار صفر: luminance ≥ 45 · contrast ≥ 22",
        "حظر كامل للقصاصات والرموز البدائية",
        `تعديلات بصرية مسجّلة: ${hasAssetRepair ? "مفعّلة" : "صفر"}`,
      ],
      durationLabel: "0.7s",
      retryCount: hasAssetRepair ? 1 : 0,
    },
    {
      id: "exec_script_critic",
      code: "EXEC-05",
      labelAr: "الناقد اللغوي",
      subLabelMono: "SCRIPT_CRITIC",
      status: scriptCriticStatus,
      telemetryRows: [
        { key: "words", value: String(scriptReport?.word_count ?? "—"), tone: "gold" },
        {
          key: "retries",
          value: String(scriptCriticRetries),
          tone: scriptCriticRetries > 0 ? "signal" : "neutral",
        },
        {
          key: "status",
          value: scriptCriticStatus,
          tone: scriptCriticStatus === "retrying" ? "signal" : "neutral",
        },
      ],
      summary: !pipelineFlags.ENABLE_SCRIPT_CRITIC
        ? "معطّل من غرفة المحرك"
        : scriptReport
          ? `الدرجة: ${scriptReport.score ?? "—"} · ${scriptReport.word_count ?? "—"} كلمة`
          : "فحص الإملاء ومنع التلقين ومطابقة البطاقات",
      payloadLines: [
        `الملاحظات: ${scriptReport?.issues?.length ? scriptReport.issues.join(" • ") : "صفر أخطاء لغوية"}`,
        `المحاولات المستهلكة: ${scriptCriticRetries}`,
        `التفعيل: ${pipelineFlags.ENABLE_SCRIPT_CRITIC ? "ENABLED" : "DISABLED"}`,
      ],
      durationLabel: scriptCriticStatus === "running" ? "LIVE" : "1.6s",
      retryCount: scriptCriticRetries,
    },
    {
      id: "exec_code_guard",
      code: "EXEC-06",
      labelAr: "الحارس الهندسي",
      subLabelMono: "CODE_GUARD",
      status: codeGuardStatus,
      telemetryRows: [
        { key: "cost", value: "$0.00", tone: "gold" },
        { key: "fixes", value: String(codeGuardRepairs), tone: codeGuardRepairs > 0 ? "gold" : "neutral" },
        { key: "status", value: codeGuardStatus, tone: codeGuardStatus === "retrying" ? "signal" : "neutral" },
      ],
      summary: !pipelineFlags.ENABLE_CODE_GUARD
        ? "معطّل من غرفة المحرك"
        : codeReport
          ? `تعديلات برمجية $0: ${codeGuardRepairs}`
          : "حارس حتمي $0: قفل المدة وتقطيع الجمل",
      payloadLines: [
        `مخالفات مرصودة: ${codeReport?.violations_found?.length ?? 0}`,
        `إصلاحات مطبّقة: ${codeGuardRepairs}`,
        `التكلفة: $0.00 (Deterministic)`,
      ],
      durationLabel: "0.08s",
      retryCount: codeGuardRepairs > 0 && codeGuardStatus === "retrying" ? 1 : 0,
    },
    {
      id: "exec_visual_critic",
      code: "EXEC-07",
      labelAr: "الناقد البصري 3x3",
      subLabelMono: "VISUAL_CRITIC",
      status: visualCriticStatus,
      telemetryRows: [
        { key: "grid", value: "3x3", tone: "gold" },
        {
          key: "retries",
          value: String(visualCriticRetries),
          tone: visualCriticRetries > 0 ? "signal" : "neutral",
        },
        {
          key: "status",
          value: visualCriticStatus,
          tone: visualCriticStatus === "retrying" ? "signal" : "neutral",
        },
      ],
      summary: !pipelineFlags.ENABLE_VISUAL_CRITIC
        ? "معطّل من غرفة المحرك"
        : visualReport
          ? `${visualReport.defects?.length ?? 0} عيوب · ${report?.vision_fallback_used ? "Fallback" : "Vision OK"}`
          : "فحص 9 إطارات عبر Contact Sheet 3×3",
      payloadLines: [
        `العيوب: ${visualReport?.defects?.length ? visualReport.defects.join(" • ") : "تباين وإطار سليم"}`,
        `وضع الرؤية: ${report?.vision_fallback_used ? "Graceful Fallback" : "Gemini Vision 3x3"}`,
        `المحاولات: ${visualCriticRetries}`,
      ],
      durationLabel: visualCriticStatus === "running" ? "LIVE" : "4.2s",
      retryCount: visualCriticRetries,
    },
    {
      id: "exec_render_engine",
      code: "EXEC-08",
      labelAr: "محرك الرندر",
      subLabelMono: "RENDER_ENGINE",
      status: renderEngineStatus,
      telemetryRows: [
        { key: "frames", value: "+15f", tone: "gold" },
        {
          key: "runs",
          value: String(activeRuns.length),
          tone: activeRuns.length > 0 ? "gold" : "neutral",
        },
        {
          key: "status",
          value: renderEngineStatus,
          tone: renderEngineStatus === "retrying" ? "signal" : "neutral",
        },
      ],
      summary:
        activeRuns.length > 0
          ? `${activeRuns.length} تشغيل سحابي نشط في GitHub Actions`
          : newestEpisode?.status === "completed"
            ? `أصدر ملف #${String(newestEpisode.file_number || 0).padStart(3, "0")} بنجاح`
            : "جاهز لتجميع الصوت والمونتاج عبر Remotion",
      payloadLines: [
        `حالة الطابور: ${telemetry?.production_queue?.state || "IDLE"}`,
        `ملفات مكتملة: ${telemetry?.archive?.completed_count ?? completedEpisodes.length}`,
        `آخر ملف: ${newestFileLabel}`,
      ],
      durationLabel:
        renderEngineStatus === "running"
          ? "LIVE"
          : newestEpisode?.actual_duration_sec
            ? `${Math.round(newestEpisode.actual_duration_sec)}s`
            : "IDLE",
      retryCount: newestEpisode?.status === "failed" ? 1 : 0,
    },
  ];

  const executionNodes: NeuralNodeDescriptor[] = execDefs.map((def, idx) => {
    const geom = execTierCoords[idx];
    const { portsIn, portsOut } = buildPorts(geom.x, geom.y, geom.w, geom.h);
    return {
      ...def,
      zone: "execution",
      tier: geom.tier,
      x: geom.x,
      y: geom.y,
      width: geom.w,
      height: geom.h,
      portInX: portsIn[1].x,
      portInY: portsIn[1].y,
      portOutX: portsOut[1].x,
      portOutY: portsOut[1].y,
      portsIn,
      portsOut,
      progressDots: statusToProgressDots(def.status),
      linkedEpisodeId: renderingEpisode?.id || newestEpisode?.id || null,
    };
  });

  // 3. Shared Context Bus Ports (exactly 13 primary ports: 5 right + 8 left)
  const rightPortYs = [110, 250, 390, 530, 670];
  const leftPortYs = [100, 178, 256, 334, 412, 490, 568, 646];

  const busPorts: NeuralBusPort[] = [
    ...sourceNodes.map((src, idx) => ({
      id: `bus-in-${idx}`,
      side: "right" as const,
      x: BUS_GEOMETRY.x + BUS_GEOMETRY.width,
      y: rightPortYs[idx],
      tone:
        src.status === "running" || src.status === "passed"
          ? ("gold" as const)
          : ("idle" as const),
    })),
    ...executionNodes.map((exec, idx) => ({
      id: `bus-out-${idx}`,
      side: "left" as const,
      x: BUS_GEOMETRY.x,
      y: leftPortYs[idx],
      tone:
        exec.status === "retrying"
          ? ("signal" as const)
          : exec.status === "running" || exec.status === "passed"
            ? ("gold" as const)
            : ("idle" as const),
    })),
  ];

  // 4. Dense Interwoven Cubic Bezier Mesh (100 wires: strictly within 80..110)
  const edges: NeuralBezierEdge[] = [];
  const anyRetrying = executionNodes.some((n) => n.status === "retrying");
  const anyRunning = executionNodes.some((n) => n.status === "running");

  const resolvePulse = (
    isRetrying: boolean,
    isActive: boolean,
    ambientEligible: boolean,
  ): NeuralPulseState => {
    if (isRetrying) return "retrying";
    if (isActive) return "active";
    if (ambientEligible) return "ambient";
    return "none";
  };

  // 4a. 5 Source Nodes (3 ports each = 15 primary wires) -> Bus right edge
  sourceNodes.forEach((src, sIdx) => {
    const busX = BUS_GEOMETRY.x + BUS_GEOMETRY.width;
    const baseBusY = rightPortYs[sIdx];
    const isActive =
      src.status === "running" || (hasActiveQueue && src.status === "passed");
    src.portsOut.forEach((port, pIdx) => {
      const targetY = baseBusY + (pIdx - 1) * 14;
      edges.push({
        id: `edge-src-${src.id}-p${pIdx}-bus`,
        fromId: src.id,
        toId: "shared_context_bus",
        linkedNodeIds: [src.id],
        layer: pIdx === 1 ? "primary" : "mesh",
        kind: "input_to_bus",
        d: buildCubicBezierPath(port.x, port.y, busX, targetY, "input_to_bus", (pIdx - 1) * 6),
        pulse: resolvePulse(false, isActive && pIdx === 1, pIdx === 1),
      });
    });
  });

  // 4b. Cross-context Source -> Bus resonance threads (8 wires)
  const crossSourcePairs: Array<[number, number, number]> = [
    [0, 1, 0],
    [0, 4, 2],
    [1, 0, 1],
    [1, 2, 2],
    [2, 0, 0],
    [3, 1, 0],
    [3, 4, 2],
    [4, 2, 1],
  ];
  crossSourcePairs.forEach(([srcIdx, busIdx, portIdx], idx) => {
    const src = sourceNodes[srcIdx];
    const port = src.portsOut[portIdx as 0 | 1 | 2];
    const busX = BUS_GEOMETRY.x + BUS_GEOMETRY.width;
    const busY = rightPortYs[busIdx] + (idx % 2 === 0 ? -8 : 8);
    const active =
      (isBrainThinking || hasActiveQueue) && src.status !== "idle" && idx % 2 === 0;
    edges.push({
      id: `edge-src-cross-${idx}`,
      fromId: src.id,
      toId: "shared_context_bus",
      linkedNodeIds: [src.id, sourceNodes[busIdx].id],
      layer: "mesh",
      kind: "input_to_bus",
      d: buildCubicBezierPath(port.x, port.y, busX, busY, "input_to_bus", 10),
      pulse: resolvePulse(false, active, idx === 0 || idx === 5),
    });
  });

  // 4c. Internal Cross-Bus Routing Threads across Shared Context Bus (12 wires)
  const internalBusPairs: Array<[number, number]> = [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 3],
    [2, 1],
    [2, 4],
    [3, 2],
    [3, 5],
    [4, 4],
    [4, 6],
    [4, 7],
  ];
  internalBusPairs.forEach(([rIdx, lIdx], idx) => {
    const srcNode = sourceNodes[rIdx];
    const execNode = executionNodes[lIdx];
    const x1 = BUS_GEOMETRY.x + BUS_GEOMETRY.width - 8;
    const y1 = rightPortYs[rIdx];
    const x2 = BUS_GEOMETRY.x + 8;
    const y2 = leftPortYs[lIdx];
    const retrying = execNode.status === "retrying" && anyRetrying;
    const active =
      (srcNode.status === "running" || execNode.status === "running") && anyRunning;
    edges.push({
      id: `edge-bus-internal-${idx}`,
      fromId: "shared_context_bus",
      toId: "shared_context_bus",
      linkedNodeIds: [srcNode.id, execNode.id],
      layer: "mesh",
      kind: "bus_internal",
      d: buildCubicBezierPath(x1, y1, x2, y2, "bus_internal", (idx % 3 - 1) * 10),
      pulse: resolvePulse(retrying, active, idx % 3 === 0),
    });
  });

  // 4d. Bus -> 8 Execution Nodes Multi-Port Fan-Out Bundles (8 × 3 = 24 wires)
  executionNodes.forEach((exec, eIdx) => {
    const busX = BUS_GEOMETRY.x;
    const baseBusY = leftPortYs[eIdx];
    exec.portsIn.forEach((port, pIdx) => {
      const busY = baseBusY + (pIdx - 1) * 10;
      const bypassCurve =
        exec.tier === 3
          ? (eIdx === 6 ? -48 : 48) + (pIdx - 1) * 8
          : exec.tier === 2
            ? (eIdx === 3 ? -32 : eIdx === 5 ? 32 : 12) + (pIdx - 1) * 6
            : (pIdx - 1) * 6;
      const isRetrying = exec.status === "retrying" && pIdx === 1;
      const isActive =
        (exec.status === "running" || (hasActiveQueue && exec.status === "passed")) &&
        pIdx === 1;
      edges.push({
        id: `edge-bus-${exec.id}-p${pIdx}`,
        fromId: "shared_context_bus",
        toId: exec.id,
        linkedNodeIds: [exec.id],
        layer: pIdx === 1 ? "primary" : "mesh",
        kind: "bus_to_exec",
        d: buildCubicBezierPath(busX, busY, port.x, port.y, "bus_to_exec", bypassCurve),
        pulse: resolvePulse(isRetrying, isActive, pIdx === 1),
      });
    });
  });

  // 4e. Stage-to-Stage Inter-Node Handoffs (35 wires across Tiers 1 -> 2 -> 3 & intra-tier spine)
  const handoffPairs: Array<{
    fromIdx: number;
    toIdx: number;
    fromPorts: Array<0 | 1 | 2>;
    toPorts: Array<0 | 1 | 2>;
    curve?: number;
  }> = [
    // Intra-tier Tier 1 spine
    { fromIdx: 0, toIdx: 1, fromPorts: [0, 2], toPorts: [0, 2], curve: 0 },
    { fromIdx: 1, toIdx: 2, fromPorts: [0, 2], toPorts: [0, 2], curve: 0 },
    // Tier 1 -> Tier 2 bundles
    { fromIdx: 0, toIdx: 3, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 0 },
    { fromIdx: 0, toIdx: 4, fromPorts: [1, 2], toPorts: [0, 1], curve: 8 },
    { fromIdx: 1, toIdx: 4, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 0 },
    { fromIdx: 1, toIdx: 5, fromPorts: [1, 2], toPorts: [0, 1], curve: 8 },
    { fromIdx: 2, toIdx: 3, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: -12 },
    { fromIdx: 2, toIdx: 5, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 0 },
    // Intra-tier Tier 2 spine
    { fromIdx: 3, toIdx: 4, fromPorts: [0, 2], toPorts: [0, 2], curve: 0 },
    { fromIdx: 4, toIdx: 5, fromPorts: [0, 2], toPorts: [0, 2], curve: 0 },
    // Tier 2 -> Tier 3 bundles
    { fromIdx: 3, toIdx: 6, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 0 },
    { fromIdx: 4, toIdx: 6, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 6 },
    { fromIdx: 5, toIdx: 7, fromPorts: [0, 1, 2], toPorts: [0, 1, 2], curve: 0 },
    // Intra-tier Tier 3 final handoff
    { fromIdx: 6, toIdx: 7, fromPorts: [0, 2], toPorts: [0, 2], curve: 0 },
  ];

  handoffPairs.forEach((spec, specIdx) => {
    const fromNode = executionNodes[spec.fromIdx];
    const toNode = executionNodes[spec.toIdx];
    const isIntraTier = fromNode.tier === toNode.tier;
    spec.fromPorts.forEach((fp, k) => {
      const tp = spec.toPorts[k] ?? fp;
      const startPort = fromNode.portsOut[fp];
      const endPort = isIntraTier ? toNode.portsOut[tp] : toNode.portsIn[tp];
      const isRetrying = toNode.status === "retrying" && k === 0;
      const isActive =
        (fromNode.status === "running" || toNode.status === "running") && k === 0;
      edges.push({
        id: `edge-handoff-${fromNode.id}-${toNode.id}-${specIdx}-${k}`,
        fromId: fromNode.id,
        toId: toNode.id,
        linkedNodeIds: [fromNode.id, toNode.id],
        layer: k === 1 || (spec.fromPorts.length === 2 && k === 0) ? "primary" : "mesh",
        kind: "stage_handoff",
        d: buildCubicBezierPath(
          startPort.x,
          startPort.y,
          endPort.x,
          endPort.y,
          "stage_handoff",
          isIntraTier ? k : (spec.curve ?? 0) + (k - 1) * 5,
        ),
        pulse: resolvePulse(isRetrying, isActive, k === 0 && specIdx % 2 === 0),
      });
    });
  });

  // 4f. Self-Repair Feedback Arcs from Critics back to Director / Asset Guard (6 wires)
  const repairLoops: Array<[number, number, string, number]> = [
    [4, 2, "edge-repair-script-director-a", 0],
    [4, 2, "edge-repair-script-director-b", 1],
    [5, 3, "edge-repair-code-asset-a", 0],
    [5, 3, "edge-repair-code-asset-b", 1],
    [6, 2, "edge-repair-visual-director-a", 2],
    [6, 2, "edge-repair-visual-director-b", 3],
  ];
  repairLoops.forEach(([fromIdx, toIdx, edgeId, loopIdx]) => {
    const fromNode = executionNodes[fromIdx];
    const toNode = executionNodes[toIdx];
    const fromPort = fromNode.portsIn[loopIdx % 2 === 0 ? 1 : 2];
    const toPort = toNode.portsOut[loopIdx % 2 === 0 ? 1 : 2];
    const activeRepair =
      fromNode.status === "retrying" ||
      (totalRetries > 0 && report && !report.overall_passed && loopIdx >= 4);
    edges.push({
      id: edgeId,
      fromId: fromNode.id,
      toId: toNode.id,
      linkedNodeIds: [fromNode.id, toNode.id],
      layer: "primary",
      kind: "repair_loop",
      d: buildCubicBezierPath(
        fromPort.x,
        fromPort.y,
        toPort.x,
        toPort.y,
        "repair_loop",
        loopIdx,
      ),
      pulse: activeRepair ? "retrying" : "none",
    });
  });

  // 5. Chronological RUN LOG
  const runLog: NeuralRunLogEntry[] = [];
  for (const run of activeRuns.slice(0, 3)) {
    runLog.push({
      id: `run-${run.id}`,
      timestamp: formatClockTime(run.created_at),
      level: "warning",
      message: `WORKFLOW #${run.id} (${run.name}) · ${run.status.toUpperCase()}`,
      nodeId: "exec_render_engine",
    });
  }
  if (pendingPitch) {
    runLog.push({
      id: `pitch-${pendingPitch.id}`,
      timestamp: formatClockTime(pendingPitch.created_at),
      level: "info",
      message: `محكمة الأفكار 5→1: «${pendingPitch.title.slice(0, 42)}» (${pendingPitch.court_score.toFixed(1)}/10)`,
      nodeId: "exec_pitch_court",
    });
  }
  if (report) {
    runLog.push({
      id: `critic-${report.id}`,
      timestamp: formatClockTime(report.created_at),
      level: report.overall_passed ? "success" : "error",
      message: `CRITIC COUNCIL #${report.episode_number ?? "—"}: ${
        report.overall_passed ? "PASSED" : "RETRYING/FAILED"
      } (retries=${report.retries_used}, repairs=${allRepairs.length})`,
      nodeId: report.overall_passed ? "exec_visual_critic" : "exec_script_critic",
    });
    if (report.vision_fallback_used) {
      runLog.push({
        id: `vision-fb-${report.id}`,
        timestamp: formatClockTime(report.created_at),
        level: "warning",
        message: "VISUAL CRITIC: تم تفعيل Graceful Fallback دون إيقاف التصدير",
        nodeId: "exec_visual_critic",
      });
    }
  }
  for (const ep of recentEpisodes.slice(0, 3)) {
    const fn = ep.file_number ? `#${String(ep.file_number).padStart(3, "0")}` : ep.slug;
    runLog.push({
      id: `ep-${ep.id}`,
      timestamp: formatClockTime(ep.created_at),
      level: ep.status === "completed" ? "success" : ep.status === "failed" ? "error" : "info",
      message: `ملف ${fn} · ${ep.status.toUpperCase()} · ${ep.platform === "youtube" ? "16:9" : "9:16"}`,
      nodeId: ep.status === "rendering" ? "exec_render_engine" : "src_episodes_memory",
    });
  }
  if (runLog.length === 0) {
    runLog.push({
      id: "standby-0",
      timestamp: "--:--:--",
      level: "info",
      message: "SYSTEM READY · بانتظار إطلاق جولة صيد أو اعتماد فكرة",
      nodeId: "src_topic_seed",
    });
  }

  // 6. Top Telemetry Metrics
  const primaryRun = activeRuns[0] || null;
  let durationSec: number | null = null;
  if (primaryRun?.created_at) {
    const startMs = Date.parse(primaryRun.created_at);
    if (Number.isFinite(startMs)) {
      durationSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
    }
  } else if (
    typeof newestEpisode?.actual_duration_sec === "number" &&
    newestEpisode.actual_duration_sec > 0
  ) {
    durationSec = Math.round(newestEpisode.actual_duration_sec);
  }

  const runId = primaryRun
    ? `RUN-${primaryRun.id}`
    : newestEpisode?.file_number
      ? `ATHAR-${String(newestEpisode.file_number).padStart(3, "0")}`
      : pendingPitch
        ? `PITCH-${pendingPitch.id.slice(0, 6).toUpperCase()}`
        : "STANDBY";

  const pipelineState: NeuralPipelineMetrics["pipelineState"] = anyRetrying
    ? "RETRYING"
    : anyRunning
      ? "RUNNING"
      : isBrainThinking
        ? "HUNTING"
        : report?.overall_passed || completedEpisodes.length > 0
          ? "PASSED"
          : "IDLE";

  const allNodes = [...sourceNodes, ...executionNodes];
  const activeNodesCount = allNodes.filter((n) => n.status !== "idle").length;

  return {
    width: NEURAL_SVG_WIDTH,
    height: NEURAL_SVG_HEIGHT,
    busBox: BUS_GEOMETRY,
    busPorts,
    sourceNodes,
    executionNodes,
    allNodes,
    edges,
    runLog: runLog.slice(0, 8),
    metrics: {
      runId,
      pipelineState,
      totalNodes: allNodes.length,
      sourceNodeCount: sourceNodes.length,
      executionNodeCount: executionNodes.length,
      activeNodesCount,
      totalEdges: edges.length,
      retriesUsed: totalRetries,
      repairsCount: allRepairs.length,
      overallPassed: report ? report.overall_passed : null,
      visionFallbackUsed: Boolean(report?.vision_fallback_used),
      firstPassRatePct: telemetry?.critic_council?.first_pass_rate_pct ?? null,
      activeRunsCount: activeRuns.length,
      durationSec,
      durationLabel: formatElapsedMmSs(durationSec),
    },
  };
}
