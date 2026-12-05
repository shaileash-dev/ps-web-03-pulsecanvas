import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Dices,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  PlusCircle,
  RefreshCw,
  Users,
  WifiOff,
} from 'lucide-react';
import { clashAudio } from '../audio/clashAudio';
import { AudioControls } from './AudioControls';
import { ClashShieldSvg } from './ClashEmblems';

export interface LobbyRoomInfo {
  name: string;
  members: number;
  locked: boolean;
  itemsCount: number;
}

export interface EnteredRoomSession {
  roomName: string;
  userName: string;
  authToken: string;
}

interface LobbyPageProps {
  initialRoomName: string;
  initialUserName: string;
  hasRoomQueryParam: boolean;
  onEnterRoom: (session: EnteredRoomSession) => void;
}

const ADJECTIVES = ['sprint', 'orbit', 'pixel', 'neon', 'pulse', 'studio', 'design', 'alpha'];
const NOUNS = ['lab', 'board', 'hub', 'deck', 'canvas', 'room', 'sync', 'forge'];

function generateRoomSlug(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${adj}-${noun}-${num}`;
}

export const LobbyPage: React.FC<LobbyPageProps> = ({
  initialRoomName,
  initialUserName,
  hasRoomQueryParam,
  onEnterRoom,
}) => {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [showIntro, setShowIntro] = useState<boolean>(!hasRoomQueryParam);
  const [mode, setMode] = useState<'create' | 'join'>(hasRoomQueryParam ? 'join' : 'create');
  const [roomName, setRoomName] = useState<string>(
    hasRoomQueryParam ? initialRoomName : 'mobile-app-sprint'
  );
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [userName, setUserName] = useState<string>(initialUserName);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [rooms, setRooms] = useState<LobbyRoomInfo[]>([]);
  const [loadingRooms, setLoadingRooms] = useState<boolean>(false);
  const [serverReachable, setServerReachable] = useState<boolean>(true);

  // Auto-advance intro splash smoothly after 2.6s (can also click Enter Lobby immediately)
  useEffect(() => {
    if (!showIntro) return;
    const timer = window.setTimeout(() => {
      setShowIntro(false);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [showIntro]);

  const fetchRooms = async () => {
    setLoadingRooms(true);
    try {
      const resp = await fetch('/api/rooms');
      if (resp.ok) {
        const data = (await resp.json()) as { rooms?: LobbyRoomInfo[] };
        setRooms(Array.isArray(data.rooms) ? data.rooms : []);
        setServerReachable(true);
      } else {
        setServerReachable(false);
      }
    } catch {
      setServerReachable(false);
    } finally {
      setLoadingRooms(false);
    }
  };

  useEffect(() => {
    void fetchRooms();
    const poll = window.setInterval(() => {
      void fetchRooms();
    }, 4000);
    return () => window.clearInterval(poll);
  }, []);

  // 60 FPS ambient animated studio backdrop
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const nodes = [
      {
        x: 0.14,
        y: 0.22,
        vx: 0.00018,
        vy: 0.00012,
        w: 136,
        h: 78,
        fill: '#FEF08A',
        text: 'Town Hall Plan',
      },
      {
        x: 0.78,
        y: 0.24,
        vx: -0.00015,
        vy: 0.00014,
        w: 138,
        h: 78,
        fill: '#BAE6FD',
        text: 'Offline War CRDT',
      },
      {
        x: 0.2,
        y: 0.76,
        vx: 0.00014,
        vy: -0.00016,
        w: 132,
        h: 78,
        fill: '#BBF7D0',
        text: 'Chief Undo',
      },
      {
        x: 0.76,
        y: 0.75,
        vx: -0.00016,
        vy: -0.00013,
        w: 140,
        h: 78,
        fill: '#DDD6FE',
        text: '4x War Modes',
      },
    ];

    const cursors = [
      { label: 'Alice', color: '#EC4899', phase: 0 },
      { label: 'Bob', color: '#38BDF8', phase: 2.1 },
      { label: 'Maya', color: '#10B981', phase: 4.2 },
    ];

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncSize();
    window.addEventListener('resize', syncSize);

    let rafId = 0;
    const draw = (now: number) => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      ctx.clearRect(0, 0, W, H);

      // Update floating subtle strategy markers
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0.06 || n.x > 0.86) n.vx *= -1;
        if (n.y < 0.08 || n.y > 0.84) n.vy *= -1;
      }

      // Draw translucent orbiting clan chief cursors around edges
      const t = now * 0.0006;
      for (const c of cursors) {
        const cx = W * 0.5 + Math.cos(t + c.phase) * (W * 0.4);
        const cy = H * 0.5 + Math.sin(t * 1.2 + c.phase) * (H * 0.38);
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.translate(cx, cy);
        ctx.fillStyle = c.color;
        ctx.strokeStyle = '#1f1005';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 14);
        ctx.lineTo(4, 10);
        ctx.lineTo(9, 16);
        ctx.lineTo(11, 14);
        ctx.lineTo(7, 8);
        ctx.lineTo(12, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.font = '700 11px Nunito, sans-serif';
        const tw = ctx.measureText(c.label).width + 10;
        ctx.beginPath();
        ctx.roundRect(10, 11, tw, 18, 5);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.label, 15, 20);
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedRoom = roomName.trim();
    const trimmedUser = userName.trim() || 'Anonymous';
    if (!trimmedRoom) {
      setError('Please enter a room name.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/rooms/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          room: trimmedRoom,
          password,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        room?: string;
        token?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        clashAudio.playError();
        setError(data.error || 'Unable to enter room.');
        return;
      }

      clashAudio.playEnterHall();
      onEnterRoom({
        roomName: data.room || trimmedRoom,
        userName: trimmedUser,
        authToken: data.token || '',
      });
    } catch {
      // Offline local fallback when server is unreachable
      clashAudio.playEnterHall();
      onEnterRoom({
        roomName: trimmedRoom.replace(/[^a-zA-Z0-9_-]/g, '_'),
        userName: trimmedUser,
        authToken: '',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lobby-root">
      <div
        className="lobby-bg-art"
        style={{ backgroundImage: 'url(/clash-village-bg.jpg)' }}
        aria-hidden="true"
      />
      <div className="lobby-bg-scrim" aria-hidden="true" />
      <canvas ref={bgCanvasRef} className="lobby-bg-canvas" />

      {showIntro && (
        <div className="intro-audio-corner">
          <AudioControls />
        </div>
      )}

      {showIntro ? (
        <div
          className="intro-stage"
          onClick={() => {
            clashAudio.playClick();
            setShowIntro(false);
          }}
        >
          <div className="intro-badge">PS-WEB-03 • CLAN WAR STRATEGY STUDIO</div>

          <div className="clash-logo-lockup">
            <div className="clash-logo-words">
              <div className="clash-logo-top">PULSE</div>
              <div className="clash-logo-mid">
                <span className="clash-logo-of">of</span>
                <span className="clash-logo-bottom">CANVAS</span>
              </div>
            </div>
            <ClashShieldSvg size={82} className="clash-hero-shield" />
          </div>

          <p className="intro-tagline">
            60 FPS Real-Time Strategy Board • Offline CRDT Sync • Chief Undo • AI Ink Reader
          </p>
          <div className="intro-pills">
            <span>War Map Canvas</span>
            <span>Kanban &amp; Table</span>
            <span>Ink OCR &amp; Summary</span>
            <span>Multilingual Sync</span>
          </div>
          <button
            type="button"
            className="intro-enter-btn"
            onClick={(e) => {
              e.stopPropagation();
              clashAudio.playClick();
              setShowIntro(false);
            }}
          >
            <span>Enter Clan Hall</span>
            <ArrowRight size={17} />
          </button>
        </div>
      ) : (
        <div className="lobby-container">
          <div className="lobby-brand-header">
            <div className="lobby-brand-left">
              <ClashShieldSvg size={42} className="clash-hero-shield-sm" />
              <div>
                <div className="lobby-brand-name">PulseCanvas Clan Hall</div>
                <div className="lobby-brand-sub">
                  Forge a password-locked War Room or join an active Clan
                </div>
              </div>
            </div>
            <div className="lobby-header-actions">
              <AudioControls />
              <button
                type="button"
                className="lobby-replay-btn"
                onClick={() => {
                  clashAudio.playClick();
                  setShowIntro(true);
                }}
              >
                Replay Intro
              </button>
            </div>
          </div>

          <div className="lobby-grid">
            {/* Left: Create or Join Form */}
            <form className="lobby-card" onSubmit={handleSubmit}>
              <div className="lobby-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'create'}
                  className={`lobby-tab ${mode === 'create' ? 'lobby-tab-active' : ''}`}
                  onClick={() => {
                    clashAudio.playClick();
                    setMode('create');
                    setError(null);
                  }}
                >
                  <PlusCircle size={15} />
                  <span>Create Clan Room</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'join'}
                  className={`lobby-tab ${mode === 'join' ? 'lobby-tab-active' : ''}`}
                  onClick={() => {
                    clashAudio.playClick();
                    setMode('join');
                    setError(null);
                  }}
                >
                  <Users size={15} />
                  <span>Join Clan Room</span>
                </button>
              </div>

              <div className="lobby-field">
                <label htmlFor="lobby-username">Your Display Name</label>
                <input
                  id="lobby-username"
                  className="lobby-input"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="e.g. Shaileash"
                  maxLength={24}
                  required
                />
              </div>

              <div className="lobby-field">
                <div className="lobby-label-row">
                  <label htmlFor="lobby-room">Room Name / ID</label>
                  {mode === 'create' && (
                    <button
                      type="button"
                      className="lobby-dice-btn"
                      onClick={() => {
                        clashAudio.playClick();
                        setRoomName(generateRoomSlug());
                      }}
                    >
                      <Dices size={13} /> Random ID
                    </button>
                  )}
                </div>
                <input
                  id="lobby-room"
                  className="lobby-input"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="e.g. mobile-app-sprint"
                  maxLength={60}
                  required
                />
              </div>

              <div className="lobby-field">
                <div className="lobby-label-row">
                  <label htmlFor="lobby-password">
                    <KeyRound size={12} /> Room Password
                  </label>
                  <span className="lobby-opt-hint">
                    {mode === 'create'
                      ? 'Optional (leave blank for open room)'
                      : 'Required if room is locked'}
                  </span>
                </div>
                <div className="lobby-pw-wrap">
                  <input
                    id="lobby-password"
                    type={showPassword ? 'text' : 'password'}
                    className="lobby-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      mode === 'create' ? 'Set a room password...' : 'Enter room password...'
                    }
                    maxLength={64}
                  />
                  <button
                    type="button"
                    className="lobby-eye-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              {error && <div className="lobby-error">{error}</div>}

              <button type="submit" className="lobby-submit-btn" disabled={submitting}>
                <span>
                  {submitting
                    ? 'Entering Gate...'
                    : mode === 'create'
                      ? 'Forge & Enter War Room'
                      : 'Enter War Room'}
                </span>
                <ArrowRight size={16} />
              </button>
            </form>

            {/* Right: Active Lobbies Browser */}
            <aside className="lobby-card lobby-list-card">
              <div className="lobby-list-header">
                <div>
                  <div className="lobby-list-title">Available Lobbies</div>
                  <div className="lobby-list-sub">Click any room to join it</div>
                </div>
                <button
                  type="button"
                  className="lobby-refresh-btn"
                  onClick={() => void fetchRooms()}
                  title="Refresh room directory"
                >
                  <RefreshCw size={14} className={loadingRooms ? 'spin-anim' : ''} />
                </button>
              </div>

              {!serverReachable ? (
                <div className="lobby-offline-note">
                  <WifiOff size={16} />
                  <span>
                    Sync server offline — you can still create/enter a room locally with IndexedDB.
                  </span>
                </div>
              ) : rooms.length === 0 ? (
                <div className="lobby-empty">
                  No rooms created yet. Use <strong>Create Lobby</strong> on the left to start one!
                </div>
              ) : (
                <div className="lobby-rooms-list">
                  {rooms.map((r) => (
                    <button
                      key={r.name}
                      type="button"
                      className={`lobby-room-row ${
                        mode === 'join' && roomName === r.name ? 'lobby-room-row-selected' : ''
                      }`}
                      onClick={() => {
                        setMode('join');
                        setRoomName(r.name);
                        setError(null);
                      }}
                    >
                      <div className="lobby-room-info">
                        <span className="lobby-room-name">{r.name}</span>
                        <span className="lobby-room-meta">
                          {r.members} online{r.itemsCount > 0 ? ` • ${r.itemsCount} items` : ''}
                        </span>
                      </div>
                      <span className={`lobby-lock-pill ${r.locked ? 'pill-locked' : 'pill-open'}`}>
                        {r.locked ? (
                          <>
                            <Lock size={11} /> Locked
                          </>
                        ) : (
                          <>
                            <Globe size={11} /> Open
                          </>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
