import React, { useState } from 'react';
import {
  Check,
  Copy,
  DoorOpen,
  Download,
  GitBranch,
  Kanban,
  Languages,
  LayoutGrid,
  Redo2,
  Table2,
  Undo2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { clashAudio } from '../audio/clashAudio';
import { AudioControls } from './AudioControls';
import { ClashElixirSvg, ClashShieldSvg } from './ClashEmblems';
import { WorkspaceMode } from '../canvas/types';
import { PeerAwarenessState } from '../crdt/studioStore';
import { SyncStatusSnapshot } from '../crdt/syncProvider';
import { UndoState } from '../crdt/undoManager';
import { getLanguageShort, LANGUAGES } from '../i18n/translator';

interface TopBarProps {
  roomName: string;
  userName: string;
  userColor: string;
  onUserNameChange: (name: string) => void;
  preferredLang: string;
  onPreferredLangChange: (lang: string) => void;
  peers: PeerAwarenessState[];
  syncStatus: SyncStatusSnapshot;
  onToggleOffline: () => void;
  undoState: UndoState;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSummary: () => void;
  onExportPng?: () => void;
  onReturnToLobby: () => void;
  workspaceMode: WorkspaceMode;
  onWorkspaceModeChange: (mode: WorkspaceMode) => void;
  onJumpToPeer?: (cursor: { x: number; y: number }) => void;
}

const MODE_BUTTONS: Array<{ id: WorkspaceMode; label: string; icon: React.ReactNode }> = [
  { id: 'canvas', label: 'Canvas', icon: <LayoutGrid size={13} /> },
  { id: 'kanban', label: 'Kanban', icon: <Kanban size={13} /> },
  { id: 'table', label: 'Table', icon: <Table2 size={13} /> },
  { id: 'mindmap', label: 'Mind Map', icon: <GitBranch size={13} /> },
];

export const TopBar: React.FC<TopBarProps> = ({
  roomName,
  userName,
  userColor,
  onUserNameChange,
  preferredLang,
  onPreferredLangChange,
  peers,
  syncStatus,
  onToggleOffline,
  undoState,
  onUndo,
  onRedo,
  onOpenSummary,
  onExportPng,
  onReturnToLobby,
  workspaceMode,
  onWorkspaceModeChange,
  onJumpToPeer,
}) => {
  const [copied, setCopied] = useState(false);
  const [showMembers, setShowMembers] = useState(false);

  const handleCopyInvite = () => {
    clashAudio.playClick();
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
          <ClashShieldSvg size={32} className="brand-shield-svg" />
          <div>
            <div className="brand-title">PulseCanvas</div>
            <div className="brand-subtitle">Clan War • CRDT Studio</div>
          </div>
        </div>

        <div className="divider-v" />

        <button
          type="button"
          className="pill-btn"
          onClick={handleCopyInvite}
          title="Copy clan room invite link to open in another tab or device"
          aria-label={`Copy clan room invite link for ${roomName}`}
        >
          <span className="room-label">Clan:</span>
          <span className="room-name">{roomName}</span>
          {copied ? <Check size={14} className="text-emerald" /> : <Copy size={14} />}
        </button>

        <button
          type="button"
          className="pill-btn"
          onClick={() => {
            clashAudio.playClick();
            onReturnToLobby();
          }}
          title="Return to Lobby to create or join another room"
        >
          <DoorOpen size={14} />
          <span>Lobby</span>
        </button>

        <div className="undo-group">
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              clashAudio.playUndo();
              onUndo();
            }}
            disabled={!undoState.canUndo}
            title="My Personal Undo (Cmd/Ctrl+Z) — reverses only your edits"
          >
            <Undo2 size={16} />
            <span>My Undo</span>
            {undoState.undoCount > 0 && <span className="badge-count">{undoState.undoCount}</span>}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              clashAudio.playUndo();
              onRedo();
            }}
            disabled={!undoState.canRedo}
            title="My Personal Redo (Cmd/Ctrl+Shift+Z)"
            aria-label="My Personal Redo"
          >
            <Redo2 size={16} />
          </button>
        </div>

        <div className="mode-switcher" role="tablist" aria-label="PulseMorph Workspace Mode">
          {MODE_BUTTONS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={workspaceMode === m.id}
              className={`mode-btn ${workspaceMode === m.id ? 'mode-btn-active' : ''}`}
              onClick={() => {
                clashAudio.playClick();
                onWorkspaceModeChange(m.id);
              }}
              title={`Switch to ${m.label} Mode (same live CRDT data)`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="ai-summary-btn"
          onClick={() => {
            clashAudio.playElixirMagic();
            onOpenSummary();
          }}
          title="AI Summarize everything on this creative space"
        >
          <ClashElixirSvg size={15} />
          <span>AI Summary</span>
        </button>

        {onExportPng && (
          <button
            type="button"
            className="pill-btn export-quick-btn"
            onClick={() => {
              clashAudio.playClick();
              onExportPng();
            }}
            title="Export Full Board as High-DPI PNG"
          >
            <Download size={14} />
            <span>Export</span>
          </button>
        )}
      </div>

      <div className="topbar-right">
        <div
          className="lang-chip"
          title="Auto-translate sticky notes & shapes into your preferred language"
        >
          <Languages size={14} className="text-sky" />
          <select
            className="lang-select"
            value={preferredLang}
            onChange={(e) => onPreferredLangChange(e.target.value)}
            aria-label="Preferred note language"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>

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

        <div className="peers-wrapper">
          <button
            type="button"
            className="peers-cluster"
            onClick={() => setShowMembers((v) => !v)}
            aria-expanded={showMembers}
            aria-label={
              isConnected
                ? `${peers.length + 1} collaborators online. Toggle collaborator list`
                : 'Offline mode, 1 local collaborator. Toggle collaborator list'
            }
            title={
              isConnected
                ? `${peers.length + 1} collaborator(s) currently online in this room (click to view list)`
                : 'Offline — only your local session is active'
            }
          >
            <Users size={14} className="peers-icon" />
            <span>
              {isConnected
                ? `${peers.length + 1} ${peers.length === 0 ? 'chief' : 'chiefs'}`
                : '1 local'}
            </span>
            {isConnected && peers.length > 0 && (
              <div className="peer-avatars">
                {peers.slice(0, 6).map((peer) => {
                  const langBadge =
                    peer.user.lang && peer.user.lang !== 'off'
                      ? ` (${getLanguageShort(peer.user.lang)})`
                      : '';
                  return (
                    <span
                      key={peer.clientId}
                      className="peer-avatar"
                      style={{ backgroundColor: peer.user.color }}
                      title={`${peer.user.name}${langBadge}`}
                    >
                      {peer.user.name.slice(0, 1).toUpperCase()}
                    </span>
                  );
                })}
                {peers.length > 6 && <span className="peer-more">+{peers.length - 6}</span>}
              </div>
            )}
          </button>

          {showMembers && (
            <div className="peers-popover" role="region" aria-label="Room collaborators">
              <div className="peers-popover-title">
                {isConnected
                  ? `Online in "${roomName}" (${peers.length + 1})`
                  : 'Offline Mode (1 local)'}
              </div>
              <div className="peers-popover-list">
                <div className="peers-popover-item">
                  <span className="user-dot" style={{ backgroundColor: userColor }} />
                  <span className="peers-popover-name">{userName} (You)</span>
                  <span className="peers-popover-lang">{getLanguageShort(preferredLang)}</span>
                </div>
                {isConnected &&
                  peers.map((peer) =>
                    peer.cursor && onJumpToPeer ? (
                      <button
                        type="button"
                        key={peer.clientId}
                        className="peers-popover-item peers-popover-item-btn"
                        onClick={() => {
                          onJumpToPeer(peer.cursor!);
                          setShowMembers(false);
                        }}
                        title={`Jump camera to ${peer.user.name}'s cursor`}
                      >
                        <span className="user-dot" style={{ backgroundColor: peer.user.color }} />
                        <span className="peers-popover-name">{peer.user.name}</span>
                        <span className="peers-popover-jump">Jump</span>
                        <span className="peers-popover-lang">
                          {getLanguageShort(peer.user.lang)}
                        </span>
                      </button>
                    ) : (
                      <div key={peer.clientId} className="peers-popover-item">
                        <span className="user-dot" style={{ backgroundColor: peer.user.color }} />
                        <span className="peers-popover-name">{peer.user.name}</span>
                        <span className="peers-popover-lang">
                          {getLanguageShort(peer.user.lang)}
                        </span>
                      </div>
                    )
                  )}
              </div>
            </div>
          )}
        </div>

        <AudioControls />

        <button
          type="button"
          onClick={() => {
            clashAudio.playClick();
            onToggleOffline();
          }}
          aria-pressed={isOffline}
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
