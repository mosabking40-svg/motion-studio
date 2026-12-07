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

const typesMod = await import("../src/visual_engine/types.ts");
const dataPrimMod = await import("../src/visual_engine/dataPrimitives.tsx");
const authPrimMod = await import("../src/visual_engine/authorityPrimitives.tsx");
const psychArchMod = await import("../src/visual_engine/psychArchetypes.tsx");
const reg2Mod = await import("../src/visual_engine/registryPart2.ts");
const registryMod = await import("../src/visual_engine/registry.ts");
const rendererMod = await import("../src/visual_engine/TemplateRenderer.tsx");

test("Wave 2: TEMPLATE_REGISTRY has 200 contiguous templates T001-T200 with 0 duplicate IDs or names", () => {
  const {
    TEMPLATE_REGISTRY,
    TEMPLATE_BY_ID,
    getTemplateById,
    getTemplatesByFamily,
    getTemplatesByGroup,
    isValidTemplateId,
  } = registryMod;
  const { PSYCH_TEMPLATES_100, getPsychTemplate } = reg2Mod;

  assert.equal(PSYCH_TEMPLATES_100.length, 100);
  assert.equal(TEMPLATE_REGISTRY.length, 200);
  assert.equal(Object.keys(TEMPLATE_BY_ID).length, 200);

  const seenIds = new Set();
  const seenNames = new Set();

  for (let i = 1; i <= 200; i += 1) {
    const expectedId = `T${String(i).padStart(3, "0")}`;
    const tpl = TEMPLATE_REGISTRY[i - 1];
    assert.equal(tpl.id, expectedId, `Expected ${expectedId} at index ${i - 1}`);
    assert.equal(seenIds.has(tpl.id), false, `Duplicate ID: ${tpl.id}`);
    assert.equal(seenNames.has(tpl.name), false, `Duplicate name: ${tpl.name}`);
    seenIds.add(tpl.id);
    seenNames.add(tpl.name);

    assert.equal(isValidTemplateId(expectedId), true);
    assert.equal(getTemplateById(expectedId.toLowerCase())?.id, expectedId);
    if (i >= 101) {
      assert.equal(tpl.group, "psychological");
      assert.equal(getPsychTemplate(expectedId)?.id, expectedId);
    }
  }

  assert.equal(isValidTemplateId("T201"), false);
  assert.equal(getTemplateById("T201"), undefined);
  assert.ok(getTemplatesByGroup("psychological").length >= 100);
  assert.ok(getTemplatesByGroup("documentary").length >= 50);
  assert.ok(getTemplatesByFamily("Zeigarnik & Pattern Interrupts").length === 12);
});

test("Wave 2: ALL_ARCHETYPE_MAP has 50 unique archetypes (25 doc + 25 psych) and all 200 templates map validly", () => {
  const { DOCUMENTARY_ARCHETYPE_IDS, PSYCH_ARCHETYPE_IDS } = typesMod;
  const { PSYCH_ARCHETYPE_MAP } = psychArchMod;
  const { ALL_ARCHETYPE_MAP, TEMPLATE_REGISTRY } = registryMod;

  assert.equal(DOCUMENTARY_ARCHETYPE_IDS.length, 25);
  assert.equal(PSYCH_ARCHETYPE_IDS.length, 25);
  assert.equal(Object.keys(PSYCH_ARCHETYPE_MAP).length, 25);
  assert.equal(Object.keys(ALL_ARCHETYPE_MAP).length, 50);

  const counts = new Map();
  for (const key of Object.keys(ALL_ARCHETYPE_MAP)) {
    assert.equal(typeof ALL_ARCHETYPE_MAP[key], "function");
    counts.set(key, 0);
  }

  for (const tpl of TEMPLATE_REGISTRY) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(ALL_ARCHETYPE_MAP, tpl.archetypeId),
      `${tpl.id} references unknown archetype ${tpl.archetypeId}`,
    );
    counts.set(tpl.archetypeId, (counts.get(tpl.archetypeId) ?? 0) + 1);
  }

  for (const [archId, count] of counts.entries()) {
    assert.equal(count, 4, `Expected 4 templates for ${archId}, got ${count}`);
  }
});

test("Wave 2: all 200 templates declare supportsVertical9x16: true and supportsRtl: true", () => {
  const { TEMPLATE_REGISTRY } = registryMod;
  for (const tpl of TEMPLATE_REGISTRY) {
    assert.equal(tpl.supportsVertical9x16, true, `${tpl.id} missing 9:16 flag`);
    assert.equal(tpl.supportsRtl, true, `${tpl.id} missing RTL flag`);
    assert.ok(
      tpl.tiltDeg >= -1.4 && tpl.tiltDeg <= 1.4,
      `${tpl.id} tiltDeg ${tpl.tiltDeg} out of bounds`,
    );
  }
});

test("Wave 2: dataPrimitives, authorityPrimitives, and TemplateRenderer export all required components", () => {
  const expectedDataExports = [
    "AnticipatoryOdometer",
    "CliffhangerLineChart",
    "VisualAnchorCompare",
    "LossAversionCard",
    "ProportionalScaleShock",
    "LocalSvgRouteMap",
    "ScrollingHorizontalTimeline",
    "CauseEffectFlowchart",
    "TieredPyramidIceberg",
    "RadialProbabilityRing",
    "SvgRadarMatrix",
    "IsotypeHumanGrid",
  ];
  for (const name of expectedDataExports) {
    assert.equal(typeof dataPrimMod[name], "function", `Missing data primitive ${name}`);
  }

  const expectedAuthExports = [
    "StaggeredChunkList",
    "HighlighterSweep",
    "SelectiveDesaturationMedia",
    "SpotlightDimOverlay",
    "MovingMagnifierLoupe",
    "RedInkStrokeAnnotation",
    "RubberStampSlam",
    "ScaleAnomalyWord",
    "RimGlowAndSheen",
    "RackFocusLayer",
    "SubjectProfileCard",
    "AcademicPaperCard",
    "CredibilitySourceStamp",
    "PullQuoteAuthorityFrame",
    "ArchivalTestimonySlip",
    "InvestigationWallZoom",
    "ArchivalTypewriterText",
    "KineticWatermarkBackdrop",
  ];
  for (const name of expectedAuthExports) {
    assert.equal(typeof authPrimMod[name], "function", `Missing authority primitive ${name}`);
  }

  assert.equal(typeof rendererMod.TemplateRenderer, "function");
});

test("Wave 2: zero audio imports/tags and zero Math.random anywhere inside src/visual_engine/", () => {
  const files = fs
    .readdirSync(visualEngineDir)
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
  assert.equal(files.length, 12);

  const randomToken = ["Math", "random"].join(".");
  const forbiddenPatterns = [
    { label: "<Audio", regex: /<Audio\b/i },
    { label: "ffmpeg", regex: /ffmpeg/i },
    { label: "tts", regex: /\btts\b/i },
    { label: "soundEffect", regex: /soundEffect/i },
  ];

  for (const fileName of files) {
    const content = fs.readFileSync(path.join(visualEngineDir, fileName), "utf8");
    assert.equal(
      content.includes(randomToken),
      false,
      `Forbidden ${randomToken} found in ${fileName}`,
    );
    for (const rule of forbiddenPatterns) {
      assert.equal(
        rule.regex.test(content),
        false,
        `Forbidden "${rule.label}" found in src/visual_engine/${fileName}`,
      );
    }
  }
});
