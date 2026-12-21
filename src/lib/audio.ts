/**
 * Motor de áudio ambiente medieval e efeitos sonoros via Web Audio API.
 * Gera atmosfera em D Dórico (drone grave + harpa/alaúde modal + brisa suave)
 * sem dependências externas.
 */

type SfxType = 'click' | 'nav' | 'send' | 'confirm' | 'open';

const DORIAN_NOTES_HZ = [
  146.83, // D3
  164.81, // E3
  174.61, // F3
  196.0,  // G3
  220.0,  // A3
  246.94, // B3
  261.63, // C4
  293.66, // D4
  329.63, // E4
  349.23, // F4
  440.0,  // A4
];

const MOTIFS: number[][] = [
  [0, 4, 7, 4, 2, 0],
  [0, 2, 4, 6, 4, 3, 2],
  [4, 7, 9, 7, 4, 2, 0],
  [7, 4, 5, 4, 2, 0],
];

class MedievalAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private droneOsc1: OscillatorNode | null = null;
  private droneOsc2: OscillatorNode | null = null;
  private droneOsc3: OscillatorNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private delayNode: DelayNode | null = null;
  private noteTimer: number | null = null;
  private stepIdx = 0;
  private motifIdx = 0;
  private enabled = false;
  private volume = 0.35;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(next: number): void {
    const clamped = Math.max(0, Math.min(1, next));
    this.volume = clamped;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.08);
    }
  }

  public startAmbient(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (this.enabled) return;

    this.enabled = true;

    const ambientGain = ctx.createGain();
    ambientGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    ambientGain.gain.exponentialRampToValueAtTime(0.55, ctx.currentTime + 1.8);
    ambientGain.connect(this.masterGain);
    this.ambientGain = ambientGain;

    // Warm cathedral delay feedback
    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.42;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.32;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 1100;
    delay.connect(delayFilter);
    delayFilter.connect(delayFeedback);
    delayFeedback.connect(delay);
    delayFilter.connect(ambientGain);
    this.delayNode = delay;

    // Low fifth medieval drone (D2 + A2 + soft D3)
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 220;
    droneFilter.Q.value = 0.8;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.22;
    droneFilter.connect(droneGain);
    droneGain.connect(ambientGain);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 73.42; // D2
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 110.0; // A2
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.value = 146.83; // D3

    const osc1Gain = ctx.createGain();
    osc1Gain.gain.value = 0.45;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.38;
    const osc3Gain = ctx.createGain();
    osc3Gain.gain.value = 0.25;

    osc1.connect(osc1Gain).connect(droneFilter);
    osc2.connect(osc2Gain).connect(droneFilter);
    osc3.connect(osc3Gain).connect(droneFilter);
    osc1.start();
    osc2.start();
    osc3.start();
    this.droneOsc1 = osc1;
    this.droneOsc2 = osc2;
    this.droneOsc3 = osc3;

    // Subtle mountain wind noise bed
    const bufferSize = ctx.sampleRate * 3;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 280;
    windFilter.Q.value = 2.4;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.035;
    noise.connect(windFilter).connect(windGain).connect(ambientGain);
    noise.start();
    this.noiseSource = noise;

    // Slow harp / lute arpeggio
    this.scheduleNextPluck(600);
  }

  private scheduleNextPluck(ms: number): void {
    if (this.noteTimer !== null) {
      window.clearTimeout(this.noteTimer);
    }
    this.noteTimer = window.setTimeout(() => {
      if (!this.enabled || !this.ctx || !this.ambientGain || !this.delayNode) return;
      const motif = MOTIFS[this.motifIdx % MOTIFS.length];
      const noteIndex = motif[this.stepIdx % motif.length];
      const freq = DORIAN_NOTES_HZ[noteIndex];
      this.pluckHarp(freq);

      this.stepIdx += 1;
      if (this.stepIdx >= motif.length) {
        this.stepIdx = 0;
        this.motifIdx = (this.motifIdx + 1) % MOTIFS.length;
        this.scheduleNextPluck(2600 + Math.random() * 1400);
      } else {
        this.scheduleNextPluck(1150 + Math.random() * 650);
      }
    }, ms);
  }

  private pluckHarp(freq: number): void {
    if (!this.ctx || !this.ambientGain || !this.delayNode) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    const overtone = this.ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1800, now);
    filter.frequency.exponentialRampToValueAtTime(380, now + 2.1);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.16, now + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

    const overtoneGain = this.ctx.createGain();
    overtoneGain.gain.value = 0.28;

    osc.connect(filter);
    overtone.connect(overtoneGain).connect(filter);
    filter.connect(env);
    env.connect(this.ambientGain);
    env.connect(this.delayNode);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + 2.7);
    overtone.stop(now + 2.7);
  }

  public stopAmbient(): void {
    this.enabled = false;
    if (this.noteTimer !== null) {
      window.clearTimeout(this.noteTimer);
      this.noteTimer = null;
    }
    if (this.ctx && this.ambientGain) {
      const now = this.ctx.currentTime;
      const g = this.ambientGain;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      const o1 = this.droneOsc1;
      const o2 = this.droneOsc2;
      const o3 = this.droneOsc3;
      const ns = this.noiseSource;
      window.setTimeout(() => {
        try { o1?.stop(); } catch { /* already stopped */ }
        try { o2?.stop(); } catch { /* already stopped */ }
        try { o3?.stop(); } catch { /* already stopped */ }
        try { ns?.stop(); } catch { /* already stopped */ }
        g.disconnect();
      }, 500);
    }
    this.droneOsc1 = null;
    this.droneOsc2 = null;
    this.droneOsc3 = null;
    this.noiseSource = null;
    this.ambientGain = null;
    this.delayNode = null;
  }

  public toggle(): boolean {
    if (this.enabled) {
      this.stopAmbient();
      return false;
    }
    this.startAmbient();
    this.playSfx('confirm');
    return true;
  }

  public playSfx(type: SfxType): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    if (type === 'click') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.055);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      osc.connect(gain).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.07);
      return;
    }

    if (type === 'nav') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(293.66, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.14);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.24);
      return;
    }

    if (type === 'send') {
      [392.0, 587.33].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + idx * 0.055;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.12, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        osc.connect(gain).connect(this.masterGain!);
        osc.start(t);
        osc.stop(t + 0.3);
      });
      return;
    }

    if (type === 'confirm') {
      [293.66, 349.23, 440.0].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + idx * 0.07;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.1, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
        osc.connect(gain).connect(this.masterGain!);
        osc.start(t);
        osc.stop(t + 0.45);
      });
      return;
    }

    if (type === 'open') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(329.63, now + 0.16);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.24);
    }
  }
}

export const audioEngine = new MedievalAudioEngine();
