// أصوات خشبية حقيقية لطاولة الزهر عبر نمذجة صوتية (Web Audio API بدون ملفات خارجية وبدون صفارات مزعجة)

const MUTE_STORAGE_KEY = 'iraqbet_bg_muted';

class BackgammonSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private impulseBuffer: AudioBuffer | null = null;
  private grainNoiseBuffer: AudioBuffer | null = null;
  private muted = false;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        this.muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
      } catch {
        this.muted = false;
      }
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      // Gentle master limiter/warmth so layered wood hits sound rich and never harsh
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.08;

      const warmth = this.ctx.createBiquadFilter();
      warmth.type = 'lowpass';
      warmth.frequency.value = 3400;
      warmth.Q.value = 0.5;

      const master = this.ctx.createGain();
      master.gain.value = 0.92;

      master.connect(warmth);
      warmth.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = master;
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    return this.ctx;
  }

  private getOut(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  /** Ultra-short acoustic impulse noise (simulates solid wood / ivory strike transient) */
  private getImpulseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.impulseBuffer && this.impulseBuffer.sampleRate === ctx.sampleRate) {
      return this.impulseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.055);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      const env = Math.exp(-t / 0.0055);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    this.impulseBuffer = buffer;
    return buffer;
  }

  /** Slightly longer soft brush noise for wooden slide & tray contact */
  private getGrainNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.grainNoiseBuffer && this.grainNoiseBuffer.sampleRate === ctx.sampleRate) {
      return this.grainNoiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.09);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.sin(Math.min(1, t * 4) * (Math.PI / 2)) * Math.exp(-t * 5.2);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    this.grainNoiseBuffer = buffer;
    return buffer;
  }

  /**
   * Physical wood-mode strike: excites two resonant hardwood bandpass modes
   * (hollow board cavity + crisp surface knock) without any electronic oscillator beep.
   */
  private playWoodStrike(
    ctx: AudioContext,
    start: number,
    options: {
      cavityFreq: number;
      knockFreq: number;
      snapFreq?: number;
      gain: number;
      duration?: number;
      qCavity?: number;
      qKnock?: number;
    }
  ) {
    const out = this.getOut(ctx);
    const dur = options.duration ?? 0.06;

    // 1. Hollow mahogany box cavity resonance (warm woody "tok")
    const cavitySrc = ctx.createBufferSource();
    cavitySrc.buffer = this.getImpulseBuffer(ctx);
    const cavityFilter = ctx.createBiquadFilter();
    cavityFilter.type = 'bandpass';
    cavityFilter.frequency.setValueAtTime(options.cavityFreq, start);
    cavityFilter.Q.setValueAtTime(options.qCavity ?? 4.8, start);
    const cavityGain = ctx.createGain();
    cavityGain.gain.setValueAtTime(options.gain * 1.15, start);
    cavityGain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    cavitySrc.connect(cavityFilter);
    cavityFilter.connect(cavityGain);
    cavityGain.connect(out);
    cavitySrc.start(start);
    cavitySrc.stop(start + dur + 0.01);

    // 2. Hardwood checker/die body mode
    const knockSrc = ctx.createBufferSource();
    knockSrc.buffer = this.getImpulseBuffer(ctx);
    const knockFilter = ctx.createBiquadFilter();
    knockFilter.type = 'bandpass';
    knockFilter.frequency.setValueAtTime(options.knockFreq, start);
    knockFilter.Q.setValueAtTime(options.qKnock ?? 3.6, start);
    const knockGain = ctx.createGain();
    knockGain.gain.setValueAtTime(options.gain * 0.95, start);
    knockGain.gain.exponentialRampToValueAtTime(0.001, start + dur * 0.72);
    knockSrc.connect(knockFilter);
    knockFilter.connect(knockGain);
    knockGain.connect(out);
    knockSrc.start(start);
    knockSrc.stop(start + dur + 0.01);

    // 3. Subtle crisp contact click (walnut / ivory rim edge)
    if (options.snapFreq) {
      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = this.getImpulseBuffer(ctx);
      const snapFilter = ctx.createBiquadFilter();
      snapFilter.type = 'bandpass';
      snapFilter.frequency.setValueAtTime(options.snapFreq, start);
      snapFilter.Q.setValueAtTime(2.2, start);
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(options.gain * 0.55, start);
      snapGain.gain.exponentialRampToValueAtTime(0.001, start + 0.022);
      snapSrc.connect(snapFilter);
      snapFilter.connect(snapGain);
      snapGain.connect(out);
      snapSrc.start(start);
      snapSrc.stop(start + 0.03);
    }
  }

  /** Soft wooden slide brush texture */
  private playWoodBrush(ctx: AudioContext, start: number, freq: number, gain: number, dur = 0.055) {
    const src = ctx.createBufferSource();
    src.buffer = this.getGrainNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, start);
    filter.Q.setValueAtTime(1.8, start);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.getOut(ctx));
    src.start(start);
    src.stop(start + dur + 0.015);
  }

  private jitter(base: number, pct = 0.07): number {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  // صوت رمي نرد عاج حقيقي على خشب الطاولة (تدحرج وارتدادات طبيعية غير متماثلة)
  public playDiceRoll() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Quick rattle inside hand/cup followed by natural decelerating bounces on mahogany
    const bounces = [
      { t: 0.0, v: 0.58, pair: false },
      { t: 0.052, v: 0.85, pair: true },
      { t: 0.118, v: 0.95, pair: false },
      { t: 0.168, v: 0.62, pair: true },
      { t: 0.238, v: 0.52, pair: false },
      { t: 0.312, v: 0.36, pair: false },
      { t: 0.378, v: 0.2, pair: false },
    ];

    bounces.forEach((b) => {
      const t = now + b.t + Math.random() * 0.012;
      this.playWoodStrike(ctx, t, {
        cavityFreq: this.jitter(290, 0.12),
        knockFreq: this.jitter(960, 0.16),
        snapFreq: this.jitter(2250, 0.18),
        gain: b.v * 0.52,
        duration: 0.042,
        qCavity: 3.4,
        qKnock: 3.2,
      });

      if (b.pair) {
        this.playWoodStrike(ctx, t + 0.019 + Math.random() * 0.01, {
          cavityFreq: this.jitter(340, 0.14),
          knockFreq: this.jitter(1180, 0.16),
          snapFreq: this.jitter(2550, 0.16),
          gain: b.v * 0.38,
          duration: 0.036,
          qCavity: 3.6,
          qKnock: 3.0,
        });
      }
    });
  }

  // صوت تحريك حجر خشبي حقيقي (نقرة خفيفة دافئة عند ملامسة اللوحة)
  public playCheckerMove() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Brief slide brush just before the checker settles flat on the wood
    this.playWoodBrush(ctx, now, this.jitter(540, 0.1), 0.09, 0.038);
    this.playWoodStrike(ctx, now + 0.012, {
      cavityFreq: this.jitter(225, 0.08),
      knockFreq: this.jitter(710, 0.1),
      snapFreq: this.jitter(1720, 0.12),
      gain: 0.72,
      duration: 0.058,
      qCavity: 5.2,
      qKnock: 4.0,
    });
  }

  // صوت رفع / لمس الحجر الخشبي برفق
  public playCheckerPick() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.playWoodStrike(ctx, now, {
      cavityFreq: this.jitter(340, 0.08),
      knockFreq: this.jitter(920, 0.1),
      gain: 0.24,
      duration: 0.028,
      qCavity: 3.8,
      qKnock: 3.4,
    });
  }

  // صوت إخراج الحجر إلى الخزانة الجانبية الخشبية
  public playBearOff() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.playWoodBrush(ctx, now, this.jitter(760, 0.08), 0.11, 0.052);
    this.playWoodStrike(ctx, now + 0.025, {
      cavityFreq: this.jitter(265, 0.07),
      knockFreq: this.jitter(820, 0.08),
      snapFreq: this.jitter(1950, 0.1),
      gain: 0.65,
      duration: 0.062,
      qCavity: 5.6,
      qKnock: 4.2,
    });
    // Subtle settled click against the previous stacked checker in tray
    this.playWoodStrike(ctx, now + 0.072, {
      cavityFreq: this.jitter(310, 0.08),
      knockFreq: this.jitter(1050, 0.1),
      gain: 0.28,
      duration: 0.036,
    });
  }

  // صوت أكل حجر الخصم (ضربتان خشبيتان واضحتان وحازمتان)
  public playCapture() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Firm checker-on-checker clack
    this.playWoodStrike(ctx, now, {
      cavityFreq: this.jitter(250, 0.06),
      knockFreq: this.jitter(880, 0.08),
      snapFreq: this.jitter(2250, 0.1),
      gain: 0.92,
      duration: 0.064,
      qCavity: 5.0,
      qKnock: 4.4,
    });
    // Second lighter clack as captured checker hits the center mahogany bar
    this.playWoodStrike(ctx, now + 0.078, {
      cavityFreq: this.jitter(195, 0.08),
      knockFreq: this.jitter(610, 0.1),
      snapFreq: this.jitter(1550, 0.1),
      gain: 0.62,
      duration: 0.06,
      qCavity: 5.5,
      qKnock: 4.0,
    });
  }

  // صوت حركة غير مسموحة (طرق خافت لطيف على الخشب بدلاً من الصوت المزعج)
  public playInvalid() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (const offset of [0, 0.085]) {
      this.playWoodStrike(ctx, now + offset, {
        cavityFreq: 165,
        knockFreq: 390,
        gain: 0.34,
        duration: 0.042,
        qCavity: 4.4,
        qKnock: 3.5,
      });
    }
  }

  // نغمة خشبية هادئة وراقية للفوز (مثل الماريمبا الخشبية الدافئة)
  public playWin() {
    const ctx = this.getContext();
    if (!ctx) return;

    const out = this.getOut(ctx);
    const notes = [392.0, 493.88, 587.33, 783.99]; // warm G major marimba triad
    notes.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.1;
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      harmonic.type = 'sine';
      harmonic.frequency.setValueAtTime(freq * 4, start); // subtle marimba overtone

      const hGain = ctx.createGain();
      hGain.gain.setValueAtTime(0.08, start);
      hGain.gain.exponentialRampToValueAtTime(0.001, start + 0.06);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);

      osc.connect(filter);
      harmonic.connect(hGain);
      hGain.connect(filter);
      filter.connect(gain);
      gain.connect(out);

      osc.start(start);
      harmonic.start(start);
      osc.stop(start + 0.45);
      harmonic.stop(start + 0.08);

      this.playWoodStrike(ctx, start, {
        cavityFreq: freq * 0.5,
        knockFreq: freq * 1.4,
        gain: 0.1,
        duration: 0.025,
      });
    });
  }

  // نغمة خشبية خافتة ومنخفضة عند الخسارة
  public playLose() {
    const ctx = this.getContext();
    if (!ctx) return;

    const out = this.getOut(ctx);
    const notes = [329.63, 293.66, 246.94];
    notes.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.1, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  }
}

export const soundEngine = new BackgammonSoundEngine();
