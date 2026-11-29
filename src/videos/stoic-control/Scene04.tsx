import React from 'react';
import { useCurrentFrame, spring } from 'remotion';
import { SafeZoneContainer, StopMotionWrapper, RansomWord, CompassSVG } from './components';

export const Scene04: React.FC<{ fps: number }> = ({ fps }) => {
    const frame = useCurrentFrame();
    const cardSpring = spring({ frame, fps, config: { damping: 12 } });
    const compassSpring = spring({ frame: frame - 20, fps, config: { damping: 14 } });

    return (
        <SafeZoneContainer>
            <StopMotionWrapper>
                {/* Bold Arabic Question Card */}
                <div
                    style={{
                        position: 'absolute',
                        top: '12%',
                        left: '50%',
                        transform: `translateX(-50%) scale(${cardSpring}) rotate(-2deg)`,
                        backgroundColor: '#EAB308',
                        color: '#111827',
                        padding: '28px 40px',
                        borderRadius: '4px',
                        border: '4px solid #111827',
                        boxShadow: '0 20px 40px rgba(0,0,0,0.6)',
                        textAlign: 'center',
                        width: '90%',
                    }}
                >
                    <div style={{ fontSize: '42px', fontWeight: 900, lineHeight: 1.3 }}>
                        هل نقدر نغيّر النتيجة توا؟
                    </div>
                </div>

                {/* Vintage brass compass background / floating element */}
                <div
                    style={{
                        position: 'absolute',
                        top: '42%',
                        left: '50%',
                        transform: `translateX(-50%) scale(${compassSpring})`,
                        width: 340,
                        height: 340,
                        filter: 'drop-shadow(0 20px 30px rgba(0,0,0,0.8))',
                    }}
                >
                    <CompassSVG />
                </div>

                {/* Ransom-note Subtitle: "التطبيق على أرض الواقع بسيط: كل ما تحس بضغط، اسأل نفسك: هل نقدر نغيّر النتيجة توا؟ لو لا، اسحب تركيزك فوراً في خطوتك الجاية وردّة فعلك." */}
                <div
                    style={{
                        position: 'absolute',
                        bottom: '40px',
                        width: '100%',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: '0 20px',
                        opacity: compassSpring,
                        transform: `translateY(${(1 - compassSpring) * 30}px)`,
                    }}
                >
                    <RansomWord word="لو" bgColor="#DC2626" textColor="#F3F4F6" rotation={3} />
                    <RansomWord word="لا،" bgColor="#F3F4F6" textColor="#111827" rotation={-2} />
                    <RansomWord word="اسحب" bgColor="#EAB308" textColor="#111827" rotation={2} />
                    <RansomWord word="تركيزك" bgColor="#111827" textColor="#F3F4F6" rotation={-1} />
                    <RansomWord word="فوراً" bgColor="#DC2626" textColor="#F3F4F6" rotation={4} />
                    <RansomWord word="في" bgColor="#F3F4F6" textColor="#111827" rotation={-3} />
                    <RansomWord word="خطوتك" bgColor="#EAB308" textColor="#111827" rotation={1} />
                    <RansomWord word="الجاية" bgColor="#111827" textColor="#F3F4F6" rotation={-2} />
                </div>
            </StopMotionWrapper>
        </SafeZoneContainer>
    );
};
