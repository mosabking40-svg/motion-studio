import React from "react";

export type MicroLedStatus = "active" | "thinking" | "warning" | "error" | "idle";

interface DotIconProps {
  className?: string;
  active?: boolean;
  thinking?: boolean;
  tone?: "gold" | "signal" | "neutral";
}

interface MicroLedDotProps {
  status: MicroLedStatus;
  size?: "xs" | "sm" | "md";
  label?: string;
  className?: string;
}

interface DotMatrixSparklineProps {
  values: number[];
  tone?: "gold" | "signal";
  className?: string;
}

interface DotMatrixCounterProps {
  value: number;
  digits?: number;
  prefix?: string;
  className?: string;
}

/**
 * Custom Dot-Matrix Hardware SVG Library for Athar Studio.
 * Zero third-party icon fallbacks — pure pixel-dot hardware matrices.
 */

export const MicroLedDot: React.FC<MicroLedDotProps> = ({
  status,
  size = "sm",
  label,
  className = "",
}) => {
  const dim = size === "xs" ? "w-1.5 h-1.5" : size === "md" ? "w-2.5 h-2.5" : "w-2 h-2";

  const colorStyle: Record<
    MicroLedStatus,
    { bg: string; glow: string; pulse: boolean }
  > = {
    active: {
      bg: "#C9A86A",
      glow: "0 0 8px rgba(201, 168, 106, 0.85), 0 0 16px rgba(201, 168, 106, 0.35)",
      pulse: false,
    },
    thinking: {
      bg: "#C9A86A",
      glow: "0 0 10px rgba(201, 168, 106, 0.95), 0 0 20px rgba(201, 168, 106, 0.45)",
      pulse: true,
    },
    warning: {
      bg: "#E04F33",
      glow: "0 0 10px rgba(224, 79, 51, 0.95), 0 0 20px rgba(224, 79, 51, 0.45)",
      pulse: true,
    },
    error: {
      bg: "#C83E37",
      glow: "0 0 10px rgba(200, 62, 55, 0.95), 0 0 18px rgba(200, 62, 55, 0.45)",
      pulse: false,
    },
    idle: {
      bg: "#4B505A",
      glow: "inset 0 1px 1px rgba(255,255,255,0.12)",
      pulse: false,
    },
  };

  const cfg = colorStyle[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}
      aria-label={label || status}
      title={label}
    >
      <span
        className={`inline-block rounded-full ${dim} ${cfg.pulse ? "athar-led-pulse" : ""}`}
        style={{
          backgroundColor: cfg.bg,
          boxShadow: cfg.glow,
        }}
      />
      {label ? <span className="text-[11px] text-[#8E939C]">{label}</span> : null}
    </span>
  );
};

// 9x9 Neural Brain Matrix (1 = dimmed substrate dot, 2 = primary gold node, 3 = pulsing synapse)
const BRAIN_MATRIX: number[][] = [
  [0, 0, 1, 2, 0, 2, 1, 0, 0],
  [0, 1, 2, 3, 1, 3, 2, 1, 0],
  [1, 2, 1, 2, 2, 2, 1, 2, 1],
  [1, 3, 2, 1, 3, 1, 2, 3, 1],
  [1, 2, 2, 3, 2, 3, 2, 2, 1],
  [1, 1, 2, 1, 2, 1, 2, 1, 1],
  [0, 1, 3, 2, 1, 2, 3, 1, 0],
  [0, 0, 1, 2, 2, 2, 1, 0, 0],
  [0, 0, 0, 1, 3, 1, 0, 0, 0],
];

export const DotMatrixBrainIcon: React.FC<DotIconProps> = ({
  className = "w-7 h-7",
  thinking = false,
  active = true,
}) => {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {BRAIN_MATRIX.map((row, r) =>
        row.map((cell, c) => {
          if (cell === 0) return null;
          const cx = 4 + c * 3.5;
          const cy = 4 + r * 3.5;
          const isPulse = cell === 3;
          const fill =
            cell === 1
              ? "rgba(243, 240, 232, 0.2)"
              : isPulse && thinking
                ? "#E04F33"
                : active
                  ? "#C9A86A"
                  : "#555A63";
          const radius = cell === 1 ? 0.95 : 1.2;
          return (
            <circle
              key={`${r}-${c}`}
              cx={cx}
              cy={cy}
              r={radius}
              fill={fill}
              className={
                thinking && isPulse
                  ? (r + c) % 2 === 0
                    ? "athar-dot-blink"
                    : "athar-dot-blink-delay"
                  : undefined
              }
            />
          );
        }),
      )}
    </svg>
  );
};

// 9x9 3-Tier Council Shield Triad Matrix
const COUNCIL_MATRIX: number[][] = [
  [0, 0, 0, 2, 3, 2, 0, 0, 0],
  [0, 1, 2, 2, 2, 2, 2, 1, 0],
  [1, 2, 1, 1, 3, 1, 1, 2, 1],
  [1, 2, 0, 2, 2, 2, 0, 2, 1],
  [1, 2, 2, 3, 2, 3, 2, 2, 1],
  [0, 1, 2, 1, 2, 1, 2, 1, 0],
  [0, 1, 1, 2, 3, 2, 1, 1, 0],
  [0, 0, 1, 2, 2, 2, 1, 0, 0],
  [0, 0, 0, 1, 2, 1, 0, 0, 0],
];

export const DotMatrixCouncilIcon: React.FC<DotIconProps> = ({
  className = "w-7 h-7",
  active = true,
  tone = "gold",
}) => {
  const accent = tone === "signal" ? "#E04F33" : "#C9A86A";
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      {COUNCIL_MATRIX.map((row, r) =>
        row.map((cell, c) => {
          if (cell === 0) return null;
          const cx = 4 + c * 3.5;
          const cy = 4 + r * 3.5;
          const fill =
            cell === 1
              ? "rgba(243, 240, 232, 0.22)"
              : active
                ? cell === 3
                  ? "#F3F0E8"
                  : accent
                : "#555A63";
          return (
            <circle
              key={`${r}-${c}`}
              cx={cx}
              cy={cy}
              r={cell === 1 ? 0.95 : 1.2}
              fill={fill}
            />
          );
        }),
      )}
    </svg>
  );
};

// 9x9 Production Queue Play / Signal Wave Matrix
const QUEUE_MATRIX: number[][] = [
  [1, 0, 0, 0, 0, 0, 0, 0, 1],
  [1, 2, 0, 0, 0, 0, 1, 0, 1],
  [1, 2, 2, 0, 0, 1, 2, 0, 1],
  [1, 2, 3, 2, 0, 1, 3, 1, 2],
  [1, 2, 3, 3, 2, 1, 3, 2, 3],
  [1, 2, 3, 2, 0, 1, 3, 1, 2],
  [1, 2, 2, 0, 0, 1, 2, 0, 1],
  [1, 2, 0, 0, 0, 0, 1, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 0, 1],
];

export const DotMatrixQueueIcon: React.FC<DotIconProps> = ({
  className = "w-7 h-7",
  active = false,
}) => {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      {QUEUE_MATRIX.map((row, r) =>
        row.map((cell, c) => {
          if (cell === 0) return null;
          const cx = 4 + c * 3.5;
          const cy = 4 + r * 3.5;
          const fill =
            cell === 1
              ? "rgba(243, 240, 232, 0.2)"
              : active
                ? cell === 3
                  ? "#E04F33"
                  : "#C9A86A"
                : cell === 3
                  ? "#C9A86A"
                  : "#6B707B";
          return (
            <circle
              key={`${r}-${c}`}
              cx={cx}
              cy={cy}
              r={cell === 1 ? 0.9 : 1.2}
              fill={fill}
              className={active && cell === 3 ? "athar-dot-blink" : undefined}
            />
          );
        }),
      )}
    </svg>
  );
};

// 9x9 Archival Dossier Vault Grid Matrix
const ARCHIVE_MATRIX: number[][] = [
  [0, 1, 2, 2, 2, 2, 2, 1, 0],
  [0, 1, 0, 0, 3, 0, 0, 1, 0],
  [1, 2, 2, 2, 2, 2, 2, 2, 1],
  [1, 1, 0, 0, 0, 0, 0, 1, 1],
  [1, 2, 2, 3, 2, 3, 2, 2, 1],
  [1, 2, 1, 1, 1, 1, 1, 2, 1],
  [1, 2, 2, 2, 3, 2, 2, 2, 1],
  [1, 1, 1, 1, 1, 1, 1, 1, 1],
  [0, 2, 2, 2, 2, 2, 2, 2, 0],
];

export const DotMatrixArchiveIcon: React.FC<DotIconProps> = ({
  className = "w-7 h-7",
  active = true,
}) => {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      {ARCHIVE_MATRIX.map((row, r) =>
        row.map((cell, c) => {
          if (cell === 0) return null;
          const cx = 4 + c * 3.5;
          const cy = 4 + r * 3.5;
          const fill =
            cell === 1
              ? "rgba(243, 240, 232, 0.24)"
              : active
                ? cell === 3
                  ? "#F3F0E8"
                  : "#C9A86A"
                : "#555A63";
          return (
            <circle
              key={`${r}-${c}`}
              cx={cx}
              cy={cy}
              r={cell === 1 ? 0.9 : 1.18}
              fill={fill}
            />
          );
        }),
      )}
    </svg>
  );
};

/**
 * 7-column x 5-row Dot-Matrix Sparkline bar readout.
 */
export const DotMatrixSparkline: React.FC<DotMatrixSparklineProps> = ({
  values,
  tone = "gold",
  className = "",
}) => {
  const cols = (values.length > 0 ? values : [2, 3, 2, 4, 3, 5, 4]).slice(-7);
  const maxVal = Math.max(5, ...cols);
  const rows = 5;
  const activeColor = tone === "signal" ? "#E04F33" : "#C9A86A";

  return (
    <svg
      viewBox={`0 0 ${cols.length * 6} ${rows * 5}`}
      fill="none"
      className={`h-5 w-auto ${className}`}
      aria-hidden="true"
    >
      {cols.map((val, colIdx) => {
        const litCount = Math.max(1, Math.round((Math.max(0, val) / maxVal) * rows));
        return Array.from({ length: rows }).map((_, rowIdx) => {
          const invertedRow = rows - 1 - rowIdx;
          const isLit = invertedRow < litCount;
          const isPeak = isLit && invertedRow === litCount - 1;
          return (
            <circle
              key={`${colIdx}-${rowIdx}`}
              cx={3 + colIdx * 6}
              cy={2.5 + rowIdx * 4.5}
              r={isLit ? 1.35 : 0.9}
              fill={
                isPeak
                  ? "#F3F0E8"
                  : isLit
                    ? activeColor
                    : "rgba(255, 255, 255, 0.1)"
              }
            />
          );
        });
      })}
    </svg>
  );
};

// 3x5 Dot-Matrix Font for crisp hardware LED counters
const DIGIT_GLYPHS: Record<string, number[][]> = {
  "0": [
    [1, 1, 1],
    [1, 0, 1],
    [1, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  "1": [
    [0, 1, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
    [1, 1, 1],
  ],
  "2": [
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
  ],
  "3": [
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
  "4": [
    [1, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [0, 0, 1],
  ],
  "5": [
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
  "6": [
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  "7": [
    [1, 1, 1],
    [0, 0, 1],
    [0, 0, 1],
    [0, 1, 0],
    [0, 1, 0],
  ],
  "8": [
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  "9": [
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
};

export const DotMatrixCounter: React.FC<DotMatrixCounterProps> = ({
  value,
  digits = 3,
  prefix = "#",
  className = "",
}) => {
  const safeVal = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  const formatted = String(safeVal).padStart(digits, "0");
  const chars = formatted.split("");
  const width = chars.length * 14 - 2;

  return (
    <span
      dir="ltr"
      className={`inline-flex items-center gap-2 athar-mono ${className}`}
      aria-label={`${prefix}${formatted}`}
    >
      {prefix ? <span className="text-xs text-[#C9A86A]/80 font-medium">{prefix}</span> : null}
      <svg
        viewBox={`0 0 ${width} 20`}
        fill="none"
        className="h-5 w-auto shrink-0"
        aria-hidden="true"
      >
        {chars.map((ch, idx) => {
          const glyph = DIGIT_GLYPHS[ch] || DIGIT_GLYPHS["0"];
          const xOff = idx * 14;
          return glyph.map((row, r) =>
            row.map((lit, c) => (
              <circle
                key={`${idx}-${r}-${c}`}
                cx={xOff + 2 + c * 4}
                cy={2 + r * 4}
                r={lit ? 1.45 : 0.75}
                fill={lit ? "#F3F0E8" : "rgba(255,255,255,0.07)"}
              />
            )),
          );
        })}
      </svg>
    </span>
  );
};
