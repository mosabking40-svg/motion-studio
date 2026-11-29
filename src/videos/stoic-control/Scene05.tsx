import React from 'react';
import { useCurrentFrame, spring } from 'remotion';
import { SafeZoneContainer, StopMotionWrapper, RansomWord, SailingShipSVG } from './components';

export const Scene05: React.FC<{ fps: number }> = ({ fps }) => {
    const frame = useCurrentFrame();
    const shipSpring = spring({ frame, fps, config: { damping: 12 } });
    const cardSpring = spring({ frame: frame - 20, fps, config: { damping: 14 } });

    return (
        <SafeZoneContainer>
            <StopMotionWrapper>
                {/* Vintage Sailing Ship Cutout */}
                <div
                    style={{
                        position: 'absolute',
                        top: '25%',
                        left: '50%',
                        transform: `translateX(-50%) scale(${shipSpring}) rotate(3deg)`,
                        width: 420,
                        height: 340,
                        filter: 'drop-shadow(0 25px 35px rgba(0,0,0,0.9))',
                    }}
                >
                    <SailingShipSVG />
                </div>

                {/* Action Takeaway Ransom Note Card: "بطّل تحارب الريح.. وركّز على توجيه شراعك." */}
                <div
                    style={{
                        position: 'absolute',
                        bottom: '100px',
                        width: '100%',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: '0 20px',
                        transform: `translateY(${(1 - cardSpring) * 50}px)`,
                        opacity: cardSpring,
                    }}
                >
                    <RansomWord word="بطّل" bgColor="#DC2626" textColor="#F3F4F6" rotation={-3} />
                    <RansomWord word="تحارب" bgColor="#EAB308" textColor="#111827" rotation={2} />
                    <RansomWord word="الريح.." bgColor="#111827" textColor="#F3F4F6" rotation={-1} />
                    <RansomWord word="وركّز" bgColor="#EAB308" textColor="#111827" rotation={4} />
                    <RansomWord word="على" bgColor="#F3F4F6" textColor="#111827" rotation={-2} />
                    <RansomWord word="توجيه" bgColor="#111827" textColor="#F3F4F6" rotation={3} />
                    <RansomWord word="شراعك." bgColor="#DC2626" textColor="#F3F4F6" rotation={-3} />
                </div>
            </StopMotionWrapper>
        </SafeZoneContainer>
    );
};
