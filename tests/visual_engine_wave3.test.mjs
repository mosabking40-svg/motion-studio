import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const visualEngineDir = path.join(repoRoot, "src", "visual_engine");
const trackBDir = path.join(repoRoot, "src", "track_b");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      const baseDir = path.dirname(parentPath);
      const candidateTs = path.resolve(baseDir, `${specifier}.ts`);
      const candidateTsx = path.resolve(baseDir, `${specifier}.tsx`);
      if (!path.extname(specifier)) {
        if (fs.existsSync(candidateTs)) {
          return { shortCircuit: true, url: pathToFileURL(candidateTs).href };
        }
        if (fs.existsSync(candidateTsx)) {
          return { shortCircuit: true, url: pathToFileURL(candidateTsx).href };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const source = fs.readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      });
      return {
        shortCircuit: true,
        format: "module",
        source: transpiled.outputText,
      };
    }
    return nextLoad(url, context);
  },
});

const choreographyMod = await import("../src/visual_engine/choreography.ts");
const atmosphereMod = await import("../src/visual_engine/atmosphere.tsx");
const thumbnailMod = await import("../src/visual_engine/ThumbnailComposition.tsx");

test("Wave 3: resolveKeywordTriggerFrame snaps accurately to spoken timestamps and falls back safely", () => {
  const { resolveKeywordTriggerFrame } = choreographyMod;

  const timestamps = [
    { word: "Earlier", startSec: 2.0, endSec: 2.3 },
    { word: "Why", startSec: 10.0, endSec: 10.2 },
    { word: "losing", startSec: 10.25, endSec: 10.5 },
    { word: "money", startSec: 10.6, endSec: 10.9 },
    { word: "hurts,", startSec: 11.1, endSec: 11.45 },
    { word: "twice", startSec: 11.5, endSec: 11.8 },
  ];

  // Exact word snap relative to sceneStartSec = 10.0 at 30fps -> (11.1 - 10.0) * 30 = 33
  assert.equal(resolveKeywordTriggerFrame(timestamps, "hurts", 10.0, 30, 18), 33);

  // Multi-word phrase snap -> "losing money" starts at 10.25 -> (10.25 - 10.0) * 30 = 8 (round(7.5))
  assert.equal(
    resolveKeywordTriggerFrame(timestamps, "losing money", 10.0, 30, 18),
    8,
  );

  // Ignores earlier occurrences before sceneStartSec and falls back cleanly
  assert.equal(resolveKeywordTriggerFrame(timestamps, "earlier", 10.0, 30, 19), 19);

  // Safe fallback when timestamps or keyword are missing
  assert.equal(resolveKeywordTriggerFrame(undefined, "hurts", 0, 30, 15), 15);
  assert.equal(resolveKeywordTriggerFrame([], "hurts", 0, 30, 15), 15);
  assert.equal(resolveKeywordTriggerFrame(timestamps, "", 10.0, 30, 14), 14);
  assert.equal(resolveKeywordTriggerFrame(timestamps, "nonexistent", 10.0, 30, 22), 22);
});

test("Wave 3: enforceSpatialBalanceSlot prevents consecutive identical layout slots", () => {
  const { enforceSpatialBalanceSlot, SPATIAL_BALANCE_ROTATION } = choreographyMod;

  assert.deepEqual(
    SPATIAL_BALANCE_ROTATION,
    ["right", "left", "center", "split", "full_bleed"],
  );

  assert.equal(enforceSpatialBalanceSlot([], "center"), "center");
  assert.equal(enforceSpatialBalanceSlot(["right"], "right"), "left");
  assert.equal(enforceSpatialBalanceSlot(["left"], "left"), "center");
  assert.equal(enforceSpatialBalanceSlot(["center"], "center"), "split");
  assert.equal(enforceSpatialBalanceSlot(["split"], "split"), "full_bleed");
  assert.equal(enforceSpatialBalanceSlot(["full_bleed"], "full_bleed"), "right");

  // Allows distinct preferred slot
  assert.equal(enforceSpatialBalanceSlot(["right"], "split"), "split");

  // Full sequence simulation guarantees zero adjacent duplicate slots
  const chosen = [];
  for (let i = 0; i < 12; i += 1) {
    const next = enforceSpatialBalanceSlot(chosen, "right");
    if (chosen.length > 0) {
      assert.notEqual(next, chosen[chosen.length - 1]);
    }
    chosen.push(next);
  }
});

test("Wave 3: getMicroStaggerFrames, getExitChoreographyStyle, and getDualCodingGlyphType are deterministic", () => {
  const {
    getMicroStaggerFrames,
    getExitChoreographyStyle,
    getDualCodingGlyphType,
  } = choreographyMod;

  assert.deepEqual(getMicroStaggerFrames(30), {
    headline: 0,
    media: 5,
    body: 10,
    annotation: 15,
    stamp: 20,
  });

  const stagger24 = getMicroStaggerFrames(24);
  assert.equal(stagger24.media - stagger24.headline, 4);

  const stagger60 = getMicroStaggerFrames(60);
  assert.ok(stagger60.media >= 4 && stagger60.media <= 6);

  // Mid-scene remains fully opaque & grounded
  const mid = getExitChoreographyStyle(30, 90);
  assert.equal(mid.opacity, 1);
  assert.equal(mid.transform, "translate3d(0px, 0px, 0px) scale(1)");

  // Final 8-10 frames exit smoothly
  const late = getExitChoreographyStyle(85, 90);
  assert.ok(typeof late.opacity === "number" && late.opacity > 0 && late.opacity < 1);
  assert.notEqual(late.transform, "translate3d(0px, 0px, 0px) scale(1)");

  const end = getExitChoreographyStyle(89, 90);
  assert.equal(end.opacity, 0);

  // Dual coding classifier coverage
  assert.equal(getDualCodingGlyphType("cognitive bias in memory"), "brain");
  assert.equal(getDualCodingGlyphType("$100 loss aversion"), "money");
  assert.equal(getDualCodingGlyphType("urgent deadline timeline"), "clock");
  assert.equal(getDualCodingGlyphType("critical danger alert"), "warning");
  assert.equal(getDualCodingGlyphType("crowd psychology in society"), "crowd");
  assert.equal(getDualCodingGlyphType("74% growth trend chart"), "chart");
  assert.equal(getDualCodingGlyphType("security shield defense"), "shield");
  assert.equal(getDualCodingGlyphType("precision focus target"), "target");
  assert.equal(getDualCodingGlyphType("archival dossier report"), "document");
});

test("Wave 3: atmosphere and ThumbnailComposition export all required components and 2-3 word headline clamping", () => {
  const expectedAtmosphere = [
    "AtmosphereStage",
    "FullBleedBreatherScene",
    "ChapterResetCard",
    "DynamicSplitScreen",
    "SpatialContiguityCallout",
    "DualCodingBadge",
    "DualCodingGlyph",
    "EditorialLowerThird",
    "EMOTION_TONE_PALETTE",
  ];
  for (const name of expectedAtmosphere) {
    assert.ok(atmosphereMod[name], `Missing atmosphere export ${name}`);
  }

  assert.equal(typeof thumbnailMod.ThumbnailComposition, "function");
  assert.equal(
    thumbnailMod.formatCuriosityGapHeadline("Why Losing Money Hurts So Much"),
    "Why Losing Money",
  );
  assert.equal(
    thumbnailMod.formatCuriosityGapHeadline("2X LOSS PAIN"),
    "2X LOSS PAIN",
  );
  assert.equal(thumbnailMod.formatCuriosityGapHeadline(""), "HIDDEN COST");
});

test("Wave 3: TrackBRoot registers TrackBThumbnail (1280x720) and TrackBComposition wires T001-T200 while preserving all 14 legacy routes", () => {
  const trackBRootSrc = fs.readFileSync(
    path.join(trackBDir, "TrackBRoot.tsx"),
    "utf8",
  );
  const trackBCompSrc = fs.readFileSync(
    path.join(trackBDir, "TrackBComposition.tsx"),
    "utf8",
  );
  const trackBTypesSrc = fs.readFileSync(
    path.join(trackBDir, "types.ts"),
    "utf8",
  );

  // TrackBRoot preserves TrackBDocumentary and registers TrackBThumbnail 1280x720 with ThumbnailComposition
  assert.match(trackBRootSrc, /id="TrackBDocumentary"/);
  assert.match(trackBRootSrc, /id="TrackBThumbnail"/);
  assert.match(trackBRootSrc, /component=\{ThumbnailComposition\}/);
  assert.match(trackBRootSrc, /width=\{1280\}/);
  assert.match(trackBRootSrc, /height=\{720\}/);

  // TrackBComposition wires AtmosphereStage, TemplateRenderer, FullBleedBreatherScene, EditorialLowerThird
  assert.match(trackBCompSrc, /isValidTemplateId\(scene\.template_id\)/);
  assert.match(trackBCompSrc, /<AtmosphereStage\b/);
  assert.match(trackBCompSrc, /<TemplateRenderer\b/);
  assert.match(trackBCompSrc, /<FullBleedBreatherScene\b/);
  assert.match(trackBCompSrc, /<EditorialLowerThird\b/);

  // Preserves exact 14 legacy Track-B component switch cases
  const routedCases = new Set(
    Array.from(trackBCompSrc.matchAll(/case\s+"([A-Za-z0-9_]+)"\s*:/g)).map(
      (m) => m[1],
    ),
  );
  assert.equal(routedCases.size, 14);
  for (const legacyComp of [
    "KineticTitleCard",
    "SplitComparison",
    "AnimatedStatCounter",
    "TimelineFlow",
    "MindMapDiagram",
    "QuoteSpotlight",
    "DataBarChart",
    "LineTrendGraph",
    "HighlightedDocument",
    "ProcessSteps",
    "ContrastCallout",
    "ChapterDivider",
    "FocusChecklist",
    "SummaryTakeawayCard",
  ]) {
    assert.ok(routedCases.has(legacyComp), `Missing legacy route ${legacyComp}`);
  }

  // Additive optional fields exist in Track-B types
  for (const field of [
    "template_id?:",
    "visual_payload?:",
    "emotion_tone?:",
    "is_story_moment?:",
    "is_breather?:",
    "show_light_leak?:",
    "emphasis_keyword?:",
    "editorial_callout?:",
    "word_timestamps?:",
  ]) {
    assert.ok(
      trackBTypesSrc.includes(field),
      `Missing optional Track-B scene field ${field}`,
    );
  }
});

test("Wave 3: zero audio code, zero CSS transition/animation, and zero Math.random in Wave 3 & TrackBComposition", () => {
  const visualFiles = fs
    .readdirSync(visualEngineDir)
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));

  const randomToken = ["Math", "random"].join(".");
  const audioForbidden = [
    { label: "<Audio", regex: /<Audio\b/i },
    { label: "Audio", regex: /\bAudio\b/ },
    { label: "ffmpeg", regex: /ffmpeg/i },
    { label: "tts", regex: /\btts\b/i },
    { label: "soundEffect", regex: /soundEffect/i },
  ];

  for (const fileName of visualFiles) {
    const content = fs.readFileSync(path.join(visualEngineDir, fileName), "utf8");
    assert.equal(
      content.includes(randomToken),
      false,
      `Forbidden ${randomToken} in src/visual_engine/${fileName}`,
    );
    for (const rule of audioForbidden) {
      assert.equal(
        rule.regex.test(content),
        false,
        `Forbidden "${rule.label}" in src/visual_engine/${fileName}`,
      );
    }
  }

  // Verify Wave 3 modules have zero CSS transition or animation properties
  for (const wave3File of [
    "choreography.ts",
    "atmosphere.tsx",
    "ThumbnailComposition.tsx",
  ]) {
    const content = fs.readFileSync(path.join(visualEngineDir, wave3File), "utf8");
    assert.equal(
      /\btransition\s*:/.test(content),
      false,
      `Forbidden CSS transition in ${wave3File}`,
    );
    assert.equal(
      /\banimation\s*:/.test(content),
      false,
      `Forbidden CSS animation in ${wave3File}`,
    );
  }

  // Verify TrackBComposition.tsx has zero audio imports or <Audio tags
  const trackBCompContent = fs.readFileSync(
    path.join(trackBDir, "TrackBComposition.tsx"),
    "utf8",
  );
  assert.equal(trackBCompContent.includes(randomToken), false);
  for (const rule of audioForbidden) {
    assert.equal(
      rule.regex.test(trackBCompContent),
      false,
      `Forbidden "${rule.label}" in src/track_b/TrackBComposition.tsx`,
    );
  }
});
