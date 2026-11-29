import React from 'react';
import { AbsoluteFill } from 'remotion';
import { FilmGrain, TornPaper, RansomNote } from './components';

export const Scene04: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
        <FilmGrain />
        {/* Mustard-gold engraved sun */}
        <div
            style={{
                position: 'absolute',
                width: '600px',
                height: '600px',
                left: '50%',
                top: '40%',
                transform: 'translate(-50%, -50%)',
                backgroundColor: '#F1C40F',
                filter: 'sepia(1) saturate(5) hue-rotate(-10deg) brightness(1.2)',
            }}
        />
        {/* Torn mountain ridge foreground */}
        <TornPaper
            style={{
                position: 'absolute',
                width: '100%',
                height: '40%',
                bottom: '-5%',
                left: '-5%',
                backgroundColor: '#111',
                rotate: '1deg',
            }}
        />
        {/* Classical statues reaching toward light */}
        <TornPaper
            style={{
                position: 'absolute',
                width: '250px',
                height: '400px',
                right: '15%',
                bottom: '10%',
                backgroundColor: '#000',
                rotate: '-5deg',
            }}
        />
        {/* Script */}
        <AbsoluteFill style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', bottom: '10%', height: 'auto', top: 'auto' }}>
            <RansomNote text="الخروج من الظلام نحو شمس المعرفة والحقيقة" colors={['#F1C40F', '#D35400', '#2C3E50']} />
        </AbsoluteFill>
    </AbsoluteFill>
);
