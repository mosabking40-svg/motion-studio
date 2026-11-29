import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { removeBackground } from "@imgly/background-removal-node";

/**
 * Isolated worker process for @imgly/background-removal-node so its bundled sharp@0.32
 * never shares a process/libvips DLL table with the parent's sharp@0.35.
 */
async function main() {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath) {
    console.error("Usage: node scripts/bg-remove-worker.mjs <inputPng> <outputPng>");
    process.exit(1);
  }

  const distDir = path.resolve(
    process.cwd(),
    "node_modules",
    "@imgly",
    "background-removal-node",
    "dist",
  );
  const href = pathToFileURL(distDir).href;
  const publicPath = href.endsWith("/") ? href : `${href}/`;

  const inputBytes = fs.readFileSync(inputPath);
  const inputBlob = new Blob([inputBytes], { type: "image/png" });

  const resultBlob = await removeBackground(inputBlob, {
    publicPath,
    model: "medium",
    output: { format: "image/png", quality: 1 },
  });

  const outBuffer = Buffer.from(await resultBlob.arrayBuffer());
  fs.writeFileSync(outputPath, outBuffer);
}

main().catch((err) => {
  console.error("[bg-remove-worker] Error:", err?.message || err);
  process.exit(1);
});
