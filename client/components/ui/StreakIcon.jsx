import React from 'react';
import {paths} from '../../lib/icons.js';

/**
 * Restrained single-weight streak mark using semantic currentColor (zero gradients).
 */
export function StreakIcon({active = false, size = 15, className = ''}) {
  if (!active) {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"
      className={className}>
      <path d={paths.book}/>
    </svg>;
  }

  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
    className={className}>
    <path fill="currentColor" fillOpacity="0.16" d="M12.3 2.5c.2 3-1.2 4.8-2.4 6.2C8.2 10.6 6.2 12.2 6.2 15a5.8 5.8 0 0 0 11.6 0c0-2.7-1.5-5.2-3.5-6.8-.3 1.3-1 2-1.7 2.2.8-2.1.7-5-.3-7.9Z"/>
  </svg>;
}
