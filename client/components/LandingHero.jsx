import React, {useRef, useState} from 'react';
import {paths} from '../lib/icons.js';
import {BlurText} from './reactbits/BlurText.jsx';
import {AnimatedContent} from './reactbits/AnimatedContent.jsx';
import {SpotlightCard} from './reactbits/SpotlightCard.jsx';
import {TextLoop} from './reactbits/TextLoop.jsx';

const SAMPLE_LINES = [
  {code: 'en-IN', label: 'English', text: 'When I had nowhere to sit, Rani moved her bag and made room for me on the bench.'},
  {code: 'ta-IN', label: 'தமிழ்', text: 'எனக்கு உட்கார இடம் இல்லாதபோது, ராணி தன் பையை நகர்த்தி எனக்காக இடமளித்தாள்.'},
  {code: 'hi-IN', label: 'हिन्दी', text: 'जब मेरे बैठने की कोई जगह नहीं थी, तब रानी ने अपना बैग हटाकर मेरे लिए जगह बना दी।'},
  {code: 'te-IN', label: 'తెలుగు', text: 'నాకు కూర్చోవడానికి చోటు లేనప్పుడు, రాణి తన బ్యాగ్ జరిపి నాకు చోటు ఇచ్చింది.'}
];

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
  const [sampleLang, setSampleLang] = useState('en-IN');
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sampleError, setSampleError] = useState('');
  const cacheRef = useRef(new Map());
  const audioRef = useRef(null);

  const activeSample = SAMPLE_LINES.find(s => s.code === sampleLang) || SAMPLE_LINES[0];

  function stopSample() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlaying(false);
  }

  async function toggleSample() {
    if (playing) { stopSample(); return; }
    setSampleError('');
    const cached = cacheRef.current.get(sampleLang);
    if (cached) {
      const audio = new Audio(cached);
      audioRef.current = audio;
      audio.onended = () => setPlaying(false);
      await audio.play().catch(() => setSampleError('Audio playback was blocked.'));
      setPlaying(true);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-BM-Request': '1'},
        body: JSON.stringify({
          text: activeSample.text,
          language: activeSample.code,
          speaker: 'simran_en_narration',
          pace: 0.96,
          temperature: 0.78
        }),
        signal: AbortSignal.timeout(22000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || 'Sample audio is unavailable right now.');
      if (typeof data.audio !== 'string' || !data.audio) throw Error('No audio returned.');
      cacheRef.current.set(sampleLang, data.audio);
      const audio = new Audio(data.audio);
      audioRef.current = audio;
      audio.onended = () => setPlaying(false);
      await audio.play();
      setPlaying(true);
    } catch (err) {
      setSampleError(err.message || 'Could not play sample.');
    } finally {
      setLoading(false);
    }
  }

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
    <div className="landing-sample" aria-label="Interactive multilingual sample">
      <div className="landing-sample-head">
        <div className="landing-sample-tabs" role="tablist" aria-label="Sample language">
          {SAMPLE_LINES.map(item => (
            <button
              key={item.code}
              type="button"
              role="tab"
              aria-selected={sampleLang === item.code}
              className={`landing-sample-tab ${sampleLang === item.code ? 'is-active' : ''}`}
              onClick={() => { stopSample(); setSampleError(''); setSampleLang(item.code); }}
            >
              {item.label}
            </button>
          ))}
        </div>
        {aiEnabled && (
          <button type="button" className="outline landing-sample-play" disabled={loading} onClick={toggleSample}>
            <Icon name={playing ? 'stop' : 'sound'}/>
            <span>{loading ? 'Loading…' : playing ? 'Stop' : 'Listen to sample'}</span>
          </button>
        )}
      </div>
      <p className="landing-sample-quote">“{activeSample.text}”</p>
      {sampleError && <small className="error" role="alert">{sampleError}</small>}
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
