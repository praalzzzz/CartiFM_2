/** Offline audio analysis: waveform peaks + BPM estimation (used by Mix Studio). */

export type TrackAnalysis = {
  peaks: number[];
  bpm: number | null;
  duration: number;
};

const cache = new Map<string, TrackAnalysis>();

export async function analyzeAudio(url: string, bins = 220): Promise<TrackAnalysis> {
  const cached = cache.get(url);
  if (cached) return cached;
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Could not load audio (${res.status})`);
  const arrayBuffer = await res.arrayBuffer();
  const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
  const ctx = new Ctor();
  const buffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
  await ctx.close();

  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bins));
  const peaks: number[] = [];
  for (let i = 0; i < bins; i++) {
    let max = 0;
    const start = i * blockSize;
    for (let j = 0; j < blockSize; j += 32) {
      const v = Math.abs(channel[start + j] ?? 0);
      if (v > max) max = v;
    }
    peaks.push(max);
  }
  const analysis: TrackAnalysis = { peaks, bpm: estimateBpm(channel, buffer.sampleRate), duration: buffer.duration };
  cache.set(url, analysis);
  return analysis;
}

/**
 * Tempo estimate: energy envelope → autocorrelation over plausible BPM range.
 * Not studio-accurate, but derived from the real signal (no random numbers).
 */
export function estimateBpm(samples: Float32Array, sampleRate: number): number | null {
  const hop = 512;
  const frames = Math.floor(samples.length / hop);
  if (frames < 64) return null;
  const envelope = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let j = 0; j < hop; j += 8) {
      const v = samples[i * hop + j] ?? 0;
      sum += v * v;
    }
    envelope[i] = Math.sqrt(sum / (hop / 8));
  }
  // remove DC + differentiate (onset strength)
  const onset = new Float32Array(frames);
  let mean = 0;
  for (let i = 0; i < frames; i++) mean += envelope[i];
  mean /= frames;
  for (let i = 1; i < frames; i++) onset[i] = Math.max(0, envelope[i] - envelope[i - 1] - mean * 0.02);

  const frameRate = sampleRate / hop;
  const minBpm = 60;
  const maxBpm = 190;
  let best = { bpm: 0, score: 0 };
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
    const lag = Math.round((60 / bpm) * frameRate);
    if (lag < 2 || lag >= frames) continue;
    let score = 0;
    for (let i = 0; i + lag < frames; i++) score += onset[i] * onset[i + lag];
    if (score > best.score) best = { bpm, score };
  }
  if (!best.score) return null;
  return Math.round(best.bpm * 10) / 10;
}
