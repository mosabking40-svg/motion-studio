import React from 'react';

export const FilmGrain: React.FC = () => (
    <div
        style={{
            position: 'absolute',
            width: '200%',
            height: '200%',
            top: '-50%',
            left: '-50%',
            backgroundImage: `url("https://www.transparenttextures.com/patterns/stardust.png")`,
            opacity: 0.15,
        }}
    />
);

export const Scratches: React.FC = () => (
    <div
        style={{
            position: 'absolute',
            width: '1px',
            height: '100%',
            backgroundColor: 'rgba(255, 255, 255, 0.1)',
            left: `50%`,
            opacity: 0.3,
        }}
    />
);

export const PaperFold: React.FC = () => (
    <div
        style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            backgroundImage: `linear-gradient(to right, transparent 49.5%, rgba(0,0,0,0.2) 50%, transparent 50.5%)`,
            opacity: 0.3,
        }}
    />
);

export const RansomNote: React.FC<{ text: string; colors?: string[] }> = ({ text, colors = ['#C0392B', '#273746', '#F1C40F', '#27AE60', '#8E44AD'] }) => {
    const words = text.split(' ');
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', direction: 'rtl', gap: '10px', justifyContent: 'center' }}>
            {words.map((word, i) => (
                <div
                    key={i}
                    style={{
                        backgroundColor: colors[i % colors.length],
                        padding: '10px 20px',
                        color: 'white',
                        fontWeight: 'bold',
                        fontSize: '60px',
                        fontFamily: 'system-ui, "Segoe UI", Tahoma, sans-serif',
                        rotate: `${(i % 2 === 0 ? 1 : -1) * (2 + (i % 3))}deg`,
                        boxShadow: '4px 4px 0px rgba(0,0,0,0.5)',
                        border: '2px solid rgba(255,255,255,0.2)',
                    }}
                >
                    {word}
                </div>
            ))}
        </div>
    );
};

export const SolidRect: React.FC<{ color: string; width: number; height: number; style?: React.CSSProperties }> = ({ color, width, height, style }) => (
    <div style={{ width: `${width}px`, height: `${height}px`, backgroundColor: color, ...style }} />
);

export const TextSpan: React.FC<{ text: string; style?: React.CSSProperties }> = ({ text, style }) => (
    <div style={{ fontSize: 60, color: 'white', ...style }}>{text}</div>
);

export const TornPaper: React.FC<{ children?: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
    <div
        style={{
            filter: 'drop-shadow(10px 10px 15px rgba(0,0,0,0.7))',
            clipPath: 'polygon(0% 5%, 15% 0%, 30% 7%, 45% 2%, 60% 8%, 75% 1%, 90% 6%, 100% 0%, 98% 15%, 100% 30%, 97% 45%, 100% 60%, 98% 75%, 100% 90%, 95% 100%, 80% 97%, 65% 100%, 50% 98%, 35% 100%, 20% 96%, 5% 100%, 0% 85%, 2% 70%, 0% 55%, 3% 40%, 0% 25%, 2% 10%)',
            ...style,
        }}
    >
        {children}
    </div>
);
