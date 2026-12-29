import React from 'react';
import {paths} from '../../lib/icons.js';

function FooterIcon({name, size = 15}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

/**
 * Editorial app footer matching Navbar.jsx:
 * brand identity, grouped navigation links, crawlable privacy link,
 * and clickable Sarvam AI powered-by badge.
 */
export function Footer({aiEnabled = false}) {
  return <footer className="bm-footer-wrap">
    <div className="bm-footer">
      <div className="bm-footer-top">
        <div className="bm-footer-brand">
          <button type="button" className="brand bm-footer-logo" data-a="shelf" aria-label="Borrowed Margins bookshelf">
            <svg aria-hidden="true" width="26" height="26" viewBox="0 0 36 36" fill="none">
              <path d="M2 5Q10 4 17 9V32Q11 27 2 27ZM34 5Q26 4 19 9V32Q25 27 34 27Z" fill="var(--green)"/>
              <path d="M6.5 14v5m4-8v11m4-6v4m8-4v4m4-9v11m4-8v5" stroke="var(--call)" strokeWidth="1.8" strokeLinecap="round"/>
            </svg>
            <span>Borrowed Margins</span>
          </button>
          <p className="bm-footer-tagline">
            Import books, leave passage-pinned voice &amp; text notes, and share spoiler-free links across 11 Indian languages.
          </p>
        </div>

        <div className="bm-footer-cols">
          <div className="bm-footer-col">
            <span className="bm-footer-heading">Guide</span>
            <button type="button" data-a="walkthrough" className="bm-footer-link">Walkthrough</button>
            <button type="button" data-a="help" className="bm-footer-link">How it works</button>
            <button type="button" data-a="sarvam" className="bm-footer-link">
              <span>Sarvam AI</span>
              <span className={`bm-footer-dot ${aiEnabled ? 'is-live' : ''}`} aria-hidden="true"/>
            </button>
          </div>

          <div className="bm-footer-col">
            <span className="bm-footer-heading">Privacy</span>
            <button type="button" data-a="privacy" className="bm-footer-link">Storage &amp; privacy</button>
            <a href="privacy.html" className="bm-footer-link">Privacy policy</a>
          </div>
        </div>
      </div>

      <div className="bm-footer-bottom">
        <button type="button" data-a="sarvam" className="bm-footer-pill">
          <FooterIcon name="sound" size={14}/>
          <span>Powered by Sarvam AI</span>
          <span className="bm-footer-pill-sep" aria-hidden="true">·</span>
          <span className="bm-footer-pill-models">Saaras v4 · Translate v1 · Bulbul v4 Flash · 105B High</span>
        </button>
        <span className="bm-footer-meta">Local-first reading<span className="bm-footer-shortcuts"> · Turn scenes with <kbd className="kbd">←</kbd> <kbd className="kbd">→</kbd></span></span>
      </div>
    </div>
  </footer>;
}
