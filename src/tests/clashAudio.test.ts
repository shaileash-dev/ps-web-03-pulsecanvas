import { describe, expect, it } from 'vitest';
import { ClashAudioEngine } from '../audio/clashAudio';

describe('Clash Audio Engine (BGM & SFX)', () => {
  it('toggles music & SFX cleanly and safely handles non-browser test environments', () => {
    const engine = new ClashAudioEngine();

    expect(engine.isMusicEnabled()).toBe(true);
    expect(engine.isSfxEnabled()).toBe(true);

    let notifications = 0;
    const unsub = engine.subscribe(() => {
      notifications++;
    });

    expect(engine.toggleMusic()).toBe(false);
    expect(engine.isMusicEnabled()).toBe(false);
    expect(engine.toggleMusic()).toBe(true);
    expect(engine.isMusicEnabled()).toBe(true);

    expect(engine.toggleSfx()).toBe(false);
    expect(engine.isSfxEnabled()).toBe(false);
    expect(engine.toggleSfx()).toBe(true);

    // Triggering SFX methods outside a browser AudioContext never throws
    expect(() => {
      engine.playClick();
      engine.playPlace();
      engine.playInkFinish();
      engine.playErase();
      engine.playUndo();
      engine.playElixirMagic();
      engine.playEnterHall();
      engine.playError();
    }).not.toThrow();

    expect(notifications).toBeGreaterThanOrEqual(4);
    unsub();
  });
});
