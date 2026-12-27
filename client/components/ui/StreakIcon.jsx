import React from 'react';
import {paths} from '../../lib/icons.js';

/**
 * Understated editorial reading-streak mark: a crisp ribbon bookmark.
 * Solid silhouette when active, clean outline when inactive.
 */
export function StreakIcon({active = false, size = 15, className = ''}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill={active ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}>
    <path d={paths.mark}/>
  </svg>;
}
