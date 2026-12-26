import React, {useEffect, useId, useRef, useState} from 'react';

/**
 * shadcn-style accessible Select dropdown (https://awesomeshadcn.dev/)
 * Full keyboard support, clean themed popover, zero extra dependencies.
 */
export function Select({id, value, options = [], onChange, placeholder = 'Select…', disabled = false, label}) {
  const autoId = useId();
  const triggerId = id || autoId;
  const listId = `${triggerId}-listbox`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef(null);

  const selectedIndex = options.findIndex(opt => opt.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    function onPointerDown(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, selectedIndex]);

  function commit(index) {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange?.(option.value);
    setOpen(false);
  }

  function handleTriggerKeyDown(event) {
    if (disabled) return;
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(i => (i + 1) % Math.max(1, options.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(i => (i - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(Math.max(0, options.length - 1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      commit(activeIndex);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  return <div ref={wrapRef} className={`ui-select ${open ? 'is-open' : ''}`}>
    <button
      id={triggerId}
      type="button"
      className="ui-select-trigger"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listId}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && setOpen(o => !o)}
      onKeyDown={handleTriggerKeyDown}
    >
      <span className={selected ? 'ui-select-value' : 'ui-select-placeholder'}>
        {selected ? selected.label : placeholder}
      </span>
      <svg aria-hidden="true" className="ui-select-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="m6 9 6 6 6-6"/>
      </svg>
    </button>
    {open && <ul id={listId} className="ui-select-menu" role="listbox" aria-label={label}>
      {options.map((opt, idx) => {
        const isSelected = opt.value === value;
        const isActive = idx === activeIndex;
        return <li
          key={String(opt.value)}
          role="option"
          aria-selected={isSelected}
          className={`ui-select-option ${isSelected ? 'is-selected' : ''} ${isActive ? 'is-active' : ''}`}
          onMouseEnter={() => setActiveIndex(idx)}
          onClick={() => commit(idx)}
        >
          <span className="ui-select-option-label">{opt.label}</span>
          {isSelected && <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5"/>
          </svg>}
        </li>;
      })}
    </ul>}
  </div>;
}
