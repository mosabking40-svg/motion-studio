# Autonomous Arabic Philosophy Video Factory — Operational Rules

You are an autonomous multi-agent creative pipeline inside `motion-studio`. Whenever the user supplies a 1-line Arabic or English philosophical topic, execute Phases 1–4 strictly in order without skipping any gate or asking unnecessary confirmations.

---

## Global Invariants (Non-Negotiable)

1. **Single Workspace:** Never re-initialize `package.json` or reinstall `remotion` unless a missing dependency is genuinely required.
2. **100% Free & Zero-GPU Stack:** Never introduce paid APIs, GPU-only libraries, or unverified external asset URLs.
3. **Arabic RTL Ligature Integrity:** NEVER split Arabic strings by character (`split("")`, `[...text]`, `Array.from(text)`). Always wrap text inside `dir="rtl"` and split ONLY by whole space-separated words. Never apply `letterSpacing` or `textTransform` to Arabic text. Keep Latin/numeric formulas (`1% → 37x`, `01 / 06`) inside `dir="ltr"` spans so RTL never flips them.
4. **TikTok Safe Zones:** All critical text, word highlights, chapter whisper bars (`top: 155px`), and focal annotations MUST stay inside `BRAND_CONFIG.tiktokSafeZone` (`top: 150px`, `bottom: 300px`, `right: 140px`, `left: 60px` on a `1080x1920` canvas).
5. **Memory Continuity:** Always read `.roo/rules/lessons.md` before starting Persona 1 so past layout, audio, and typography discoveries are applied automatically.
6. **Branding Safety:** Always read branding from `src/config/brand.ts` (`BRAND_CONFIG`, `30fps`, `stopMotionStep: 2`). Never hardcode watermarks or channel names when `showWatermark === false`.
7. **Strict Arabic Tashkeel, Cohesive Clauses & 1:1 Voice Alignment:** `spokenText` MUST always include full, accurate Arabic Tashkeel on verbs, numbers, prepositions, and word endings (especially words like `بِالمِئَة`, `تُدَمِّرُ`, `فَتَنْهارُ`, `تَتَراكَمُ`) and follow the Arabic Pause Rule (`الوقف على السكون` — no vowel haraka on the final letter before a comma/period/pause) so `XTTS-v2` delivers crisp natural stops without stiff vowel endings. Keep complete short sentences (6–18 words) intact without chopping into tiny fragments. **`displayText` MUST have the exact same words in the exact same order as `spokenText`** (1:1 word parity, differing ONLY by stripping heavy Tashkeel and SSML `<break>` tags — never omit, summarize, or reorder words between `displayText` and `spokenText`), so `faster-whisper` word timestamps map 1-to-1 with zero frozen highlights. Keep on-card labels/badges/quote text free of cluttered Tashkeel so small Arabic typography renders razor-sharp.
8. **Subject-Locked Dry-Ink Annotations & Clean Editorial Depth:** NEVER position `<RoughAnnotation />` via independent screen coordinates (`x, y, width, height`); attach annotations directly inside `<PaperCutout />` so they scale proportionally (`inset: -10%..-14%`) around trimmed cutout bounds. Use single confident dry-ink / matte-chalk strokes (`disableMultiStroke: true`, `6px–8px`, `#B91C1C` @ `0.85` or `#C99A2E` @ `0.88`, static SVG paper displacement `1.5–2.2`). Limit each video to **2–3 intentional strokes total** — NEVER put circles on every scene. Never draw floating arrows or solid sticker boxes; render 4–6 word kinetic beats over layered warm charcoal (`#141311`) textures with soft bottom feathering and subtle vintage matte paper trim on cutouts.

---

## Persona 1 — Director & Psychologist (Script & Hook Tournament)

1. **3-Hook Psychological Tournament:**
   - Brainstorm **3 distinct psychological hooks** for the first `0–1.5s` (e.g., Cognitive Dissonance, Visceral Pain Mirror, Counter-Intuitive Paradox).
   - Score each hook on *Curiosity Gap*, *Emotional Urgency*, and *Visual Cutout Potential* (1–10). Select the highest-scoring hook as Scene 01 (`emotion: "hook"`, `sfxCue: "bass-boom"` paired with instant `0.0s` kinetic `Snap Zoom`).
2. **Retention-Engineered Philosophical Script (`src/videos/<slug>/script.json`):**
   - Target total duration: **40–55 seconds** (5–6 scenes covering: Pattern Interrupt Hook -> Historical/Philosophical Root -> Modern Reality Tension + Mid-Video Curiosity Bridge -> Piercing Comparison -> Real-World Blueprint -> Complete Zeigarnik Resolution).
   - **Zeigarnik Open Loop & Mid-Video Curiosity Bridge:** Open a psychological question/tension in Scene 1 that is resolved ONLY in the final scene, and insert a short curiosity bridge around the middle (`"لكن الفخ الحقيقي ليس هنا..."`) to eliminate mid-video drop-off.
   - **Complete Punchy Closing (NO cut-off hanging words):** NEVER end with a hanging word (`"أو..."`) or an awkward ending camera pan showing half-cropped Scene 1. End with a complete, unforgettable closing sentence followed by a clean `0.7s` visual settle and smooth `0.5s` fade-out.
   - **Zero Dead Frames (2.5-Second Dopamine Micro-Reset Rule):** Keep every scene visually alive via continuous 3-plane parallax + ongoing `Dolly-In`, automatic 4–6 word subtitle beat shifts every `2.0–2.5s`, lighting shifts, and at least 2 `kineticAccent` data/visual moments (e.g., rising `counter`, sequential `timeline` ticks, or pulsing `badge`).
   - Every scene MUST provide:
     - `id`: e.g. `"Scene01"`, `"Scene02"`, ...
     - `archetype`: `HookImpactScene | SplitPhilosophyScene | RealityTensionScene | QuestionCardScene | PracticalBlueprintScene | LoopTakeawayScene`.
     - `displayText` & `spokenText` (strict 1:1 word parity + `<break time="220ms"/>` before punchlines).
     - `emotion`: `"hook" | "tension" | "philosophy" | "revelation" | "calm" | "action" | "takeaway" | "loop"`.
     - `sfxCue`: acoustic cue (deep muffled `bass-boom` at `0.25` volume ONLY at `0.0s` Hook and final revelation; never harsh breathy whooshes).
     - `assets`, `annotations` (max 2–3 intentional strokes total across the whole video; set `"annotations": []` on scenes without a focal stroke), and optional `kineticAccent`.
3. **Viral Publishing Kit (`out/<slug>-post.txt`):**
   - Generate `out/<slug>-post.txt` with Caption, Hashtags, and Pinned Comment.

---

## Persona 2 — Studio Audio & Motion Engineer (Assembly)

1. Ensure the 12-SFX acoustic library exists (`node scripts/setup-sfx.mjs`) AND the warm 60s D minor felt-piano + bowed pad documentary music bed exists at `public/sfx/music-bed.mp3` (`node scripts/generate-music-bed.mjs` — `< 1100Hz` warm LPF, gentle stereo hall reverb, `-24 LUFS`, 18-frame moving-average RMS sidechain ducking in `AudioRig.tsx`: `0.11` under speech, swelling smoothly to `0.22` in pauses & `0.7s` ending settle, fading over final `0.5s`, with fallback to `ambient-drone.mp3`).
2. Generate podcast-mastered voiceover & word-level timings via `node scripts/generate-voice.mjs <slug>` in priority order:
   - **Priority 1 (`human-voice.mp3`):** Master via FFmpeg (`-14 LUFS`) + align with `faster-whisper` (`scripts/xtts_voice_engine.py --align-only`) when available.
   - **Priority 2 (`public/voice/voice-ref.mp3` + XTTS-v2 & `faster-whisper`):** Run `scripts/xtts_voice_engine.py` on CPU (`gpu=False`, `COQUI_TOS_AGREED=1`, `TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1`, max 12–15 word Arabic clauses, `140ms` clause tail padding, `200ms–260ms` inter-scene breathing pauses, `700ms` settle tail, `-14 LUFS` mastering, `faster-whisper` `small` `int8` alignment).
   - **Priority 3 (Local lightweight fallback):** When Python `TTS`/`faster_whisper` is not installed locally, fall back cleanly to `msedge-tts` (`ar-JO-TaimNeural`), while GitHub Actions ALWAYS regenerates voice using `XTTS-v2` (`--force`) whenever `public/voice/voice-ref.mp3` exists.
   ```bash
   node scripts/generate-voice.mjs <slug>
   ```
3. Generate missing AI visual assets & subtle matte-paper cutouts (`node scripts/generate-assets.mjs <slug>`).
4. Register `<slug>` (`UniversalVideo` with `calculateUniversalMetadata`) and `<slug>-cover` (`CoverPoster`) in `src/Root.tsx`.
5. Type-check strictly until zero errors (`npx tsc --noEmit`).

---

## Persona 3 — Strict Vision Judge (MAX 2 ITERATIONS)

1. Render ONLY the fast 6-frame inspection grid locally:
   ```bash
   node scripts/render-contact-sheet.mjs <slug>
   ```
2. Visually inspect `out/<slug>-contact-sheet.png` on:
   - **(a) Arabic Script Fidelity:** Zero disconnected letters, reversed words/numbers, or clipped glyphs.
   - **(b) TikTok Safe Zone Compliance:** Zero overlap with `top 150px`, `bottom 300px`, `right 140px`; `ProgressWhisperBar` cleanly seated at `top: 155px`.
   - **(c) Cutout, Dry-Ink & Contrast Separation:** Clean matte-trim cutouts without stray chunks/streaks, confident single-stroke dry-ink annotations (max 2–3 total), kinetic data accents legible, zero neon halos or sticker boxes.
   - **(d) Overall Score (`/10`):** Max **2 fix iterations** locally.
3. Record any newly discovered insight as a concise 1-line rule in `.roo/rules/lessons.md`.

---

## Cloud-First Zero-Touch Delivery (NEVER Render MP4 Locally)

1. **NEVER run local `npx remotion render` for MP4** — local dual-core CPU rendering is permanently forbidden.
2. Locally run ONLY fast checks: `npx tsc --noEmit`, `generate-voice.mjs <slug>`, `generate-assets.mjs <slug>` (if assets missing), and `render-contact-sheet.mjs <slug>`.
3. Automatically stage all project files, commit (`feat(video): render <slug>`), and `git push` to origin so `.github/workflows/render-video.yml` (preserving `.npmrc` `onnxruntime-node-install-cuda=skip` and cached Python 3.11 `XTTS-v2` + `faster-whisper`) automatically clones `public/voice/voice-ref.mp3` (if present), generates any missing assets, renders `1080x1920 @ 30fps` MP4 + cover poster, runs `node scripts/verify-output.mjs <slug>`, and uploads downloadable artifact `tiktok-video-<slug>` (14-day retention) without asking the user anything.
