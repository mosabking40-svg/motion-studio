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

// Register lightweight in-process TypeScript/TSX loader for Node test execution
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
          return {
            shortCircuit: true,
            url: pathToFileURL(candidateTs).href,
          };
        }
        if (fs.existsSync(candidateTsx)) {
          return {
            shortCircuit: true,
            url: pathToFileURL(candidateTsx).href,
          };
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
const tokensMod = await import("../src/visual_engine/tokens.ts");
const archetypesMod = await import(
  "../src/visual_engine/documentaryArchetypes.tsx"
);
const registryMod = await import("../src/visual_engine/registryPart1.ts");

test("Wave 1: exactly 100 contiguous templates T001-T100 with unique IDs and names", () => {
  const { DOCUMENTARY_TEMPLATES_100, getDocumentaryTemplate } = registryMod;
  assert.equal(DOCUMENTARY_TEMPLATES_100.length, 100);

  const seenIds = new Set();
  const seenNames = new Set();

  for (let i = 1; i <= 100; i += 1) {
    const expectedId = `T${String(i).padStart(3, "0")}`;
    const tpl = DOCUMENTARY_TEMPLATES_100[i - 1];
    assert.equal(tpl.id, expectedId, `Expected contiguous id ${expectedId}`);
    assert.equal(seenIds.has(tpl.id), false, `Duplicate template id ${tpl.id}`);
    assert.equal(
      seenNames.has(tpl.name),
      false,
      `Duplicate template name ${tpl.name}`,
    );
    seenIds.add(tpl.id);
    seenNames.add(tpl.name);

    assert.equal(getDocumentaryTemplate(expectedId)?.id, expectedId);
    assert.equal(
      getDocumentaryTemplate(expectedId.toLowerCase())?.id,
      expectedId,
    );
  }

  assert.equal(getDocumentaryTemplate("T101"), undefined);
});

test("Wave 1: all 100 templates map evenly to the 25 documentary archetypes", () => {
  const { DOCUMENTARY_ARCHETYPE_IDS } = typesMod;
  const { DOCUMENTARY_ARCHETYPE_MAP } = archetypesMod;
  const { DOCUMENTARY_TEMPLATES_100 } = registryMod;

  assert.equal(DOCUMENTARY_ARCHETYPE_IDS.length, 25);
  const mapKeys = Object.keys(DOCUMENTARY_ARCHETYPE_MAP);
  assert.equal(mapKeys.length, 25);

  const countsByArchetype = new Map();
  for (const id of DOCUMENTARY_ARCHETYPE_IDS) {
    assert.equal(
      typeof DOCUMENTARY_ARCHETYPE_MAP[id],
      "function",
      `Archetype ${id} must map to a React component`,
    );
    countsByArchetype.set(id, 0);
  }

  for (const tpl of DOCUMENTARY_TEMPLATES_100) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(
        DOCUMENTARY_ARCHETYPE_MAP,
        tpl.archetypeId,
      ),
      `Template ${tpl.id} references unknown archetype ${tpl.archetypeId}`,
    );
    countsByArchetype.set(
      tpl.archetypeId,
      (countsByArchetype.get(tpl.archetypeId) ?? 0) + 1,
    );
  }

  for (const [archetypeId, count] of countsByArchetype.entries()) {
    assert.equal(
      count,
      4,
      `Archetype ${archetypeId} should have 4 presets, got ${count}`,
    );
  }
});

test("Wave 1: all 100 templates support 9:16 vertical, RTL, valid physics and micro-tilt bounds", () => {
  const { DOCUMENTARY_TEMPLATES_100 } = registryMod;

  for (const tpl of DOCUMENTARY_TEMPLATES_100) {
    assert.equal(
      tpl.supportsVertical9x16,
      true,
      `${tpl.id} must declare supportsVertical9x16: true`,
    );
    assert.equal(
      tpl.supportsRtl,
      true,
      `${tpl.id} must declare supportsRtl: true`,
    );
    assert.ok(
      tpl.tiltDeg >= -1.4 && tpl.tiltDeg <= 1.4,
      `${tpl.id} tiltDeg ${tpl.tiltDeg} outside [-1.4, 1.4]`,
    );
    assert.equal(tpl.defaultCamera.perspective, 1200);
    assert.deepEqual(tpl.defaultCamera.parallaxDepths, {
      background: 0.3,
      subject: 1.0,
      foreground: 1.4,
    });
  }
});

test("Wave 1: Dual-Viewport Layout Engine mirrors F/Z anchors cleanly and enforces >=30% whitespace", () => {
  const { getViewportLayout, seededUnit, resolveScenePayload } = tokensMod;

  const ltr16x9 = getViewportLayout("16:9", "ltr");
  assert.equal(ltr16x9.width, 1920);
  assert.equal(ltr16x9.height, 1080);
  assert.equal(ltr16x9.textAlign, "left");
  assert.ok(ltr16x9.minWhitespaceRatio >= 0.3);

  const rtl9x16 = getViewportLayout("9:16", "rtl");
  assert.equal(rtl9x16.width, 1080);
  assert.equal(rtl9x16.height, 1920);
  assert.equal(rtl9x16.textAlign, "right");
  assert.ok(rtl9x16.safeZone.bottom >= 300);
  assert.ok(rtl9x16.safeZone.right >= 140);
  assert.ok(rtl9x16.minWhitespaceRatio >= 0.3);

  // Horizontal F/Z eye anchors mirror symmetrically between LTR and RTL
  assert.ok(
    Math.abs(
      ltr16x9.eyeAnchors.fTopOrigin.xPct +
        rtl9x16.eyeAnchors.fTopOrigin.xPct -
        1,
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(
      ltr16x9.eyeAnchors.zTopStart.xPct + rtl9x16.eyeAnchors.zTopStart.xPct - 1,
    ) < 1e-6,
  );

  // Deterministic PRNG invariance
  assert.equal(seededUnit("T001-seed"), seededUnit("T001-seed"));
  assert.notEqual(seededUnit("T001-seed"), seededUnit("T002-seed"));

  // Missing payload / mediaUrl safe fallbacks
  const emptyRtl = resolveScenePayload({}, "rtl");
  assert.ok(emptyRtl.headline.length > 0);
  assert.equal(emptyRtl.mediaUrl, undefined);
  assert.ok(emptyRtl.items.length >= 3);
});

test("Wave 1: zero audio imports/terms and zero Math.random inside src/visual_engine/", () => {
  const expectedFiles = [
    "types.ts",
    "tokens.ts",
    "motionPrimitives.tsx",
    "tactilePrimitives.tsx",
    "documentaryArchetypes.tsx",
    "registryPart1.ts",
  ];

  const actualFiles = fs.readdirSync(visualEngineDir).sort();
  for (const fileName of expectedFiles) {
    assert.ok(
      actualFiles.includes(fileName),
      `Expected Wave 1 file src/visual_engine/${fileName} to exist`,
    );
  }

  const forbiddenPatterns = [
    { label: "<Audio", regex: /<Audio\b/i },
    { label: "Audio", regex: /\bAudio\b/ },
    { label: "ffmpeg", regex: /ffmpeg/i },
    { label: "tts", regex: /\btts\b/i },
    { label: "Math.random", regex: /Math\.random\s*\(/ },
  ];

  const sourceFiles = actualFiles.filter(
    (f) => f.endsWith(".ts") || f.endsWith(".tsx"),
  );
  for (const fileName of sourceFiles) {
    const content = fs.readFileSync(
      path.join(visualEngineDir, fileName),
      "utf8",
    );
    for (const rule of forbiddenPatterns) {
      assert.equal(
        rule.regex.test(content),
        false,
        `Forbidden pattern "${rule.label}" found in src/visual_engine/${fileName}`,
      );
    }
  }
});
