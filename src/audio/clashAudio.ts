/**
 * Zero-dependency Web Audio API engine synthesizing tactile wooden, brass,
 * parchment, war-horn, and Dark Elixir sound effects (without looping BGM).
 */

const STORAGE_SFX_KEY = 'pulsecanvas_clash_sfx';

function readSavedFlag(key: string, defaultVal: boolean): boolean {
  if (typeof localStorage === 'undefined') return defaultVal;
  try {
    const val = localStorage.getItem(key);
    if (val === '0' || val === 'false') return false;
    if (val === '1' || val === 'true') return true;
  } catch {
    // ignore
  }
  return defaultVal;
}

function saveFlag(key: string, val: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, val ? '1' : '0');
  } catch {
    // ignore
  }
}

export class ClashAudioEngine {
  private ctx: AudioContext | null = null;
  private sfxMasterGain: GainNode | null = null;

  private sfxEnabled: boolean = readSavedFlag(STORAGE_SFX_KEY, true);
  private listenerAttached = false;
  private lastEraseAt = 0;
  private listeners = new Set<() => void>();

  constructor() {
    this.attachFirstGestureUnlock();
  }

  private getAudioCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    return win.AudioContext || win.webkitAudioContext || null;
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      const Ctor = this.getAudioCtor();
      if (!Ctor) return null;
      this.ctx = new Ctor();

      this.sfxMasterGain = this.ctx.createGain();
      this.sfxMasterGain.gain.value = this.sfxEnabled ? 0.35 : 0;
      this.sfxMasterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // ignore gesture blocks until next interaction
      });
    }

    return this.ctx;
  }

  private attachFirstGestureUnlock(): void {
    if (typeof window === 'undefined' || this.listenerAttached) return;
    this.listenerAttached = true;

    const unlock = () => {
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };

    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    listener();
    return () => this.listeners.delete(listener);
  }

  isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  toggleSfx(): boolean {
    this.sfxEnabled = !this.sfxEnabled;
    saveFlag(STORAGE_SFX_KEY, this.sfxEnabled);

    const ctx = this.ensureContext();
    if (ctx && this.sfxMasterGain) {
      this.sfxMasterGain.gain.setTargetAtTime(this.sfxEnabled ? 0.35 : 0, ctx.currentTime, 0.04);
    }
    if (this.sfxEnabled) {
      this.playClick();
    }
    this.notify();
    return this.sfxEnabled;
  }

  // ==================== TACTILE CLASH SOUND EFFECTS ====================

  /** Wooden tap + warm brass click for HUD & tool buttons */
  playClick(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(210, t + 0.055);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.32, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);

    osc.connect(gain);
    gain.connect(this.sfxMasterGain);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  /** Heavy timber & parchment thump when dropping a sticky/building on the map */
  playPlace(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(220, t);
    body.frequency.exponentialRampToValueAtTime(84, t + 0.11);
    bodyGain.gain.setValueAtTime(0.001, t);
    bodyGain.gain.linearRampToValueAtTime(0.45, t + 0.008);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    body.connect(bodyGain);
    bodyGain.connect(this.sfxMasterGain);
    body.start(t);
    body.stop(t + 0.14);

    // Subtle brass latch chime
    const tick = ctx.createOscillator();
    const tickGain = ctx.createGain();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(880, t + 0.015);
    tick.frequency.exponentialRampToValueAtTime(1180, t + 0.07);
    tickGain.gain.setValueAtTime(0.001, t + 0.015);
    tickGain.gain.linearRampToValueAtTime(0.14, t + 0.025);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    tick.connect(tickGain);
    tickGain.connect(this.sfxMasterGain);
    tick.start(t + 0.015);
    tick.stop(t + 0.1);
  }

  /** Crisp quill tap when finishing a freehand pen stroke */
  playInkFinish(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, t);
    osc.frequency.exponentialRampToValueAtTime(920, t + 0.065);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

    osc.connect(gain);
    gain.connect(this.sfxMasterGain);
    osc.start(t);
    osc.stop(t + 0.08);
  }

  /** Soft swoosh when erasing objects (throttled across drags) */
  playErase(): void {
    if (!this.sfxEnabled) return;
    const nowMs = Date.now();
    if (nowMs - this.lastEraseAt < 90) return;
    this.lastEraseAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(130, t + 0.09);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.24, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

    osc.connect(gain);
    gain.connect(this.sfxMasterGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  /** Quick magic rewind shimmer for Undo / Redo */
  playUndo(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    [587.33, 440.0].forEach((freq, i) => {
      const st = t + i * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.22, st + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, st + 0.11);
      osc.connect(gain);
      gain.connect(this.sfxMasterGain!);
      osc.start(st);
      osc.stop(st + 0.12);
    });
  }

  /** Sparkling Dark-Elixir bell arpeggio for AI Summary, Ink OCR, and Overlap Merge */
  playElixirMagic(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const st = t + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.22, st + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, st + 0.24);
      osc.connect(gain);
      gain.connect(this.sfxMasterGain!);
      osc.start(st);
      osc.stop(st + 0.26);
    });
  }

  /** Heroic 3-note brass war-horn fanfare on entering a Clan War Room */
  playEnterHall(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    const notes = [
      { f: 293.66, offset: 0, dur: 0.14 },
      { f: 440.0, offset: 0.11, dur: 0.14 },
      { f: 587.33, offset: 0.22, dur: 0.38 },
    ];
    for (const n of notes) {
      const st = t + n.offset;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.f, st);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1450, st);
      filter.frequency.exponentialRampToValueAtTime(720, st + n.dur);

      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.2, st + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, st + n.dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxMasterGain);
      osc.start(st);
      osc.stop(st + n.dur + 0.03);
    }
  }

  /** Low raid warning double-thud when room password fails */
  playError(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMasterGain) return;

    const t = ctx.currentTime;
    [165, 130].forEach((freq, i) => {
      const st = t + i * 0.1;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.22, st + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, st + 0.12);
      osc.connect(gain);
      gain.connect(this.sfxMasterGain!);
      osc.start(st);
      osc.stop(st + 0.13);
    });
  }
}

export const clashAudio = new ClashAudioEngine();
