import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasControls, CanvasEngine } from './canvas/CanvasEngine';
import { RenderStats, ToolType, Viewport, WorkspaceMode } from './canvas/types';
import { Inspector } from './components/Inspector';
import { JudgePanel } from './components/JudgePanel';
import { EnteredRoomSession, LobbyPage } from './components/LobbyPage';
import { SummaryModal } from './components/SummaryModal';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { KanbanView } from './views/KanbanView';
import { MindMapView } from './views/MindMapView';
import { TableView } from './views/TableView';
import { clusterPenStrokes, recognizePenClusters } from './ai/handwriting';
import { clashAudio } from './audio/clashAudio';
import { BoardSummary, summarizeCreativeSpace } from './ai/summarizer';
import { exportBoardPng } from './export/exporters';
import { CanvasItemSnapshot } from './crdt/docSchema';
import { generateUserProfile, PeerAwarenessState, StudioStore } from './crdt/studioStore';
import { SyncStatusSnapshot } from './crdt/syncProvider';
import { UndoState } from './crdt/undoManager';

const SESSION_KEY = 'pulsecanvas_active_session';

function getInitialUrlRoom(): string {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('room')?.trim() || '';
}

function loadSavedSession(urlRoom: string): EnteredRoomSession | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EnteredRoomSession;
    if (!parsed.roomName) return null;
    if (urlRoom && parsed.roomName !== urlRoom) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const App: React.FC = () => {
  const [initialUrlRoom, setInitialUrlRoom] = useState<string>(() => getInitialUrlRoom());
  const [session, setSession] = useState<EnteredRoomSession | null>(() =>
    loadSavedSession(getInitialUrlRoom())
  );
  const [defaultProfile] = useState(() => generateUserProfile());
  const [store, setStore] = useState<StudioStore | null>(null);

  const [userName, setUserName] = useState('');
  const [preferredLang, setPreferredLang] = useState<string>(() => {
    if (typeof localStorage === 'undefined') return 'off';
    return localStorage.getItem('pulsecanvas_preferred_lang') || 'off';
  });
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState<BoardSummary | null>(null);
  const [convertingPen, setConvertingPen] = useState(false);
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
  const canvasControlsRef = useRef<CanvasControls | null>(null);
  const preferredLangRef = useRef<string>(preferredLang);

  useEffect(() => {
    preferredLangRef.current = preferredLang;
  }, [preferredLang]);

  useEffect(() => {
    if (!session) {
      setStore(null);
      return;
    }

    const nextStore = new StudioStore(
      session.roomName,
      { ...defaultProfile, name: session.userName || defaultProfile.name },
      session.authToken
    );
    nextStore.setUserLanguage(preferredLangRef.current);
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
  }, [session, defaultProfile]);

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

  const handleConvertPenToNote = useCallback(async () => {
    if (!store || selectedIds.length === 0 || convertingPen) return;
    const allItems = store.getItems();
    const selectedSet = new Set(selectedIds);
    const matchedClusters = clusterPenStrokes(allItems).filter((cl) =>
      cl.strokeIds.some((sid) => selectedSet.has(sid))
    );
    if (matchedClusters.length === 0) return;

    setConvertingPen(true);
    try {
      const targetStrokes = matchedClusters.flatMap((cl) => cl.strokes);
      const recognized = await recognizePenClusters(
        targetStrokes,
        syncStatus.status === 'connected'
      );
      if (recognized.length === 0) return;

      const createdIds: string[] = [];
      const toDelete: string[] = [];
      store.stopUndoCapturing();
      for (const note of recognized) {
        const stickyId = store.createItem({
          type: 'sticky',
          x: Math.round(note.x),
          y: Math.round(note.y),
          width: Math.max(190, Math.round(note.width + 40)),
          height: Math.max(130, Math.round(note.height + 50)),
          fill: '#FEF08A',
          stroke: '#EAB308',
          text: note.text,
        });
        createdIds.push(stickyId);
        toDelete.push(...note.strokeIds);
      }
      store.deleteItems(toDelete);
      store.stopUndoCapturing();
      clashAudio.playElixirMagic();
      setSelectedIds(createdIds);
    } finally {
      setConvertingPen(false);
    }
  }, [store, selectedIds, convertingPen, syncStatus.status]);

  const handleEnterRoom = useCallback((nextSession: EnteredRoomSession) => {
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('room', nextSession.roomName);
      window.history.replaceState({}, '', nextUrl.toString());
    }
    setSelectedIds([]);
    setSummaryOpen(false);
    setSummaryData(null);
    setWorkspaceMode('canvas');
    setSession(nextSession);
  }, []);

  const handleReturnToLobby = useCallback(() => {
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('room');
      window.history.replaceState({}, '', nextUrl.toString());
    }
    setInitialUrlRoom('');
    setSelectedIds([]);
    setSummaryOpen(false);
    setSession(null);
  }, []);

  const handleJumpToPeer = useCallback((cursor: { x: number; y: number }) => {
    setWorkspaceMode('canvas');
    window.requestAnimationFrame(() => {
      canvasControlsRef.current?.focusPoint(cursor.x, cursor.y);
    });
  }, []);

  if (!session) {
    return (
      <LobbyPage
        initialRoomName={initialUrlRoom || 'mobile-app-sprint'}
        initialUserName={defaultProfile.name}
        hasRoomQueryParam={Boolean(initialUrlRoom)}
        onEnterRoom={handleEnterRoom}
      />
    );
  }

  if (!store) {
    return <div className="app-shell" />;
  }

  const roomName = session.roomName;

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
        onExportPng={() => exportBoardPng(items, roomName, preferredLang)}
        onReturnToLobby={handleReturnToLobby}
        workspaceMode={workspaceMode}
        onWorkspaceModeChange={setWorkspaceMode}
        onJumpToPeer={handleJumpToPeer}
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
              controlsRefOut={canvasControlsRef}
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
              onConvertPenToNote={() => void handleConvertPenToNote()}
              convertingPen={convertingPen}
            />

            <JudgePanel
              stats={stats}
              zoom={zoom}
              onZoomIn={() => canvasControlsRef.current?.zoomBy(1.18)}
              onZoomOut={() => canvasControlsRef.current?.zoomBy(0.84)}
              onResetZoom={() => canvasControlsRef.current?.resetZoom()}
              onFitBoard={() => canvasControlsRef.current?.fitBoard()}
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
