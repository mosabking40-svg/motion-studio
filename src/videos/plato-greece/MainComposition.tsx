import React from 'react';
import { Composition, Series, AbsoluteFill } from 'remotion';
import { Scene01 } from './Scene01';
import { Scene02 } from './Scene02';
import { Scene03 } from './Scene03';
import { Scene04 } from './Scene04';
import { Scene05 } from './Scene05';
import { FilmGrain } from './components';
import script from './script.json';

export const PlatoGreeceComposition: React.FC = () => {
    return (
        <>
            <Composition
                id="plato-greece"
                component={Main}
                durationInFrames={script.durationInFrames}
                fps={script.fps}
                width={script.width}
                height={script.height}
            />
        </>
    );
};

const Main: React.FC = () => {
    return (
        <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
            <Series>
                <Series.Sequence durationInFrames={720}>
                    <Scene01 />
                </Series.Sequence>
                <Series.Sequence durationInFrames={720}>
                    <Scene02 />
                </Series.Sequence>
                <Series.Sequence durationInFrames={720}>
                    <Scene03 />
                </Series.Sequence>
                <Series.Sequence durationInFrames={720}>
                    <Scene04 />
                </Series.Sequence>
                <Series.Sequence durationInFrames={720}>
                    <Scene05 />
                </Series.Sequence>
            </Series>
            <FilmGrain />
        </AbsoluteFill>
    );
};
