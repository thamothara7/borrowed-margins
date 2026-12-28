import React, {useLayoutEffect, useRef, useState} from 'react';

/**
 * shadcn-style SegmentedControl primitive (https://awesomeshadcn.dev/)
 * Includes a measured sliding active pill indicator honoring reduced motion.
 */
export function SegmentedControl({options, value, onChange, label, disabled = false, className = ''}) {
  const trackRef = useRef(null);
  const tabRefs = useRef([]);
  const [thumb, setThumb] = useState(null);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const activeIdx = options.findIndex(opt => opt.value === value);
    const el = tabRefs.current[activeIdx];
    const track = trackRef.current;
    if (!el || !track) { setThumb(null); return; }
    let raf = 0;
    const measure = () => {
      if (!track.clientWidth || !el.offsetWidth) return;
      setThumb({left: el.offsetLeft, width: el.offsetWidth});
    };
    measure();
    raf = requestAnimationFrame(() => {
      measure();
      setReady(true);
    });
    if (typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(raf);
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [value, options.length]);

  return <div ref={trackRef} className={`ui-segmented ${thumb ? 'has-thumb' : ''} ${ready ? 'is-ready' : ''} ${className}`} role="tablist" aria-label={label}>
    {thumb && <span
      className="ui-segment-thumb"
      aria-hidden="true"
      style={{transform: `translateX(${thumb.left}px)`, width: `${thumb.width}px`}}
    />}
    {options.map((option, idx) => {
      const active = option.value === value;
      return <button
        key={option.value}
        ref={node => { tabRefs.current[idx] = node; }}
        type="button"
        role="tab"
        aria-selected={active}
        disabled={disabled}
        className={`ui-segment ${active ? 'is-active' : ''}`}
        onClick={() => onChange(option.value)}
      >
        {option.label}
      </button>;
    })}
  </div>;
}
