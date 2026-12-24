import React, { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowUp02Icon,
  AtIcon,
  Cancel01Icon,
  CommandIcon,
  MagicWand01Icon,
  Edit02Icon,
  PlusSignIcon,
  SparklesIcon,
  SquareIcon,
} from "@hugeicons/core-free-icons";
import type { AtharBlueprint, AtharPillarTag } from "../../types/atharStudio";
import "./PromptBar.css";

export type PromptComposerMode = "manual" | "auto";

export interface PromptBarModelOption {
  key: AtharBlueprint;
  name: string;
  tag: string;
}

export interface PromptBarSourceOption {
  key: AtharPillarTag | "auto";
  label: string;
}

export interface PromptBarCommandOption {
  command: string;
  label: string;
  description: string;
}

export const ATHAR_PROMPT_MODELS: readonly PromptBarModelOption[] = [
  { key: "athar_tiktok_ar", name: "تيك توك 9:16", tag: "عمودي" },
  { key: "athar_youtube_ar", name: "يوتيوب 16:9", tag: "عرضي" },
];

export const ATHAR_PROMPT_SOURCES: readonly PromptBarSourceOption[] = [
  { key: "auto", label: "تلقائي (عقل أثر)" },
  { key: "money_psychology", label: "سيكولوجية المال" },
  { key: "decision_biases", label: "انحيازات القرار" },
  { key: "rare_cases", label: "حالات نادرة" },
  { key: "brain_habits", label: "عادات العقل" },
];

export const ATHAR_PROMPT_COMMANDS: readonly PromptBarCommandOption[] = [
  { command: "/تيك_توك", label: "تيك توك 9:16", description: "تحويل المسار إلى فيديو عمودي قصير" },
  { command: "/يوتيوب", label: "يوتيوب 16:9", description: "تحويل المسار إلى حلقة وثائقية عرضية" },
  { command: "/تلقائي", label: "صيد تلقائي", description: "تبديل المؤلف لوضع الصيد التلقائي" },
];

export const ATHAR_PROMPT_EFFORTS = ["سريع", "متوازن", "عميق", "أقصى عمق"] as const;

const PB_VERT_SRC = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Strict Athar Luxury Gold / Champagne fluted-glass WebGL2 fragment shader
const PB_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uPulse;
uniform float uIntensity;

void main() {
  vec2 uv = vUv;
  float flutes = 26.0;
  float wave = sin(uv.x * flutes + uTime * 0.65) * 0.5 + 0.5;
  float sweep = exp(-pow((uv.x - (0.5 + 0.36 * sin(uTime * 0.42))), 2.0) * 6.0);
  float edgeGlow = smoothstep(0.55, 0.0, length(uv - vec2(0.5, 0.05)) * 0.85);
  float shimmer = clamp(wave * 0.25 + sweep * 0.55 + edgeGlow * 0.35 + uPulse * 0.38, 0.0, 1.0);

  vec3 goldBase = vec3(0.45, 0.34, 0.14);
  vec3 champagne = vec3(0.98, 0.92, 0.78);
  vec3 color = mix(goldBase, champagne, clamp(shimmer * 0.72, 0.0, 1.0));
  float alpha = clamp((0.06 + shimmer * 0.16) * uIntensity, 0.0, 0.28);
  fragColor = vec4(color * alpha, alpha);
}
`;

export interface PromptBarProps {
  mode: PromptComposerMode;
  onModeChange: (mode: PromptComposerMode) => void;
  blueprint: AtharBlueprint;
  onBlueprintChange: (bp: AtharBlueprint) => void;
  pillar: AtharPillarTag | "auto";
  onPillarChange: (pillar: AtharPillarTag | "auto") => void;
  effortIndex?: number;
  onEffortChange?: (idx: number) => void;
  fastTest45s?: boolean;
  onFastTest45sChange?: (enabled: boolean) => void;
  busy?: boolean;
  disabled?: boolean;
  onStop?: () => void | Promise<void>;
  onSubmit: (payload: {
    mode: PromptComposerMode;
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
    effort: string;
    fast_test_45s?: boolean;
  }) => Promise<void> | void;
  background?: string;
  menuBackground?: string;
  color?: string;
  sparkColor?: string;
  className?: string;
}

export const PromptBar: React.FC<PromptBarProps> = ({
  mode,
  onModeChange,
  blueprint,
  onBlueprintChange,
  pillar,
  onPillarChange,
  effortIndex: controlledEffortIdx,
  onEffortChange,
  fastTest45s = false,
  onFastTest45sChange,
  busy = false,
  disabled: _disabled = false,
  onStop,
  onSubmit,
  background = "#121417",
  menuBackground = "#16191E",
  color = "#F3F0E8",
  sparkColor = "#C9A86A",
  className = "",
}) => {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [localEffortIdx, setLocalEffortIdx] = useState(3); // default 'أقصى عمق' for Athar luxury shader showcase
  const effortIdx = controlledEffortIdx ?? localEffortIdx;
  const setEffort = (idx: number) => {
    const clamped = Math.max(0, Math.min(ATHAR_PROMPT_EFFORTS.length - 1, idx));
    setLocalEffortIdx(clamped);
    onEffortChange?.(clamped);
  };

  const [openMenu, setOpenMenu] = useState<"model" | "source" | "command" | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const effortTrackRef = useRef<HTMLDivElement | null>(null);
  const draggingEffortRef = useRef(false);
  const pulseRef = useRef(0);

  const isMaxEffort = effortIdx === ATHAR_PROMPT_EFFORTS.length - 1;
  const currentModel =
    ATHAR_PROMPT_MODELS.find((m) => m.key === blueprint) || ATHAR_PROMPT_MODELS[0];
  const currentSource =
    ATHAR_PROMPT_SOURCES.find((s) => s.key === pillar) || ATHAR_PROMPT_SOURCES[0];

  const canSend = busy || mode === "auto" || draft.trim().length >= 4;

  const placeholder =
    mode === "auto"
      ? "وضع الصيد التلقائي — اضغط إرسال ليختار عقل أثر فكرة موثّقة جديدة، أو أضف توجيهاً اختيارياً..."
      : "اكتب فكرة الحلقة أو الموضوع الذي تريد إنتاجه...";

  // Close open dropdown menus when clicking outside
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  // Gold fluted-glass WebGL2 shader loop (active at maximum effort or gentle typing pulse)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (prefersReduced || !isMaxEffort) return;

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, PB_VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, PB_FRAG_SRC);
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
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(prog, "aPos");
    if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    }

    const uRes = gl.getUniformLocation(prog, "uResolution");
    const uTime = gl.getUniformLocation(prog, "uTime");
    const uPulse = gl.getUniformLocation(prog, "uPulse");
    const uIntensity = gl.getUniformLocation(prog, "uIntensity");

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    let rafId = 0;
    const t0 = performance.now();
    const draw = (now: number) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      pulseRef.current *= 0.92;
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - t0) * 0.001);
      gl.uniform1f(uPulse, pulseRef.current);
      gl.uniform1f(uIntensity, focused ? 1.15 : 0.85);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = window.requestAnimationFrame(draw);
    };
    rafId = window.requestAnimationFrame(draw);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    };
  }, [isMaxEffort, focused]);

  const applySlashCommand = (cmd: string) => {
    if (cmd === "/يوتيوب") {
      onBlueprintChange("athar_youtube_ar");
    } else if (cmd === "/تيك_توك") {
      onBlueprintChange("athar_tiktok_ar");
    } else if (cmd === "/تلقائي") {
      onModeChange("auto");
    }
    setDraft((prev) => prev.replace(/(?:^|\s)\/\S*$/, "").trimStart());
    setOpenMenu(null);
  };

  const handleTextChange = (val: string) => {
    pulseRef.current = 1.0;
    setDraft(val);
    if (val.endsWith("/")) {
      setOpenMenu("command");
    } else if (val.endsWith("@")) {
      setOpenMenu("source");
    } else if (openMenu === "command" && !val.includes("/")) {
      setOpenMenu(null);
    }
  };

  const handleTriggerSubmit = async () => {
    if (busy) {
      await onStop?.();
      return;
    }
    if (!canSend) return;
    const topicClean = draft.trim();
    const effortLabel = ATHAR_PROMPT_EFFORTS[effortIdx] || "متوازن";
    setOpenMenu(null);
    await onSubmit({
      mode,
      topic: topicClean,
      blueprint,
      ...(pillar !== "auto" ? { pillar_tag: pillar } : {}),
      effort: effortLabel,
      ...(fastTest45s ? { fast_test_45s: true } : {}),
    });
    if (mode === "manual") {
      setDraft("");
    }
  };

  // RTL-aware pointer calculation for the effort slider
  const updateEffortFromPointer = (clientX: number) => {
    const el = effortTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const isRtl =
      typeof window !== "undefined"
        ? window.getComputedStyle(el).direction === "rtl"
        : true;
    const rawRatio = (clientX - rect.left) / rect.width;
    const directedRatio = isRtl ? 1 - rawRatio : rawRatio;
    const clamped = Math.max(0, Math.min(0.9999, directedRatio));
    const idx = Math.floor(clamped * ATHAR_PROMPT_EFFORTS.length);
    setEffort(idx);
  };

  const thumbWidthPct = 100 / ATHAR_PROMPT_EFFORTS.length;
  const thumbStartPct = effortIdx * thumbWidthPct;

  return (
    <div ref={rootRef} dir="rtl" className={`prompt-bar-wrapper ${className}`.trim()}>
      {/* Dual Mode Switcher directly above PromptBar */}
      <div
        role="tablist"
        aria-label="وضع إنشاء الفكرة والإنتاج"
        className="prompt-bar-mode-tabs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "manual"}
          data-active={mode === "manual" ? "true" : "false"}
          data-prompt-mode="manual"
          onClick={() => onModeChange("manual")}
          className="prompt-bar-mode-tab"
        >
          <HugeiconsIcon icon={Edit02Icon} size={15} strokeWidth={1.9} />
          <span>موضوع من عندي</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === "auto"}
          data-active={mode === "auto" ? "true" : "false"}
          data-prompt-mode="auto"
          onClick={() => onModeChange("auto")}
          className="prompt-bar-mode-tab"
        >
          <HugeiconsIcon icon={MagicWand01Icon} size={15} strokeWidth={1.9} />
          <span>موضوع تلقائي</span>
        </button>
      </div>

      {/* Hero Composer Bar */}
      <div
        className="prompt-bar-shell"
        data-focused={focused ? "true" : "false"}
        data-max-effort={isMaxEffort ? "true" : "false"}
        data-testid="athar-prompt-bar"
        style={
          {
            "--pb-bg": background,
            "--pb-menu-bg": menuBackground,
            "--pb-ink": color,
            "--pb-gold": sparkColor,
          } as React.CSSProperties
        }
      >
        <canvas ref={canvasRef} className="prompt-bar-shader prompt-bar__light" aria-hidden="true" />

        <div className="prompt-bar-inner">
          {/* Active Pillar / Effort Chips */}
          {pillar !== "auto" || mode === "auto" ? (
            <div className="prompt-bar-chips prompt-bar__chips">
              {mode === "auto" ? (
                <span className="prompt-bar-chip">
                  <HugeiconsIcon icon={SparklesIcon} size={13} strokeWidth={2} />
                  <span>صيد تلقائي ذكي</span>
                </span>
              ) : null}

              {pillar !== "auto" ? (
                <span className="prompt-bar-chip">
                  <span>{currentSource.label}</span>
                  <button
                    type="button"
                    aria-label="إزالة اختيار المسار التحريري"
                    onClick={() => onPillarChange("auto")}
                  >
                    <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2.2} />
                  </button>
                </span>
              ) : null}
            </div>
          ) : null}

          <textarea
            value={draft}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!busy) {
                  void handleTriggerSubmit();
                }
              }
            }}
            placeholder={placeholder}
            rows={2}
            className="prompt-bar-textarea prompt-bar__input"
            aria-label={mode === "auto" ? "توجيه الصيد التلقائي" : "اكتب فكرة الحلقة"}
          />

          <div className="prompt-bar-footer prompt-bar__bar">
            {/* Left/Start Controls: Pillar Picker (+/@), Slash Commands (/), Format Picker, Effort Slider */}
            <div className="prompt-bar-controls">
              {/* + Source / Pillar Menu */}
              <div className="prompt-bar-menu-anchor">
                <button
                  type="button"
                  title="اختيار الركيزة التحريرية (@)"
                  aria-label="اختيار الركيزة التحريرية"
                  onClick={() => setOpenMenu((m) => (m === "source" ? null : "source"))}
                  className="prompt-bar-btn prompt-bar-btn-icon"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2.1} />
                </button>

                {openMenu === "source" ? (
                  <div className="prompt-bar-menu" role="menu" aria-label="الركائز التحريرية">
                    <div className="prompt-bar-menu-title flex items-center gap-1.5">
                      <HugeiconsIcon icon={AtIcon} size={12} strokeWidth={2} />
                      <span>الركيزة التحريرية</span>
                    </div>
                    {ATHAR_PROMPT_SOURCES.map((src) => (
                      <button
                        key={src.key}
                        type="button"
                        role="menuitem"
                        data-active={pillar === src.key ? "true" : "false"}
                        onClick={() => {
                          onPillarChange(src.key);
                          setDraft((prev) => prev.replace(/(?:^|\s)@\S*$/, "").trimStart());
                          setOpenMenu(null);
                        }}
                        className="prompt-bar-menu-item"
                      >
                        <span>{src.label}</span>
                        {pillar === src.key ? (
                          <span className="prompt-bar-tag">مفعّل</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* / Quick Commands Menu */}
              <div className="prompt-bar-menu-anchor">
                <button
                  type="button"
                  title="أوامر أثر السريعة (/)"
                  aria-label="أوامر أثر السريعة"
                  onClick={() => setOpenMenu((m) => (m === "command" ? null : "command"))}
                  className="prompt-bar-btn prompt-bar-btn-icon"
                >
                  <HugeiconsIcon icon={CommandIcon} size={15} strokeWidth={2} />
                </button>

                {openMenu === "command" ? (
                  <div className="prompt-bar-menu" role="menu" aria-label="أوامر سريعة">
                    <div className="prompt-bar-menu-title">أوامر سريعة</div>
                    {ATHAR_PROMPT_COMMANDS.map((cmd) => (
                      <button
                        key={cmd.command}
                        type="button"
                        role="menuitem"
                        onClick={() => applySlashCommand(cmd.command)}
                        className="prompt-bar-menu-item"
                      >
                        <div>
                          <div className="font-bold">{cmd.label}</div>
                          <div className="text-[11px] text-[#8E939C]">{cmd.description}</div>
                        </div>
                        <span className="prompt-bar-tag athar-mono">{cmd.command}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Format / Model Picker (TikTok 9:16 vs YouTube 16:9) */}
              <div className="prompt-bar-menu-anchor">
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === "model" ? null : "model"))}
                  className="prompt-bar-btn"
                  aria-label="اختيار صيغة الفيديو"
                >
                  <span>{currentModel.name}</span>
                  <span className="prompt-bar-tag">{currentModel.tag}</span>
                  <HugeiconsIcon icon={ArrowDown01Icon} size={14} strokeWidth={2} />
                </button>

                {openMenu === "model" ? (
                  <div className="prompt-bar-menu" role="menu" aria-label="صيغ الفيديو">
                    <div className="prompt-bar-menu-title">مسار الإنتاج والصيغة</div>
                    {ATHAR_PROMPT_MODELS.map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        role="menuitem"
                        data-active={blueprint === m.key ? "true" : "false"}
                        onClick={() => {
                          onBlueprintChange(m.key);
                          setOpenMenu(null);
                        }}
                        className="prompt-bar-menu-item"
                      >
                        <span>{m.name}</span>
                        <span className="prompt-bar-tag">{m.tag}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Fast 45s Documentary Test Mode Toggle */}
              {onFastTest45sChange ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={fastTest45s}
                  data-testid="fast-test-45s-toggle"
                  onClick={() => onFastTest45sChange(!fastTest45s)}
                  className="prompt-bar-btn"
                  style={
                    fastTest45s
                      ? {
                          borderColor: "rgba(212, 175, 55, 0.72)",
                          backgroundColor: "rgba(212, 175, 55, 0.18)",
                          color: "#F2D578",
                        }
                      : undefined
                  }
                  title="توليد اختبار وثائقي مكثف مدته 45 ثانية (10–12 لقطة سريعة)"
                >
                  <span>اختبار سريع (45 ثانية)</span>
                </button>
              ) : null}

              {/* Production Depth Slider (RTL Pointer-Aware) */}
              <div
                ref={effortTrackRef}
                role="slider"
                aria-label="عمق الإنتاج"
                aria-valuemin={0}
                aria-valuemax={ATHAR_PROMPT_EFFORTS.length - 1}
                aria-valuenow={effortIdx}
                aria-valuetext={ATHAR_PROMPT_EFFORTS[effortIdx]}
                tabIndex={0}
                className="prompt-bar-effort"
                onPointerDown={(e) => {
                  const targetEl = e.target as HTMLElement | null;
                  if (targetEl?.closest?.(".prompt-bar-effort-step")) {
                    return;
                  }
                  draggingEffortRef.current = true;
                  updateEffortFromPointer(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (draggingEffortRef.current) {
                    updateEffortFromPointer(e.clientX);
                  }
                }}
                onPointerUp={() => {
                  draggingEffortRef.current = false;
                }}
                onPointerCancel={() => {
                  draggingEffortRef.current = false;
                }}
              >
                <span
                  aria-hidden="true"
                  className="prompt-bar-effort-thumb"
                  style={{
                    width: `calc(${thumbWidthPct.toFixed(2)}% - 4px)`,
                    insetInlineStart: `calc(${thumbStartPct.toFixed(2)}% + 2px)`,
                  }}
                />
                {ATHAR_PROMPT_EFFORTS.map((label, idx) => (
                  <button
                    key={label}
                    type="button"
                    data-active={effortIdx === idx ? "true" : "false"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEffort(idx);
                    }}
                    className="prompt-bar-effort-step"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Morphing Send / Busy Stop Tile (clickable while busy to call onStop immediately) */}
            <button
              type="button"
              disabled={!canSend}
              data-busy={busy ? "true" : "false"}
              data-testid="prompt-bar-submit"
              aria-label={busy ? "إيقاف المتابعة وفتح التحكم (قيد التنفيذ)" : mode === "auto" ? "بدء الصيد التلقائي" : "بدء الإنتاج"}
              title={busy ? "اضغط لإيقاف المتابعة وفتح أدوات التحكم" : undefined}
              onClick={() => void handleTriggerSubmit()}
              className="prompt-bar-send"
            >
              {busy ? (
                <>
                  <HugeiconsIcon icon={SquareIcon} size={14} strokeWidth={2.2} />
                  <span>قيد التنفيذ</span>
                </>
              ) : (
                <>
                  <span>{mode === "auto" ? "تشغيل تلقائي" : "إنتاج"}</span>
                  <HugeiconsIcon icon={ArrowUp02Icon} size={16} strokeWidth={2.2} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PromptBar;
