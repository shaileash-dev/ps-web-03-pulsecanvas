import React, { useEffect, useState } from 'react';
import { Music, Volume2, VolumeX } from 'lucide-react';
import { clashAudio } from '../audio/clashAudio';

export const AudioControls: React.FC = () => {
  const [musicOn, setMusicOn] = useState<boolean>(() => clashAudio.isMusicEnabled());
  const [sfxOn, setSfxOn] = useState<boolean>(() => clashAudio.isSfxEnabled());

  useEffect(() => {
    return clashAudio.subscribe(() => {
      setMusicOn(clashAudio.isMusicEnabled());
      setSfxOn(clashAudio.isSfxEnabled());
    });
  }, []);

  return (
    <div className="audio-group" role="group" aria-label="Village music and sound effects">
      <button
        type="button"
        className={`audio-btn ${musicOn ? 'audio-btn-active' : 'audio-btn-muted'}`}
        onClick={() => setMusicOn(clashAudio.toggleMusic())}
        title={musicOn ? 'Village Music: ON (click to mute)' : 'Village Music: OFF (click to play)'}
        aria-pressed={musicOn}
      >
        <Music size={14} />
        <span className="audio-label">BGM</span>
      </button>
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
