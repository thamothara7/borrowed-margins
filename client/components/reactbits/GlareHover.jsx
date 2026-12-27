import React from 'react';

/**
 * Adapted from React Bits GlareHover (https://reactbits.dev/animations/glare-hover)
 * Quiet diagonal matte sheen sweep on book covers; no neon gradients.
 */
export function GlareHover({children, className = ''}) {
  return <span className={`rb-glare-hover ${className}`}>
    {children}
    <span className="rb-glare-sheen" aria-hidden="true"/>
  </span>;
}
