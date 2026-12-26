import React, {useEffect, useRef, useState} from 'react';

/**
 * Adapted from React Bits BlurText (https://reactbits.dev/text-animations/blur-text)
 * Plain CSS version with zero extra dependencies and reduced-motion support.
 */
export function BlurText({text = '', className = '', delay = 45, as: Tag = 'span'}) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }
    const id = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(id);
  }, [text]);

  const words = String(text).split(/\s+/u).filter(Boolean);
  return <Tag ref={ref} className={`rb-blur-text ${className}`}>
    {words.map((word, index) => <span key={`${word}-${index}`}
      className={`rb-blur-word ${visible ? 'is-visible' : ''}`}
      style={{transitionDelay: `${index * delay}ms`}}>
      {word}{index < words.length - 1 ? '\u00A0' : ''}
    </span>)}
  </Tag>;
}
