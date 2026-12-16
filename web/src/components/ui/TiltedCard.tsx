import React, { useEffect, useRef, useState } from "react";
import "./TiltedCard.css";

export interface TiltedCardLayerProps {
  depth?: number;
  offsetX?: number;
  offsetY?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export const TiltedCardLayer: React.FC<TiltedCardLayerProps> = ({
  depth = 28,
  offsetX = 0,
  offsetY = 0,
  className = "",
  style,
  children,
}) => (
  <div
    className={`tilted-card__layer ${className}`.trim()}
    style={{
      transform: `translate3d(${offsetX}px, ${offsetY}px, ${depth}px)`,
      ...style,
    }}
  >
    {children}
  </div>
);

export interface TiltedCardProps {
  imageSrc?: string | null;
  altText?: string;
  captionText?: string;
  aspectRatio?: "9:16" | "16:9";
  width?: number | string;
  height?: number | string;
  rotateAmplitude?: number;
  scaleOnHover?: number;
  glare?: number;
  glareColor?: string;
  shadow?: number;
  ring?: boolean;
  showTooltip?: boolean;
  gyroscope?: boolean;
  borderRadius?: number;
  backContent?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  onFlipChange?: (flipped: boolean) => void;
}

export const TiltedCard: React.FC<TiltedCardProps> = ({
  imageSrc,
  altText = "غلاف الحلقة",
  captionText,
  aspectRatio = "9:16",
  width,
  height,
  rotateAmplitude = 10,
  scaleOnHover = 1.04,
  glare = 0.45,
  glareColor = "#C9A86A",
  shadow = 0.6,
  ring = true,
  showTooltip = true,
  gyroscope = true,
  borderRadius = 18,
  backContent,
  children,
  className = "",
  style,
  onFlipChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glareRef = useRef<HTMLDivElement | null>(null);
  const captionRef = useRef<HTMLDivElement | null>(null);

  const [hovered, setHovered] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageSrc]);

  const targetRef = useRef({ rx: 0, ry: 0, scale: 1, gx: 50, gy: 50, tx: 0, ty: 0 });
  const currentRef = useRef({ rx: 0, ry: 0, scale: 1, gx: 50, gy: 50, tx: 0, ty: 0 });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let rafId = 0;

    const tick = () => {
      const t = targetRef.current;
      const c = currentRef.current;
      const k = prefersReduced ? 1 : 0.14;
      c.rx += (t.rx - c.rx) * k;
      c.ry += (t.ry - c.ry) * k;
      c.scale += (t.scale - c.scale) * k;
      c.gx += (t.gx - c.gx) * k;
      c.gy += (t.gy - c.gy) * k;
      c.tx += (t.tx - c.tx) * k;
      c.ty += (t.ty - c.ty) * k;

      if (stageRef.current) {
        stageRef.current.style.transform = `rotateX(${c.rx.toFixed(2)}deg) rotateY(${c.ry.toFixed(2)}deg) scale(${c.scale.toFixed(4)})`;
      }
      if (glareRef.current) {
        glareRef.current.style.background = `radial-gradient(circle at ${c.gx.toFixed(1)}% ${c.gy.toFixed(1)}%, ${glareColor}55 0%, ${glareColor}1A 35%, transparent 72%)`;
      }
      if (captionRef.current) {
        captionRef.current.style.transform = `translate3d(${c.tx.toFixed(1)}px, ${c.ty.toFixed(1)}px, 0px)`;
      }

      const settled =
        Math.abs(t.rx - c.rx) < 0.02 &&
        Math.abs(t.ry - c.ry) < 0.02 &&
        Math.abs(t.scale - c.scale) < 0.001;
      if (!settled && !prefersReduced) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const startAnim = () => {
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    };

    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (!gyroscope || flipped) return;
      const beta = typeof ev.beta === "number" ? ev.beta : 0;
      const gamma = typeof ev.gamma === "number" ? ev.gamma : 0;
      const rx = Math.max(-rotateAmplitude, Math.min(rotateAmplitude, (beta - 45) * 0.25));
      const ry = Math.max(-rotateAmplitude, Math.min(rotateAmplitude, gamma * 0.25));
      targetRef.current.rx = -rx;
      targetRef.current.ry = ry;
      startAnim();
    };

    if (gyroscope) {
      window.addEventListener("deviceorientation", onOrientation, { passive: true });
    }

    startAnim();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (gyroscope) {
        window.removeEventListener("deviceorientation", onOrientation);
      }
    };
  }, [flipped, glareColor, gyroscope, rotateAmplitude]);

  const resolvedWidth =
    width !== undefined ? width : aspectRatio === "16:9" ? 420 : 240;
  const resolvedHeight =
    height !== undefined ? height : aspectRatio === "16:9" ? 236 : 426;

  const scheduleSpringUpdate = () => {
    const t = targetRef.current;
    const c = currentRef.current;
    if (stageRef.current) {
      stageRef.current.style.transform = `rotateX(${((c.rx + t.rx) * 0.5).toFixed(2)}deg) rotateY(${((c.ry + t.ry) * 0.5).toFixed(2)}deg) scale(${t.scale.toFixed(4)})`;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || flipped) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    targetRef.current.rx = (0.5 - py) * 2 * rotateAmplitude;
    targetRef.current.ry = (px - 0.5) * 2 * rotateAmplitude;
    targetRef.current.scale = scaleOnHover;
    targetRef.current.gx = px * 100;
    targetRef.current.gy = py * 100;
    targetRef.current.tx = e.clientX - rect.left + 12;
    targetRef.current.ty = e.clientY - rect.top - 34;
    scheduleSpringUpdate();

    if (glareRef.current) {
      glareRef.current.style.background = `radial-gradient(circle at ${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%, ${glareColor}59 0%, ${glareColor}18 35%, transparent 72%)`;
    }
    if (captionRef.current) {
      captionRef.current.style.transform = `translate3d(${(e.clientX - rect.left + 12).toFixed(1)}px, ${(e.clientY - rect.top - 34).toFixed(1)}px, 0px)`;
    }
  };

  const handlePointerEnter = () => {
    setHovered(true);
    targetRef.current.scale = flipped ? 1 : scaleOnHover;
    scheduleSpringUpdate();
  };

  const handlePointerLeave = () => {
    setHovered(false);
    targetRef.current.rx = 0;
    targetRef.current.ry = 0;
    targetRef.current.scale = 1;
    if (stageRef.current) {
      stageRef.current.style.transform = "rotateX(0deg) rotateY(0deg) scale(1)";
    }
  };

  const toggleFlip = (e: React.SyntheticEvent) => {
    if (!backContent) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && targetEl.closest("button, a, input, textarea")) {
      return;
    }
    setFlipped((prev) => {
      const next = !prev;
      onFlipChange?.(next);
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!backContent) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleFlip(e);
    }
  };

  const hasValidImage = Boolean(imageSrc && !imgFailed);

  return (
    <div
      ref={containerRef}
      role={backContent ? "button" : undefined}
      tabIndex={backContent ? 0 : undefined}
      aria-label={backContent ? `${altText} — اضغط لعرض وصف الحلقة` : altText}
      aria-pressed={backContent ? flipped : undefined}
      data-component="TiltedCard"
      data-aspect-ratio={aspectRatio}
      data-glare-color={glareColor}
      className={`tilted-card ${className}`.trim()}
      style={{
        width: resolvedWidth,
        maxWidth: "100%",
        height: resolvedHeight,
        ...style,
      }}
      onPointerMove={handlePointerMove}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onClick={toggleFlip}
      onKeyDown={handleKeyDown}
    >
      <div className={`tilted-card__flip ${flipped ? "tilted-card__flip--flipped" : ""}`}>
        <div
          ref={stageRef}
          className="tilted-card__stage"
          style={{
            borderRadius,
            boxShadow: `0 ${Math.round(24 * shadow)}px ${Math.round(52 * shadow)}px -14px rgba(0,0,0,${Math.min(0.92, 0.55 + shadow * 0.45).toFixed(2)})`,
          }}
        >
          <div className="tilted-card__face" style={{ borderRadius }}>
            {hasValidImage ? (
              <img
                src={imageSrc || ""}
                alt={altText}
                className="tilted-card__media"
                onError={() => setImgFailed(true)}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center bg-gradient-to-br from-[#16191E] via-[#121417] to-[#0A0B0D]">
                <div className="w-12 h-0.5 bg-[#C9A86A]/60 mb-3" />
                <div className="text-xs font-bold text-[#C9A86A] tracking-wide mb-1.5">
                  أرشيف أثر • {aspectRatio}
                </div>
                <div className="text-sm font-bold text-[#F3F0E8] line-clamp-3 leading-relaxed">
                  {altText}
                </div>
                <div className="w-12 h-0.5 bg-[#C9A86A]/40 mt-3" />
              </div>
            )}

            {glare > 0 ? (
              <div
                ref={glareRef}
                className="tilted-card__glare"
                style={{ opacity: hovered ? Math.min(1, glare) : 0 }}
              />
            ) : null}

            {ring ? <div className="tilted-card__ring" /> : null}
          </div>

          {children}
        </div>

        {backContent ? (
          <div className="tilted-card__back" style={{ borderRadius }}>
            {backContent}
          </div>
        ) : null}
      </div>

      {showTooltip && captionText ? (
        <div
          ref={captionRef}
          className="tilted-card__caption"
          style={{ opacity: hovered && !flipped ? 1 : 0 }}
        >
          {captionText}
        </div>
      ) : null}
    </div>
  );
};

export default TiltedCard;
