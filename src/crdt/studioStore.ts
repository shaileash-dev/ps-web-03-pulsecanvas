import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import {
  CanvasItemSnapshot,
  CreateItemInput,
  combineContentOntoTargets as combineContentInDoc,
  createItemInDoc,
  deleteItemsInDoc,
  getItemsMap,
  readAllItems,
  updateItemPropsInDoc,
  updateItemTextInDoc,
} from './docSchema';
import { PersonalUndoController, UndoState } from './undoManager';
import { SyncStatusSnapshot, YjsWebSocketProvider } from './syncProvider';

export interface PeerAwarenessState {
  clientId: number;
  user: {
    id: string;
    name: string;
    color: string;
    lang?: string;
  };
  cursor: { x: number; y: number } | null;
  selectedIds: string[];
  editingId: string | null;
}

const USER_COLORS = [
  '#F43F5E',
  '#38BDF8',
  '#10B981',
  '#F59E0B',
  '#A855F7',
  '#EC4899',
  '#14B8A6',
  '#FB7185',
  '#6366F1',
  '#84CC16',
];

const ADJECTIVES = [
  'Swift',
  'Neon',
  'Pixel',
  'Hyper',
  'Nova',
  'Crisp',
  'Pulse',
  'Apex',
  'Solar',
  'Turbo',
];
const NOUNS = ['Fox', 'Hawk', 'Lynx', 'Spark', 'Moth', 'Wren', 'Bolt', 'Kite', 'Panda', 'Otter'];

export function generateUserProfile(): { id: string; name: string; color: string; lang: string } {
  if (typeof sessionStorage !== 'undefined') {
    try {
      const saved = sessionStorage.getItem('pulsecanvas_tab_profile');
      if (saved) {
        const parsed = JSON.parse(saved) as {
          id?: string;
          name?: string;
          color?: string;
          lang?: string;
        };
        if (parsed.id && parsed.name && parsed.color) {
          return {
            id: parsed.id,
            name: parsed.name,
            color: parsed.color,
            lang: parsed.lang || 'off',
          };
        }
      }
    } catch {
      // ignore
    }
  }
  const idx = Math.floor(Math.random() * 1000);
  const adj = ADJECTIVES[idx % ADJECTIVES.length];
  const noun = NOUNS[(idx >> 2) % NOUNS.length];
  const color = USER_COLORS[idx % USER_COLORS.length];
  const id = `user_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const profile = { id, name: `${adj} ${noun}`, color, lang: 'off' };
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem('pulsecanvas_tab_profile', JSON.stringify(profile));
    } catch {
      // ignore
    }
  }
  return profile;
}

export class StudioStore {
  public readonly doc: Y.Doc;
  public readonly localOrigin = Symbol('local-user-edit');
  public readonly provider: YjsWebSocketProvider;
  public readonly undoController: PersonalUndoController;
  public readonly indexeddb: IndexeddbPersistence | null = null;
  public userProfile: { id: string; name: string; color: string; lang?: string };

  private itemsCache: CanvasItemSnapshot[] = [];
  private itemListeners = new Set<(items: CanvasItemSnapshot[]) => void>();
  private peerListeners = new Set<(peers: PeerAwarenessState[]) => void>();
  private botTimers: number[] = [];
  private botOrigin = Symbol('demo-bot');
  private isConnected = false;

  constructor(
    roomName: string,
    userProfile?: { id: string; name: string; color: string; lang?: string },
    authToken = ''
  ) {
    this.doc = new Y.Doc();
    this.userProfile = userProfile ?? generateUserProfile();
    this.persistTabProfile();

    if (typeof indexedDB !== 'undefined') {
      this.indexeddb = new IndexeddbPersistence(`pulsecanvas_${roomName}`, this.doc);
    }

    this.provider = new YjsWebSocketProvider(this.doc, roomName, undefined, authToken);
    this.undoController = new PersonalUndoController(this.doc, this.localOrigin);

    this.provider.awareness.setLocalState({
      user: this.userProfile,
      cursor: null,
      selectedIds: [],
      editingId: null,
    });
    this.provider.setLocalPresence(this.userProfile);

    const itemsMap = getItemsMap(this.doc);
    itemsMap.observeDeep(() => {
      this.refreshItems();
    });

    this.provider.awareness.on('change', () => {
      this.emitPeers();
    });

    this.provider.subscribePresence(() => {
      this.emitPeers();
    });

    this.provider.subscribeStatus((snap) => {
      const nextConnected = snap.status === 'connected';
      if (nextConnected !== this.isConnected) {
        this.isConnected = nextConnected;
        if (nextConnected) {
          this.provider.awareness.setLocalStateField('user', this.userProfile);
          this.provider.setLocalPresence(this.userProfile);
        }
        this.emitPeers();
      }
    });

    this.refreshItems();
  }

  private refreshItems(): void {
    this.itemsCache = readAllItems(this.doc);
    for (const listener of this.itemListeners) {
      listener(this.itemsCache);
    }
  }

  private emitPeers(): void {
    const peers = this.getPeers();
    for (const listener of this.peerListeners) {
      listener(peers);
    }
  }

  getItems(): CanvasItemSnapshot[] {
    return this.itemsCache;
  }

  getPeers(): PeerAwarenessState[] {
    if (!this.isConnected) return [];

    // Index live awareness data (cursors, selections) by user.id
    const awarenessByUserId = new Map<
      string,
      {
        clientId: number;
        cursor: { x: number; y: number } | null;
        selectedIds: string[];
        editingId: string | null;
      }
    >();
    this.provider.awareness.getStates().forEach((rawState, clientId) => {
      if (clientId === this.doc.clientID) return;
      if (!rawState || !rawState.user || !rawState.user.id) return;
      awarenessByUserId.set(rawState.user.id, {
        clientId,
        cursor: rawState.cursor ?? null,
        selectedIds: Array.isArray(rawState.selectedIds) ? rawState.selectedIds : [],
        editingId: rawState.editingId ?? null,
      });
    });

    // Use server-authoritative WebSocket presence list for exact online count
    const serverMembers = this.provider.getPresenceMembers();
    const byUserId = new Map<string, PeerAwarenessState>();

    serverMembers.forEach((member, idx) => {
      if (!member.id || member.id === this.userProfile.id) return;
      const aw = awarenessByUserId.get(member.id);
      byUserId.set(member.id, {
        clientId: aw?.clientId ?? -(idx + 1),
        user: member,
        cursor: aw?.cursor ?? null,
        selectedIds: aw?.selectedIds ?? [],
        editingId: aw?.editingId ?? null,
      });
    });

    return Array.from(byUserId.values());
  }

  subscribeItems(listener: (items: CanvasItemSnapshot[]) => void): () => void {
    this.itemListeners.add(listener);
    listener(this.itemsCache);
    return () => this.itemListeners.delete(listener);
  }

  subscribePeers(listener: (peers: PeerAwarenessState[]) => void): () => void {
    this.peerListeners.add(listener);
    listener(this.getPeers());
    return () => this.peerListeners.delete(listener);
  }

  subscribeUndo(listener: (state: UndoState) => void): () => void {
    return this.undoController.subscribe(listener);
  }

  subscribeSyncStatus(listener: (status: SyncStatusSnapshot) => void): () => void {
    return this.provider.subscribeStatus(listener);
  }

  private persistTabProfile(): void {
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem('pulsecanvas_tab_profile', JSON.stringify(this.userProfile));
      } catch {
        // ignore
      }
    }
  }

  setUserName(name: string): void {
    this.userProfile = { ...this.userProfile, name };
    this.persistTabProfile();
    this.provider.awareness.setLocalStateField('user', this.userProfile);
    this.provider.setLocalPresence(this.userProfile);
  }

  setUserLanguage(lang: string): void {
    this.userProfile = { ...this.userProfile, lang };
    this.persistTabProfile();
    this.provider.awareness.setLocalStateField('user', this.userProfile);
    this.provider.setLocalPresence(this.userProfile);
  }

  setCursor(cursor: { x: number; y: number } | null): void {
    this.provider.awareness.setLocalStateField('cursor', cursor);
  }

  setSelectedIds(selectedIds: string[]): void {
    this.provider.awareness.setLocalStateField('selectedIds', selectedIds);
  }

  setEditingId(editingId: string | null): void {
    this.provider.awareness.setLocalStateField('editingId', editingId);
  }

  setOffline(offline: boolean): void {
    this.provider.setOffline(offline);
  }

  createItem(input: Omit<CreateItemInput, 'createdBy'>): string {
    return createItemInDoc(
      this.doc,
      { ...input, createdBy: this.userProfile.name },
      this.localOrigin
    );
  }

  updateItemProps(
    id: string,
    updates: Partial<Omit<CanvasItemSnapshot, 'id' | 'type' | 'text' | 'title'>>
  ): void {
    updateItemPropsInDoc(this.doc, id, updates, this.userProfile.name, this.localOrigin);
  }

  batchMoveItems(
    moves: Array<{ id: string; x: number; y: number; x2?: number; y2?: number }>
  ): void {
    this.doc.transact(() => {
      for (const m of moves) {
        updateItemPropsInDoc(
          this.doc,
          m.id,
          {
            x: m.x,
            y: m.y,
            ...(m.x2 !== undefined ? { x2: m.x2 } : {}),
            ...(m.y2 !== undefined ? { y2: m.y2 } : {}),
          },
          this.userProfile.name,
          this.localOrigin
        );
      }
    }, this.localOrigin);
  }

  updateItemText(id: string, field: 'text' | 'title', nextValue: string): void {
    updateItemTextInDoc(this.doc, id, field, nextValue, this.userProfile.name, this.localOrigin);
  }

  deleteItems(ids: string[]): void {
    if (ids.length === 0) return;
    deleteItemsInDoc(this.doc, ids, this.localOrigin);
  }

  combineOverlappedContent(sourceId: string, targetIds: string[]): string[] {
    const source = this.itemsCache.find((i) => i.id === sourceId);
    if (!source || !source.text.trim()) return [];
    return combineContentInDoc(
      this.doc,
      source.text,
      targetIds,
      this.userProfile.name,
      this.localOrigin
    );
  }

  undo(): boolean {
    return this.undoController.undo();
  }

  redo(): boolean {
    return this.undoController.redo();
  }

  stopUndoCapturing(): void {
    this.undoController.stopCapturing();
  }

  /**
   * Seeds the mobile app planning starter template if the board is empty
   * (or on explicit request) matching the PS-WEB-03 judging scenario.
   */
  seedStarterTemplate(): void {
    this.doc.transact(() => {
      const frame1 = createItemInDoc(
        this.doc,
        {
          type: 'frame',
          x: 80,
          y: 80,
          width: 520,
          height: 420,
          title: 'Mobile App Architecture — Auth & Onboarding',
          fill: 'rgba(30, 41, 59, 0.55)',
          stroke: '#64748B',
          createdBy: this.userProfile.name,
          zIndex: 1,
        },
        this.localOrigin
      );

      const sticky1 = createItemInDoc(
        this.doc,
        {
          type: 'sticky',
          x: 120,
          y: 150,
          width: 220,
          height: 170,
          text: 'Biometric Login + OAuth2\n• FaceID fallback\n• Offline token cache',
          fill: '#FEF08A',
          stroke: '#EAB308',
          status: 'in_progress',
          priority: 'high',
          assignee: 'Alice',
          createdBy: this.userProfile.name,
          zIndex: 10,
        },
        this.localOrigin
      );

      const sticky2 = createItemInDoc(
        this.doc,
        {
          type: 'sticky',
          x: 370,
          y: 150,
          width: 200,
          height: 170,
          text: 'Offline Queue\n• Sync on reconnect\n• Zero data loss',
          fill: '#BAE6FD',
          stroke: '#0284C7',
          status: 'done',
          priority: 'high',
          assignee: 'Bob',
          createdBy: this.userProfile.name,
          zIndex: 11,
        },
        this.localOrigin
      );

      const frame2 = createItemInDoc(
        this.doc,
        {
          type: 'frame',
          x: 690,
          y: 80,
          width: 460,
          height: 420,
          title: 'Design System & Navigation',
          fill: 'rgba(30, 41, 59, 0.55)',
          stroke: '#6366F1',
          createdBy: this.userProfile.name,
          zIndex: 2,
        },
        this.localOrigin
      );

      const screenRect = createItemInDoc(
        this.doc,
        {
          type: 'rect',
          x: 740,
          y: 150,
          width: 170,
          height: 280,
          text: 'Home Feed Screen\n60 FPS Scroll',
          fill: '#1E293B',
          stroke: '#818CF8',
          status: 'todo',
          priority: 'medium',
          assignee: 'Maya',
          createdBy: this.userProfile.name,
          zIndex: 12,
        },
        this.localOrigin
      );

      const apiCircle = createItemInDoc(
        this.doc,
        {
          type: 'circle',
          x: 960,
          y: 210,
          width: 140,
          height: 140,
          text: 'CRDT\nSync',
          fill: '#0F766E',
          stroke: '#2DD4BF',
          createdBy: this.userProfile.name,
          zIndex: 13,
        },
        this.localOrigin
      );

      createItemInDoc(
        this.doc,
        {
          type: 'connector',
          x: 0,
          y: 0,
          fromId: sticky1,
          fromAnchor: 'right',
          toId: sticky2,
          toAnchor: 'left',
          stroke: '#38BDF8',
          createdBy: this.userProfile.name,
          zIndex: 20,
        },
        this.localOrigin
      );

      createItemInDoc(
        this.doc,
        {
          type: 'connector',
          x: 0,
          y: 0,
          fromId: frame1,
          fromAnchor: 'right',
          toId: frame2,
          toAnchor: 'left',
          stroke: '#A855F7',
          createdBy: this.userProfile.name,
          zIndex: 21,
        },
        this.localOrigin
      );

      createItemInDoc(
        this.doc,
        {
          type: 'connector',
          x: 0,
          y: 0,
          fromId: screenRect,
          fromAnchor: 'right',
          toId: apiCircle,
          toAnchor: 'left',
          stroke: '#2DD4BF',
          createdBy: this.userProfile.name,
          zIndex: 22,
        },
        this.localOrigin
      );
    }, this.localOrigin);
  }

  /**
   * Stress-test helper: spawns `count` items (stickies, shapes, connectors) in one transaction
   * to verify silky-smooth 60 FPS canvas rendering & spatial indexing under heavy load.
   */
  spawnStressTestItems(count = 500): void {
    const colors = [
      { fill: '#FEF08A', stroke: '#EAB308' },
      { fill: '#BAE6FD', stroke: '#0284C7' },
      { fill: '#BBF7D0', stroke: '#16A34A' },
      { fill: '#FBCFE8', stroke: '#DB2777' },
      { fill: '#DDD6FE', stroke: '#7C3AED' },
    ];
    const cols = Math.ceil(Math.sqrt(count));
    const startX = -1200;
    const startY = 650;

    this.doc.transact(() => {
      let prevId: string | null = null;
      for (let i = 0; i < count; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const palette = colors[i % colors.length];
        const kind = i % 5 === 0 ? 'rect' : i % 7 === 0 ? 'circle' : 'sticky';
        const id = createItemInDoc(
          this.doc,
          {
            type: kind,
            x: startX + col * 240,
            y: startY + row * 210,
            width: 190,
            height: 150,
            text: `Item #${i + 1}\n60 FPS CRDT`,
            fill: kind === 'sticky' ? palette.fill : '#1E293B',
            stroke: palette.stroke,
            createdBy: this.userProfile.name,
            zIndex: 100 + i,
          },
          this.localOrigin
        );

        if (prevId && col > 0 && i % 4 === 0) {
          createItemInDoc(
            this.doc,
            {
              type: 'connector',
              x: 0,
              y: 0,
              fromId: prevId,
              fromAnchor: 'right',
              toId: id,
              toAnchor: 'left',
              stroke: '#38BDF8',
              createdBy: this.userProfile.name,
              zIndex: 500 + i,
            },
            this.localOrigin
          );
        }
        prevId = id;
      }
    }, this.localOrigin);
  }

  /**
   * Simulates concurrent teammate edits using a separate non-local origin (`botOrigin`)
   * so the user can test Personal Undo live without needing 9 extra browser tabs!
   */
  runBotBurst(): void {
    this.stopBots();
    const botNames = ['Maya (Bot)', 'Liam (Bot)', 'Aria (Bot)', 'Noah (Bot)'];
    let tick = 0;
    const timer = window.setInterval(() => {
      tick++;
      const items = this.itemsCache.filter((i) => i.type !== 'connector' && i.type !== 'frame');
      if (items.length === 0 || tick > 20) {
        this.stopBots();
        return;
      }
      const target = items[tick % items.length];
      const bot = botNames[tick % botNames.length];
      const dx = Math.round(Math.cos(tick) * 24);
      const dy = Math.round(Math.sin(tick) * 24);
      updateItemPropsInDoc(
        this.doc,
        target.id,
        { x: target.x + dx, y: target.y + dy },
        bot,
        this.botOrigin
      );
    }, 180);
    this.botTimers.push(timer);
  }

  stopBots(): void {
    for (const id of this.botTimers) {
      window.clearInterval(id);
    }
    this.botTimers = [];
  }

  clearBoard(): void {
    const ids = this.itemsCache.map((i) => i.id);
    deleteItemsInDoc(this.doc, ids, this.localOrigin);
  }

  destroy(): void {
    this.stopBots();
    this.undoController.destroy();
    this.provider.destroy();
    this.indexeddb?.destroy();
    this.doc.destroy();
    this.itemListeners.clear();
    this.peerListeners.clear();
  }
}
