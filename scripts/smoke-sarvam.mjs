// Opt-in live Sarvam smoke check. Never runs in CI or `npm test`.
// Usage: SARVAM_API_KEY=... npm run smoke:sarvam

import {sarvam} from '../backend/sarvam.mjs';

const apiKey = process.env.SARVAM_API_KEY?.trim();
if (!apiKey) {
  console.log('Skipped: set SARVAM_API_KEY to run the opt-in live Sarvam smoke check.');
  process.exit(0);
}

const checks = [
  {
    name: 'detect-language',
    route: '/api/detect-language',
    body: JSON.stringify({text: 'வணக்கம், இது ஒரு சிறிய சோதனை.'}),
    verify: data => typeof data?.languageCode === 'string' && data.languageCode.length > 0
  },
  {
    name: 'translate',
    route: '/api/translate',
    body: JSON.stringify({text: 'The window seat was still warm.', target: 'ta-IN'}),
    verify: data => typeof data?.translatedText === 'string' && data.translatedText.trim().length > 0
  },
  {
    name: 'speak',
    route: '/api/speak',
    body: JSON.stringify({text: 'The window seat was still warm.', language: 'en-IN', speaker: 'simran'}),
    verify: data => typeof data?.audio === 'string' && data.audio.length > 100
  },
  {
    name: 'explain',
    route: '/api/explain',
    body: JSON.stringify({text: 'The window seat was still warm.', language: 'en-IN', bookTitle: 'The Window Seat'}),
    verify: data => typeof data?.explanation === 'string' && data.explanation.trim().length > 0
  }
];

let failed = 0;
for (const check of checks) {
  const start = Date.now();
  try {
    const data = await sarvam(check.route, Buffer.from(check.body), 'application/json', apiKey);
    const ok = check.verify(data);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${check.name} (${Date.now() - start} ms)`);
    if (!ok) failed++;
  } catch (err) {
    failed++;
    console.error(`FAIL ${check.name} (${Date.now() - start} ms):`, err?.status || err?.message || 'error');
  }
}

process.exit(failed ? 1 : 0);
