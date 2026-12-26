import React, {useEffect, useState} from 'react';
import {computeReadingStats} from '../../shared/core.js';
import {paths} from '../lib/icons.js';
import {Avatar} from './ui/Avatar.jsx';
import {Badge} from './ui/Badge.jsx';
import {SegmentedControl} from './ui/SegmentedControl.jsx';
import {Progress} from './ui/Progress.jsx';
import {CountUp} from './reactbits/CountUp.jsx';
import {StreakIcon} from './ui/StreakIcon.jsx';

const GOALS = [1, 2, 3, 5, 10];

function SmallIcon({name, size = 13}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

/**
 * Compact, single-view reader profile, streaks, 7-day activity, and auto-saved settings.
 */
export function ProfileModal({
  state,
  account = null,
  cloudEnabled = false,
  saveStatus = 'saved',
  lastSavedAt = null,
  onUpdateProfile,
  onOpenCloud,
  onSignOut,
  onClose
}) {
  const [name, setName] = useState(state?.name || account?.name || '');
  const [bio, setBio] = useState(state?.bio || '');
  const [dailyGoal, setDailyGoal] = useState(state?.activity?.dailyGoal || 2);
  const [savedLabel, setSavedLabel] = useState('');

  const stats = computeReadingStats({
    ...state,
    activity: {...(state?.activity || {}), dailyGoal}
  });
  const {streak} = stats;
  const displayName = name.trim() || account?.name || 'Local reader';

  useEffect(() => {
    if (saveStatus === 'saving') setSavedLabel('Saving…');
    else if (saveStatus === 'error') setSavedLabel('Save issue');
    else if (lastSavedAt) setSavedLabel('Saved');
    else setSavedLabel('Local');
  }, [saveStatus, lastSavedAt]);

  function commit(patch) {
    onUpdateProfile?.(patch);
  }

  return <div className="profile-modal">
    <div className="profile-hero">
      <Avatar src={account?.photo} name={displayName} size={50} provider={account?.provider}/>
      <div className="profile-hero-meta">
        <div className="profile-hero-name">
          <strong>{displayName}</strong>
          <Badge variant={account ? 'ok' : 'soft'}>
            {account ? (account.provider === 'google' ? 'Google' : 'Dropbox') : 'Local'}
          </Badge>
        </div>
        {account?.email ? <small>{account.email}</small> : <small>Progress &amp; streaks stay in this browser.</small>}
      </div>
      <span className={`profile-saved-pill ${saveStatus === 'error' ? 'is-error' : ''}`} role="status">
        {saveStatus !== 'saving' && saveStatus !== 'error' && <SmallIcon name="check" size={12}/>}
        {savedLabel}
      </span>
    </div>

    <div className="profile-streak-card">
      <div className="profile-streak-head">
        <div>
          <span className="profile-eyebrow">Reading streak</span>
          <div className="profile-streak-big">
            <span className={`profile-flame ${streak.current > 0 ? 'is-live' : ''}`} aria-hidden="true">
              <StreakIcon active={streak.current > 0} size={22}/>
            </span>
            <strong className="profile-streak-num"><CountUp to={streak.current}/></strong>
            <span className="profile-streak-unit">{streak.current === 1 ? 'day' : 'days'}</span>
          </div>
          <small>Best: {streak.best} {streak.best === 1 ? 'day' : 'days'} · {streak.totalScenes} scenes read</small>
        </div>
        <div className="profile-goal-box">
          <span className="profile-goal-label">
            {streak.goalMet ? 'Goal met today' : `${streak.todayScenes} / ${streak.dailyGoal} today`}
          </span>
          <Progress value={streak.todayScenes} max={streak.dailyGoal} label="Daily reading goal" className="profile-goal-progress"/>
        </div>
      </div>

      <div className="profile-week" aria-label="Last 7 days reading activity">
        {streak.last7Days.map(day => (
          <div key={day.key} className={`profile-day ${day.count > 0 ? 'is-active' : ''} ${day.isToday ? 'is-today' : ''}`}
            title={`${day.key}: ${day.count} ${day.count === 1 ? 'scene' : 'scenes'}`}>
            <span className="profile-day-dot">{day.count > 0 ? day.count : ''}</span>
            <span className="profile-day-lbl">{day.label}</span>
          </div>
        ))}
      </div>
    </div>

    <div className="profile-stats-grid">
      <div className="profile-stat"><strong><CountUp to={stats.booksCount}/></strong><span className="profile-stat-lbl">Books</span></div>
      <div className="profile-stat"><strong><CountUp to={stats.finishedCount}/></strong><span className="profile-stat-lbl">Completed</span></div>
      <div className="profile-stat"><strong><CountUp to={stats.capsulesCreated}/></strong><span className="profile-stat-lbl">Notes</span></div>
      <div className="profile-stat"><strong><CountUp to={stats.capsulesDiscovered}/></strong><span className="profile-stat-lbl">Discovered</span></div>
    </div>

    <div className="profile-fields">
      <div className="profile-fields-row">
        <div>
          <label htmlFor="profile-name">Display name</label>
          <input
            id="profile-name"
            maxLength={40}
            value={name}
            placeholder="Your name"
            onChange={e => {
              const next = e.target.value;
              setName(next);
              commit({name: next.trim()});
            }}
          />
        </div>
        <div>
          <label htmlFor="profile-bio">Reader note</label>
          <input
            id="profile-bio"
            maxLength={120}
            value={bio}
            placeholder="e.g. Sci-fi, Tamil classics"
            onChange={e => {
              const next = e.target.value;
              setBio(next);
              commit({bio: next.trim()});
            }}
          />
        </div>
      </div>
      <div>
        <label>Daily reading goal (scenes)</label>
        <SegmentedControl
          label="Daily reading goal"
          value={String(dailyGoal)}
          onChange={value => {
            const next = Number(value);
            setDailyGoal(next);
            commit({dailyGoal: next});
          }}
          options={GOALS.map(g => ({value: String(g), label: String(g)}))}
        />
      </div>
    </div>

    <div className="profile-actions">
      {account && onSignOut && (
        <button type="button" className="textbtn profile-signout" onClick={onSignOut}>Sign out</button>
      )}
      {cloudEnabled && (
        <button type="button" className="outline" onClick={onOpenCloud}>
          {account ? 'Cloud backups' : 'Connect account'}
        </button>
      )}
      <button type="button" className="primary" onClick={onClose}>Done</button>
    </div>
  </div>;
}
