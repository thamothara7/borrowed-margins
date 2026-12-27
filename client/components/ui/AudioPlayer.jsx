import React, {useEffect, useRef, useState} from 'react';

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Custom editorial audio player with scrubbing, speed cycling, mute toggle,
 * and optional paragraph-by-paragraph transport controls (prev/next/auto-advance).
 */
export function AudioPlayer({
  src,
  autoPlay = false,
  label = 'Scene audio',
  caption = '',
  onProgress,
  onPrev,
  onNext,
  hasPrev = false,
  hasNext = false,
  onEnded
}) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(0);
  const progressCbRef = useRef(onProgress);
  progressCbRef.current = onProgress;

  // High-frequency sync while playing (native timeupdate only fires ~4 Hz).
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const step = () => {
      const el = audioRef.current;
      if (el && !el.paused && !el.ended) {
        const ct = el.currentTime || 0;
        const dur = el.duration || 0;
        progressCbRef.current?.({currentTime: ct, duration: dur, playing: true});
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [playing, src]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    setCurrentTime(0);
    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    el.playbackRate = SPEEDS[speedIndex];
    el.muted = muted;
    if (autoPlay) {
      el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      setPlaying(false);
    }
  }, [src, autoPlay]);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      el.pause();
      setPlaying(false);
    }
  }

  function handleSeek(event) {
    const el = audioRef.current;
    const next = Number(event.target.value);
    if (!el || !Number.isFinite(next)) return;
    el.currentTime = next;
    setCurrentTime(next);
    onProgress?.({currentTime: next, duration, playing: !el.paused && !el.ended});
  }

  function cycleSpeed() {
    const nextIndex = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(nextIndex);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[nextIndex];
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
  }

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const speed = SPEEDS[speedIndex];

  return <div className="bm-audio" role="region" aria-label={label}>
    <audio
      ref={audioRef}
      src={src}
      preload="metadata"
      onLoadedMetadata={e => setDuration(e.currentTarget.duration || 0)}
      onDurationChange={e => setDuration(e.currentTarget.duration || 0)}
      onTimeUpdate={e => {
        const ct = e.currentTarget.currentTime || 0;
        const dur = e.currentTarget.duration || 0;
        setCurrentTime(ct);
        onProgress?.({currentTime: ct, duration: dur, playing: !e.currentTarget.paused && !e.currentTarget.ended});
      }}
      onPlay={e => {
        setPlaying(true);
        onProgress?.({currentTime: e.currentTarget.currentTime || 0, duration: e.currentTarget.duration || 0, playing: true});
      }}
      onPause={() => setPlaying(false)}
      onEnded={() => {
        setPlaying(false);
        setCurrentTime(0);
        if (onEnded) onEnded();
        else onProgress?.(null);
      }}
    />
    {onPrev && (
      <button type="button" className="bm-audio-step" disabled={!hasPrev} onClick={onPrev} aria-label="Previous paragraph" title="Previous paragraph">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM18 5v14L9 12z"/></svg>
      </button>
    )}
    <button
      type="button"
      className="bm-audio-play"
      onClick={togglePlay}
      aria-label={playing ? 'Pause narration' : 'Play narration'}
      title={playing ? 'Pause' : 'Play'}
    >
      {playing
        ? <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1.2"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2"/></svg>
        : <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4a1 1 0 0 0 1.52.85l11.2-7.2a1 1 0 0 0 0-1.7L8.52 3.95A1 1 0 0 0 7 4.8Z"/></svg>}
    </button>
    {onNext && (
      <button type="button" className="bm-audio-step" disabled={!hasNext} onClick={onNext} aria-label="Next paragraph" title="Next paragraph">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM6 5l9 7-9 7z"/></svg>
      </button>
    )}

    {caption && <span className="bm-audio-caption">{caption}</span>}

    <span className="bm-audio-time">{formatTime(currentTime)}</span>

    <div className="bm-audio-track">
      <div className="bm-audio-fill" style={{width: `${progress}%`}}/>
      <input
        type="range"
        className="bm-audio-range"
        min={0}
        max={duration > 0 ? duration : 0}
        step={0.1}
        value={Math.min(currentTime, duration > 0 ? duration : 0)}
        onChange={handleSeek}
        aria-label="Seek narration"
        disabled={duration <= 0}
      />
    </div>

    <span className="bm-audio-time bm-audio-dur">{formatTime(duration)}</span>

    <button
      type="button"
      className="bm-audio-speed"
      onClick={cycleSpeed}
      aria-label={`Playback speed ${speed}x`}
      title="Change speed"
    >
      {speed}×
    </button>

    <button
      type="button"
      className="bm-audio-mute"
      onClick={toggleMute}
      aria-label={muted ? 'Unmute narration' : 'Mute narration'}
      title={muted ? 'Unmute' : 'Mute'}
    >
      {muted
        ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6m0-6 6 6"/></svg>
        : <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>}
    </button>
  </div>;
}
