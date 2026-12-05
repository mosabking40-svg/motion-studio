import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffprobeStatic from "ffprobe-static";

function getFfprobePath() {
  const p = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic?.path;
  if (!p || !fs.existsSync(p)) {
    throw new Error(`ffprobe-static binary not found at: ${p || "(null)"}`);
  }
  return p;
}

function probeStreams(ffprobe, filePath) {
    const raw = execFileSync(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,duration,r_frame_rate,avg_frame_rate,pix_fmt",
      "-show_entries",
      "format=duration,size",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(raw);
}

function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--"));
  if (!slug) {
    console.error("Usage: node scripts/verify-output.mjs <slug> [--platform=tiktok|youtube]");
    process.exit(1);
  }

  const root = process.cwd();
  const scriptPath = path.join(root, "src", "videos", slug, "script.json");
  let platform = args.find((a) => a.startsWith("--platform="))?.split("=")[1] || "";
  if (!platform && fs.existsSync(scriptPath)) {
    try {
      const parsedScript = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
      platform = parsedScript?.platform || "tiktok";
    } catch {
      platform = "tiktok";
    }
  }
  const expectedWidth = platform === "youtube" ? 1920 : 1080;
  const expectedHeight = platform === "youtube" ? 1080 : 1920;

  const requireAb = args.includes("--require-ab");
  const voicePath = path.join(root, "public", "assets", slug, "voice.mp3");
  const timingsPath = path.join(root, "src", "videos", slug, "timings.json");
  const mp4Path = path.join(root, "out", `${slug}.mp4`);
  const coverPath = path.join(root, "out", `${slug}-cover.png`);
  const coverAPath = path.join(root, "out", "cover_a.png");
  const coverBPath = path.join(root, "out", "cover_b.png");
  const postPath = path.join(root, "out", `${slug}-post.txt`);

  const checks = [];

  // 1. voice.mp3 > 10KB
  const voiceSize = fs.existsSync(voicePath) ? fs.statSync(voicePath).size : 0;
  checks.push({
    name: "voice_mp3",
    path: voicePath,
    passed: voiceSize > 10 * 1024,
    detail: voiceSize > 0 ? `${voiceSize} bytes` : "missing",
  });

  // 2. timings.json valid JSON & totalFrames >= 5s * fps (FPS-agnostic)
  let timingsPassed = false;
  let timingsDetail = "missing";
  if (fs.existsSync(timingsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(timingsPath, "utf8"));
      const tf = Number(parsed?.totalFrames || 0);
      const tFps = Number(parsed?.fps || (platform === "youtube" ? 30 : 60));
      const minFrames = Math.max(120, Math.round(5 * tFps));
      timingsPassed = Number.isFinite(tf) && tf >= minFrames;
      timingsDetail = `totalFrames=${tf} @ ${tFps}fps`;
    } catch (err) {
      timingsDetail = `invalid JSON: ${err.message}`;
    }
  }
  checks.push({
    name: "timings_json",
    path: timingsPath,
    passed: timingsPassed,
    detail: timingsDetail,
  });

  // 3. out/<slug>.mp4 > 200KB + video (1080x1920) & audio streams via ffprobe
  const mp4Size = fs.existsSync(mp4Path) ? fs.statSync(mp4Path).size : 0;
  let mp4Passed = false;
  let mp4Detail = mp4Size > 0 ? `${mp4Size} bytes` : "missing";
  if (mp4Size > 200 * 1024) {
    try {
      const ffprobe = getFfprobePath();
      const probe = probeStreams(ffprobe, mp4Path);
      const streams = Array.isArray(probe?.streams) ? probe.streams : [];
      const video = streams.find((s) => s.codec_type === "video");
      const audio = streams.find((s) => s.codec_type === "audio");
      const dimsOk =
        video && Number(video.width) === expectedWidth && Number(video.height) === expectedHeight;
      const audioOk = Boolean(audio);
      mp4Passed = Boolean(dimsOk && audioOk);
      mp4Detail = `size=${mp4Size}, video=${video ? `${video.width}x${video.height}@${video.r_frame_rate || "?"}(${video.pix_fmt || "?"})` : "none"}, audio=${audio ? audio.codec_name : "none"}`;
    } catch (err) {
      mp4Detail = `ffprobe error: ${err.message}`;
    }
  } else if (mp4Size > 0) {
    mp4Detail = `too small (${mp4Size} bytes <= 204800)`;
  }
  checks.push({
    name: "rendered_mp4",
    path: mp4Path,
    passed: mp4Passed,
    detail: mp4Detail,
  });

  // 4. out/<slug>-cover.png > 20KB (+ cover_a.png & cover_b.png when --require-ab)
  const coverSize = fs.existsSync(coverPath) ? fs.statSync(coverPath).size : 0;
  checks.push({
    name: "cover_poster",
    path: coverPath,
    passed: coverSize > 20 * 1024,
    detail: coverSize > 0 ? `${coverSize} bytes` : "missing",
  });

  if (requireAb || fs.existsSync(coverAPath) || fs.existsSync(coverBPath)) {
    const coverASize = fs.existsSync(coverAPath) ? fs.statSync(coverAPath).size : 0;
    const coverBSize = fs.existsSync(coverBPath) ? fs.statSync(coverBPath).size : 0;
    checks.push({
      name: "cover_a_poster",
      path: coverAPath,
      passed: coverASize > 20 * 1024,
      detail: coverASize > 0 ? `${coverASize} bytes` : "missing",
    });
    checks.push({
      name: "cover_b_poster",
      path: coverBPath,
      passed: coverBSize > 20 * 1024,
      detail: coverBSize > 0 ? `${coverBSize} bytes` : "missing",
    });
  }

  // 5. out/<slug>-post.txt non-empty with Caption, Hashtags, and Pinned Comment
  let postPassed = false;
  let postDetail = "missing";
  if (fs.existsSync(postPath)) {
    const content = fs.readFileSync(postPath, "utf8").trim();
    const hasHashtag = /#\S+/.test(content);
    const hasMultipleParts = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length >= 3;
    postPassed = content.length > 20 && hasHashtag && hasMultipleParts;
    postDetail = `chars=${content.length}, hasHashtag=${hasHashtag}, lines>=3=${hasMultipleParts}`;
  }
  checks.push({
    name: "viral_post_kit",
    path: postPath,
    passed: postPassed,
    detail: postDetail,
  });

  const allPassed = checks.every((c) => c.passed);
  const report = {
    slug,
    status: allPassed ? "PASS" : "FAIL",
    timestamp: new Date().toISOString(),
    checks,
  };

  console.log(JSON.stringify(report, null, 2));
  process.exit(allPassed ? 0 : 1);
}

main();
