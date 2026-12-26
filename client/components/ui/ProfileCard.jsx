import React from 'react';
import {Avatar} from './Avatar.jsx';
import {Badge} from './Badge.jsx';

/**
 * User profile summary card for signed-in Google / Dropbox sessions.
 */
export function ProfileCard({user, provider, booksCount = 0, notesCount = 0, onSignOut, disabled = false}) {
  const providerLabel = provider === 'google' ? 'Google' : 'Dropbox';
  return <div className="ui-profile-card">
    <Avatar src={user?.photo} name={user?.name || providerLabel} size={46} provider={provider}/>
    <div className="ui-profile-meta">
      <div className="ui-profile-name">
        <strong>{user?.name || `${providerLabel} reader`}</strong>
        <Badge variant="soft">{providerLabel}</Badge>
      </div>
      {user?.email && <small>{user.email}</small>}
      <div className="ui-profile-stats">
        <span>{booksCount} {booksCount === 1 ? 'book' : 'books'}</span>
        <span aria-hidden="true">·</span>
        <span>{notesCount} {notesCount === 1 ? 'note' : 'notes'}</span>
      </div>
    </div>
    {onSignOut && <button type="button" className="outline ui-profile-signout" disabled={disabled} onClick={onSignOut}>
      Sign out
    </button>}
  </div>;
}
