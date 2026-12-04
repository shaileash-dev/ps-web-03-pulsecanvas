import React, { useState } from 'react';
import {
  Check,
  Copy,
  Redo2,
  Sparkles,
  Undo2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { PeerAwarenessState } from '../crdt/studioStore';
import { SyncStatusSnapshot } from '../crdt/syncProvider';
import { UndoState } from '../crdt/undoManager';

interface TopBarProps {
  roomName: string;
  userName: string;
  userColor: string;
  onUserNameChange: (name: string) => void;
  peers: PeerAwarenessState[];
  syncStatus: SyncStatusSnapshot;
  onToggleOffline: () => void;
  undoState: UndoState;
  onUndo: () => void;
  onRedo: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  roomName,
  userName,
  userColor,
  onUserNameChange,
  peers,
  syncStatus,
  onToggleOffline,
  undoState,
  onUndo,
  onRedo,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyInvite = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomName);
    navigator.clipboard?.writeText(url.toString());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const isOffline = syncStatus.status === 'offline';
  const isConnected = syncStatus.status === 'connected';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-icon">
            <Sparkles size={16} />
          </div>
          <div>
            <div className="brand-title">PulseCanvas</div>
            <div className="brand-subtitle">PS-WEB-03 • CRDT Studio</div>
          </div>
        </div>

        <div className="divider-v" />

        <button
          className="pill-btn"
          onClick={handleCopyInvite}
          title="Copy room invite link to open in another tab or device"
        >
          <span className="room-label">Room:</span>
          <span className="room-name">{roomName}</span>
          {copied ? <Check size={14} className="text-emerald" /> : <Copy size={14} />}
        </button>

        <div className="undo-group">
          <button
            className="icon-btn"
            onClick={onUndo}
            disabled={!undoState.canUndo}
            title="My Personal Undo (Cmd/Ctrl+Z) — reverses only your edits"
          >
            <Undo2 size={16} />
            <span>My Undo</span>
            {undoState.undoCount > 0 && <span className="badge-count">{undoState.undoCount}</span>}
          </button>
          <button
            className="icon-btn"
            onClick={onRedo}
            disabled={!undoState.canRedo}
            title="My Personal Redo (Cmd/Ctrl+Shift+Z)"
          >
            <Redo2 size={16} />
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <div className="user-chip" title="Your display name shown to teammates">
          <span className="user-dot" style={{ backgroundColor: userColor }} />
          <input
            className="user-name-input"
            value={userName}
            onChange={(e) => onUserNameChange(e.target.value)}
            maxLength={24}
            aria-label="Your name"
          />
        </div>

        <div className="peers-cluster" title={`${peers.length + 1} collaborators in room`}>
          <Users size={14} className="peers-icon" />
          <span>{peers.length + 1}</span>
          <div className="peer-avatars">
            {peers.slice(0, 6).map((peer) => (
              <span
                key={peer.clientId}
                className="peer-avatar"
                style={{ backgroundColor: peer.user.color }}
                title={peer.user.name}
              >
                {peer.user.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
            {peers.length > 6 && <span className="peer-more">+{peers.length - 6}</span>}
          </div>
        </div>

        <button
          onClick={onToggleOffline}
          className={`sync-btn ${isOffline ? 'sync-offline' : isConnected ? 'sync-online' : 'sync-connecting'}`}
          title={
            isOffline
              ? 'Click to go back Online and merge offline edits cleanly'
              : 'Click to simulate turning off Wi-Fi (Offline-First test)'
          }
        >
          {isOffline ? <WifiOff size={15} /> : <Wifi size={15} />}
          <span>
            {isOffline
              ? `Offline (${syncStatus.pendingOfflineOps} queued)`
              : isConnected
                ? 'Live Synced'
                : 'Connecting...'}
          </span>
        </button>
      </div>
    </header>
  );
};
