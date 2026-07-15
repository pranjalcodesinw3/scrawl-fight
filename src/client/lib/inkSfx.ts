/**
 * Procedural ink SFX for SCRAWL BRAWL (paper scratch, stamp, impact, crowd ooh).
 * No asset files. Silent no-ops if AudioContext is unavailable.
 */

let ctx: AudioContext | null = null;

function ensureCtx(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    return ctx;
  } catch {
    return null;
  }
}

function noiseBuffer(ac: AudioContext, dur: number): AudioBuffer {
  const n = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, n, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/** Paper stroke scratch. intensity 0..1. */
export function strokeScratch(intensity = 0.5): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const i = Math.max(0.05, Math.min(1, intensity));
    const dur = 0.04 + i * 0.05;
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac, dur);
    const filter = ac.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1200 + i * 1800;
    const g = ac.createGain();
    const t0 = ac.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.04 + i * 0.05, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(ac.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  } catch {
    // ignore
  }
}

/** Rubber stamp thud on enter-bracket fanfare. */
export function stampThud(): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const t0 = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(90, t0);
    osc.frequency.exponentialRampToValueAtTime(45, t0 + 0.12);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + 0.2);

    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac, 0.06);
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 800;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(0.08, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(ac.destination);
    src.start(t0);
  } catch {
    // ignore
  }
}

/** Punchy impact for replay hits. */
export function impactThwack(intensity = 0.5): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const i = Math.max(0.1, Math.min(1, intensity));
    const t0 = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(70 + i * 40, t0);
    osc.frequency.exponentialRampToValueAtTime(30, t0 + 0.08);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.12 + i * 0.12, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.1);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + 0.12);

    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac, 0.05);
    const filter = ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 400 + i * 600;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(0.06 + i * 0.06, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(ac.destination);
    src.start(t0);
  } catch {
    // ignore
  }
}

/** Snappy paper rustle for clear / wipe. */
export function paperRustle(): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const t0 = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac, 0.12);
    const filter = ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1800;
    filter.Q.value = 0.7;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.04, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    src.connect(filter);
    filter.connect(g);
    g.connect(ac.destination);
    src.start(t0);
    src.stop(t0 + 0.14);

    // Brief low crinkle under the rustle.
    const low = ac.createBufferSource();
    low.buffer = noiseBuffer(ac, 0.08);
    const lf = ac.createBiquadFilter();
    lf.type = "lowpass";
    lf.frequency.value = 400;
    const lg = ac.createGain();
    lg.gain.setValueAtTime(0.05, t0);
    lg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    low.connect(lf);
    lf.connect(lg);
    lg.connect(ac.destination);
    low.start(t0);
    low.stop(t0 + 0.1);
  } catch {
    // ignore
  }
}

/** Soft rising-falling crowd "ooh" when a fighter wins. */
export function crowdOoh(): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const t0 = ac.currentTime;
    const freqs = [220, 277.18, 329.63];
    for (const f of freqs) {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.linearRampToValueAtTime(f * 1.12, t0 + 0.35);
      osc.frequency.linearRampToValueAtTime(f * 0.96, t0 + 0.85);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.045, t0 + 0.12);
      g.gain.linearRampToValueAtTime(0.04, t0 + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    }
  } catch {
    // ignore
  }
}
