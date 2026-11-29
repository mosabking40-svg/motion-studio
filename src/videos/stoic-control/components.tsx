import React from 'react';
import { useCurrentFrame } from 'remotion';

// TikTok Safe Zone container & Film Grain overlay
export const SafeZoneContainer: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const frame = useCurrentFrame();
    // subtle grain flicker
    const grainOpacity = 0.08 + Math.sin(frame * 12.3) * 0.02;

    return (
        <div
            style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: '#0A0A0A',
                overflow: 'hidden',
                fontFamily: 'system-ui, -apple-system, sans-serif',
                direction: 'rtl',
            }}
        >
            {/* Film grain overlay */}
            <div
                style={{
                    position: 'absolute',
                    inset: -50,
                    backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)' opacity='${grainOpacity}'/%3E%3C/svg%3E")`,
                    pointerEvents: 'none',
                    zIndex: 100,
                }}
            />

            {/* Vertical scratches / grunge vignette */}
            <div
                style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'radial-gradient(circle at center, transparent 40%, rgba(0,0,0,0.85) 95%)',
                    pointerEvents: 'none',
                    zIndex: 90,
                }}
            />

            {/* TikTok UI Safe Zones wrapper */}
            <div
                style={{
                    position: 'absolute',
                    top: 150,
                    bottom: 280,
                    left: 60,
                    right: 140,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                    zIndex: 80,
                }}
            >
                {children}
            </div>
        </div>
    );
};

// Stepped stop-motion wrapper (12fps feel inside 60fps)
export const StopMotionWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const frame = useCurrentFrame();
    const steppedFrame = Math.floor(frame / 5) * 5;

    return (
        <div style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} data-stepped-frame={steppedFrame}>
            {children}
        </div>
    );
};

// Ransom Note Word Strip
export const RansomWord: React.FC<{
    word: string;
    bgColor?: string;
    textColor?: string;
    rotation?: number;
    scale?: number;
}> = ({ word, bgColor = '#F3F4F6', textColor = '#111827', rotation = 0, scale = 1 }) => {
    return (
        <span
            style={{
                display: 'inline-block',
                backgroundColor: bgColor,
                color: textColor,
                padding: '6px 14px',
                margin: '4px 6px',
                fontWeight: 900,
                fontSize: '48px',
                letterSpacing: '-1px',
                boxShadow: '0 8px 16px rgba(0,0,0,0.4), 2px 2px 0px rgba(0,0,0,0.2)',
                transform: `rotate(${rotation}deg) scale(${scale})`,
                border: '2px solid #111827',
                borderRadius: '2px',
                fontFamily: '"Courier New", Courier, monospace',
            }}
        >
            {word}
        </span>
    );
};

// SVG Fallback Bust / Elements
export const StoicBustSVG: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
    <svg viewBox="0 0 400 500" width="100%" height="100%" style={style}>
        <defs>
            <linearGradient id="marbleGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#E5E7EB" />
                <stop offset="50%" stopColor="#9CA3AF" />
                <stop offset="100%" stopColor="#374151" />
            </linearGradient>
        </defs>
        <path
            d="M200 40 C140 40 100 90 100 160 C100 210 120 250 140 280 C110 300 70 340 50 420 L350 420 C330 340 290 300 260 280 C280 250 300 210 300 160 C300 90 260 40 200 40 Z"
            fill="url(#marbleGrad)"
            stroke="#111827"
            strokeWidth="6"
        />
        {/* Classical facial lines */}
        <path d="M180 150 Q200 130 220 150" fill="none" stroke="#111827" strokeWidth="4" />
        <path d="M200 130 L200 210" fill="none" stroke="#111827" strokeWidth="4" />
        <path d="M170 240 Q200 265 230 240" fill="none" stroke="#111827" strokeWidth="4" />
    </svg>
);

export const CompassSVG: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
    <svg viewBox="0 0 400 400" width="100%" height="100%" style={style}>
        <circle cx="200" cy="200" r="180" fill="#111827" stroke="#EAB308" strokeWidth="8" />
        <circle cx="200" cy="200" r="150" fill="none" stroke="#D1D5DB" strokeWidth="2" strokeDasharray="10 5" />
        <polygon points="200,50 220,200 200,350 180,200" fill="#DC2626" />
        <polygon points="50,200 200,220 350,200 200,180" fill="#EAB308" />
        <circle cx="200" cy="200" r="25" fill="#EAB308" stroke="#111827" strokeWidth="4" />
    </svg>
);

export const PocketWatchSVG: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
    <svg viewBox="0 0 400 450" width="100%" height="100%" style={style}>
        <circle cx="200" cy="120" r="30" fill="none" stroke="#EAB308" strokeWidth="8" />
        <rect x="190" y="50" width="20" height="40" fill="#EAB308" />
        <circle cx="200" cy="260" r="160" fill="#1F2937" stroke="#EAB308" strokeWidth="12" />
        <line x1="200" y1="260" x2="200" y2="150" stroke="#F3F4F6" strokeWidth="6" />
        <line x1="200" y1="260" x2="280" y2="280" stroke="#DC2626" strokeWidth="4" />
    </svg>
);

export const SailingShipSVG: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
    <svg viewBox="0 0 500 400" width="100%" height="100%" style={style}>
        <path d="M50 320 Q250 370 450 320 L420 360 Q250 400 80 360 Z" fill="#EAB308" stroke="#111827" strokeWidth="4" />
        <path d="M230 320 L230 80 L380 240 Z" fill="#F3F4F6" stroke="#111827" strokeWidth="4" />
        <path d="M210 320 L210 120 L100 260 Z" fill="#DC2626" stroke="#111827" strokeWidth="4" />
        <line x1="230" y1="80" x2="230" y2="40" stroke="#111827" strokeWidth="6" />
    </svg>
);
