import {normalizeActivity} from './core.js';

export const STATE_SYNC_FORMAT = 'bm-state-1';
export const STATE_SYNC_FILE = 'borrowed-margins-state.json';
export const MAX_STATE_SYNC_BYTES = 512_000;

function cleanReadingEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (Number.isInteger(raw.page) && raw.page >= 0) out.page = raw.page;
  if (Number.isFinite(raw.lastReadAt) && raw.lastReadAt > 0) out.lastReadAt = Math.floor(raw.lastReadAt);
  if (Number.isFinite(raw.finished) && raw.finished > 0) out.finished = Math.floor(raw.finished);
  if (Number.isFinite(raw.reviewed) && raw.reviewed > 0) out.reviewed = Math.floor(raw.reviewed);
  if (Number.isFinite(raw.result) && raw.result >= 0) out.result = Math.floor(raw.result);
  if (Number.isFinite(raw.total) && raw.total >= 0) out.total = Math.floor(raw.total);
  if (typeof raw.favorite === 'boolean') out.favorite = raw.favorite;
  if (Number.isFinite(raw.favoriteAt) && raw.favoriteAt > 0) out.favoriteAt = Math.floor(raw.favoriteAt);
  return Object.keys(out).length ? out : null;
}

function cleanPrefs(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  if (Number.isInteger(raw.size) && raw.size >= 0 && raw.size <= 3) out.size = raw.size;
  if (['narrow', 'medium', 'wide'].includes(raw.margin)) out.margin = raw.margin;
  if (typeof raw.night === 'boolean') out.night = raw.night;
  if (typeof raw.lineTracking === 'boolean') out.lineTracking = raw.lineTracking;
  return out;
}

export function extractReaderSyncPayload(state = {}) {
  const reading = {};
  if (state.reading && typeof state.reading === 'object') {
    for (const [bookId, entry] of Object.entries(state.reading)) {
      if (!bookId || bookId.length > 120) continue;
      const cleaned = cleanReadingEntry(entry);
      if (cleaned) reading[bookId] = cleaned;
    }
  }
  return {
    format: STATE_SYNC_FORMAT,
    syncVersion: Number.isInteger(state.syncVersion) && state.syncVersion >= 0 ? state.syncVersion : 0,
    updatedAt: Number.isFinite(state.stateUpdatedAt) ? Math.floor(state.stateUpdatedAt) : Date.now(),
    activity: normalizeActivity(state.activity),
    reading,
    bio: typeof state.bio === 'string' ? state.bio.slice(0, 120) : '',
    prefs: cleanPrefs(state.prefs)
  };
}

export function withNextSyncVersion(payload, baseVersion = 0) {
  const prev = Number.isInteger(payload?.syncVersion) && payload.syncVersion >= 0 ? payload.syncVersion : 0;
  const base = Number.isInteger(baseVersion) && baseVersion >= 0 ? baseVersion : 0;
  return {...payload, syncVersion: Math.max(prev, base) + 1};
}

export function parseReaderSyncPayload(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_STATE_SYNC_BYTES) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || data.format !== STATE_SYNC_FORMAT) return null;
    return extractReaderSyncPayload({
      syncVersion: data.syncVersion,
      stateUpdatedAt: data.updatedAt,
      activity: data.activity,
      reading: data.reading,
      bio: data.bio,
      prefs: data.prefs
    });
  } catch {
    return null;
  }
}

export function mergeReaderState(localState, remotePayload) {
  if (!remotePayload || remotePayload.format !== STATE_SYNC_FORMAT) {
    return {nextState: localState, changed: false, shouldPush: false, conflicts: 0, baseVersion: 0};
  }
  let changed = false;
  let shouldPush = false;
  let conflicts = 0;
  const localSyncVersion = Number.isInteger(localState.syncVersion) && localState.syncVersion >= 0 ? localState.syncVersion : 0;
  const remoteSyncVersion = Number.isInteger(remotePayload.syncVersion) && remotePayload.syncVersion >= 0 ? remotePayload.syncVersion : 0;

  // 1. Reading streaks (activity.days[YYYY-MM-DD]): monotonic max per day so devices never lose progress.
  const localActivity = normalizeActivity(localState.activity);
  const remoteActivity = normalizeActivity(remotePayload.activity);
  const localUpdatedAt = Number.isFinite(localState.stateUpdatedAt) ? localState.stateUpdatedAt : 0;
  const remoteUpdatedAt = Number.isFinite(remotePayload.updatedAt) ? remotePayload.updatedAt : 0;
  const mergedDays = {...localActivity.days};
  const allDays = new Set([...Object.keys(localActivity.days), ...Object.keys(remoteActivity.days)]);
  for (const day of allDays) {
    const lVal = Number(localActivity.days[day]) || 0;
    const rVal = Number(remoteActivity.days[day]) || 0;
    if (rVal > lVal) {
      mergedDays[day] = rVal;
      changed = true;
    } else if (lVal > rVal) {
      shouldPush = true;
    }
  }
  const dayKeys = Object.keys(mergedDays).sort();
  while (dayKeys.length > 365) delete mergedDays[dayKeys.shift()];
  const daySum = Object.values(mergedDays).reduce((sum, n) => sum + (Number(n) || 0), 0);
  const totalScenes = Math.max(daySum, localActivity.totalScenes, remoteActivity.totalScenes);
  if (totalScenes !== localActivity.totalScenes) changed = true;
  if (totalScenes !== remoteActivity.totalScenes) shouldPush = true;
  let dailyGoal = localActivity.dailyGoal;
  if (remoteUpdatedAt > localUpdatedAt && remoteActivity.dailyGoal !== dailyGoal) {
    dailyGoal = remoteActivity.dailyGoal;
    changed = true;
  } else if (localUpdatedAt > remoteUpdatedAt && localActivity.dailyGoal !== remoteActivity.dailyGoal) {
    shouldPush = true;
  }
  const mergedActivity = {days: mergedDays, totalScenes, dailyGoal};

  // 2. Per-book progress & favorites: newest lastReadAt wins page; finished preserved; newest favoriteAt wins favorite.
  const localReading = localState.reading || {};
  const remoteReading = remotePayload.reading || {};
  const mergedReading = {...localReading};
  const allBookIds = new Set([...Object.keys(localReading), ...Object.keys(remoteReading)]);
  for (const bookId of allBookIds) {
    const l = cleanReadingEntry(localReading[bookId]);
    const r = cleanReadingEntry(remoteReading[bookId]);
    if (!r) { if (l) shouldPush = true; continue; }
    if (!l) {
      mergedReading[bookId] = r;
      changed = true;
      continue;
    }
    const lTime = l.lastReadAt || 0;
    const rTime = r.lastReadAt || 0;
    if (l.page !== undefined && r.page !== undefined && l.page !== r.page && lTime && rTime && lTime !== rTime) {
      conflicts++;
    }
    const base = rTime > lTime ? {...l, ...r} : {...r, ...l};
    // Preserve earliest finished timestamp if either device finished the book.
    if (l.finished || r.finished) {
      base.finished = l.finished && r.finished ? Math.min(l.finished, r.finished) : (l.finished || r.finished);
    }
    // Favorite follows whichever device toggled it more recently (or fell back to lastReadAt).
    const lFavAt = l.favoriteAt ?? (typeof l.favorite === 'boolean' ? lTime : -1);
    const rFavAt = r.favoriteAt ?? (typeof r.favorite === 'boolean' ? rTime : -1);
    if (rFavAt > lFavAt) {
      base.favorite = r.favorite;
      if (r.favoriteAt) base.favoriteAt = r.favoriteAt;
    } else if (lFavAt > rFavAt) {
      base.favorite = l.favorite;
      if (l.favoriteAt) base.favoriteAt = l.favoriteAt;
    }
    if (JSON.stringify(base) !== JSON.stringify(l)) changed = true;
    if (JSON.stringify(base) !== JSON.stringify(r)) shouldPush = true;
    mergedReading[bookId] = base;
  }

  // 3. Profile bio & prefs: newest snapshot wins.
  let nextBio = localState.bio || '';
  let nextPrefs = {...(localState.prefs || {})};
  if (remoteUpdatedAt > localUpdatedAt) {
    if (typeof remotePayload.bio === 'string' && remotePayload.bio !== nextBio) {
      nextBio = remotePayload.bio.slice(0, 120);
      changed = true;
    }
    const remotePrefs = cleanPrefs(remotePayload.prefs);
    if (Object.keys(remotePrefs).length) {
      const mergedPrefs = {...nextPrefs, ...remotePrefs};
      if (JSON.stringify(mergedPrefs) !== JSON.stringify(nextPrefs)) {
        nextPrefs = mergedPrefs;
        changed = true;
      }
    }
  } else if (localUpdatedAt > remoteUpdatedAt) {
    shouldPush = true;
  }

  if (remoteUpdatedAt > localUpdatedAt && localUpdatedAt > 0 && (
    (typeof remotePayload.bio === 'string' && remotePayload.bio !== nextBio) ||
    Object.keys(cleanPrefs(remotePayload.prefs)).length > 0
  )) {
    conflicts++;
  }
  const nextSyncVersion = Math.max(localSyncVersion, remoteSyncVersion);
  const nextState = changed ? {
    ...localState,
    syncVersion: nextSyncVersion,
    activity: mergedActivity,
    reading: mergedReading,
    bio: nextBio,
    prefs: nextPrefs,
    stateUpdatedAt: Math.max(localUpdatedAt, remoteUpdatedAt)
  } : localState;

  return {nextState, changed, shouldPush, conflicts, baseVersion: nextSyncVersion};
}
