import React, {useId} from 'react';
import {paths} from '../../lib/icons.js';

/**
 * Editorial duotone streak mark matching Borrowed Margins' brand palette
 * (#bd4b29 terracotta + #d96b38 amber + #fff6da parchment core).
 * Renders a crisp open book icon when streak is inactive (0 days).
 */
export function StreakIcon({active = false, size = 16, className = ''}) {
  const rawId = useId();
  const gradId = `bm-flame-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  if (!active) {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      className={className}>
      <path d={paths.book}/>
    </svg>;
  }

  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
    <defs>
      <linearGradient id={gradId} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#df723c"/>
        <stop offset="55%" stopColor="#c54f2a"/>
        <stop offset="100%" stopColor="#9e3418"/>
      </linearGradient>
    </defs>
    {/* Clean symmetric teardrop flame silhouette */}
    <path
      fill={`url(#${gradId})`}
      d="M12.3 2.1c.2 3.1-1.3 5-2.6 6.5C8 10.6 6 12.2 6 15.1A6 6 0 0 0 12 21a6 6 0 0 0 6-5.9c0-2.8-1.6-5.4-3.7-7.1-.3 1.4-1.1 2.2-1.8 2.4.9-2.2.8-5.3-.2-8.3Z"
    />
    {/* Warm parchment inner core */}
    <path
      fill="#fff4d6"
      opacity="0.92"
      d="M12 12.6c1.2 1.3 2.2 2.4 2.2 3.9a2.2 2.2 0 1 1-4.4 0c0-1.5 1-2.6 2.2-3.9Z"
    />
  </svg>;
}
