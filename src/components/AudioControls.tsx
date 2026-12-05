import React, { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { clashAudio } from '../audio/clashAudio';

export const AudioControls: React.FC = () => {
  const [sfxOn, setSfxOn] = useState<boolean>(() => clashAudio.isSfxEnabled());

  useEffect(() => {
    return clashAudio.subscribe(() => {
      setSfxOn(clashAudio.isSfxEnabled());
    });
  }, []);

  return (
    <div className="audio-group" role="group" aria-label="Sound effects">
      <button
        type="button"
        className={`audio-btn ${sfxOn ? 'audio-btn-active' : 'audio-btn-muted'}`}
        onClick={() => setSfxOn(clashAudio.toggleSfx())}
        title={sfxOn ? 'Sound Effects: ON (click to mute)' : 'Sound Effects: OFF (click to enable)'}
        aria-pressed={sfxOn}
      >
        {sfxOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
        <span className="audio-label">SFX</span>
      </button>
    </div>
  );
};
