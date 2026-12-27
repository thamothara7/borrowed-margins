import React from 'react';
import {paths} from '../lib/icons.js';
import {BlurText} from './reactbits/BlurText.jsx';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';
import {SpotlightCard} from './reactbits/SpotlightCard.jsx';
import {TextLoop} from './reactbits/TextLoop.jsx';

function Icon({name}) {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

const features = [
  {
    title: 'Leave a voice capsule',
    body: 'Highlight a line and record up to 20 seconds of your voice, or leave a written note.',
    drawing: <g transform="rotate(-7 24 24)">
      <path d="M6 8h36v26H24L13 42v-8H6Z"/>
      <path d="M13 20v3m5-7v11m6-15v18m6-14v10m5-7v4"/>
    </g>
  },
  {
    title: 'Read across languages',
    body: 'Translate passages, hear them aloud or ask for an explanation with Sarvam AI.',
    drawing: <g transform="rotate(6 24 24)">
      <path d="M3 7h26v13H17v12H3Z"/>
      <path d="M8 14h15m-8-4v4m5 0q-2 8-12 13m3-10q1 5 5 7"/>
      <path d="M19 20h26v22H19Z"/>
      <path d="m26 37 6-13 6 13m-10-4h8"/>
    </g>
  },
  {
    title: 'Share without spoilers',
    body: 'Send a link or a .marginbook file. Each note opens when your friend reaches its passage.',
    drawing: <g transform="rotate(-10 24 24)">
      <path d="M3 20 45 5 33 42 22 30 13 37l1-12Z"/>
      <path d="M14 25 45 5 22 30m-8-5 8 5"/>
      <path d="m3 30 4-2M2 38l5-4m11 9 3-4"/>
    </g>
  }
];

export function LandingHero({aiEnabled}) {
  return <section className="welcome" aria-label="Welcome to Borrowed Margins">
    <div className="intro">
      <div className="intro-copy">
        <button type="button" data-a="sarvam" className="language-link">
          <Icon name="sound"/>
          {aiEnabled ? 'Powered by Sarvam AI' : 'Explore Sarvam AI'} <span>·</span> 11 Indian languages
          <Icon name="right"/>
        </button>
        <h1><BlurText text="Read together,"/><br/>
          <span className="ink-line"><BlurText text="pages apart." delay={85}/>
            <svg viewBox="0 0 330 15" aria-hidden="true" preserveAspectRatio="none">
              <path fill="currentColor" d="M1 13C60 2 238 -4 327 7Q332 10 326 10C200 3 71 10 2 15Z"/>
            </svg>
          </span>
        </h1>
        <p>Bring your own books. Leave voice or text notes in the margins for a friend to discover as they read.</p>
        <div className="intro-actions">
          <button type="button" className="primary" data-a="add"><Icon name="plus"/>Import a book</button>
          <button type="button" className="outline" data-a="discover"><Icon name="book"/>Discover books</button>
          <button type="button" className="textbtn" data-a="walkthrough"><Icon name="play"/>Walkthrough</button>
        </div>
        <small>PDF, EPUB, DOCX, TXT, Markdown &amp; .marginbook</small>
      </div>
      <div className="flight" aria-hidden="true"/>
    </div>
    <div className="landing-text-loop">
      <TextLoop
        text="Voice capsules · 11 Indian languages · Spoiler-free sharing"
        shape="wave"
        speed={64}
        separator="·"
        curviness={24}
        fontSize={28}
        fontWeight={700}
        letterSpacing={2.5}
        uppercase
        ribbon
        ribbonColor="var(--green)"
        ribbonWidth={58}
        color="var(--call)"
        edgeFade={0.42}
        scrollBoost={0.35}
        draggable
        pauseOnHover
      />
    </div>
    <div className="features">
      {features.map(({title, body, drawing}, index) =>
        <AnimatedContent key={title} delay={80 + index * 60}>
          <SpotlightCard className="feature" spotlightColor="var(--sage)">
            <svg width="44" height="44" viewBox="0 0 48 48" aria-hidden="true" stroke="currentColor"
              strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="var(--sage)">
              {drawing}
            </svg>
            <h2>{title}</h2>
            <p>{body}</p>
          </SpotlightCard>
        </AnimatedContent>
      )}
    </div>
  </section>;
}
