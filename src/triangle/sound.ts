/**
 * Small synthesised sound set (Web Audio, no files): a wooden "tock" for
 * moves, a sharper clack for captures, a soft bell for check, and chimes
 * for the start and end of a game.
 */

export type Sfx = 'move' | 'capture' | 'check' | 'castle' | 'drop' | 'start' | 'end' | 'low' | 'illegal' | 'gift';

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let muted = localStorage.getItem('tress.muted') === '1';

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem('tress.muted', m ? '1' : '0');
}

function audio(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    const len = Math.floor(ctx.sampleRate * 0.25);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Call from a user gesture so later sounds are allowed to play. */
export function unlockAudio() {
  audio();
}

function knock(c: AudioContext, t: number, opts: { freq: number; body: number; gain: number; decay: number }) {
  // Click: band-passed noise with a very fast decay.
  const src = c.createBufferSource();
  src.buffer = noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = opts.freq;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(opts.gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + opts.decay);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
  src.stop(t + opts.decay + 0.02);

  // Body: a short low thump that gives the wooden feel.
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(opts.body, t);
  o.frequency.exponentialRampToValueAtTime(opts.body * 0.6, t + 0.08);
  const og = c.createGain();
  og.gain.setValueAtTime(opts.gain * 0.9, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(og).connect(c.destination);
  o.start(t);
  o.stop(t + 0.1);
}

function tone(c: AudioContext, t: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function play(s: Sfx) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.005;
  switch (s) {
    case 'move':
      knock(c, t, { freq: 2100, body: 210, gain: 0.5, decay: 0.045 });
      break;
    case 'capture':
      knock(c, t, { freq: 1400, body: 160, gain: 0.7, decay: 0.07 });
      knock(c, t + 0.035, { freq: 2600, body: 240, gain: 0.35, decay: 0.04 });
      break;
    case 'castle':
      knock(c, t, { freq: 2100, body: 210, gain: 0.45, decay: 0.045 });
      knock(c, t + 0.09, { freq: 1900, body: 190, gain: 0.45, decay: 0.045 });
      break;
    case 'drop':
      knock(c, t, { freq: 900, body: 120, gain: 0.75, decay: 0.08 });
      break;
    case 'check':
      knock(c, t, { freq: 2100, body: 210, gain: 0.45, decay: 0.045 });
      tone(c, t + 0.02, 987.8, 0.35, 0.12, 'triangle');
      tone(c, t + 0.02, 1975.5, 0.25, 0.03);
      break;
    case 'gift':
      tone(c, t, 1318.5, 0.12, 0.05, 'triangle');
      tone(c, t + 0.06, 1760, 0.16, 0.05, 'triangle');
      break;
    case 'start':
      tone(c, t, 523.3, 0.25, 0.12, 'triangle');
      tone(c, t + 0.12, 784, 0.4, 0.12, 'triangle');
      break;
    case 'end':
      tone(c, t, 784, 0.3, 0.12, 'triangle');
      tone(c, t + 0.14, 659.3, 0.3, 0.12, 'triangle');
      tone(c, t + 0.28, 523.3, 0.6, 0.14, 'triangle');
      break;
    case 'low':
      tone(c, t, 1760, 0.06, 0.06, 'square');
      break;
    case 'illegal':
      tone(c, t, 160, 0.12, 0.09, 'sawtooth');
      break;
  }
}
