import React from 'react';

/**
 * shadcn-style Skeleton placeholder (https://awesomeshadcn.dev/)
 * Subtle loading shimmer for translation, OCR, and custom voice fetches.
 */
export function Skeleton({lines = 3, label = 'Loading…', className = ''}) {
  return <div className={`ui-skeleton-group ${className}`} role="status" aria-live="polite" aria-label={label}>
    {Array.from({length: lines}, (_, idx) => (
      <span
        key={idx}
        className="ui-skeleton"
        style={{width: idx === lines - 1 ? '62%' : idx % 2 === 1 ? '92%' : '100%'}}
      />
    ))}
  </div>;
}
