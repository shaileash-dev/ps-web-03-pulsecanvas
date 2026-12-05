/**
 * Zero-dependency Web Audio API engine synthesizing a warm medieval village
 * soundtrack loop (inspired by classic strategy village music) plus tactile
 * wooden, brass, parchment, and Elixir UI sound effects.
 */

const STORAGE_MUSIC_KEY = 'pulsecanvas_clash_music';
const STORAGE_SFX_KEY = 'pulsecanvas_clash_sfx';

// D Dorian medieval chord progression & flute/lute frequencies (Hz)
const NOTE_FREQ: Record<string, number> = {
  D2: 73.42,
  A2: 110.0,
  Bb2: 116.54,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  Bb3: 233.08,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  Bb4: 466.16,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  F5: 698.46,
  G5: 783.99,
  A5: 880.0,
};

interface MelodyBar {
  bass: string;
  arp: [string, string, string, string];
  flute: Array<{ step: number; note: string; dur: number }>;
}

const VILLAGE_PROGRESSION: MelodyBar[] = [
  // Bar 1: Dm
  {
    bass: 'D2',
    arp: ['D3', 'A3', 'D4', 'F4'],
    flute: [
      { step: 0, note: 'A4', dur: 1.4 },
      { step: 2, note: 'D5', dur: 0.7 },
      { step: 3, note: 'F5', dur: 0.8 },
    ],
  },
  // Bar 2: C
  {
    bass: 'C3',
    arp: ['C3', 'G3', 'C4', 'E4'],
    flute: [
      { step: 0, note: 'E5', dur: 1.5 },
      { step: 2.5, note: 'C5', dur: 1.0 },
    ],
  },
  // Bar 3: Bb
  {
    bass: 'Bb2',
    arp: ['Bb2', 'F3', 'Bb3', 'D4'],
    flute: [
      { step: 0, note: 'D5', dur: 0.9 },
      { step: 1.5, note: 'C5', dur: 0.7 },
      { step: 2.5, note: 'Bb4', dur: 1.1 },
    ],
  },
  // Bar 4: A -> Dm resolve
  {
    bass: 'A2',
    arp: ['A2', 'E3', 'A3', 'C4'],
    flute: [
      { step: 0, note: 'A4', dur: 1.8 },
      { step: 3, note: 'G4', dur: 0.8 },
    ],
  },
  // Bar 5: Dm rising
  {
    bass: 'D2',
    arp: ['D3', 'A3', 'D4', 'F4'],
    flute: [
      { step: 0, note: 'F4', dur: 0.9 },
      { step: 1.5, note: 'A4', dur: 0.9 },
      { step: 3, note: 'D5', dur: 0.9 },
    ],
  },
  // Bar 6: G (Dorian bright lift)
  {
    bass: 'G3',
    arp: ['G3', 'D4', 'G4', 'A4'],
    flute: [
      { step: 0, note: 'E5', dur: 1.2 },
      { step: 2, note: 'G5', dur: 1.3 },
    ],
  },
  // Bar 7: C -> Am
  {
    bass: 'C3',
    arp: ['C3', 'G3', 'C4', 'E4'],
    flute: [
      { step: 0, note: 'F5', dur: 0.8 },
      { step: 1, note: 'E5', dur: 0.8 },
      { step: 2, note: 'D5', dur: 0.9 },
      { step: 3, note: 'C5', dur: 0.8 },
    ],
  },
  // Bar 8: Dm cadence
  {
    bass: 'D2',
    arp: ['D3', 'A3', 'D4', 'A3'],
    flute: [{ step: 0, note: 'D5', dur: 2.8 }],
  },
];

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
  private musicMasterGain: GainNode | null = null;
  private sfxMasterGain: GainNode | null = null;

  private musicEnabled: boolean = readSavedFlag(STORAGE_MUSIC_KEY, true);
  private sfxEnabled: boolean = readSavedFlag(STORAGE_SFX_KEY, true);

  private loopTimer: number | null = null;
  private barIndex = 0;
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

      this.musicMasterGain = this.ctx.createGain();
      this.musicMasterGain.gain.value = this.musicEnabled ? 0.24 : 0;
      this.musicMasterGain.connect(this.ctx.destination);

      this.sfxMasterGain = this.ctx.createGain();
      this.sfxMasterGain.gain.value = this.sfxEnabled ? 0.35 : 0;
      this.sfxMasterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        if (this.musicEnabled && this.loopTimer === null) {
          this.startMusicLoop();
        }
      }).catch(() => {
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
      if (ctx && this.musicEnabled && this.loopTimer === null) {
        this.startMusicLoop();
      }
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

  isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  isLoopActive(): boolean {
    return this.loopTimer !== null;
  }

  toggleMusic(): boolean {
    this.musicEnabled = !this.musicEnabled;
    saveFlag(STORAGE_MUSIC_KEY, this.musicEnabled);

    const ctx = this.ensureContext();
    if (ctx && this.musicMasterGain) {
      this.musicMasterGain.gain.setTargetAtTime(this.musicEnabled ? 0.24 : 0, ctx.currentTime, 0.08);
      if (this.musicEnabled) {
        this.startMusicLoop();
      } else {
        this.stopMusicLoop();
      }
    }
    if (this.sfxEnabled) {
      this.playClick();
    }
    this.notify();
    return this.musicEnabled;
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

  private startMusicLoop(): void {
    if (typeof window === 'undefined' || !this.musicEnabled) return;
    if (this.loopTimer !== null) return;

    const scheduleBar = () => {
      if (!this.musicEnabled || !this.ctx || !this.musicMasterGain) return;
      if (this.ctx.state !== 'running') return;

      const bar = VILLAGE_PROGRESSION[this.barIndex % VILLAGE_PROGRESSION.length];
      this.barIndex = (this.barIndex + 1) % VILLAGE_PROGRESSION.length;
      const now = this.ctx.currentTime + 0.04;
      const beatSec = 0.54; // ~111 BPM calm pastoral village tempo

      // Soft warm bass pad + gentle drum pulse
      this.scheduleWarmPad(bar.bass, now, beatSec * 3.8, 0.18);
      this.scheduleLeatherDrum(now, 0.14);
      this.scheduleLeatherDrum(now + beatSec * 2, 0.09);

      // Plucked medieval lute arpeggio (8th notes)
      bar.arp.forEach((note, idx) => {
        this.schedulePluck(note, now + idx * beatSec, beatSec * 1.1, 0.16);
      });
      // Echo high octave pluck on beat 3.5 for harp shimmer
      this.schedulePluck(bar.arp[2], now + 3.5 * beatSec, beatSec * 0.7, 0.08);

      // Airy wooden flute lead
      for (const item of bar.flute) {
        this.scheduleFluteNote(item.note, now + item.step * beatSec, item.dur * beatSec, 0.15);
      }
    };

    scheduleBar();
    this.loopTimer = window.setInterval(scheduleBar, 2160); // 4 beats * 0.54s
  }

  private stopMusicLoop(): void {
    if (typeof window !== 'undefined' && this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  private schedulePluck(note: string, startTime: number, dur: number, vol: number): void {
    if (!this.ctx || !this.musicMasterGain) return;
    const freq = NOTE_FREQ[note];
    if (!freq) return;

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 4.5, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.2), startTime + dur);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicMasterGain);

    osc.start(startTime);
    osc.stop(startTime + dur + 0.03);
  }

  private scheduleFluteNote(note: string, startTime: number, dur: number, vol: number): void {
    if (!this.ctx || !this.musicMasterGain) return;
    const freq = NOTE_FREQ[note];
    if (!freq) return;

    const osc = this.ctx.createOscillator();
    const vib = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    // Subtle breath vibrato
    vib.type = 'sine';
    vib.frequency.setValueAtTime(5.2, startTime);
    vibGain.gain.setValueAtTime(2.6, startTime);
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.08);
    gain.gain.setValueAtTime(vol * 0.85, startTime + dur * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicMasterGain);

    osc.start(startTime);
    vib.start(startTime);
    osc.stop(startTime + dur + 0.04);
    vib.stop(startTime + dur + 0.04);
  }

  private scheduleWarmPad(note: string, startTime: number, dur: number, vol: number): void {
    if (!this.ctx || !this.musicMasterGain) return;
    const freq = NOTE_FREQ[note];
    if (!freq) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(gain);
    gain.connect(this.musicMasterGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.04);
  }

  private scheduleLeatherDrum(startTime: number, vol: number): void {
    if (!this.ctx || !this.musicMasterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, startTime);
    osc.frequency.exponentialRampToValueAtTime(52, startTime + 0.14);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);

    osc.connect(gain);
    gain.connect(this.musicMasterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.2);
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
