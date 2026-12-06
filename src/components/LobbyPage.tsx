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
  Sparkles,
  Users,
  WifiOff,
} from 'lucide-react';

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

  // Wait on the intro page until the user presses Enter or clicks "Enter Lobby"
  useEffect(() => {
    if (!showIntro) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        setShowIntro(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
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
        w: 128,
        h: 78,
        fill: '#FEF08A',
        text: '60 FPS Canvas',
      },
      {
        x: 0.78,
        y: 0.24,
        vx: -0.00015,
        vy: 0.00014,
        w: 132,
        h: 78,
        fill: '#BAE6FD',
        text: 'Offline CRDT',
      },
      {
        x: 0.2,
        y: 0.76,
        vx: 0.00014,
        vy: -0.00016,
        w: 134,
        h: 78,
        fill: '#BBF7D0',
        text: 'Personal Undo',
      },
      {
        x: 0.76,
        y: 0.75,
        vx: -0.00016,
        vy: -0.00013,
        w: 136,
        h: 78,
        fill: '#DDD6FE',
        text: 'PulseMorph 4x',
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
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, W, H);

      // Subtle dot grid
      ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
      for (let gx = 20; gx < W; gx += 42) {
        for (let gy = 20; gy < H; gy += 42) {
          ctx.fillRect(gx, gy, 1.5, 1.5);
        }
      }

      // Soft ambient glows
      const g1 = ctx.createRadialGradient(W * 0.25, H * 0.25, 10, W * 0.25, H * 0.25, W * 0.45);
      g1.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
      g1.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, W, H);

      const g2 = ctx.createRadialGradient(W * 0.78, H * 0.75, 10, W * 0.78, H * 0.75, W * 0.45);
      g2.addColorStop(0, 'rgba(129, 140, 248, 0.14)');
      g2.addColorStop(1, 'rgba(129, 140, 248, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);

      // Update floating nodes
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0.06 || n.x > 0.86) n.vx *= -1;
        if (n.y < 0.08 || n.y > 0.84) n.vy *= -1;
      }

      // Draw curved connectors between nodes
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 2;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const b = nodes[(i + 1) % nodes.length];
        const ax = a.x * W + a.w / 2;
        const ay = a.y * H + a.h / 2;
        const bx = b.x * W + b.w / 2;
        const by = b.y * H + b.h / 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.bezierCurveTo((ax + bx) / 2, ay, (ax + bx) / 2, by, bx, by);
        ctx.stroke();
      }

      // Draw translucent floating sticky cards
      ctx.globalAlpha = 0.22;
      for (const n of nodes) {
        const nx = n.x * W;
        const ny = n.y * H;
        ctx.fillStyle = n.fill;
        ctx.beginPath();
        ctx.roundRect(nx, ny, n.w, n.h, 10);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(n.text, nx + n.w / 2, ny + n.h / 2);
      }
      ctx.globalAlpha = 1;

      // Orbiting multiplayer cursors
      const t = now * 0.0007;
      for (const c of cursors) {
        const cx = W * 0.5 + Math.cos(t + c.phase) * (W * 0.34);
        const cy = H * 0.5 + Math.sin(t * 1.3 + c.phase) * (H * 0.32);
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.translate(cx, cy);
        ctx.fillStyle = c.color;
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

        ctx.font = '600 11px Inter, sans-serif';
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
        setError(data.error || 'Unable to enter room.');
        return;
      }

      onEnterRoom({
        roomName: data.room || trimmedRoom,
        userName: trimmedUser,
        authToken: data.token || '',
      });
    } catch {
      // Offline local fallback when server is unreachable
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
      <canvas ref={bgCanvasRef} className="lobby-bg-canvas" />

      {showIntro ? (
        <div className="intro-stage">
          <div className="intro-badge">ZERO-LAG COLLABORATIVE STUDIO</div>
          <div className="intro-logo-ring">
            <Sparkles size={34} />
          </div>
          <h1 className="intro-title">PulseCanvas</h1>
          <p className="intro-tagline">
            60 FPS Real-Time Multiplayer Canvas • Offline-First CRDT Sync • Personal Undo •
            PulseMorph
          </p>
          <div className="intro-pills">
            <span>Spatial Canvas</span>
            <span>Kanban &amp; Table</span>
            <span>AI Ink Reader</span>
            <span>Multilingual Sync</span>
          </div>
          <button
            type="button"
            className="intro-enter-btn"
            onClick={(e) => {
              e.stopPropagation();
              setShowIntro(false);
            }}
          >
            <span>Enter Lobby</span>
            <ArrowRight size={17} />
          </button>
        </div>
      ) : (
        <div className="lobby-container">
          <div className="lobby-brand-header">
            <div className="lobby-brand-left">
              <div className="brand-icon">
                <Sparkles size={16} />
              </div>
              <div>
                <div className="lobby-brand-name">PulseCanvas Lobby</div>
                <div className="lobby-brand-sub">
                  Create a password-protected studio or join an active room
                </div>
              </div>
            </div>
            <button type="button" className="lobby-replay-btn" onClick={() => setShowIntro(true)}>
              Replay Intro
            </button>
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
                    setMode('create');
                    setError(null);
                  }}
                >
                  <PlusCircle size={15} />
                  <span>Create Lobby</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'join'}
                  className={`lobby-tab ${mode === 'join' ? 'lobby-tab-active' : ''}`}
                  onClick={() => {
                    setMode('join');
                    setError(null);
                  }}
                >
                  <Users size={15} />
                  <span>Join Lobby</span>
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
                      onClick={() => setRoomName(generateRoomSlug())}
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
                    ? 'Connecting...'
                    : mode === 'create'
                      ? 'Create & Enter Room'
                      : 'Enter Room'}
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
