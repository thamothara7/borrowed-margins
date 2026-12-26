import React from 'react';

/**
 * shadcn-style accessible linear Progress bar (https://awesomeshadcn.dev/)
 */
export function Progress({value = 0, max = 100, label = 'Progress', className = '', size = 'sm'}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return <div
    className={`ui-progress ui-progress-${size} ${className}`}
    role="progressbar"
    aria-label={label}
    aria-valuenow={pct}
    aria-valuemin={0}
    aria-valuemax={100}
  >
    <div className="ui-progress-indicator" style={{width: `${pct}%`}}/>
  </div>;
}

/**
 * Minimal SVG circular progress ring for daily reading goals.
 */
export function ProgressRing({value = 0, max = 100, size = 40, stroke = 3.5, children, label = 'Daily goal progress'}) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - pct);

  return <div className="ui-ring" style={{width: size, height: size}} role="progressbar"
    aria-label={label} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="ui-ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none"/>
      <circle
        className="ui-ring-fill"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        strokeWidth={stroke}
        fill="none"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
    {children && <span className="ui-ring-center">{children}</span>}
  </div>;
}
