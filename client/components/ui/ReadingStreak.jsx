import React from 'react';
import {StreakIcon} from './StreakIcon.jsx';
import {Progress} from './Progress.jsx';

const weekday = new Intl.DateTimeFormat(undefined, {weekday: 'short'});
const dateLabel = new Intl.DateTimeFormat(undefined, {weekday: 'long', month: 'short', day: 'numeric'});

export function ReadingStreak({streak, detailed = false}) {
  const {current, best, todayScenes, dailyGoal, last7Days} = streak;
  const Wrapper = detailed ? 'section' : 'button';
  return <Wrapper className="reading-record" {...(detailed
    ? {'aria-label': 'Reading streak'}
    : {type: 'button', 'data-a': 'profile', title: 'View reading activity and adjust your goal'})}>
    <span className="record-heading">
      <span className="record-emblem"><StreakIcon active={current > 0} size={17}/></span>
      <strong>{current ? `${current}-day streak` : 'Start a reading streak'}</strong>
      {detailed ? <small>Best · {best} {best === 1 ? 'day' : 'days'}</small> : <span aria-hidden="true">↗</span>}
    </span>
    {detailed && <p>Finish one scene to count a reading day.</p>}
    <span className="record-week">
      {last7Days.map(day => {
        const date = new Date(day.key + 'T12:00:00');
        const description = `${dateLabel.format(date)}, ${day.count} ${day.count === 1 ? 'scene' : 'scenes'}`;
        return <span key={day.key} className="record-day" data-read={day.count > 0}
          data-today={day.isToday} aria-current={day.isToday ? 'date' : undefined}
          role="img" aria-label={description} title={description}>
          <span>{day.isToday ? 'Today' : weekday.format(date)}</span>
          <b aria-hidden="true">{day.count ? '✓' : '–'}</b>
        </span>;
      })}
    </span>
    <span className="record-goal">
      <span>{streak.goalMet ? 'Daily goal met' : 'Daily goal'}</span>
      <span>{streak.goalMet ? `${todayScenes} ${todayScenes === 1 ? 'scene' : 'scenes'} read today` : `${todayScenes} of ${dailyGoal} scenes today`}</span>
    </span>
    {detailed && <Progress value={todayScenes} max={dailyGoal} label="Daily reading goal"/>}
  </Wrapper>;
}
