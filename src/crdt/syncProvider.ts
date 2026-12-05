import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_PRESENCE = 2;

export interface PresenceMember {
  id: string;
  name: string;
  color: string;
  lang?: string;
}

export type ConnectionStatus = 'connected' | 'connecting' | 'offline' | 'disconnected';

export interface SyncStatusSnapshot {
  status: ConnectionStatus;
  manualOffline: boolean;
  browserOnline: boolean;
  synced: boolean;
  pendingOfflineOps: number;
  lastSyncedAt: number | null;
}

export class YjsWebSocketProvider {
  public readonly doc: Y.Doc;
  public readonly awareness: awarenessProtocol.Awareness;
  public readonly roomName: string;

  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private destroyed = false;
  private manualOffline = false;
  private synced = false;
  private pendingOfflineOps = 0;
  private lastSyncedAt: number | null = null;
  private listeners = new Set<(snap: SyncStatusSnapshot) => void>();
  private presenceListeners = new Set<(members: PresenceMember[]) => void>();
  private presenceMembers: PresenceMember[] = [];
  private localPresence: PresenceMember | null = null;
  private wsBaseUrl: string;
  private authToken: string;

  constructor(doc: Y.Doc, roomName: string, wsBaseUrl?: string, authToken = '') {
    this.doc = doc;
    this.roomName = roomName;
    this.authToken = authToken;
    this.awareness = new awarenessProtocol.Awareness(doc);

    if (wsBaseUrl) {
      this.wsBaseUrl = wsBaseUrl;
    } else if (typeof window !== 'undefined') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.wsBaseUrl = `${proto}//${window.location.host}/ws`;
    } else {
      this.wsBaseUrl = 'ws://localhost:4444/ws';
    }

    this.doc.on('update', this.handleDocUpdate);
    this.awareness.on('update', this.handleAwarenessUpdate);

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleBrowserOnline);
      window.addEventListener('offline', this.handleBrowserOffline);
      window.addEventListener('beforeunload', this.handleBeforeUnload);
    }

    this.connect();
  }

  private getSnapshot(): SyncStatusSnapshot {
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    let status: ConnectionStatus = 'disconnected';
    if (this.manualOffline || !browserOnline) {
      status = 'offline';
    } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      status = 'connected';
    } else if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      status = 'connecting';
    }

    return {
      status,
      manualOffline: this.manualOffline,
      browserOnline,
      synced: this.synced,
      pendingOfflineOps: this.pendingOfflineOps,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  private emitStatus(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  subscribeStatus(listener: (snap: SyncStatusSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribePresence(listener: (members: PresenceMember[]) => void): () => void {
    this.presenceListeners.add(listener);
    listener(this.presenceMembers);
    return () => {
      this.presenceListeners.delete(listener);
    };
  }

  getPresenceMembers(): PresenceMember[] {
    return this.presenceMembers;
  }

  setLocalPresence(member: PresenceMember): void {
    this.localPresence = member;
    if (!this.manualOffline && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendPresenceFrame(this.ws, member);
    }
  }

  private sendPresenceFrame(ws: WebSocket, member: PresenceMember): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_PRESENCE);
    encoding.writeVarString(encoder, JSON.stringify(member));
    ws.send(encoding.toUint8Array(encoder));
  }

  private emitPresence(): void {
    for (const listener of this.presenceListeners) {
      listener(this.presenceMembers);
    }
  }

  private clearRemoteAwareness(): void {
    this.presenceMembers = [];
    this.emitPresence();
    const remoteIds: number[] = [];
    this.awareness.getStates().forEach((_state, clientId) => {
      if (clientId !== this.doc.clientID) {
        remoteIds.push(clientId);
      }
    });
    if (remoteIds.length > 0) {
      awarenessProtocol.removeAwarenessStates(this.awareness, remoteIds, this);
    }
  }

  setOffline(offline: boolean): void {
    if (this.manualOffline === offline) return;
    this.manualOffline = offline;

    if (offline) {
      this.synced = false;
      this.clearReconnectTimer();
      if (this.ws) {
        try {
          if (this.ws.readyState === WebSocket.OPEN) {
            awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], 'offline');
          }
          this.ws.close(1000, 'Simulated offline mode');
        } catch {
          // ignore
        }
        this.ws = null;
      }
      this.clearRemoteAwareness();
      this.emitStatus();
    } else {
      this.reconnectAttempts = 0;
      this.connect();
    }
  }

  private handleBrowserOnline = (): void => {
    if (!this.manualOffline) {
      this.reconnectAttempts = 0;
      this.connect();
    } else {
      this.emitStatus();
    }
  };

  private handleBrowserOffline = (): void => {
    this.synced = false;
    this.clearReconnectTimer();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.clearRemoteAwareness();
    this.emitStatus();
  };

  private handleBeforeUnload = (): void => {
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], 'unload');
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.close(1000, 'Tab closed');
      } catch {
        // ignore
      }
    }
  };

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.manualOffline) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    this.clearReconnectTimer();

    const delay = Math.min(4000, 250 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts++;
    if (typeof window !== 'undefined') {
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }
  }

  connect(): void {
    if (this.destroyed || this.manualOffline) {
      this.emitStatus();
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.emitStatus();
      return;
    }
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const tokenQuery = this.authToken ? `?token=${encodeURIComponent(this.authToken)}` : '';
    const url = `${this.wsBaseUrl.replace(/\/$/, '')}/${encodeURIComponent(this.roomName)}${tokenQuery}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.emitStatus();

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;

      // Initiate Yjs sync handshake
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      ws.send(encoding.toUint8Array(encoder));

      // Broadcast local awareness state
      if (this.awareness.getLocalState() !== null) {
        const awarenessEncoder = encoding.createEncoder();
        encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          awarenessEncoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
        );
        ws.send(encoding.toUint8Array(awarenessEncoder));
      }

      if (this.localPresence) {
        this.sendPresenceFrame(ws, this.localPresence);
      }

      this.emitStatus();
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      const data = new Uint8Array(event.data as ArrayBuffer);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncMessageType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
        if (encoding.length(encoder) > 1) {
          ws.send(encoding.toUint8Array(encoder));
        }
        if (
          syncMessageType === syncProtocol.messageYjsSyncStep2 ||
          syncMessageType === syncProtocol.messageYjsUpdate
        ) {
          this.synced = true;
          this.pendingOfflineOps = 0;
          this.lastSyncedAt = Date.now();
          this.emitStatus();
        } else if (syncMessageType === syncProtocol.messageYjsSyncStep1) {
          // Server asked for our state; also mark synced once handshake proceeds
          this.synced = true;
          this.pendingOfflineOps = 0;
          this.lastSyncedAt = Date.now();
          this.emitStatus();
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, update, this);
      } else if (messageType === MESSAGE_PRESENCE) {
        try {
          const rawJson = decoding.readVarString(decoder);
          const list = JSON.parse(rawJson) as PresenceMember[];
          if (Array.isArray(list)) {
            this.presenceMembers = list;
            this.emitPresence();
          }
        } catch {
          // ignore
        }
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.synced = false;
      this.clearRemoteAwareness();
      this.emitStatus();
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === this) return;

    if (!this.manualOffline && this.ws && this.ws.readyState === WebSocket.OPEN) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.ws.send(encoding.toUint8Array(encoder));
      this.lastSyncedAt = Date.now();
      this.emitStatus();
    } else {
      // Local change happened while offline — stored in Y.Doc & IndexedDB, will merge automatically on reconnect
      this.pendingOfflineOps++;
      this.emitStatus();
    }
  };

  private handleAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ): void => {
    if (origin === this) return;
    if (this.manualOffline || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const changedClients = added.concat(updated, removed);
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients)
    );
    this.ws.send(encoding.toUint8Array(encoder));
  };

  destroy(): void {
    this.destroyed = true;
    this.clearReconnectTimer();
    this.doc.off('update', this.handleDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleBrowserOnline);
      window.removeEventListener('offline', this.handleBrowserOffline);
      window.removeEventListener('beforeunload', this.handleBeforeUnload);
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.awareness.destroy();
    this.listeners.clear();
    this.presenceListeners.clear();
  }
}
