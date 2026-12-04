import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasEngine } from './canvas/CanvasEngine';
import { RenderStats, ToolType, Viewport } from './canvas/types';
import { Inspector } from './components/Inspector';
import { JudgePanel } from './components/JudgePanel';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { CanvasItemSnapshot } from './crdt/docSchema';
import { PeerAwarenessState, StudioStore } from './crdt/studioStore';
import { SyncStatusSnapshot } from './crdt/syncProvider';
import { UndoState } from './crdt/undoManager';

function getRoomFromUrl(): string {
  if (typeof window === 'undefined') return 'mobile-app-sprint';
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room');
  if (room && room.trim()) return room.trim();
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('room', 'mobile-app-sprint');
  window.history.replaceState({}, '', nextUrl.toString());
  return 'mobile-app-sprint';
}

export const App: React.FC = () => {
  const [roomName] = useState<string>(() => getRoomFromUrl());
  const store = useMemo(() => new StudioStore(roomName), [roomName]);

  const [userName, setUserName] = useState(store.userProfile.name);
  const [activeTool, setActiveTool] = useState<ToolType>('select');
  const [items, setItems] = useState<CanvasItemSnapshot[]>(() => store.getItems());
  const [peers, setPeers] = useState<PeerAwarenessState[]>(() => store.getPeers());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [zoom, setZoom] = useState<number>(0.92);
  const [stats, setStats] = useState<RenderStats>({
    fps: 60,
    frameTimeMs: 1.0,
    totalItems: 0,
    visibleItems: 0,
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>({
    status: 'connecting',
    manualOffline: false,
    browserOnline: true,
    synced: false,
    pendingOfflineOps: 0,
    lastSyncedAt: null,
  });
  const [undoState, setUndoState] = useState<UndoState>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
  });

  const viewportRef = useRef<Viewport>({ x: 120, y: 80, zoom: 0.92 });

  useEffect(() => {
    const unsubItems = store.subscribeItems(setItems);
    const unsubPeers = store.subscribePeers(setPeers);
    const unsubSync = store.subscribeSyncStatus(setSyncStatus);
    const unsubUndo = store.subscribeUndo(setUndoState);

    // Seed starter board once if room is brand new after initial local/server load
    const seedTimer = window.setTimeout(() => {
      const meta = store.doc.getMap('meta');
      if (store.getItems().length === 0 && !meta.get('seeded')) {
        store.doc.transact(() => {
          meta.set('seeded', true);
        }, store.localOrigin);
        store.seedStarterTemplate();
      }
    }, 650);

    return () => {
      window.clearTimeout(seedTimer);
      unsubItems();
      unsubPeers();
      unsubSync();
      unsubUndo();
      store.destroy();
    };
  }, [store]);

  const selectedItems = useMemo(() => {
    const set = new Set(selectedIds);
    return items.filter((item) => set.has(item.id));
  }, [items, selectedIds]);

  const handleUserNameChange = useCallback(
    (name: string) => {
      setUserName(name);
      store.setUserName(name || 'Anonymous');
    },
    [store]
  );

  const handleToggleOffline = useCallback(() => {
    store.setOffline(!syncStatus.manualOffline);
  }, [store, syncStatus.manualOffline]);

  const handleResetTemplate = useCallback(() => {
    store.clearBoard();
    store.seedStarterTemplate();
    setSelectedIds([]);
  }, [store]);

  const handleClearBoard = useCallback(() => {
    store.clearBoard();
    setSelectedIds([]);
  }, [store]);

  return (
    <div className="app-shell">
      <TopBar
        roomName={roomName}
        userName={userName}
        userColor={store.userProfile.color}
        onUserNameChange={handleUserNameChange}
        peers={peers}
        syncStatus={syncStatus}
        onToggleOffline={handleToggleOffline}
        undoState={undoState}
        onUndo={() => store.undo()}
        onRedo={() => store.redo()}
      />

      <main className="studio-workspace">
        <CanvasEngine
          store={store}
          activeTool={activeTool}
          onSelectTool={setActiveTool}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
          onStatsUpdate={setStats}
          viewportRefOut={viewportRef}
          zoomDisplayCallback={setZoom}
        />

        <Toolbar activeTool={activeTool} onSelectTool={setActiveTool} />

        <Inspector
          selectedItems={selectedItems}
          onUpdateProps={(id, updates) => store.updateItemProps(id, updates)}
          onDeleteSelected={() => {
            store.deleteItems(selectedIds);
            setSelectedIds([]);
          }}
        />

        <JudgePanel
          stats={stats}
          zoom={zoom}
          onSpawnStress={(count) => store.spawnStressTestItems(count)}
          onRunBotBurst={() => store.runBotBurst()}
          onResetTemplate={handleResetTemplate}
          onClearBoard={handleClearBoard}
        />
      </main>
    </div>
  );
};

export default App;
