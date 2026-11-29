import React from 'react';
import { AbsoluteFill, useCurrentFrame, interpolate, spring } from 'remotion';
import { TornPaper, RansomNote } from './components';

export const Scene05: React.FC = () => {
    const frame = useCurrentFrame();
    const steppedFrame = Math.floor(frame / 5) * 5;

    const finalSpring = spring({
        frame: steppedFrame,
        fps: 60,
        config: { damping: 15 },
    });

    return (
        <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
            {/* Temple Facade */}
            <TornPaper
                style={{
                    position: 'absolute',
                    width: '70%',
                    height: '60%',
                    left: '15%',
                    top: '10%',
                    scale: interpolate(finalSpring, [0, 1], [0.9, 1]),
                }}
            >
                <div
                    style={{
                        position: 'relative',
                        width: '100%',
                        height: '100%',
                        backgroundImage: 'url("/assets/plato-greece/greek_columns.svg")',
                        backgroundSize: 'cover',
                        filter: 'grayscale(1) contrast(1.2)',
                    }}
                />
            </TornPaper>

            {/* Roses accents */}
            <div
                style={{
                    position: 'absolute',
                    width: '200px',
                    height: '200px',
                    left: '10%',
                    bottom: '20%',
                    rotate: '-15deg',
                    translate: `${interpolate(finalSpring, [0, 1], [-100, 0])}px 0px`,
                }}
            >
                <div
                    style={{
                        position: 'relative',
                        width: '100%',
                        height: '100%',
                        backgroundImage: 'url("/assets/plato-greece/roses.svg")',
                        backgroundSize: 'cover',
                        borderRadius: '50%',
                        border: '5px solid white',
                    }}
                />
            </div>

            {/* Olive Branch */}
            <div
                style={{
                    position: 'absolute',
                    width: '200px',
                    height: '200px',
                    right: '10%',
                    bottom: '25%',
                    rotate: '15deg',
                    translate: `${interpolate(finalSpring, [0, 1], [100, 0])}px 0px`,
                }}
            >
                <div
                    style={{
                        position: 'relative',
                        width: '100%',
                        height: '100%',
                        backgroundImage: 'url("/assets/plato-greece/olive_branch.svg")',
                        backgroundSize: 'cover',
                        filter: 'invert(1) sepia(1) saturate(5) hue-rotate(60deg)',
                    }}
                />
            </div>

            {/* Closing Signature Card */}
            <AbsoluteFill style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', bottom: '10%', height: 'auto', top: 'auto', scale: finalSpring }}>
                <RansomNote text="أكاديمية أثينا.. إرثٌ لا يزال يُنير عقول العالم" colors={['#27AE60', '#C0392B', '#273746']} />
            </AbsoluteFill>
        </AbsoluteFill>
    );
};
