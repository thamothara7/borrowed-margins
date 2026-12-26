import React, {useEffect, useState} from 'react';

/**
 * Adapted from React Bits FadeContent (https://reactbits.dev/animations/fade-content)
 * Smooth opacity + subtle blur entrance for reader pages and view transitions.
 */
export function FadeContent({children, className = '', blur = false, duration = 260, resetKey}) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    setShown(false);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(true);
      return;
    }
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, [resetKey]);

  return <div className={`rb-fade-content ${blur ? 'with-blur' : ''} ${shown ? 'is-visible' : ''} ${className}`}
    style={{transitionDuration: `${duration}ms`}}>
    {children}
  </div>;
}
