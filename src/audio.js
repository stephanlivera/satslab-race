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

    this.engineOsc3 = null;
    this.engineOsc4 = null;
    this.slipGain = null;
    this.slipFilter = null;
    this.windGain = null;
    this.windFilter = null;
    this.nextLowFuelBeepAt = 0;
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

      // Upper harmonics (2x + 3x) bypass the lowpass through a mid-range bandpass, so the engine
      // stays audible on laptop speakers that cannot reproduce the fundamental
      const midFilter = ctx.createBiquadFilter();
      midFilter.type = 'bandpass';
      midFilter.frequency.value = 520;
      midFilter.Q.value = 0.5;
      midFilter.connect(this.engineGain);

      this.engineOsc3 = ctx.createOscillator();
      this.engineOsc3.type = 'square';
      this.engineOsc3.frequency.value = 104;
      const osc3Gain = ctx.createGain();
      osc3Gain.gain.value = 0.3;
      this.engineOsc3.connect(osc3Gain);
      osc3Gain.connect(midFilter);

      this.engineOsc4 = ctx.createOscillator();
      this.engineOsc4.type = 'sawtooth';
      this.engineOsc4.frequency.value = 156;
      this.engineOsc4.detune.value = 9; // slight beating so it sounds less like an organ
      const osc4Gain = ctx.createGain();
      osc4Gain.gain.value = 0.2;
      this.engineOsc4.connect(osc4Gain);
      osc4Gain.connect(midFilter);

      this.engineOsc1.start();
      this.engineOsc2.start();
      this.engineOsc3.start();
      this.engineOsc4.start();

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

      // Tire slip scrub and airborne wind whoosh share the same looping noise source
      this.slipFilter = ctx.createBiquadFilter();
      this.slipFilter.type = 'bandpass';
      this.slipFilter.frequency.value = 800;
      this.slipFilter.Q.value = 0.9;
      this.slipGain = ctx.createGain();
      this.slipGain.gain.value = 0;
      noiseSrc.connect(this.slipFilter);
      this.slipFilter.connect(this.slipGain);
      this.slipGain.connect(this.masterGain);

      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 400;
      this.windFilter.Q.value = 0.6;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      noiseSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);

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

  // Fade out every continuous layer (pause, menu, game over)
  silence() {
    this.updateContinuous({ active: false });
  }

  updateContinuous({
    active,
    rpm = 0,
    throttle = 0,
    turbo = false,
    hasFuel = false,
    slip = 0,
    speed = 0,
    airborne = false,
    fuel = 100,
  }) {
    if (!this.unlocked || !this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;
    const audible = active && !this.muted;

    // Tire slip: full-throttle driving always slips a few m/s, so only the excess is heard
    const slipAmt = audible ? Math.max(0, Math.min(1, (slip - 4) / 16)) : 0;
    this.slipGain.gain.setTargetAtTime(slipAmt * 0.13, now, 0.05);
    this.slipFilter.frequency.setTargetAtTime(650 + slipAmt * 750, now, 0.06);

    // Wind: mostly while airborne, with a faint rush at high ground speed
    let windAmt = 0;
    if (audible) {
      windAmt = airborne
        ? Math.max(0, Math.min(1, (speed - 4) / 24))
        : Math.max(0, Math.min(0.3, (speed - 18) / 60));
    }
    this.windGain.gain.setTargetAtTime(windAmt * 0.2, now, 0.14);
    this.windFilter.frequency.setTargetAtTime(320 + Math.min(1, speed / 35) * 620, now, 0.14);

    // Low-fuel warning, faster when nearly dry
    if (audible && hasFuel && fuel < 25 && now >= this.nextLowFuelBeepAt) {
      this.nextLowFuelBeepAt = now + (fuel < 10 ? 0.55 : 1.2);
      this.playLowFuelBeep();
    }

    if (!active || !hasFuel || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      this.turboGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    const clampedRpm = Math.max(0, Math.min(1, rpm));
    const baseFreq = 46 + clampedRpm * 135 + (turbo ? 24 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.035);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.035);
    this.engineOsc3.frequency.setTargetAtTime(baseFreq * 2, now, 0.035);
    this.engineOsc4.frequency.setTargetAtTime(baseFreq * 3, now, 0.035);

    const cutoff = 300 + clampedRpm * 800 + (throttle ? 400 : 0) + (turbo ? 420 : 0);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.04);

    const engVol = 0.09 + clampedRpm * 0.09 + (throttle ? 0.05 : 0);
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

  // Wheel touchdown thud (strength 0..1)
  playLanding(strength = 0.5) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const s = Math.max(0, Math.min(1, strength));

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(150 - s * 35, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.14);
    oscGain.gain.setValueAtTime(0.14 + s * 0.36, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420 + s * 700;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.08 + s * 0.24, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now, Math.random());
    noise.stop(now + 0.17);
  }

  playLowFuelBeep() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = 932;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.008);
    gain.gain.setValueAtTime(0.07, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  // Engine coughing out as the tank runs dry: slowing, weakening pulses
  playSputter() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const offsets = [0, 0.1, 0.23, 0.4, 0.62];

    offsets.forEach((offset, idx) => {
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(120 - idx * 13, t);
      osc.frequency.exponentialRampToValueAtTime(48, t + 0.09);
      filter.type = 'lowpass';
      filter.frequency.value = 900 - idx * 110;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.26 - idx * 0.04, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  // One enveloped tone; `slideTo` glides the pitch over the note
  tone(type, freq, start, length, volume, slideTo = null) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + length);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.012, length * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.001, start + length);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(start);
    osc.stop(start + length + 0.02);
  }

  // Trick points banked: richer for a better landing, higher as the chain grows
  playBank(grade, chain = 1) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const base = 440 * Math.pow(2, ((chain - 1) * 4) / 12);
    const steps = grade === 'PERFECT' ? [1, 1.25, 1.5, 2] : grade === 'CLEAN' ? [1, 1.25, 1.5] : [1, 1.12];
    steps.forEach((ratio, i) => this.tone('triangle', base * ratio, now + i * 0.05, 0.22, 0.2));
  }

  // Confirmation gate: a solid two-note chime over a low thump
  playGate() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('sine', 150, now, 0.2, 0.26, 70);
    this.tone('triangle', 659.25, now, 0.16, 0.2);
    this.tone('triangle', 987.77, now + 0.09, 0.34, 0.2);
  }

  playJumpPad() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    this.tone('sine', 190, this.ctx.currentTime, 0.32, 0.26, 860);
  }

  playFinish() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) => {
      this.tone('triangle', freq, now + i * 0.09, i === 4 ? 0.6 : 0.2, 0.2);
    });
  }

  // Star number `index` landing on the results screen after `delay` seconds
  playStar(index, delay = 0) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const freq = 880 * Math.pow(2, (index * 3) / 12);
    this.tone('triangle', freq, t, 0.3, 0.2);
    this.tone('sine', freq * 2, t + 0.04, 0.34, 0.1);
  }

  playPurchase() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('square', 220, now, 0.07, 0.07);
    this.tone('triangle', 587.33, now + 0.06, 0.14, 0.2);
    this.tone('triangle', 880, now + 0.14, 0.3, 0.2);
  }

  playDenied() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('square', 196, now, 0.09, 0.06);
    this.tone('square', 155, now + 0.1, 0.14, 0.06);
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
