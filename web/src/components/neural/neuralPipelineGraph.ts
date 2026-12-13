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
export type NeuralPulseState = "active" | "retrying" | "none";

export interface NeuralNodeDescriptor {
  id: string;
  code: string;
  zone: NeuralNodeZone;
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
  kind: "input_to_bus" | "bus_to_exec" | "stage_handoff" | "repair_loop";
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

export const NEURAL_SVG_WIDTH = 1140;
export const NEURAL_SVG_HEIGHT = 650;

export const BUS_GEOMETRY = {
  x: 500,
  y: 38,
  width: 140,
  height: 574,
  centerX: 570,
};

export function buildCubicBezierPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: NeuralBezierEdge["kind"],
  loopIndex = 0,
): string {
  if (kind === "stage_handoff") {
    const bulgeX = Math.max(12, Math.round(x1 - 30));
    return `M ${x1} ${y1} C ${bulgeX} ${y1}, ${bulgeX} ${y2}, ${x2} ${y2}`;
  }
  if (kind === "repair_loop") {
    const bulgeX = Math.round(x1 + 58 + loopIndex * 18);
    return `M ${x1} ${y1} C ${bulgeX} ${y1}, ${bulgeX} ${y2}, ${x2} ${y2}`;
  }
  const dx = x2 - x1;
  const c1x = Math.round(x1 + dx * 0.52);
  const c2x = Math.round(x2 - dx * 0.52);
  return `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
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

  // 1. Derive 5 Real Source Nodes (Right side in RTL flow)
  const sourceCoords = [
    { y: 58, h: 84 },
    { y: 170, h: 84 },
    { y: 282, h: 84 },
    { y: 394, h: 84 },
    { y: 506, h: 84 },
  ];

  const rejectedCount = pendingPitch?.rejected_alternatives?.length ?? 0;
  const memoryCount = Math.min(15, recentEpisodes.length);
  const newestFileLabel = newestEpisode?.file_number
    ? `#${String(newestEpisode.file_number).padStart(3, "0")}`
    : newestEpisode?.slug?.slice(-6) || "—";

  const sourceDefs: Array<{
    id: string;
    code: string;
    labelAr: string;
    subLabelMono: string;
    status: NeuralNodeStatus;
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
      summary: PILLAR_LABELS_AR[activePillar] || "عادات الدماغ والانحيازات",
      payloadLines: [
        `العمود النشط: ${PILLAR_LABELS_AR[activePillar] || activePillar}`,
        "المعادلة: واقعة موثّقة ⬅ تفسير نفسي ⬅ أداة وعي",
        `الحلقة القادمة: #${String(telemetry?.archive?.next_episode_number_preview ?? 1).padStart(3, "0")}`,
      ],
      durationLabel: "LOCKED",
    },
  ];

  const sourceNodes: NeuralNodeDescriptor[] = sourceDefs.map((def, idx) => {
    const geom = sourceCoords[idx];
    const width = 266;
    const x = 840;
    const centerY = geom.y + Math.round(geom.h / 2);
    return {
      ...def,
      zone: "source",
      x,
      y: geom.y,
      width,
      height: geom.h,
      portInX: x + width,
      portInY: centerY,
      portOutX: x,
      portOutY: centerY,
      retryCount: 0,
      progressDots: statusToProgressDots(def.status),
      linkedEpisodeId: newestEpisode?.id || null,
    };
  });

  // 2. Derive 8 Real Execution Nodes (Left side in RTL flow)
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

  const execDefs: Array<{
    id: string;
    code: string;
    labelAr: string;
    subLabelMono: string;
    status: NeuralNodeStatus;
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
      summary: newestEpisode?.script_json?.scenes?.length
        ? `${newestEpisode.script_json.scenes.length} مشاهد موزعة دلالياً`
        : "توزيع التقنيات الـ 17 وعَتبة الثقة 0.80",
      payloadLines: [
        `المشاهد: ${newestEpisode?.script_json?.scenes?.length ?? 0}`,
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
    const height = 58;
    const width = 278;
    const x = 44;
    const y = 42 + idx * 72;
    const centerY = y + Math.round(height / 2);
    return {
      ...def,
      zone: "execution",
      x,
      y,
      width,
      height,
      portInX: x + width,
      portInY: centerY,
      portOutX: x,
      portOutY: centerY,
      progressDots: statusToProgressDots(def.status),
      linkedEpisodeId: renderingEpisode?.id || newestEpisode?.id || null,
    };
  });

  // 3. Shared Context Bus Ports
  const rightPortYs = [126, 224, 324, 424, 522];
  const leftPortYs = [88, 154, 220, 286, 352, 418, 484, 550];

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

  // 4. Interwoven Cubic Bezier Edges
  const edges: NeuralBezierEdge[] = [];
  const anyRetrying = executionNodes.some((n) => n.status === "retrying");
  const anyRunning = executionNodes.some((n) => n.status === "running");

  // 4a. 5 Source -> Bus primary curves
  sourceNodes.forEach((src, idx) => {
    const portY = rightPortYs[idx];
    const pulse: NeuralPulseState =
      src.status === "running" || (hasActiveQueue && src.status === "passed")
        ? "active"
        : src.status === "passed" && idx === 0
          ? "active"
          : "none";
    edges.push({
      id: `edge-src-${src.id}-bus`,
      fromId: src.id,
      toId: "shared_context_bus",
      kind: "input_to_bus",
      d: buildCubicBezierPath(src.portOutX, src.portOutY, BUS_GEOMETRY.x + BUS_GEOMETRY.width, portY, "input_to_bus"),
      pulse,
    });
  });

  // 4b. Interwoven cross-context memory & constitution feeds into Bus
  edges.push({
    id: "edge-cross-memory-bus",
    fromId: "src_episodes_memory",
    toId: "shared_context_bus",
    kind: "input_to_bus",
    d: buildCubicBezierPath(
      sourceNodes[3].portOutX,
      sourceNodes[3].portOutY - 10,
      BUS_GEOMETRY.x + BUS_GEOMETRY.width,
      rightPortYs[1],
      "input_to_bus",
    ),
    pulse: memoryCount > 0 && (isBrainThinking || hasActiveQueue) ? "active" : "none",
  });
  edges.push({
    id: "edge-cross-constitution-bus",
    fromId: "src_constitution",
    toId: "shared_context_bus",
    kind: "input_to_bus",
    d: buildCubicBezierPath(
      sourceNodes[4].portOutX,
      sourceNodes[4].portOutY - 10,
      BUS_GEOMETRY.x + BUS_GEOMETRY.width,
      rightPortYs[2],
      "input_to_bus",
    ),
    pulse: isBrainThinking ? "active" : "none",
  });

  // 4c. Bus -> 8 Execution Nodes fan-out Cubic Beziers
  executionNodes.forEach((exec, idx) => {
    const portY = leftPortYs[idx];
    const pulse: NeuralPulseState =
      exec.status === "retrying"
        ? "retrying"
        : exec.status === "running"
          ? "active"
          : exec.status === "passed" && (idx <= 1 || idx === 7 || hasActiveQueue)
            ? "active"
            : "none";
    edges.push({
      id: `edge-bus-${exec.id}`,
      fromId: "shared_context_bus",
      toId: exec.id,
      kind: "bus_to_exec",
      d: buildCubicBezierPath(BUS_GEOMETRY.x, portY, exec.portInX, exec.portInY, "bus_to_exec"),
      pulse,
    });
  });

  // 4d. Sequential execution spine handoffs (stage i -> stage i+1)
  for (let i = 0; i < executionNodes.length - 1; i += 1) {
    const cur = executionNodes[i];
    const nxt = executionNodes[i + 1];
    const pulse: NeuralPulseState =
      nxt.status === "retrying"
        ? "retrying"
        : cur.status === "running" || nxt.status === "running"
          ? "active"
          : "none";
    edges.push({
      id: `edge-seq-${cur.id}-${nxt.id}`,
      fromId: cur.id,
      toId: nxt.id,
      kind: "stage_handoff",
      d: buildCubicBezierPath(cur.portOutX, cur.portOutY, nxt.portOutX, nxt.portOutY, "stage_handoff"),
      pulse,
    });
  }

  // 4e. Self-repair feedback loops from critics back to director/asset guard
  const repairLoops: Array<[number, number, string]> = [
    [4, 2, "edge-repair-script-director"], // الناقد اللغوي -> الموجّه الإخراجي
    [5, 3, "edge-repair-code-asset"], // الحارس الهندسي -> حارس الصور
    [6, 2, "edge-repair-visual-director"], // الناقد البصري -> الموجّه الإخراجي
  ];
  repairLoops.forEach(([fromIdx, toIdx, edgeId], loopIdx) => {
    const fromNode = executionNodes[fromIdx];
    const toNode = executionNodes[toIdx];
    const activeRepair =
      fromNode.status === "retrying" ||
      (totalRetries > 0 && report && !report.overall_passed && loopIdx === 2);
    edges.push({
      id: edgeId,
      fromId: fromNode.id,
      toId: toNode.id,
      kind: "repair_loop",
      d: buildCubicBezierPath(
        fromNode.portInX,
        fromNode.portInY,
        toNode.portInX,
        toNode.portInY,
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
  } else if (typeof newestEpisode?.actual_duration_sec === "number" && newestEpisode.actual_duration_sec > 0) {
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
