import React, {useEffect, useRef, useState} from 'react';

/**
 * Adapted from React Bits CountUp (https://reactbits.dev/text-animations/count-up)
 * Smooth eased counter with reduced-motion support and zero external dependencies.
 */
export function CountUp({to = 0, from = 0, duration = 520, className = ''}) {
  const target = Number.isFinite(Number(to)) ? Number(to) : 0;
  const start = Number.isFinite(Number(from)) ? Number(from) : 0;
  const [value, setValue] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? target
      : start
  ));
  const prevRef = useRef(start);

  useEffect(() => {
    const initial = prevRef.current;
    prevRef.current = target;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setValue(target);
      return;
    }
    if (initial === target) {
      setValue(target);
      return;
    }
    const began = performance.now();
    let frame = 0;
    function tick(now) {
      const progress = Math.min(1, (now - began) / Math.max(120, duration));
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(initial + (target - initial) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return <span className={`rb-count-up ${className}`}>{value}</span>;
}
