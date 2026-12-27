// Synthesized Web Audio engine — zero external audio files.
// Starts strictly after a user gesture (pointerdown / keydown).

export class AudioEngine {
  constructor(initialMuted = false) {
    this.ctx = null;
    this.muted = Boolean(initialMuted);
    this.unlocked = false;

    this.masterGain = null;
    this.engineGain = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineFilter = null;

    this.turboGain = null;
    this.turboFilter = null;
    this.turboWhineOsc = null;
    this.noiseBuffer = null;
  }

  unlock() {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master bus
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(ctx.destination);

      // Shared white-noise buffer (2 seconds)
      const bufSize = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Continuous engine synthesizer: sawtooth + sub-triangle through lowpass filter
      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 260;
      this.engineFilter.Q.value = 2.6;

      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc1 = ctx.createOscillator();
      this.engineOsc1.type = 'sawtooth';
      this.engineOsc1.frequency.value = 52;

      this.engineOsc2 = ctx.createOscillator();
      this.engineOsc2.type = 'triangle';
      this.engineOsc2.frequency.value = 26;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.7;

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(subGain);
      subGain.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);

      this.engineOsc1.start();
      this.engineOsc2.start();

      // Continuous turbo jet synthesizer: filtered noise + turbine whine
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      noiseSrc.loop = true;

      this.turboFilter = ctx.createBiquadFilter();
      this.turboFilter.type = 'bandpass';
      this.turboFilter.frequency.value = 1100;
      this.turboFilter.Q.value = 1.4;

      this.turboGain = ctx.createGain();
      this.turboGain.gain.value = 0;

      this.turboWhineOsc = ctx.createOscillator();
      this.turboWhineOsc.type = 'sine';
      this.turboWhineOsc.frequency.value = 420;
      const whineGain = ctx.createGain();
      whineGain.gain.value = 0.14;

      noiseSrc.connect(this.turboFilter);
      this.turboFilter.connect(this.turboGain);
      this.turboWhineOsc.connect(whineGain);
      whineGain.connect(this.turboGain);
      this.turboGain.connect(this.masterGain);

      noiseSrc.start();
      this.turboWhineOsc.start();

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable in restricted environments; fail silently
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, now, 0.02);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  updateContinuous({ active, rpm, throttle, turbo, hasFuel }) {
    if (!this.unlocked || !this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;

    if (!active || !hasFuel || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      this.turboGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    const clampedRpm = Math.max(0, Math.min(1, rpm));
    const baseFreq = 46 + clampedRpm * 135 + (turbo ? 24 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.035);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.035);

    const cutoff = 210 + clampedRpm * 520 + (throttle ? 340 : 0) + (turbo ? 420 : 0);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.04);

    const engVol = 0.11 + clampedRpm * 0.1 + (throttle ? 0.06 : 0);
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.04);

    if (turbo) {
      this.turboGain.gain.setTargetAtTime(0.24, now, 0.04);
      this.turboFilter.frequency.setTargetAtTime(950 + clampedRpm * 850, now, 0.05);
      this.turboWhineOsc.frequency.setTargetAtTime(380 + clampedRpm * 460, now, 0.05);
    } else {
      this.turboGain.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  playCoin(combo = 1) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const semitoneShift = Math.min(10, Math.max(0, combo - 1));
    const baseFreq = 784 * Math.pow(2, semitoneShift / 12); // G5 climbing

    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.07);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(baseFreq * 2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.21);
    osc2.stop(now + 0.21);
  }

  playFuel() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880]; // A major rising arpeggio

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  playFlip(combo = 1) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const mult = 1 + Math.min(2, combo - 1) * 0.18;
    const notes = [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * mult, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  playCrash() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // Low impact thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.32);

    oscGain.gain.setValueAtTime(0.45, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.38);

    // Filtered crunch noise burst
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1500, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.35);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.38, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);

      noise.start(now);
      noise.stop(now + 0.4);
    }
  }

  playClick() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.04);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}
