export const defaultRates = {
  saarasPerMinuteInr: 0.49,
  llmInputPerMillionInr: 10.0,
  llmOutputPerMillionInr: 25.0,
  defaultBudgetInr: 100.0
};

export function normalizeRates(raw = {}) {
  const positive = (value, fallback) => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 && num <= 10000 ? num : fallback;
  };
  return {
    saarasPerMinuteInr: positive(raw.saarasPerMinuteInr, defaultRates.saarasPerMinuteInr),
    llmInputPerMillionInr: positive(raw.llmInputPerMillionInr, defaultRates.llmInputPerMillionInr),
    llmOutputPerMillionInr: positive(raw.llmOutputPerMillionInr, defaultRates.llmOutputPerMillionInr),
    defaultBudgetInr: positive(raw.defaultBudgetInr, defaultRates.defaultBudgetInr)
  };
}

export function seedUsage() {
  return {
    budgetInr: defaultRates.defaultBudgetInr,
    rates: {...defaultRates},
    saarasCalls: 0,
    saarasSeconds: 0,
    llmCalls: 0,
    llmInputTokens: 0,
    llmOutputTokens: 0,
    totalInr: 0,
    history: []
  };
}

export function estimateTokens(text) {
  const clean = String(text || '');
  if (!clean.trim()) return 0;
  return Math.max(1, Math.ceil(clean.length / 3.5));
}

export function estimateSaarasDurationFromBytes(byteLength) {
  // Fallback estimate (~8 KB/sec for compressed 64kbps voice) when duration header is absent.
  const bytes = Number(byteLength);
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.min(30, Math.max(1, Math.round((bytes / 8000) * 10) / 10));
}

export function calculateSaarasCost(durationSeconds, rates = defaultRates) {
  const sec = Math.max(0, Math.min(600, Number(durationSeconds) || 0));
  const cleanRates = normalizeRates(rates);
  return (sec / 60) * cleanRates.saarasPerMinuteInr;
}

export function calculateLlmCost(inputTokens, outputTokens, rates = defaultRates) {
  const input = Math.max(0, Number(inputTokens) || 0);
  const output = Math.max(0, Number(outputTokens) || 0);
  const cleanRates = normalizeRates(rates);
  return (input / 1_000_000) * cleanRates.llmInputPerMillionInr +
    (output / 1_000_000) * cleanRates.llmOutputPerMillionInr;
}

export function estimateThemeCost({kind = 'note', text = '', promptChars = 720, outputTokens = 32}, rates = defaultRates) {
  const inputTokens = estimateTokens(text) + estimateTokens('x'.repeat(promptChars));
  const estimatedInr = calculateLlmCost(inputTokens, outputTokens, rates);
  return {model: 'sarvam-105b', kind, inputTokens, outputTokens, estimatedInr};
}

export function estimateBookBatchCost({scenesCount = 0, totalChars = 0, voiceNotesCount = 0, avgClipSeconds = 12}, rates = defaultRates) {
  const scenes = Math.max(0, Math.floor(Number(scenesCount) || 0));
  const chars = Math.max(0, Math.floor(Number(totalChars) || 0));
  const clips = Math.max(0, Math.floor(Number(voiceNotesCount) || 0));
  const clipSeconds = Math.max(0, Math.min(30, Number(avgClipSeconds) || 0));

  const promptOverheadPerScene = estimateTokens('x'.repeat(720));
  const inputTokens = estimateTokens('x'.repeat(chars)) + scenes * promptOverheadPerScene;
  const outputTokens = scenes * 32;
  const llmInr = calculateLlmCost(inputTokens, outputTokens, rates);

  const audioSeconds = clips * clipSeconds;
  const saarasInr = calculateSaarasCost(audioSeconds, rates);

  return {
    scenes,
    inputTokens,
    outputTokens,
    audioSeconds,
    llmInr,
    saarasInr,
    totalInr: llmInr + saarasInr
  };
}

export function formatInr(amount) {
  const value = Number(amount) || 0;
  if (value === 0) return '₹0.00';
  if (value < 0.01) return '₹' + value.toFixed(4);
  return '₹' + value.toFixed(2);
}
