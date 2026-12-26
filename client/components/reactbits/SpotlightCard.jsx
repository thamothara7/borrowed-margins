import React from 'react';

/**
 * Quiet editorial card wrapper (cursor-following spotlight gradients removed).
 */
export function SpotlightCard({children, className = '', spotlightColor: _unused, ...props}) {
  return <article className={`rb-spotlight-card ${className}`} {...props}>
    {children}
  </article>;
}
