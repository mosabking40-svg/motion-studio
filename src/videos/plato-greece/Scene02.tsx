import React from 'react';
import { AbsoluteFill } from 'remotion';
import { FilmGrain, TornPaper, RansomNote } from './components';

export const Scene02: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
        <FilmGrain />
        {/* Plato Bust peeking through torn paper */}
        <TornPaper
            style={{
                position: 'absolute',
                width: '400px',
                height: '500px',
                left: '10%',
                top: '15%',
                backgroundColor: '#1A1A2E',
                filter: 'drop-shadow(5px 5px 10px rgba(0,0,0,0.8))',
            }}
        >
            Plato Bust
        </TornPaper>

        {/* Golden Ratio Accents */}
        <div
            style={{
                position: 'absolute',
                width: '300px',
                height: '300px',
                border: '5px dashed gold',
                right: '15%',
                top: '10%',
                opacity: 0.6,
            }}
        />

        {/* Golden Spiral Mockup */}
        <div
            style={{
                position: 'absolute',
                width: '200px',
                height: '200px',
                right: '5%',
                bottom: '20%',
                backgroundColor: 'transparent',
                border: '4px solid rgba(255, 215, 0, 0.3)',
                rotate: '15deg',
            }}
        />

        {/* Script */}
        <AbsoluteFill style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', bottom: '10%', height: 'auto', top: 'auto' }}>
            <RansomNote text="أفلاطون.. التلميذ الذي حوّل أفكار سقراط إلى خلود" colors={['#D4AF37', '#273746', '#800000']} />
        </AbsoluteFill>
    </AbsoluteFill>
);
