import React from 'react';

/**
 * Adapted from React Bits ShinyText (https://reactbits.dev/text-animations/shiny-text)
 * Lightweight CSS shimmer accent respecting prefers-reduced-motion.
 */
export function ShinyText({text, children, className = '', speed = 3.6}) {
  return <span className={`rb-shiny-text ${className}`} style={{animationDuration: `${speed}s`}}>
    {text ?? children}
  </span>;
}
