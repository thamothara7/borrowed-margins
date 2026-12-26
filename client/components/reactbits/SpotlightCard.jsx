import React, {useRef} from 'react';

/**
 * Adapted from React Bits SpotlightCard (https://reactbits.dev/components/spotlight-card)
 * Subtle cursor-following radial highlight using CSS custom properties.
 */
export function SpotlightCard({children, className = '', spotlightColor = 'rgba(18, 76, 64, 0.11)', ...props}) {
  const ref = useRef(null);

  function handleMove(event) {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--rb-mx', `${event.clientX - rect.left}px`);
    ref.current.style.setProperty('--rb-my', `${event.clientY - rect.top}px`);
    ref.current.style.setProperty('--rb-spotlight', spotlightColor);
  }

  return <article ref={ref} onMouseMove={handleMove} className={`rb-spotlight-card ${className}`} {...props}>
    {children}
  </article>;
}
