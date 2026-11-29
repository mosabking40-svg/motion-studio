import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import scriptData from './script.json';
import { Scene01 } from './Scene01';
import { Scene02 } from './Scene02';
import { Scene03 } from './Scene03';
import { Scene04 } from './Scene04';
import { Scene05 } from './Scene05';

export const MainComposition: React.FC = () => {
    const fps = scriptData.fps;

    let currentFrame = 0;
    const scenesWithFrames = scriptData.scenes.map((scene) => {
        const from = currentFrame;
        currentFrame += scene.durationInFrames;
        return {
            ...scene,
            from,
        };
    });

    return (
        <AbsoluteFill style={{ backgroundColor: '#0A0A0A' }}>
            {scenesWithFrames.map((scene) => {
                let Component = Scene01;
                if (scene.id === 'Scene02') Component = Scene02;
                if (scene.id === 'Scene03') Component = Scene03;
                if (scene.id === 'Scene04') Component = Scene04;
                if (scene.id === 'Scene05') Component = Scene05;

                return (
                    <Sequence
                        key={scene.id}
                        from={scene.from}
                        durationInFrames={scene.durationInFrames}
                        name={scene.id}
                    >
                        <Component fps={fps} />
                    </Sequence>
                );
            })}
        </AbsoluteFill>
    );
};
