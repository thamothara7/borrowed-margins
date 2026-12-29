import React from 'react';
import {paths} from '../../lib/icons.js';
import {Avatar} from './Avatar.jsx';
import {StreakIcon} from './StreakIcon.jsx';

function NavIcon({name, size = 18}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

export function Navbar({screen, waitingCount = 0, cloudEnabled = false, librarySync = false, notificationCount = 0, account = null, streakDays = 0, night = false}) {
  const friendlyName = account?.name && !['Google reader', 'Dropbox reader'].includes(account.name)
    ? account.name.split(' ')[0]
    : (account?.email ? account.email.split('@')[0] : account ? (account.provider === 'google' ? 'Google' : 'Dropbox') : 'Sign in');

  return <header className="bm-navbar-wrap">
    <div className="bm-navbar">
      <button type="button" className="brand bm-nav-brand" data-a="shelf" aria-label="Borrowed Margins bookshelf">
        <svg aria-hidden="true" width="30" height="30" viewBox="0 0 36 36" fill="none">
          <path d="M2 5Q10 4 17 9V32Q11 27 2 27ZM34 5Q26 4 19 9V32Q25 27 34 27Z" fill="var(--green)"/>
          <path d="M6.5 14v5m4-8v11m4-6v4m8-4v4m4-9v11m4-8v5" stroke="var(--call)" strokeWidth="1.8" strokeLinecap="round"/>
        </svg>
        <span className="bm-brand-text">Borrowed Margins</span>
      </button>

      <nav className="bm-nav-pills" aria-label="Main navigation">
        <button type="button" data-a="shelf" className={`bm-nav-pill ${screen === 'shelf' ? 'is-active' : ''}`}
          aria-current={screen === 'shelf' ? 'page' : undefined}>
          <NavIcon name="book" size={16}/>
          <span>Bookshelf</span>
        </button>
        <button type="button" data-a="notes" className={`bm-nav-pill ${screen === 'notes' ? 'is-active' : ''}`}
          aria-current={screen === 'notes' ? 'page' : undefined}>
          <NavIcon name="inbox" size={16}/>
          <span>Capsules</span>
          {waitingCount > 0 && <span className="count">{waitingCount}</span>}
        </button>
      </nav>

      <div className="bm-nav-actions">
        <button type="button" data-a="command" className="bm-cmd-trigger"
          aria-label="Quick search and commands (Command K)" title="Quick search (⌘K)">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
          </svg>
        </button>
        <button type="button" data-a="profile" className={`bm-streak-pill ${streakDays > 0 ? 'has-streak' : ''}`}
          aria-label={streakDays > 0 ? `${streakDays} day reading streak. Open profile.` : 'Open reader profile'}
          title={streakDays > 0 ? `${streakDays} day reading streak` : 'Reader profile'}>
          {streakDays ? <StreakIcon active size={14}/> : <NavIcon name="user" size={16}/>}
          {streakDays > 0 && <span className="bm-streak-count">{streakDays}</span>}
        </button>
        {account && librarySync && (
          <button type="button" data-a="notifications" className={`icon bm-nav-theme bm-notif-btn ${notificationCount > 0 ? 'has-unread' : ''}`}
            aria-label={notificationCount > 0 ? `${notificationCount} shared book notifications` : 'Notifications'}
            title={notificationCount > 0 ? `${notificationCount} new shared ${notificationCount === 1 ? 'book' : 'books'}` : 'Notifications'}>
            <NavIcon name="bell" size={17}/>
            {notificationCount > 0 && <span className="bm-notif-badge">{notificationCount > 9 ? '9+' : notificationCount}</span>}
          </button>
        )}
        <button type="button" data-a="theme" className="icon bm-nav-theme"
          aria-label={night ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-pressed={night}
          title={night ? 'Light mode' : 'Dark mode'}>
          <NavIcon name={night ? 'sun' : 'moon'} size={17}/>
        </button>
        {cloudEnabled && (
          <button type="button" data-a={account ? 'profile' : 'account'}
            aria-label={account ? `Open profile for ${account.email || account.name}` : 'Sign in with Google or Dropbox'}
            title={account ? `${account.name} (${account.email || account.provider})` : 'Sign in'}
            className={account ? 'outline account-pill bm-nav-account is-signed-in' : 'outline bm-nav-account'}>
            {account
              ? <Avatar src={account.photo} name={account.name || account.email} size={30} provider={account.provider}/>
              : null}
            <span className="account-name">{friendlyName}</span>
          </button>
        )}
      </div>
    </div>
  </header>;
}
