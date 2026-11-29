import React from 'react';
import { useCurrentFrame, spring } from 'remotion';
import { SafeZoneContainer, StopMotionWrapper, RansomWord, PocketWatchSVG } from './components';

export const Scene03: React.FC<{ fps: number }> = ({ fps }) => {
    const frame = useCurrentFrame();
    const watchSpring = spring({ frame, fps, config: { damping: 12 } });
    const textSpring = spring({ frame: frame - 15, fps, config: { damping: 14 } });

    // Ticking rotation calculation
    const tickRotation = Math.sin(frame * 0.5) * 15;

    return (
        <SafeZoneContainer>
            <StopMotionWrapper>
                {/* Vintage ticking pocket watch */}
                <div
                    style={{
                        position: 'absolute',
                        top: '20%',
                        left: '50%',
                        transform: `translateX(-50%) scale(${watchSpring}) rotate(${tickRotation}deg)`,
                        width: 380,
                        height: 420,
                        filter: 'drop-shadow(0 25px 35px rgba(0,0,0,0.8))',
                    }}
                >
                    <PocketWatchSVG />
                </div>

                {/* Floating engraved paper scraps for opinions / results */}
                <div
                    style={{
                        position: 'absolute',
                        top: '52%',
                        left: '15%',
                        backgroundColor: '#F3F4F6',
                        color: '#111827',
                        padding: '12px 20px',
                        fontWeight: 800,
                        fontSize: '28px',
                        border: '2px solid #111827',
                        transform: `rotate(-8deg) scale(${watchSpring})`,
                        boxShadow: '0 10px 20px rgba(0,0,0,0.5)',
                    }}
                >
                    رأي الناس فيك
                </div>

                <div
                    style={{
                        position: 'absolute',
                        top: '62%',
                        right: '15%',
                        backgroundColor: '#DC2626',
                        color: '#F3F4F6',
                        padding: '12px 20px',
                        fontWeight: 800,
                        fontSize: '28px',
                        border: '2px solid #111827',
                        transform: `rotate(6deg) scale(${watchSpring})`,
                        boxShadow: '0 10px 20px rgba(0,0,0,0.5)',
                    }}
                >
                    نتيجة امتحان
                </div>

                {/* Ransom-note Subtitle: "رأي الناس فيك، نتيجة امتحان بعد ما سلّمت الورقة، أو تأخر رزق؛ كلها خارج دائرتك، والقلق عليها يحرق طاقتك بدون أي نتيجة." */}
                <div
                    style={{
                        position: 'absolute',
                        bottom: '50px',
                        width: '100%',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: '0 20px',
                        opacity: textSpring,
                        transform: `translateY(${(1 - textSpring) * 40}px)`,
                    }}
                >
                    <RansomWord word="رأي" bgColor="#EAB308" textColor="#111827" rotation={-2} />
                    <RansomWord word="الناس" bgColor="#F3F4F6" textColor="#111827" rotation={3} />
                    <RansomWord word="فيك،" bgColor="#111827" textColor="#F3F4F6" rotation={-1} />
                    <RansomWord word="نتيجة" bgColor="#DC2626" textColor="#F3F4F6" rotation={2} />
                    <RansomWord word="امتحان" bgColor="#F3F4F6" textColor="#111827" rotation={-3} />
                    <RansomWord word="أو" bgColor="#EAB308" textColor="#111827" rotation={1} />
                    <RansomWord word="تأخر" bgColor="#111827" textColor="#F3F4F6" rotation={-2} />
                    <RansomWord word="رزق؛" bgColor="#DC2626" textColor="#F3F4F6" rotation={4} />
                    <RansomWord word="كلها" bgColor="#F3F4F6" textColor="#111827" rotation={-1} />
                    <RansomWord word="خارج" bgColor="#EAB308" textColor="#111827" rotation={2} />
                    <RansomWord word="دائرتك" bgColor="#DC2626" textColor="#F3F4F6" rotation={-3} />
                </div>
            </StopMotionWrapper>
        </SafeZoneContainer>
    );
};
