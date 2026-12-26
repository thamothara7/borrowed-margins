import React, {useState} from 'react';

/**
 * shadcn-style Avatar primitive (https://awesomeshadcn.dev/)
 * Displays profile image with initials fallback and optional provider dot.
 */
export function Avatar({src, name = 'Reader', size = 28, provider, showDot = false, className = ''}) {
  const [failed, setFailed] = useState(false);
  const initials = String(name || 'R')
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('') || 'R';

  return <span className={`ui-avatar ${className}`} style={{width: size, height: size, fontSize: Math.round(size * 0.4)}} aria-hidden="true">
    {src && !failed
      ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>
      : <span>{initials}</span>}
    {showDot && provider && <i className={`ui-avatar-dot ui-avatar-dot-${provider}`} title={provider === 'google' ? 'Google' : 'Dropbox'}/>}
  </span>;
}
