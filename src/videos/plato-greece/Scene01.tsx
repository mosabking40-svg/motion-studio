import React from 'react';
import { AbsoluteFill } from 'remotion';
import { FilmGrain, TornPaper, RansomNote } from './components';

export const Scene01: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
        <FilmGrain />
        <TornPaper
            style={{
                position: 'absolute',
                width: '60%',
                height: '80%',
                left: '5%',
                top: '10%',
                backgroundColor: '#1A1A2E',
                filter: 'drop-shadow(5px 5px 10px rgba(0,0,0,0.8))',
            }}
        >
            Greek Columns
        </TornPaper>

        <AbsoluteFill style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', bottom: '10%', height: 'auto', top: 'auto', opacity: 1 }}>
            <RansomNote text="في قلب أثينا القديمة.. حيث وُلدت الفلسفة" />
        </AbsoluteFill>
    </AbsoluteFill>
);
