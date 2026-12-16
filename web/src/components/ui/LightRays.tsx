import React, { useEffect, useRef } from "react";
import "./LightRays.css";

export type LightRaysOrigin =
  | "top-center"
  | "top-left"
  | "top-right"
  | "left"
  | "right"
  | "bottom-center"
  | "bottom-left"
  | "bottom-right";

export interface LightRaysProps {
  raysOrigin?: LightRaysOrigin;
  raysColor?: string;
  raysSpeed?: number;
  lightSpread?: number;
  rayLength?: number;
  pulsating?: boolean;
  fadeDistance?: number;
  saturation?: number;
  followMouse?: boolean;
  mouseInfluence?: number;
  noiseAmount?: number;
  distortion?: number;
  opacity?: number;
  glow?: number;
  haze?: number;
  atmosphere?: number;
  className?: string;
  style?: React.CSSProperties;
}

function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [0.788, 0.659, 0.416]; // #C9A86A
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

function getOriginAndDirection(
  origin: LightRaysOrigin,
  w: number,
  h: number,
): { anchor: [number, number]; dir: [number, number] } {
  const outside = 0.2;
  switch (origin) {
    case "top-left":
      return { anchor: [0, -outside * h], dir: [0, 1] };
    case "top-right":
      return { anchor: [w, -outside * h], dir: [0, 1] };
    case "left":
      return { anchor: [-outside * w, 0.5 * h], dir: [1, 0] };
    case "right":
      return { anchor: [(1 + outside) * w, 0.5 * h], dir: [-1, 0] };
    case "bottom-left":
      return { anchor: [0, (1 + outside) * h], dir: [0, -1] };
    case "bottom-right":
      return { anchor: [w, (1 + outside) * h], dir: [0, -1] };
    case "bottom-center":
      return { anchor: [0.5 * w, (1 + outside) * h], dir: [0, -1] };
    case "top-center":
    default:
      return { anchor: [0.5 * w, -outside * h], dir: [0, 1] };
  }
}

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 iResolution;
uniform float iTime;
uniform vec2 uRayPos;
uniform vec2 uRayDir;
uniform vec3 uRaysColor;
uniform float uRaysSpeed;
uniform float uLightSpread;
uniform float uRayLength;
uniform float uPulsating;
uniform float uFadeDistance;
uniform float uSaturation;
uniform vec2 uMousePos;
uniform float uMouseInfluence;
uniform float uNoiseAmount;
uniform float uDistortion;
uniform float uOpacity;
uniform float uGlow;
uniform float uHaze;
uniform float uAtmosphere;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float rayStrength(vec2 raySource, vec2 rayRefDir, vec2 coord, float seedA, float seedB, float speed) {
  vec2 sourceToCoord = coord - raySource;
  float dist = length(sourceToCoord);
  vec2 dirNorm = dist > 0.0001 ? sourceToCoord / dist : rayRefDir;

  float cosAngle = dot(dirNorm, rayRefDir);
  float distortedAngle = cosAngle + uDistortion * sin(iTime * 2.0 + dist * 0.01) * 0.2;
  float spreadFactor = pow(max(distortedAngle, 0.0), 1.0 / max(uLightSpread, 0.001));

  float maxDistance = iResolution.x * uRayLength;
  float lengthFalloff = clamp((maxDistance - dist) / max(maxDistance, 1.0), 0.0, 1.0);
  float fadeFalloff = clamp((iResolution.x * uFadeDistance - dist) / max(iResolution.x * uFadeDistance, 1.0), 0.25, 1.0);
  float pulse = uPulsating > 0.5 ? (0.85 + 0.15 * sin(iTime * speed * 3.0)) : 1.0;

  float baseStrength = clamp(
    (0.45 + 0.15 * sin(distortedAngle * seedA + iTime * speed)) +
    (0.30 + 0.20 * cos(-distortedAngle * seedB + iTime * speed)),
    0.0,
    1.0
  );

  return baseStrength * lengthFalloff * fadeFalloff * spreadFactor * pulse;
}

void main() {
  vec2 coord = vec2(gl_FragCoord.x, iResolution.y - gl_FragCoord.y);

  vec2 finalDir = uRayDir;
  if (uMouseInfluence > 0.0) {
    vec2 mouseScreen = uMousePos * iResolution.xy;
    vec2 mDir = normalize(mouseScreen - uRayPos + vec2(0.0001));
    finalDir = normalize(mix(uRayDir, mDir, uMouseInfluence));
  }

  float r1 = rayStrength(uRayPos, finalDir, coord, 36.2214, 21.11349, 1.5 * uRaysSpeed);
  float r2 = rayStrength(uRayPos, finalDir, coord, 22.3991, 18.0234, 1.1 * uRaysSpeed);
  float rayVal = clamp(r1 * 0.54 + r2 * 0.46, 0.0, 1.0);

  if (uNoiseAmount > 0.0) {
    float n = hash21(coord * 0.015 + iTime * 0.12);
    rayVal *= mix(1.0, 0.65 + 0.35 * n, uNoiseAmount);
  }

  float distNorm = clamp(length(coord - uRayPos) / max(length(iResolution), 1.0), 0.0, 1.0);
  float hazeWash = uHaze * exp(-distNorm * 2.1) * 0.45;
  float glowCore = uGlow * pow(rayVal, 1.35) * 0.55;
  float brightness = 1.0 - (coord.y / max(iResolution.y, 1.0));

  vec3 warmGoldTint = vec3(
    uRaysColor.r * (0.28 + brightness * 0.86),
    uRaysColor.g * (0.24 + brightness * 0.82),
    uRaysColor.b * (0.18 + brightness * 0.72)
  );
  // Only blend subtle champagne atmosphere when explicitly requested (atmosphere=0 preserves pure warm #C9A86A gold)
  vec3 champagne = vec3(0.96, 0.90, 0.76);
  vec3 col = mix(warmGoldTint, champagne, clamp(uAtmosphere * distNorm * 0.35, 0.0, 0.35));

  if (abs(uSaturation - 1.0) > 0.001) {
    float gray = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(gray), col, uSaturation);
  }

  float alpha = clamp((rayVal * 0.85 + glowCore + hazeWash) * uOpacity, 0.0, 1.0);
  fragColor = vec4(col * alpha, alpha);
}
`;

export const LightRays: React.FC<LightRaysProps> = ({
  raysOrigin = "top-center",
  raysColor = "#C9A86A",
  raysSpeed = 0.7,
  lightSpread = 0.55,
  rayLength = 2.8,
  pulsating = false,
  fadeDistance = 1.05,
  saturation = 1.0,
  followMouse = true,
  mouseInfluence = 0.1,
  noiseAmount = 0.0,
  distortion = 0.0,
  opacity = 0.36,
  glow = 0.55,
  haze = 0.25,
  atmosphere = 0,
  className = "",
  style,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    raysOrigin,
    raysColor,
    raysSpeed,
    lightSpread,
    rayLength,
    pulsating,
    fadeDistance,
    saturation,
    followMouse,
    mouseInfluence,
    noiseAmount,
    distortion,
    opacity,
    glow,
    haze,
    atmosphere,
  });
  propsRef.current = {
    raysOrigin,
    raysColor,
    raysSpeed,
    lightSpread,
    rayLength,
    pulsating,
    fadeDistance,
    saturation,
    followMouse,
    mouseInfluence,
    noiseAmount,
    distortion,
    opacity,
    glow,
    haze,
    atmosphere,
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const compileShader = (type: number, source: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(prog, "aPos");
    if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    }

    const loc = {
      iResolution: gl.getUniformLocation(prog, "iResolution"),
      iTime: gl.getUniformLocation(prog, "iTime"),
      uRayPos: gl.getUniformLocation(prog, "uRayPos"),
      uRayDir: gl.getUniformLocation(prog, "uRayDir"),
      uRaysColor: gl.getUniformLocation(prog, "uRaysColor"),
      uRaysSpeed: gl.getUniformLocation(prog, "uRaysSpeed"),
      uLightSpread: gl.getUniformLocation(prog, "uLightSpread"),
      uRayLength: gl.getUniformLocation(prog, "uRayLength"),
      uPulsating: gl.getUniformLocation(prog, "uPulsating"),
      uFadeDistance: gl.getUniformLocation(prog, "uFadeDistance"),
      uSaturation: gl.getUniformLocation(prog, "uSaturation"),
      uMousePos: gl.getUniformLocation(prog, "uMousePos"),
      uMouseInfluence: gl.getUniformLocation(prog, "uMouseInfluence"),
      uNoiseAmount: gl.getUniformLocation(prog, "uNoiseAmount"),
      uDistortion: gl.getUniformLocation(prog, "uDistortion"),
      uOpacity: gl.getUniformLocation(prog, "uOpacity"),
      uGlow: gl.getUniformLocation(prog, "uGlow"),
      uHaze: gl.getUniformLocation(prog, "uHaze"),
      uAtmosphere: gl.getUniformLocation(prog, "uAtmosphere"),
    };

    let width = 1;
    let height = 1;
    const dprCap = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width * dprCap));
      height = Math.max(1, Math.round(rect.height * dprCap));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };
    resize();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(container);

    const mouse = { x: 0.5, y: 0.35, tx: 0.5, ty: 0.35 };
    const onPointerMove = (ev: PointerEvent) => {
      if (!propsRef.current.followMouse) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      mouse.tx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      mouse.ty = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    let isVisible = true;
    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries[0]?.isIntersecting ?? true;
            },
            { threshold: 0.01 },
          )
        : null;
    io?.observe(container);

    let rafId = 0;
    const startMs = performance.now();

    const renderFrame = (nowMs: number) => {
      const hidden = typeof document !== "undefined" && document.hidden;
      if (!isVisible || hidden) {
        rafId = 0;
        return;
      }

      const cur = propsRef.current;
      mouse.x += (mouse.tx - mouse.x) * 0.08;
      mouse.y += (mouse.ty - mouse.y) * 0.08;

      const { anchor, dir } = getOriginAndDirection(cur.raysOrigin, width, height);
      const rgb = hexToRgbNormalized(cur.raysColor);
      const tSec = prefersReducedMotion ? 1.2 : (nowMs - startMs) * 0.001;

      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.uniform2f(loc.iResolution, width, height);
      gl.uniform1f(loc.iTime, tSec);
      gl.uniform2f(loc.uRayPos, anchor[0], anchor[1]);
      gl.uniform2f(loc.uRayDir, dir[0], dir[1]);
      gl.uniform3f(loc.uRaysColor, rgb[0], rgb[1], rgb[2]);
      gl.uniform1f(loc.uRaysSpeed, cur.raysSpeed);
      gl.uniform1f(loc.uLightSpread, cur.lightSpread);
      gl.uniform1f(loc.uRayLength, cur.rayLength);
      gl.uniform1f(loc.uPulsating, cur.pulsating ? 1 : 0);
      gl.uniform1f(loc.uFadeDistance, cur.fadeDistance);
      gl.uniform1f(loc.uSaturation, cur.saturation);
      gl.uniform2f(loc.uMousePos, mouse.x, mouse.y);
      gl.uniform1f(loc.uMouseInfluence, cur.followMouse ? cur.mouseInfluence : 0);
      gl.uniform1f(loc.uNoiseAmount, cur.noiseAmount);
      gl.uniform1f(loc.uDistortion, cur.distortion);
      gl.uniform1f(loc.uOpacity, cur.opacity);
      gl.uniform1f(loc.uGlow, cur.glow);
      gl.uniform1f(loc.uHaze, cur.haze);
      gl.uniform1f(loc.uAtmosphere, cur.atmosphere);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const startLoop = () => {
      if (!rafId && isVisible && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const onVisibility = () => {
      if (document.hidden && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        startLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    startLoop();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      io?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-component="LightRays"
      className={`light-rays-container ${className}`.trim()}
      data-rays-color={raysColor}
      data-atmosphere={String(atmosphere)}
      style={style}
    >
      <canvas ref={canvasRef} className="light-rays-canvas" />
    </div>
  );
};

export default LightRays;
