import React from 'react';

/**
 * Calm editorial emphasis span (animated linear-gradient shimmer removed).
 */
export function ShinyText({text, children, className = ''}) {
  return <span className={`rb-shiny-text ${className}`}>
    {text ?? children}
  </span>;
}
