import React from 'react';
import {paths} from '../lib/icons.js';
import {BlurText} from './reactbits/BlurText.jsx';
import {SpotlightCard} from './reactbits/SpotlightCard.jsx';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';

function LandingIcon({name, size = 18}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

const FEATURES = [
  {
    icon: 'mic',
    title: 'Passage-pinned capsules',
    body: 'Highlight any sentence or bookmark a paragraph to leave a 20-second voice or written note that stays sealed until your friend gets there.'
  },
  {
    icon: 'sound',
    title: 'Bilingual reading companion',
    body: 'Translate scenes, explain tough passages with Sarvam 105B, and listen aloud across 11 Indian languages with Mayura v1 and Bulbul v3.'
  },
  {
    icon: 'link',
    title: 'Spoiler-free sharing',
    body: 'Send a one-click link or .marginbook file tied to sender and receiver IDs. Sync capsules across devices with Google or Dropbox.'
  }
];

const STEPS = [
  {num: '01', title: 'Import a book', desc: 'Drop a PDF, EPUB, DOCX, TXT, or Markdown file — up to 10M characters.'},
  {num: '02', title: 'Pin & translate', desc: 'Select lines to record notes, explain ideas, or hear the scene narrated.'},
  {num: '03', title: 'Share the margins', desc: 'Your friend reads at their pace and unlocks each note at the exact page.'}
];

/**
 * Editorial landing hero displayed when the reader's bookshelf is empty.
 * Zero external images, zero emojis, pure Newsreader + Plus Jakarta Sans craft.
 */
export function LandingHero({aiEnabled = false}) {
  return <section className="bm-landing" aria-label="Welcome to Borrowed Margins">
    <div className="bm-hero">
      <div className="bm-hero-copy">
        <button type="button" data-a="sarvam" className="bm-hero-eyebrow">
          <span className={`bm-hero-dot ${aiEnabled ? 'is-live' : ''}`} aria-hidden="true"/>
          <span>Powered by Sarvam AI</span>
          <span className="bm-hero-sep" aria-hidden="true">·</span>
          <span>11 Indian languages</span>
        </button>

        <h1 className="bm-hero-title">
          <BlurText text="Books remember"/> <em><BlurText text="who read them." delay={65}/></em>
        </h1>

        <p className="bm-hero-lead">
          Import any book into a calm, local-first reader. Highlight a passage to seal a voice or text capsule, translate and listen in 11 languages, and share spoiler-free links with friends.
        </p>

        <div className="bm-hero-ctas">
          <button type="button" className="primary bm-hero-primary" data-a="add">
            <LandingIcon name="plus" size={17}/>
            <span>Import a book</span>
          </button>
          <button type="button" className="outline bm-hero-secondary" data-a="walkthrough">
            <span>Take the walkthrough</span>
            <LandingIcon name="right" size={16}/>
          </button>
        </div>

        <div className="bm-hero-formats" aria-label="Supported formats">
          {['PDF', 'EPUB', 'DOCX', 'TXT', 'Markdown', '.marginbook'].map(fmt => (
            <span key={fmt} className="bm-format-chip">{fmt}</span>
          ))}
        </div>
      </div>

      <AnimatedContent delay={120} distance={14} className="bm-hero-preview-wrap">
        <div className="bm-hero-sheet" aria-hidden="true">
          <div className="bm-sheet-head">
            <span>Chapter IV · Opening</span>
            <span>Scene 2 of 18</span>
          </div>
          <p className="bm-sheet-prose">
            The evening train slowed before the bridge, and <mark className="bm-sheet-mark">every lit window along the embankment felt like someone keeping a page open for us.</mark> She folded the ticket neatly inside the cover.
          </p>
          <div className="bm-sheet-capsule">
            <div className="bm-sheet-cap-icon">
              <LandingIcon name="sound" size={15}/>
            </div>
            <div className="bm-sheet-cap-body">
              <strong>Voice capsule from Rani</strong>
              <span>Pinned to this line · 0:14</span>
            </div>
            <span className="bm-sheet-wave">
              <i/><i/><i/><i/><i/>
            </span>
          </div>
          <div className="bm-sheet-chips">
            <span className="bm-sheet-chip">
              <LandingIcon name="help" size={12}/>
              Sarvam 105B · Explain
            </span>
            <span className="bm-sheet-chip is-sage">
              Mayura v1 · Tamil
            </span>
            <span className="bm-sheet-chip">
              Bulbul v3 · Listen
            </span>
          </div>
        </div>
      </AnimatedContent>
    </div>

    <div className="bm-landing-features">
      {FEATURES.map((feat, idx) => (
        <AnimatedContent key={feat.title} delay={80 + idx * 60} distance={12}>
          <SpotlightCard className="bm-feat-card">
            <span className="bm-feat-icon"><LandingIcon name={feat.icon} size={19}/></span>
            <h2>{feat.title}</h2>
            <p>{feat.body}</p>
          </SpotlightCard>
        </AnimatedContent>
      ))}
    </div>

    <div className="bm-landing-steps">
      {STEPS.map(step => (
        <div key={step.num} className="bm-step">
          <span className="bm-step-num">{step.num}</span>
          <div>
            <h3>{step.title}</h3>
            <p>{step.desc}</p>
          </div>
        </div>
      ))}
    </div>
  </section>;
}
