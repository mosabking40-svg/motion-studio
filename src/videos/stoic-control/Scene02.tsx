import React from 'react';
import { useCurrentFrame, spring } from 'remotion';
import { SafeZoneContainer, StopMotionWrapper, RansomWord } from './components';

export const Scene02: React.FC<{ fps: number }> = ({ fps }) => {
    const frame = useCurrentFrame();
    const splitSpring = spring({ frame, fps, config: { damping: 14 } });
    const textSpring = spring({ frame: frame - 20, fps, config: { damping: 12 } });

    return (
        <SafeZoneContainer>
            <StopMotionWrapper>
                {/* Split-screen torn paper background divider */}
                <div
                    style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: `${splitSpring * 50}%`,
                        width: 30,
                        backgroundColor: '#EAB308',
                        boxShadow: '0 0 30px rgba(234, 179, 8, 0.8)',
                        zIndex: 10,
                        transform: 'skewX(-5deg)',
                    }}
                />

                {/* Left half: Inside Control (Golden glow) */}
                <div
                    style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: 0,
                        width: '50%',
                        backgroundColor: '#111827',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: 40,
                        borderRight: '4px dashed #EAB308',
                    }}
                >
                    <div
                        style={{
                            width: 250,
                            height: 250,
                            borderRadius: '50%',
                            backgroundColor: 'rgba(234, 179, 8, 0.15)',
                            border: '6px solid #EAB308',
                            display: 'flex',
                            justifyContent: 'center',
                            alignItems: 'center',
                            boxShadow: '0 0 50px rgba(234, 179, 8, 0.4)',
                        }}
                    >
                        <span style={{ color: '#EAB308', fontSize: '36px', fontWeight: 900 }}>تـمـلـكـهـا</span>
                    </div>
                </div>

                {/* Right half: Outside Control (Dark shadowy chaos collage) */}
                <div
                    style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        right: 0,
                        width: '50%',
                        backgroundColor: '#050505',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: 40,
                    }}
                >
                    <div
                        style={{
                            width: 250,
                            height: 250,
                            borderRadius: '20px',
                            backgroundColor: 'rgba(220, 38, 38, 0.15)',
                            border: '6px solid #DC2626',
                            display: 'flex',
                            justifyContent: 'center',
                            alignItems: 'center',
                            boxShadow: '0 0 50px rgba(220, 38, 38, 0.4)',
                            transform: 'rotate(5deg)',
                        }}
                    >
                        <span style={{ color: '#DC2626', fontSize: '32px', fontWeight: 900 }}>خارج يدك</span>
                    </div>
                </div>

                {/* Subtitles / Ransom words: "قبل ألفي سنة، الفيلسوف الرواقي إبكتيتوس لخّص راحة البال في قاعدة واحدة: الحياة مقسومة لنصفين؛ أشياء تملكها.. وأشياء ما تملكهاش." */}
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
                        zIndex: 20,
                        opacity: textSpring,
                        transform: `translateY(${(1 - textSpring) * 40}px)`,
                    }}
                >
                    <RansomWord word="قبل" bgColor="#F3F4F6" textColor="#111827" rotation={-2} />
                    <RansomWord word="ألفي" bgColor="#EAB308" textColor="#111827" rotation={2} />
                    <RansomWord word="سنة،" bgColor="#F3F4F6" textColor="#111827" rotation={-1} />
                    <RansomWord word="إبكتيتوس" bgColor="#DC2626" textColor="#F3F4F6" rotation={3} />
                    <RansomWord word="لخّص" bgColor="#EAB308" textColor="#111827" rotation={-3} />
                    <RansomWord word="راحة" bgColor="#F3F4F6" textColor="#111827" rotation={2} />
                    <RansomWord word="البال" bgColor="#111827" textColor="#F3F4F6" rotation={-2} />
                    <RansomWord word="الحياة" bgColor="#EAB308" textColor="#111827" rotation={1} />
                    <RansomWord word="مقسومة" bgColor="#DC2626" textColor="#F3F4F6" rotation={-4} />
                    <RansomWord word="لنصفين" bgColor="#F3F4F6" textColor="#111827" rotation={2} />
                </div>
            </StopMotionWrapper>
        </SafeZoneContainer>
    );
};
