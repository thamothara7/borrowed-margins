import React, {useEffect, useState} from 'react';

/**
 * Adapted from React Bits SplitText (https://reactbits.dev/text-animations/split-text)
 * Masked staggered word slide-up reveal honoring prefers-reduced-motion.
 */
export function SplitText({text = '', delay = 40, className = ''}) {
  const [ready, setReady] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ));

  useEffect(() => {
    if (ready) return;
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, [ready, text]);

  const words = String(text).split(/\s+/).filter(Boolean);
  return <span className={`rb-split-text ${ready ? 'is-visible' : ''} ${className}`}>
    {words.map((word, idx) => (
      <span className="rb-split-mask" key={`${word}-${idx}`}>
        <span className="rb-split-word" style={{transitionDelay: `${Math.min(idx * delay, 320)}ms`}}>
          {word}{idx < words.length - 1 ? '\u00A0' : ''}
        </span>
      </span>
    ))}
  </span>;
}
