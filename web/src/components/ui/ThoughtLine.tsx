import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon, SparklesIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import "./ThoughtLine.css";

const MAX_SAFE_ELAPSED_SEC = 7200; // 2h cap prevents broken multi-day timestamps like 2551m

export function clampElapsedSeconds(rawSeconds: number | undefined | null): number {
  if (typeof rawSeconds !== "number" || !Number.isFinite(rawSeconds) || rawSeconds < 0) {
    return 0;
  }
  return Math.min(MAX_SAFE_ELAPSED_SEC, rawSeconds);
}

export function formatThoughtDuration(rawSeconds: number): string {
  const safe = clampElapsedSeconds(rawSeconds);
  if (safe >= 60) {
    const mins = Math.floor(safe / 60);
    const secs = (safe % 60).toFixed(1).padStart(4, "0");
    return `${mins}m ${secs}s`;
  }
  return `${safe.toFixed(1)}s`;
}

export interface ThoughtLineProps {
  working?: boolean;
  workingLabel?: string;
  doneLabel?: string;
  steps?: string[];
  status?: "queued" | "in_progress" | "completed" | "failed" | "idle";
  statusTone?: "gold" | "error";
  startedAt?: number | null;
  elapsedSeconds?: number | null;
  subtitle?: string | null;
  collapsible?: boolean;
  defaultOpen?: boolean;
  collapseOnSettle?: boolean;
  settleDuration?: number;
  settleBlur?: number;
  dir?: "rtl" | "ltr";
  errorMessage?: string | null;
  className?: string;
  style?: React.CSSProperties;
}

export const ThoughtLine: React.FC<ThoughtLineProps> = ({
  working = false,
  workingLabel = "جاري الإنتاج في محرك أثر السحابي",
  doneLabel = "اكتمل الإنتاج خلال",
  steps = [],
  status,
  statusTone = "gold",
  startedAt = null,
  elapsedSeconds = null,
  subtitle = null,
  collapsible = true,
  defaultOpen = true,
  collapseOnSettle = false,
  settleDuration = 350,
  settleBlur = 2,
  dir = "rtl",
  errorMessage = null,
  className = "",
  style,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [open, setOpen] = useState<boolean>(defaultOpen);
  const [tailOffsetX, setTailOffsetX] = useState<number>(0);
  const [liveElapsedSec, setLiveElapsedSec] = useState<number>(() =>
    clampElapsedSeconds(
      typeof elapsedSeconds === "number"
        ? elapsedSeconds
        : typeof startedAt === "number" && startedAt > 0
          ? (Date.now() - startedAt) / 1000
          : 0,
    ),
  );

  const workLabelRef = useRef<HTMLSpanElement | null>(null);
  const doneLabelRef = useRef<HTMLSpanElement | null>(null);

  const isFailed = status === "failed" || statusTone === "error";

  // Collapse automatically ONLY if collapseOnSettle is true
  const prevWorkingRef = useRef(working);
  useEffect(() => {
    if (prevWorkingRef.current && !working && collapseOnSettle) {
      setOpen(false);
    }
    prevWorkingRef.current = working;
  }, [working, collapseOnSettle]);

  // Synchronize timer cleanly from verified server elapsedSeconds / active startedAt ONLY (never negative or 2551m stale)
  useEffect(() => {
    const computeBaseElapsed = (): number => {
      if (typeof elapsedSeconds === "number" && Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0) {
        return clampElapsedSeconds(elapsedSeconds);
      }
      if (typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0) {
        const diffSec = (Date.now() - startedAt) / 1000;
        if (diffSec < 0 || diffSec > MAX_SAFE_ELAPSED_SEC) {
          return 0;
        }
        return clampElapsedSeconds(diffSec);
      }
      return 0;
    };

    const syncedAtMs = Date.now();
    const baseSec = computeBaseElapsed();
    setLiveElapsedSec(baseSec);

    if (!working) return;

    const id = window.setInterval(() => {
      const deltaSec = Math.max(0, (Date.now() - syncedAtMs) / 1000);
      setLiveElapsedSec(clampElapsedSeconds(baseSec + deltaSec));
    }, 100);

    return () => window.clearInterval(id);
  }, [working, elapsedSeconds, startedAt]);

  // RTL-aware width glide offset between active working label and settled label
  useLayoutEffect(() => {
    const workEl = workLabelRef.current;
    const doneEl = doneLabelRef.current;
    if (!workEl || !doneEl) return;
    const workW = workEl.getBoundingClientRect().width;
    const doneW = doneEl.getBoundingClientRect().width;
    const dirSign = dir === "rtl" ? -1 : 1;
    const targetOffset = working ? 0 : dirSign * (doneW - workW);
    setTailOffsetX(Number.isFinite(targetOffset) ? targetOffset : 0);
  }, [working, workingLabel, doneLabel, dir]);

  // Deduplicated arrived steps ONLY — never invent or grey out future unstarted steps
  const arrivedSteps = useMemo(
    () => steps.map((s) => String(s || "").trim()).filter(Boolean),
    [steps],
  );
  const canToggle = collapsible && arrivedSteps.length > 0;
  const formattedTime = formatThoughtDuration(liveElapsedSec);

  return (
    <div
      dir={dir}
      data-component="ThoughtLine"
      data-thought-line="true"
      data-working={working ? "true" : "false"}
      data-tone={isFailed ? "error" : "gold"}
      className={`thought-line ${className}`.trim()}
      style={
        {
          "--tl-settle-ms": `${settleDuration}ms`,
          "--tl-settle-blur": `${settleBlur}px`,
          ...style,
        } as React.CSSProperties
      }
    >
      <button
        type="button"
        disabled={!canToggle}
        aria-expanded={canToggle ? open : undefined}
        onClick={() => {
          if (canToggle) setOpen((prev) => !prev);
        }}
        className="thought-line__header"
      >
        <motion.span
          className="thought-line__glyph thought-line__sparkle"
          aria-hidden="true"
          animate={
            working && !prefersReducedMotion
              ? { scale: [0.92, 1.08, 0.92], opacity: [0.82, 1, 0.82] }
              : { scale: 1, opacity: 1 }
          }
          transition={
            working && !prefersReducedMotion
              ? { duration: 1.9, repeat: Infinity, ease: "easeInOut" }
              : { duration: 0.25 }
          }
        >
          <HugeiconsIcon icon={SparklesIcon} size={16} strokeWidth={1.9} />
        </motion.span>

        <span className="thought-line__label-track">
          <span
            ref={workLabelRef}
            className="thought-line__breath"
            data-visible={working ? "true" : "false"}
            data-shimmer={working ? "true" : "false"}
          >
            {workingLabel}
          </span>
          <span
            ref={doneLabelRef}
            className="thought-line__breath thought-line__done-text"
            data-visible={working ? "false" : "true"}
            data-shimmer="false"
          >
            {doneLabel}
          </span>
        </span>

        <motion.span
          className="thought-line__tail"
          animate={{ x: prefersReducedMotion ? 0 : tailOffsetX }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          <span className="thought-line__timer" data-testid="thought-line-timer">
            {formattedTime}
          </span>
          {canToggle ? (
            <span className="thought-line__chevron" data-open={open ? "true" : "false"}>
              <HugeiconsIcon icon={ArrowDown01Icon} size={15} strokeWidth={1.9} />
            </span>
          ) : null}
        </motion.span>
      </button>

      {subtitle ? <div className="thought-line__subtitle">{subtitle}</div> : null}

      <AnimatePresence initial={false}>
        {canToggle && open ? (
          <motion.div
            key="thought-trace"
            className="thought-line__trace-wrap"
            initial={prefersReducedMotion ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <ol className="thought-line__trace" data-testid="thought-line-trace">
              {arrivedSteps.map((stepText, idx) => {
                const isLast = idx === arrivedSteps.length - 1;
                const isCurrentRunning = Boolean(working && isLast);
                const isStepFailed = Boolean(isFailed && isLast);

                return (
                  <li
                    key={`${idx}-${stepText}`}
                    className="thought-line__step"
                    data-current={isCurrentRunning ? "true" : "false"}
                    data-failed={isStepFailed ? "true" : "false"}
                    data-completed={!isCurrentRunning && !isStepFailed ? "true" : "false"}
                  >
                    <span className="thought-line__marker" aria-hidden="true">
                      {isStepFailed ? (
                        <span className="thought-line__error-dot" />
                      ) : isCurrentRunning ? (
                        <span className="thought-line__pulse" />
                      ) : (
                        <span className="thought-line__tick">
                          <HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2.2} />
                        </span>
                      )}
                    </span>
                    <span className="thought-line__step-label">{stepText}</span>
                  </li>
                );
              })}
            </ol>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {isFailed && errorMessage ? (
        <div className="thought-line__error-box" role="alert">
          {errorMessage}
        </div>
      ) : null}
    </div>
  );
};

export default ThoughtLine;
