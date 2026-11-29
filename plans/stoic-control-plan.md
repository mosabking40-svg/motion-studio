# Stoic Control - Epictetus (ثنائية التحكم - إبكتيتوس) Plan

## Overview
- **Duration**: 50 seconds (3000 frames @ 1080x1920 portrait 9:16, 60fps)
- **Directory**: `src/videos/stoic-control/`
- **Asset Directory**: `public/assets/stoic-control/`
- **Visual Style**: Deep obsidian background (#0A0A0A), 16mm film grain, stepped stop-motion physics (`Math.floor(frame / 5)` at 12fps equivalent), torn-paper cutouts, gold (#EAB308) & crimson (#DC2626) accents, Arabic RTL ransom-note typography with whole Arabic word wrapping.
- **TikTok Safe Zones**: `paddingTop: 150px`, `paddingBottom: 280px`, `paddingRight: 140px`, `paddingLeft: 60px`.

## Scene Breakdown (3000 frames total @ 60fps = 50s)
1. **Scene 01 (0s–6s / 0–360 frames)**: "أغلب توترك اليومي سببه إنك تحاول تتحكم في أشياء مش في يدك أصلاً."
   - Dramatic ransom-note hook reveal + B&W cutout hands pulling taut red strings over a classical marble bust.
2. **Scene 02 (6s–18s / 360–1080 frames)**: "قبل ألفي سنة، الفيلسوف الرواقي إبكتيتوس لخّص راحة البال في قاعدة واحدة: الحياة مقسومة لنصفين؛ أشياء تملكها.. وأشياء ما تملكهاش."
   - Split-screen torn-paper divider separating a glowing golden circle (inside control) from a dark shadowy chaos collage (outside control).
3. **Scene 03 (18s–30s / 1080–1800 frames)**: "رأي الناس فيك، نتيجة امتحان بعد ما سلّمت الورقة، أو تأخر رزق؛ كلها خارج دائرتك، والقلق عليها يحرق طاقتك بدون أي نتيجة."
   - Vintage ticking pocket watch, floating engraved eyes/whispers cutouts, and burning/fading paper scraps.
4. **Scene 04 (30s–43s / 1800–2580 frames)**: "التطبيق على أرض الواقع بسيط: كل ما تحس بضغط، اسأل نفسك: هل نقدر نغيّر النتيجة توا؟ لو لا، اسحب تركيزك فوراً في خطوتك الجاية وردّة فعلك."
   - Bold Arabic question card ("هل نقدر نغيّر النتيجة توا؟") transitioning into a radiant vintage brass compass and ascending paper stairs.
5. **Scene 05 (43s–50s / 2580–3000 frames)**: "بطّل تحارب الريح.. وركّز على توجيه شراعك."
   - Vintage sailing ship cutout riding torn-paper ocean waves toward a mustard-gold engraved sun, ending with a clean ransom-note takeaway card.

## Architecture & Components
- `src/videos/stoic-control/script.json`: JSON script with timings and Arabic voiceover/subtitles.
- `src/videos/stoic-control/components.tsx`: Shared UI elements (torn paper wrappers, ransom note text, stop-motion wrappers, background texture).
- `src/videos/stoic-control/Scene01.tsx` to `Scene05.tsx`: Modular scene files.
- `src/videos/stoic-control/MainComposition.tsx`: Sequence orchestration.
- `src/Root.tsx`: Composition registration for `stoic-control`.
- `fetch-assets.js`: Node script to fetch vector/image assets into `public/assets/stoic-control/`.
