import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { animate, useReducedMotion } from "motion/react";
import "./ThoughtLine.css";

export interface ThoughtLineProps {
  working?: boolean;
  workingLabel?: string;
  doneLabel?: string;
  steps?: string[];
  activeStepIndex?: number;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  settleDuration?: number;
  settleBlur?: number;
  startedAt?: number;
  elapsedSeconds?: number;
  statusTone?: "gold" | "error";
  subtitle?: string | null;
  footerAction?: React.ReactNode;
  className?: string;
}

const SparklesGlyph: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3l1.9 5.3a2 2 0 0 0 1.2 1.2L20.5 11.5l-5.4 1.9a2 2 0 0 0-1.2 1.2L12 20l-1.9-5.4a2 2 0 0 0-1.2-1.2L3.5 11.5l5.4-2a2 2 0 0 0 1.2-1.2L12 3z" />
    <path d="M19 3v3" />
    <path d="M20.5 4.5h-3" />
  </svg>
);

const ArrowDownGlyph: React.FC<{ open: boolean }> = ({ open }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`tl-chevron ${open ? "tl-open" : ""}`}
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

const TickGlyph: React.FC = () => (
  <svg
    width="11"
    height="11"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 13l4 4L19 7" />
  </svg>
);

function formatElapsedDisplay(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  if (safe < 60) {
    return `${safe.toFixed(1)}s`;
  }
  const mins = Math.floor(safe / 60);
  const rem = (safe % 60).toFixed(1).padStart(4, "0");
  return `${mins}m ${rem}s`;
}

export const ThoughtLine: React.FC<ThoughtLineProps> = ({
  working = true,
  workingLabel = "جاري معالجة الطلب في استوديو أثر",
  doneLabel = "اكتمل إنتاج الحلقة خلال",
  steps = [],
  activeStepIndex,
  expanded: controlledExpanded,
  defaultExpanded = true,
  onExpandedChange,
  settleDuration = 0.52,
  settleBlur = 6,
  startedAt,
  elapsedSeconds: controlledElapsed,
  statusTone = "gold",
  subtitle,
  footerAction,
  className = "",
}) => {
  const prefersReduced = useReducedMotion();
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const isExpanded =
    controlledExpanded !== undefined ? controlledExpanded : uncontrolledExpanded;

  const toggleExpanded = () => {
    const next = !isExpanded;
    if (controlledExpanded === undefined) {
      setUncontrolledExpanded(next);
    }
    onExpandedChange?.(next);
  };

  // Live 0.0s tabular-nums timer anchored at startedAt and frozen on settle
  const fallbackStartRef = useRef<number>(startedAt ?? Date.now());
  useEffect(() => {
    if (typeof startedAt === "number" && Number.isFinite(startedAt)) {
      fallbackStartRef.current = startedAt;
    }
  }, [startedAt]);

  const [measuredElapsed, setMeasuredElapsed] = useState<number>(() => {
    if (typeof controlledElapsed === "number") return controlledElapsed;
    const base = typeof startedAt === "number" ? startedAt : fallbackStartRef.current;
    return Math.max(0, (Date.now() - base) / 1000);
  });

  useEffect(() => {
    if (typeof controlledElapsed === "number") {
      setMeasuredElapsed(controlledElapsed);
      return;
    }
    const base = typeof startedAt === "number" ? startedAt : fallbackStartRef.current;
    setMeasuredElapsed(Math.max(0, (Date.now() - base) / 1000));
    if (!working) {
      return;
    }
    const id = window.setInterval(() => {
      setMeasuredElapsed(Math.max(0, (Date.now() - base) / 1000));
    }, 100);
    return () => window.clearInterval(id);
  }, [working, startedAt, controlledElapsed]);

  const displaySeconds =
    typeof controlledElapsed === "number" ? controlledElapsed : measuredElapsed;

  // RTL-aware label width glide for timer + chevron tail
  const stackRef = useRef<HTMLSpanElement | null>(null);
  const workingRef = useRef<HTMLSpanElement | null>(null);
  const doneRef = useRef<HTMLSpanElement | null>(null);
  const tailRef = useRef<HTMLSpanElement | null>(null);
  const prevShiftRef = useRef<number>(0);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const tail = tailRef.current;
    const active = working ? workingRef.current : doneRef.current;
    if (!stack || !tail || !active) return;

    const place = () => {
      const dirSign = getComputedStyle(stack).direction === "rtl" ? -1 : 1;
      const shift = (active.offsetWidth - stack.offsetWidth) * dirSign;
      if (prefersReduced) {
        tail.style.transform = `translateX(${shift}px)`;
        prevShiftRef.current = shift;
        return;
      }
      const from = prevShiftRef.current;
      prevShiftRef.current = shift;
      if (Math.abs(from - shift) < 0.5) {
        tail.style.transform = `translateX(${shift}px)`;
        return;
      }
      animate(
        tail,
        { x: [from, shift] },
        {
          duration: Math.max(0.18, settleDuration * 0.85),
          ease: [0.22, 1, 0.36, 1],
        },
      );
    };

    place();
  }, [working, workingLabel, doneLabel, settleDuration, prefersReduced]);

  // Collapsible trace smooth animation
  const traceWrapRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = traceWrapRef.current;
    if (!el || prefersReduced) return;
    if (isExpanded) {
      animate(
        el,
        { opacity: [0, 1], y: [-4, 0] },
        { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
      );
    }
  }, [isExpanded, prefersReduced]);

  const resolvedActiveIdx =
    typeof activeStepIndex === "number"
      ? activeStepIndex
      : working
        ? Math.max(0, steps.length - 1)
        : steps.length;

  const isErrorTone = statusTone === "error" && !working;

  return (
    <section
      aria-label="مسار المعالجة المباشر لاستوديو أثر"
      data-component="ThoughtLine"
      data-working={working ? "true" : "false"}
      data-tone={isErrorTone ? "error" : "gold"}
      className={`tl-root ${isErrorTone ? "tl-tone-error" : ""} ${className}`.trim()}
      style={
        {
          "--tl-settle-ms": `${Math.round(settleDuration * 1000)}ms`,
          "--tl-blur": `${settleBlur}px`,
        } as React.CSSProperties
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={isExpanded}
          className="tl-trigger"
        >
          <span className={`tl-glyph ${working ? "tl-working" : ""}`}>
            <SparklesGlyph />
          </span>

          <span ref={stackRef} className="tl-stack">
            <span
              ref={workingRef}
              aria-hidden={!working}
              className={`tl-label ${working ? "tl-active tl-shimmer" : "tl-idle"}`}
            >
              {workingLabel}
            </span>
            <span
              ref={doneRef}
              aria-hidden={working}
              className={`tl-label tl-done-text ${!working ? "tl-active" : "tl-idle"}`}
            >
              {doneLabel}
            </span>
          </span>

          <span ref={tailRef} className="tl-tail">
            <span dir="ltr" className="tl-timer">
              {formatElapsedDisplay(displaySeconds)}
            </span>
            {steps.length > 0 ? <ArrowDownGlyph open={isExpanded} /> : null}
          </span>
        </button>

        {subtitle ? (
          <span className="text-xs text-[#8E939C] truncate max-w-xs sm:max-w-md">
            {subtitle}
          </span>
        ) : null}
      </div>

      {steps.length > 0 && isExpanded ? (
        <div ref={traceWrapRef} className="tl-trace-wrap">
          <ol className="tl-trace">
            {steps.map((stepText, idx) => {
              const isDone =
                (!working && !isErrorTone) || idx < resolvedActiveIdx;
              const isErroredStep = isErrorTone && idx === Math.min(resolvedActiveIdx, steps.length - 1);
              const isCurrent = working && idx === resolvedActiveIdx;
              const stepClass = isDone
                ? "tl-step-done"
                : isErroredStep
                  ? "tl-step-error"
                  : isCurrent
                    ? "tl-step-active"
                    : "tl-step-pending";

              return (
                <li key={`${idx}-${stepText}`} className={`tl-step ${stepClass}`}>
                  <span className="tl-marker">
                    {isDone ? (
                      <span className="tl-tick">
                        <TickGlyph />
                      </span>
                    ) : isErroredStep ? (
                      <span className="tl-dot-error" />
                    ) : isCurrent ? (
                      <span className="tl-dot-pulse" />
                    ) : (
                      <span className="tl-dot-pending" />
                    )}
                  </span>
                  <span className="tl-step-text">{stepText}</span>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}

      {footerAction ? <div className="tl-footer">{footerAction}</div> : null}
    </section>
  );
};
