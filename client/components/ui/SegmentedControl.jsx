import React from 'react';

/**
 * shadcn-style SegmentedControl primitive (https://awesomeshadcn.dev/)
 */
export function SegmentedControl({options, value, onChange, label, disabled = false, className = ''}) {
  return <div className={`ui-segmented ${className}`} role="tablist" aria-label={label}>
    {options.map(option => {
      const active = option.value === value;
      return <button key={option.value} type="button" role="tab"
        aria-selected={active} disabled={disabled}
        className={`ui-segment ${active ? 'is-active' : ''}`}
        onClick={() => onChange(option.value)}>
        {option.label}
      </button>;
    })}
  </div>;
}
