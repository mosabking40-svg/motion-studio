import React from 'react';
import { AbsoluteFill } from 'remotion';
import { FilmGrain, TornPaper, RansomNote } from './components';

export const Scene03: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: '#050505' }}>
        <FilmGrain />
        {/* Golden crack of light */}
        <div
            style={{
                position: 'absolute',
                width: '100px',
                height: '100%',
                right: '10%',
                backgroundColor: '#F1C40F',
                filter: 'blur(40px)',
                opacity: 0.8,
            }}
        />
        {/* Cave Silhouettes */}
        <TornPaper
            style={{
                position: 'absolute',
                width: '40%',
                height: '100%',
                left: '-5%',
                backgroundColor: '#0A0A0A',
                rotate: '2deg',
            }}
        />
        <TornPaper
            style={{
                position: 'absolute',
                width: '40%',
                height: '100%',
                right: '-5%',
                backgroundColor: '#0A0A0A',
                rotate: '-2deg',
            }}
        />
        {/* Firelight glow */}
        <div
            style={{
                position: 'absolute',
                width: '600px',
                height: '600px',
                bottom: '-100px',
                left: '20%',
                backgroundColor: '#E67E22',
                borderRadius: '50%',
                filter: 'blur(100px)',
                opacity: 0.7,
            }}
        />
        {/* Shadow Figure */}
        <TornPaper
            style={{
                position: 'absolute',
                width: '150px',
                height: '300px',
                left: '35%',
                bottom: '20%',
                backgroundColor: '#000',
                rotate: '5deg',
            }}
        />
        {/* Script */}
        <AbsoluteFill style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', bottom: '10%', height: 'auto', top: 'auto' }}>
            <RansomNote text="أسطورة الكهف: هل ما نراه حقيقة أم مجرد ظلال؟" colors={['#212121', '#E67E22', '#F1C40F']} />
        </AbsoluteFill>
    </AbsoluteFill>
);
