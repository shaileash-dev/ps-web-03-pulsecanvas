import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasEngine } from './canvas/CanvasEngine';
import { RenderStats, ToolType, Viewport, WorkspaceMode } from './canvas/types';
import { Inspector } from './components/Inspector';
import { JudgePanel } from './components/JudgePanel';
import { SummaryModal } from './components/SummaryModal';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { KanbanView } from './views/KanbanView';
import { MindMapView } from './views/MindMapView';
import { TableView } from './views/TableView';
import { BoardSummary, summarizeCreativeSpace } from './ai/summarizer';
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
  const [store, setStore] = useState<StudioStore | null>(null);

  const [userName, setUserName] = useState('');
  const [preferredLang, setPreferredLang] = useState<string>(() => {
    if (typeof localStorage === 'undefined') return 'off';
    return localStorage.getItem('pulsecanvas_preferred_lang') || 'off';
  });
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState<BoardSummary | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('canvas');
  const [activeTool, setActiveTool] = useState<ToolType>('select');
  const [items, setItems] = useState<CanvasItemSnapshot[]>([]);
  const [peers, setPeers] = useState<PeerAwarenessState[]>([]);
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
    const nextStore = new StudioStore(roomName);
    nextStore.setUserLanguage(preferredLang);
    setStore(nextStore);
    setUserName(nextStore.userProfile.name);

    const unsubItems = nextStore.subscribeItems(setItems);
    const unsubPeers = nextStore.subscribePeers(setPeers);
    const unsubSync = nextStore.subscribeSyncStatus(setSyncStatus);
    const unsubUndo = nextStore.subscribeUndo(setUndoState);

    // Seed starter board once if room is brand new after initial local/server load
    const seedTimer = window.setTimeout(() => {
      const meta = nextStore.doc.getMap('meta');
      if (nextStore.getItems().length === 0 && !meta.get('seeded')) {
        nextStore.doc.transact(() => {
          meta.set('seeded', true);
        }, nextStore.localOrigin);
        nextStore.seedStarterTemplate();
      }
    }, 650);

    return () => {
      window.clearTimeout(seedTimer);
      unsubItems();
      unsubPeers();
      unsubSync();
      unsubUndo();
      nextStore.destroy();
    };
  }, [roomName]);

  const selectedItems = useMemo(() => {
    const set = new Set(selectedIds);
    return items.filter((item) => set.has(item.id));
  }, [items, selectedIds]);

  const handleUserNameChange = useCallback(
    (name: string) => {
      setUserName(name);
      store?.setUserName(name || 'Anonymous');
    },
    [store]
  );

  const handlePreferredLangChange = useCallback(
    (lang: string) => {
      setPreferredLang(lang);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('pulsecanvas_preferred_lang', lang);
        } catch {
          // ignore
        }
      }
      store?.setUserLanguage(lang);
    },
    [store]
  );

  const handleToggleOffline = useCallback(() => {
    store?.setOffline(!syncStatus.manualOffline);
  }, [store, syncStatus.manualOffline]);

  const handleResetTemplate = useCallback(() => {
    if (!store) return;
    store.clearBoard();
    store.seedStarterTemplate();
    setSelectedIds([]);
  }, [store]);

  const handleClearBoard = useCallback(() => {
    if (!store) return;
    store.clearBoard();
    setSelectedIds([]);
  }, [store]);

  const handleGenerateSummary = useCallback(async () => {
    if (!store) return;
    setSummaryOpen(true);
    setSummaryLoading(true);
    try {
      const result = await summarizeCreativeSpace(
        store.getItems(),
        syncStatus.status === 'connected',
        preferredLang
      );
      setSummaryData(result);
    } finally {
      setSummaryLoading(false);
    }
  }, [store, syncStatus.status, preferredLang]);

  if (!store) {
    return <div className="app-shell" />;
  }

  return (
    <div className="app-shell">
      <TopBar
        roomName={roomName}
        userName={userName}
        userColor={store.userProfile.color}
        onUserNameChange={handleUserNameChange}
        preferredLang={preferredLang}
        onPreferredLangChange={handlePreferredLangChange}
        peers={peers}
        syncStatus={syncStatus}
        onToggleOffline={handleToggleOffline}
        undoState={undoState}
        onUndo={() => store.undo()}
        onRedo={() => store.redo()}
        onOpenSummary={() => void handleGenerateSummary()}
        workspaceMode={workspaceMode}
        onWorkspaceModeChange={setWorkspaceMode}
      />

      <main className="studio-workspace">
        {workspaceMode === 'canvas' && (
          <>
            <CanvasEngine
              store={store}
              activeTool={activeTool}
              onSelectTool={setActiveTool}
              selectedIds={selectedIds}
              onSelectedIdsChange={setSelectedIds}
              onStatsUpdate={setStats}
              preferredLang={preferredLang}
              allowTranslateNetwork={syncStatus.status === 'connected'}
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
          </>
        )}

        {workspaceMode === 'kanban' && (
          <KanbanView
            store={store}
            items={items}
            preferredLang={preferredLang}
            allowTranslateNetwork={syncStatus.status === 'connected'}
          />
        )}

        {workspaceMode === 'table' && (
          <TableView
            store={store}
            items={items}
            preferredLang={preferredLang}
            allowTranslateNetwork={syncStatus.status === 'connected'}
          />
        )}

        {workspaceMode === 'mindmap' && (
          <MindMapView
            store={store}
            items={items}
            roomName={roomName}
            preferredLang={preferredLang}
            allowTranslateNetwork={syncStatus.status === 'connected'}
          />
        )}

        <SummaryModal
          open={summaryOpen}
          loading={summaryLoading}
          summary={summaryData}
          items={items}
          roomName={roomName}
          preferredLang={preferredLang}
          onRefresh={() => void handleGenerateSummary()}
          onClose={() => setSummaryOpen(false)}
        />
      </main>
    </div>
  );
};

export default App;
