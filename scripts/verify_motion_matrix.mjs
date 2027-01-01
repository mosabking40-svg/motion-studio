#!/usr/bin/env node
/**
 * Deterministic Motion Matrix Verifier (`scripts/verify_motion_matrix.mjs`).
 *
 * Inspired by `MoVer`, `MotionGraphicsBench`, and `onetake probe.py`.
 * Samples frame-by-frame motion state across a realistic 35-second multi-stage Short
 * and asserts mathematically:
 *   1. Gate G2 (Zero Dead Plateaus): NO streak > 3 consecutive frames with zero delta
 *      (`animatedFrameRatio >= 0.98`).
 *   2. Gate G5 (Zero Corner Clutter): zero occurrences of `"مؤشر سياقي"`, `"مؤشر موثق"`,
 *      or hardcoded `"من القرارات"` anywhere in engine components.
 *   3. ACT Layout Non-Overlap: hero text & Vector Prism diagram boxes never intersect
 *      the bottom subtitle safe band (`y >= 1460` on `1080x1920`) or clip out of bounds.
 *   4. Anti-Slideshow Cap: never > 2 consecutive static `editorial_scene_full` beats.
 *   5. Zero Dropped Words: 100% spoken word coverage across all beats including the
 *      `00:17–00:21` comparison beat (`تكسر الحاجز وتكتشف 60%`).
 *   6. Nothing Scales from Zero & Cut-on-Motion physics invariants.
 *   7. Cinema-CPU Safety Policy: controlled cinema CSS (`box-shadow`, `drop-shadow`,
 *      `radial-gradient`, `linear-gradient`, scoped bokeh/glow `blur`) is PERMITTED;
 *      `WebGL`/`Three.js` and Arabic `<svg><text>` remain strictly BLOCKED.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

let hooksReady = false;
export function registerTsxLoader() {
  if (hooksReady) return;
  hooksReady = true;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL &&
        context.parentURL.startsWith("file:")
      ) {
        const basePath = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
        if (/\.(css|scss|sass|less|png|jpg|jpeg|webp|svg|woff2?)$/i.test(basePath)) {
          return {
            shortCircuit: true,
            url: `data:text/javascript,export default ${JSON.stringify(specifier)};`,
          };
        }
        for (const c of [
          basePath,
          `${basePath}.tsx`,
          `${basePath}.ts`,
          `${basePath}.jsx`,
          `${basePath}.js`,
          path.join(basePath, "index.tsx"),
          path.join(basePath, "index.ts"),
        ]) {
          if (fs.existsSync(c) && fs.statSync(c).isFile()) {
            return { shortCircuit: true, url: pathToFileURL(c).href };
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, _context, nextLoad) {
      if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
        const src = fs.readFileSync(fileURLToPath(url), "utf8");
        const out = ts.transpileModule(src, {
          fileName: fileURLToPath(url),
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
        });
        return { shortCircuit: true, format: "module", source: out.outputText };
      }
      return nextLoad(url, _context);
    },
  });
}

function stripJsComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n\r]*/g, "");
}

export function build35sMultiStageFixture(fps = 30) {
  const durationInFrames = 35 * fps; // 1050 frames
  const scenes = [
    {
      id: "Scene01",
      display_text: "قاعدة الأربعين بالمئة تكشف خدعة عقلك",
      spokenText: "قاعدة الأربعين بالمئة تكشف خدعة عقلك",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s1_runner.png",
      focal_x: 0.52,
      focal_y: 0.42,
      motion_spec: {
        stage_type: "hero_kinetic",
        carry_transition: "whip_rtl",
        pacing_class: "punch",
        layout_contract: { subject_zone: "center", text_zone: "center" },
      },
      highlight_words: ["الأربعين", "خدعة"],
    },
    {
      id: "Scene02",
      display_text: "عندما يصرخ جسدك بالتوقف، لا يكون الخزان فارغاً فعلياً.",
      spokenText: "عندما يصرخ جسدك بالتوقف، لا يكون الخزان فارغاً فعلياً.",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s2_wall.png",
      focal_x: 0.62,
      focal_y: 0.44,
      motion_spec: {
        stage_type: "editorial_scene_full",
        carry_transition: "cut_on_motion",
        pacing_class: "standard",
        layout_contract: { subject_zone: "right", text_zone: "bottom_safe" },
      },
    },
    {
      id: "Scene03",
      display_text: "هو مجرد حاجز 40% لكنك تستطيع الوصول إلى 60%.",
      spokenText: "هو مجرد حاجز أربعين بالمئة لكنك تستطيع الوصول إلى ستين بالمئة.",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s3_track.png",
      motion_spec: {
        stage_type: "gauge_barrier",
        carry_transition: "dive_push",
        pacing_class: "standard",
        initial_pct: 40,
        final_pct: 60,
        barrier_label_ar: "وهم التعب",
        break_on_word: "الوصول",
        layout_contract: { subject_zone: "center", text_zone: "top" },
      },
    },
    {
      id: "Scene04",
      display_text: "الأغلب يستسلم أمام الألم. القلة تكسر الحاجز وتكتشف 60% من طاقتها.",
      spokenText: "الأغلب يستسلم أمام الألم. القلة تكسر الحاجز وتكتشف ستين بالمئة من طاقتها.",
      template: "comparison",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s4_split.png",
      comparisonData: {
        sideALabel: "الاستسلام المبكر",
        sideAText: "التوقف عند أول إشارة ألم",
        positiveSide: "B",
        sideBLabel: "تجاوز الحاجز",
        sideBText: "اكتشاف الطاقة الحقيقية",
      },
      motion_spec: {
        stage_type: "split_wipe",
        carry_transition: "tear_apart",
        pacing_class: "standard",
        layout_contract: { subject_zone: "center", text_zone: "center" },
      },
    },
    {
      id: "Scene05",
      display_text: "ثلاث حلقات تربط الإشارة بالتعب ثم القرار.",
      spokenText: "ثلاث حلقات تربط الإشارة بالتعب ثم القرار.",
      visual_mode: "integrated_cutout",
      media_url: "assets/demo/s5_chain.png",
      motion_spec: {
        stage_type: "vector_prism",
        carry_transition: "paper_peel",
        pacing_class: "breathe",
        morph_from: "chain",
        morph_to: "shield",
        nodes: [
          { id: "n1", label_ar: "إشارة الألم", icon_shape: "brain", x: 0.24, y: 0.34 },
          { id: "n2", label_ar: "حاجز التوقف", icon_shape: "barrier", x: 0.52, y: 0.50 },
          { id: "n3", label_ar: "القرار الواعي", icon_shape: "shield", x: 0.78, y: 0.32 },
        ],
        edges: [
          { from: "n1", to: "n2", curve: 0.25 },
          { from: "n2", to: "n3", curve: -0.22 },
        ],
        layout_contract: { subject_zone: "center", text_zone: "top" },
      },
    },
    {
      id: "Scene06",
      display_text: "العقل يحاول حمايتك بتقليص المجهود قبل الخطر الفعلي.",
      spokenText: "العقل يحاول حمايتك بتقليص المجهود قبل الخطر الفعلي.",
      visual_mode: "integrated_cutout",
      cutout_url: "assets/demo/s6_brain_cutout.png",
      focal_x: 0.44,
      focal_y: 0.38,
      motion_spec: {
        stage_type: "parallax_25d",
        carry_transition: "cut_on_motion",
        pacing_class: "standard",
        layout_contract: { subject_zone: "center", text_zone: "bottom_safe" },
      },
    },
    {
      id: "Scene07",
      display_text: "دع هذه الحقيقة واضحة أمامك قبل كل قرار.",
      spokenText: "دع هذه الحقيقة واضحة أمامك قبل كل قرار.",
      visual_mode: "archival_doc",
      template: "document_highlighter",
      quoteText: "دع هذه الحقيقة واضحة أمامك قبل كل قرار.",
      motion_spec: {
        stage_type: "archival_doc",
        carry_transition: "paper_peel",
        pacing_class: "breathe",
        layout_contract: { subject_zone: "center", text_zone: "center" },
      },
    },
    {
      id: "Scene08",
      display_text: "تبدأ الخطوة الحاسمة حين تتنفس وتواصل التقدم بثبات.",
      spokenText: "تبدأ الخطوة الحاسمة حين تتنفس وتواصل التقدم بثبات.",
      visual_mode: "broll_video",
      video_url: "assets/demo/s8_steps.mp4",
      motion_spec: {
        stage_type: "broll_video",
        carry_transition: "dive_push",
        pacing_class: "standard",
        layout_contract: { subject_zone: "center", text_zone: "bottom_safe" },
      },
    },
    {
      id: "Scene09",
      display_text: "فأين ستقف عند أول إشارة تعب؟",
      spokenText: "فأين ستقف عند أول إشارة تعب؟",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s9_summit.png",
      focal_x: 0.5,
      focal_y: 0.45,
      motion_spec: {
        stage_type: "editorial_scene_full",
        carry_transition: "cut_on_motion",
        pacing_class: "punch",
        layout_contract: { subject_zone: "center", text_zone: "bottom_safe" },
      },
    },
  ];

  // Spans 0..1050 frames (35s @ 30fps). Notice Scene04 spans 00:13–00:21 (390..630 frames) including 00:17–00:21!
  const ranges = [
    [0, 120],
    [120, 240],
    [240, 390],
    [390, 630],
    [630, 750],
    [750, 840],
    [840, 915],
    [915, 990],
    [990, 1050],
  ];
  const timings = {
    fps,
    totalFrames: durationInFrames,
    scenes: scenes.map((sc, i) => ({
      sceneId: sc.id,
      startFrame: ranges[i][0],
      endFrame: ranges[i][1],
      durationFrames: ranges[i][1] - ranges[i][0],
      startMs: Math.round((ranges[i][0] / fps) * 1000),
      endMs: Math.round((ranges[i][1] / fps) * 1000),
      wordCount: sc.display_text.split(/\s+/).length,
    })),
    words: [],
  };
  return { scenes, timings, fps, durationInFrames };
}

export async function runMotionMatrixVerification() {
  registerTsxLoader();
  const physics = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/physics.ts")).href);
  const worldCam = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/WorldCamera3D.tsx")).href);
  const layout = await import(pathToFileURL(path.join(REPO_ROOT, "src/stages/layoutContract.ts")).href);
  const engine = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href);

  const { scenes, timings, fps, durationInFrames } = build35sMultiStageFixture(30);
  const slices = engine.buildCollageBeatTimeline(scenes, timings, fps, durationInFrames, { isVertical: true });

  // 1) Gate G2: Zero Dead Plateaus (NO streak > 3 frames with zero transform delta)
  let animatedFrames = 0;
  let deadStreak = 0;
  let maxDeadStreak = 0;
  let prevState = null;

  for (let f = 0; f < durationInFrames; f += 1) {
    const idx = Math.max(0, slices.findIndex((s) => f >= s.startFrame && f < s.endFrame));
    const sl = slices[idx];
    const prevSl = idx > 0 ? slices[idx - 1] : null;
    const cam = worldCam.computeWorldCameraState({
      globalFrame: f,
      fps,
      beatIndex: idx,
      beatStartFrame: sl.startFrame,
      beatDurationFrames: sl.durationFrames,
      carryTransition: sl.carryTransition,
      prevCarryTransition: prevSl?.carryTransition ?? "cut_on_motion",
      focalX: sl.focalX,
      focalY: sl.focalY,
    });

    if (prevState) {
      const delta =
        Math.abs(cam.camX - prevState.camX) +
        Math.abs(cam.camY - prevState.camY) +
        Math.abs(cam.camZ - prevState.camZ) +
        Math.abs(cam.rotX - prevState.rotX) * 8 +
        Math.abs(cam.rotY - prevState.rotY) * 8 +
        Math.abs(cam.rotZ - prevState.rotZ) * 8 +
        Math.abs(cam.scale - prevState.scale) * 200;
      if (delta > 0.005) {
        animatedFrames += 1;
        deadStreak = 0;
      } else {
        deadStreak += 1;
        maxDeadStreak = Math.max(maxDeadStreak, deadStreak);
      }
    }
    prevState = cam;
  }
  const animatedFrameRatio = animatedFrames / Math.max(1, durationInFrames - 1);
  assert.ok(animatedFrameRatio >= 0.98, `Gate G2 violated: animatedFrameRatio=${animatedFrameRatio.toFixed(4)} < 0.98`);
  assert.ok(maxDeadStreak <= 3, `Gate G2 violated: maxDeadStreak=${maxDeadStreak} > 3`);

  // 2) ACT Layout Contract Non-Overlap (1080x1920 raised TikTok subtitle safe band y >= VERTICAL_SUBTITLE_SAFE_Y)
  const actViolations = [];
  const bounds = layout.resolveActSafeBounds(1080, 1920, { subject_zone: "center", text_zone: "top" });
  const subtitleBand = { x: 0, y: layout.VERTICAL_SUBTITLE_SAFE_Y, width: 1080, height: 1920 - layout.VERTICAL_SUBTITLE_SAFE_Y };
  if (layout.rectsIntersect(bounds.stageBox, subtitleBand)) {
    actViolations.push(`stageBox intersects subtitle safe band y>=${layout.VERTICAL_SUBTITLE_SAFE_Y}`);
  }
  for (const sl of slices) {
    if (sl.stageKind === "vector_prism" && Array.isArray(sl.motionSpec?.nodes)) {
      for (const n of sl.motionSpec.nodes) {
        const r = layout.computeVectorNodeScreenRect(n.x, n.y, 1080, 1920);
        if (layout.rectsIntersect(r.labelBox, subtitleBand) || layout.rectsIntersect(r.iconBox, subtitleBand)) {
          actViolations.push(`vector_prism node ${n.id} intersects subtitle safe band`);
        }
        if (r.labelBox.x < 0 || r.labelBox.x + r.labelBox.width > 1080 || r.iconBox.y < 0 || r.labelBox.y + r.labelBox.height > 1920) {
          actViolations.push(`vector_prism node ${n.id} clips outside viewport`);
        }
      }
    }
  }
  assert.equal(actViolations.length, 0, `ACT violations: ${actViolations.join("; ")}`);

  // 3) Anti-Slideshow Cap (never > 2 consecutive static editorial_scene_full beats)
  let staticRun = 0;
  let maxConsecutiveStatic = 0;
  for (const sl of slices) {
    const isStatic = sl.stageKind === "cutout_prop" && sl.isEditorialSceneFull === true && !sl.motionSpec?.stage_type?.match(/^(hero_kinetic|gauge_barrier|vector_prism|split_wipe|parallax_25d)$/);
    if (isStatic) {
      staticRun += 1;
      maxConsecutiveStatic = Math.max(maxConsecutiveStatic, staticRun);
    } else {
      staticRun = 0;
    }
  }
  assert.ok(maxConsecutiveStatic <= 2, `Anti-slideshow violated: maxConsecutiveStatic=${maxConsecutiveStatic} > 2`);

  // 4) Zero Dropped Words across entire 35s Short (incl. 00:17–00:21 comparison beat!)
  const globalWords = engine.buildGlobalWordTimeline(scenes, timings.scenes, [], fps, durationInFrames);
  const expectedWords = scenes.flatMap((sc) => sc.display_text.trim().split(/\s+/).filter(Boolean));
  assert.equal(globalWords.length, expectedWords.length, `Dropped words: got ${globalWords.length} vs ${expectedWords.length}`);
  for (const phraseToken of ["تكسر", "الحاجز", "وتكتشف", "60%"]) {
    assert.ok(globalWords.some((w) => w.word.includes(phraseToken)), `Missing word token ${phraseToken} from comparison beat!`);
  }
  const wordCoveragePct = (globalWords.length / expectedWords.length) * 100;

  // 5) Nothing Scales from Zero & Cut-on-Motion velocity check
  const ent0 = physics.computeEntranceTransform({ frame: 0, durationFrames: 12, startScale: 0 });
  assert.ok(ent0.scale >= 0.84, `Nothing scales from zero violated: scale=${ent0.scale}`);
  const exitVel = physics.computeSpeedDerivative(physics.accelExit, 0.98);
  assert.ok(exitVel > 0.5, `Cut-on-motion violated: accelExit velocity at t=0.98 is ${exitVel.toFixed(3)}`);

  // 6) Gate G5 & Cinema-CPU Safety Policy (permits controlled CSS lighting/bokeh; blocks WebGL/Three.js & <svg><text>)
  const auditFiles = [
    "src/motion/physics.ts",
    "src/motion/vectorMath.ts",
    "src/motion/WorldCamera3D.tsx",
    "src/motion/CinemaAtmosphere.tsx",
    "src/motion/CinemaTransitions.tsx",
    "src/motion/PaperElements.tsx",
    "src/stages/layoutContract.ts",
    "src/stages/HeroKineticTypeStage.tsx",
    "src/stages/AnimatedGaugeStage.tsx",
    "src/stages/VectorPrismStage.tsx",
    "src/stages/SplitWipeCompareStage.tsx",
    "src/stages/DepthParallaxStage.tsx",
    "src/stages/BlenderHeroStage.tsx",
    "src/stages/EditorialSceneStage.tsx",
    "src/stages/EvidenceHighlighterStage.tsx",
    "src/components/WordSyncedCaptions.tsx",
    "src/shared/collage/collage-engine/DarkPaperCanvas.tsx",
    "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx",
    "src/shared/collage/collage-engine/stages/WordSyncedDataHUD.tsx",
    "src/shared/collage/collage-engine/palette.ts",
  ];
  const cpuViolations = [];
  const g5Violations = [];
  const rtlSvgViolations = [];
  const webglPatterns = [
    /\bwebgl2?\b/i,
    /from\s+["']three["']/i,
    /require\(\s*["']three["']\s*\)/i,
    /@remotion\/three/i,
    /\bthree\.js\b/i,
    /getContext\(\s*["'](?:experimental-)?webgl/i,
  ];
  for (const rel of auditFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    const codeOnly = stripJsComments(content);
    const isStrictStageOrMotion = rel.startsWith("src/motion/") || rel.startsWith("src/stages/");
    for (const pat of webglPatterns) {
      if (pat.test(codeOnly)) {
        cpuViolations.push(`${rel}: forbidden WebGL/Three.js usage matched ${pat}`);
      }
    }
    if (isStrictStageOrMotion && /<text\b/i.test(codeOnly)) {
      rtlSvgViolations.push(`${rel}: contains forbidden <svg><text> element`);
    }
    for (const clutter of ["مؤشر سياقي", "مؤشر موثق", "من القرارات"]) {
      if (codeOnly.includes(clutter)) g5Violations.push(`${rel}: contains banned clutter "${clutter}"`);
    }
  }
  assert.equal(g5Violations.length, 0, `Gate G5 violations: ${g5Violations.join("; ")}`);
  assert.equal(cpuViolations.length, 0, `CPU guard violations: ${cpuViolations.join("; ")}`);
  assert.equal(rtlSvgViolations.length, 0, `Arabic RTL SVG violations: ${rtlSvgViolations.join("; ")}`);

  return {
    passed: true,
    totalFrames: durationInFrames,
    sliceCount: slices.length,
    animatedFrameRatio: Number(animatedFrameRatio.toFixed(4)),
    maxDeadStreak,
    maxConsecutiveStatic,
    wordCoveragePct,
    actViolations: actViolations.length,
    g5Violations: g5Violations.length,
    cpuViolations: cpuViolations.length,
    rtlSvgViolations: rtlSvgViolations.length,
    entranceMinScale: Number(ent0.scale.toFixed(3)),
    exitEndVelocity: Number(exitVel.toFixed(3)),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runMotionMatrixVerification()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error("[verify_motion_matrix] FAILED:", err);
      process.exit(1);
    });
}
