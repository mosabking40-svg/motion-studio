# Plato Greece Video Plan

## 1. Directory Structure
Create the following directory structure:
- `src/videos/plato-greece/`
  - `script.json`
  - `MainComposition.tsx`
  - `Scene01.tsx`
  - `Scene02.tsx`
  - `Scene03.tsx`
  - `Scene04.tsx`
  - `Scene05.tsx`

## 2. `src/videos/plato-greece/script.json` Content

```json
{
  "title": "أفلاطون وأسطورة الكهف",
  "durationInFrames": 3600,
  "fps": 60,
  "width": 1920,
  "height": 1080,
  "scenes": [
    {
      "name": "Scene 01",
      "startFrame": 0,
      "endFrame": 720,
      "script": "في قلب أثينا القديمة.. حيث وُلدت الفلسفة"
    },
    {
      "name": "Scene 02",
      "startFrame": 720,
      "endFrame": 1440,
      "script": "أفلاطون.. التلميذ الذي حوّل أفكار سقراط إلى خلود"
    },
    {
      "name": "Scene 03",
      "startFrame": 1440,
      "endFrame": 2160,
      "script": "أسطورة الكهف: هل ما نراه حقيقة أم مجرد ظلال؟"
    },
    {
      "name": "Scene 04",
      "startFrame": 2160,
      "endFrame": 2880,
      "script": "الخروج من الظلام نحو شمس المعرفة والحقيقة"
    },
    {
      "name": "Scene 05",
      "startFrame": 2880,
      "endFrame": 3600,
      "script": "أكاديمية أثينا.. إرثٌ لا يزال يُنير عقول العالم"
    }
  ]
}
```

## 3. Placeholder Scene Components and `MainComposition.tsx`

### `src/videos/plato-greece/MainComposition.tsx`

```tsx
import { Composition } from 'remotion';
import { Scene01 } from './Scene01';
import { Scene02 } from './Scene02';
import { Scene03 } from './Scene03';
import { Scene04 } from './Scene04';
import { Scene05 } from './Scene05';
import script from './script.json';

export const PlatoGreeceComposition: React.FC = () => {
  return (
    <Composition
      id="plato-greece"
      durationInFrames={script.durationInFrames}
      fps={script.fps}
      width={script.width}
      height={script.height}
      component={() => (
        <>
          {/* Implement global styles here */}
          {/* 16mm film grain, subtle vertical scratches, center paper-fold texture, deep black canvas (#0A0A0A) */}
          <Scene01 />
          <Scene02 />
          <Scene03 />
          <Scene04 />
          <Scene05 />
        </>
      )}
      defaultProps={{}}
    />
  );
};
```

### `src/videos/plato-greece/Scene01.tsx` (and similar for Scene02-05)

```tsx
import React from 'react';
import { AbsoluteFill, useVideoConfig, useCurrentFrame } from 'remotion';
import script from './script.json';

export const Scene01: React.FC = () => {
  const videoConfig = useVideoConfig();
  const frame = useCurrentFrame();
  const scene = script.scenes[0]; // Adjust index for each scene

  // Implement stepped stop-motion physics
  const steppedFrame = Math.floor(frame / 5); // Locks motion updates to 12fps (60fps / 5)

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0A0A0A',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        fontSize: 50,
        color: 'white',
      }}
    >
      <p>Scene 01: {scene.script}</p>
      <p>Frame: {steppedFrame}</p>
    </AbsoluteFill>
  );
};
```

## 4. Register `plato-greece` composition in `src/Root.tsx`

Add the following import and component to `src/Root.tsx`:

```tsx
import { PlatoGreeceComposition } from './videos/plato-greece/MainComposition';

// Inside <Root> component or similar:
<PlatoGreeceComposition />
```

## 5. Execution Workflow

1.  **Architect Mode (Current):**
    *   Create this `plans/plato-greece-plan.md` file.
    *   Get user approval for the plan.
    *   Switch to `Code` mode.
2.  **Code Mode:**
    *   Create the `src/videos/plato-greece/` directory.
    *   Create `src/videos/plato-greece/script.json`.
    *   Create `src/videos/plato-greece/MainComposition.tsx` and placeholder `Scene01.tsx` through `Scene05.tsx`.
    *   Register `PlatoGreeceComposition` in `src/Root.tsx`.
    *   Run a Node script to fetch real public-domain images from Wikimedia Commons API (Greek statues, Parthenon/Acropolis, vintage sun engraving, clouds, roses) into `public/assets/plato-greece/`, with clean inline SVG/CSS fallbacks.
    *   Build all 5 scenes with zero placeholders, including visual styles:
        *   Deep black canvas (#0A0A0A) with 16mm film grain, subtle vertical scratches, and center paper-fold texture.
        *   Stepped stop-motion physics (lock motion updates to 12fps via `Math.floor(frame / 5)`).
        *   Torn-paper `clip-path` cutouts with layered `drop-shadow` depth, mixing high-contrast B&W Greek sculptures/engravings with vibrant gold, crimson, and olive-green accents.
        *   Arabic RTL ransom-note magazine cutout titles (each word/phrase inside slightly tilted colored paper strips) + clean high-contrast Arabic subtitles.
    *   Run `npx tsc --noEmit` until exit code is 0.
    *   Render 3 half-scale preview stills:
        *   `npx remotion still plato-greece out/plato-greece-f1.png --frame=180 --scale=0.5`
        *   `npx remotion still plato-greece out/plato-greece-f2.png --frame=1500 --scale=0.5`
        *   `npx remotion still plato-greece out/plato-greece-f3.png --frame=3000 --scale=0.5`
3.  **Stop after rendering the 3 preview PNGs** for user to switch to `Vision` mode for visual inspection and final `out/plato-greece.mp4` rendering.
