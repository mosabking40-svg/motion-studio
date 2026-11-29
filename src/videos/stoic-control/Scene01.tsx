import React from 'react';
import { useCurrentFrame, spring } from 'remotion';
import { SafeZoneContainer, StopMotionWrapper, RansomWord, StoicBustSVG } from './components';

export const Scene01: React.FC<{ fps: number }> = ({ fps }) => {
    const frame = useCurrentFrame();

    const titleSpring = spring({ frame, fps, config: { damping: 12 } });
    const bustSpring = spring({ frame: frame - 15, fps, config: { damping: 14 } });
    const stringSpring = spring({ frame: frame - 30, fps, config: { damping: 10 } });

    return (
        <SafeZoneContainer>
            <StopMotionWrapper>
                {/* Classical Marble Bust in background */}
                <div
                    style={{
                        position: 'absolute',
                        top: '15%',
                        left: '10%',
                        width: '80%',
                        height: '50%',
                        transform: `scale(${0.8 + bustSpring * 0.2}) rotate(${(1 - bustSpring) * -5}deg)`,
                        opacity: bustSpring,
                        filter: 'contrast(1.4) drop-shadow(0 20px 30px rgba(0,0,0,0.9))',
                    }}
                >
                    <StoicBustSVG />
                </div>

                {/* Red taut strings crossing over bust */}
                <div
                    style={{
                        position: 'absolute',
                        top: '40%',
                        left: 0,
                        width: '100%',
                        height: 12,
                        backgroundColor: '#DC2626',
                        transform: `scaleX(${stringSpring}) rotate(-15deg)`,
                        boxShadow: '0 0 20px #DC2626',
                    }}
                />
                <div
                    style={{
                        position: 'absolute',
                        top: '55%',
                        left: 0,
                        width: '100%',
                        height: 10,
                        backgroundColor: '#EAB308',
                        transform: `scaleX(${stringSpring}) rotate(25deg)`,
                        boxShadow: '0 0 20px #EAB308',
                    }}
                />

                {/* Ransom-note hook reveal: "أغلب توترك اليومي سببه إنك تحاول تتحكم في أشياء مش في يدك أصلاً." */}
                <div
                    style={{
                        position: 'absolute',
                        bottom: '80px',
                        width: '100%',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: '0 20px',
                        transform: `translateY(${(1 - titleSpring) * 50}px)`,
                        opacity: titleSpring,
                    }}
                >
                    <RansomWord word="أغلب" bgColor="#DC2626" textColor="#F3F4F6" rotation={-3} />
                    <RansomWord word="توترك" bgColor="#EAB308" textColor="#111827" rotation={2} />
                    <RansomWord word="اليومي" bgColor="#F3F4F6" textColor="#111827" rotation={-1} />
                    <RansomWord word="سببه" bgColor="#111827" textColor="#F3F4F6" rotation={4} />
                    <RansomWord word="إنك" bgColor="#EAB308" textColor="#111827" rotation={-2} />
                    <RansomWord word="تحاول" bgColor="#F3F4F6" textColor="#111827" rotation={3} />
                    <RansomWord word="تتحكم" bgColor="#DC2626" textColor="#F3F4F6" rotation={-4} />
                    <RansomWord word="في" bgColor="#F3F4F6" textColor="#111827" rotation={1} />
                    <RansomWord word="أشياء" bgColor="#EAB308" textColor="#111827" rotation={-2} />
                    <RansomWord word="مش" bgColor="#111827" textColor="#F3F4F6" rotation={3} />
                    <RansomWord word="في" bgColor="#F3F4F6" textColor="#111827" rotation={-1} />
                    <RansomWord word="يدك" bgColor="#DC2626" textColor="#F3F4F6" rotation={2} />
                    <RansomWord word="أصلاً." bgColor="#EAB308" textColor="#111827" rotation={-3} />
                </div>
            </StopMotionWrapper>
        </SafeZoneContainer>
    );
};
