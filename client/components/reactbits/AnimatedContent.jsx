import React, {useEffect, useState} from 'react';

/**
 * Adapted from React Bits AnimatedContent (https://reactbits.dev/animations/animated-content)
 * Subtle staggered vertical entrance reveal honoring prefers-reduced-motion.
 */
export function AnimatedContent({children, delay = 0, distance = 12, className = '', style}) {
  const [visible, setVisible] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ));

  useEffect(() => {
    if (visible) return;
    const id = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(id);
  }, [visible]);

  return <div
    className={`rb-animated-content ${visible ? 'is-visible' : ''} ${className}`}
    style={{
      ...style,
      '--rb-distance': `${distance}px`,
      transitionDelay: `${Math.min(delay, 320)}ms`
    }}
  >
    {children}
  </div>;
}
