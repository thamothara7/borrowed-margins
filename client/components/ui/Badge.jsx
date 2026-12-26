import React from 'react';

/**
 * shadcn-style Badge primitive (https://awesomeshadcn.dev/)
 */
export function Badge({children, variant = 'soft', className = ''}) {
  return <span className={`ui-badge ui-badge-${variant} ${className}`}>{children}</span>;
}
