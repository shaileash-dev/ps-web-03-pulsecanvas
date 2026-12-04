import React, { useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { AnchorSide, CanvasItemSnapshot } from '../crdt/docSchema';
import { PeerAwarenessState, StudioStore } from '../crdt/studioStore';
import { renderCanvas } from './renderer';
import { SpatialGrid, getItemBounds } from './spatialIndex';
import { ConnectorDraft, RenderStats, ResizeHandle, ToolType, Viewport } from './types';
import { TextEditorOverlay } from '../components/TextEditorOverlay';

interface CanvasEngineProps {
  store: StudioStore;
  activeTool: ToolType;
  onSelectTool: (tool: ToolType) => void;
  selectedIds: string[];
  onSelectedIdsChange: (ids: string[]) => void;
  onStatsUpdate: (stats: RenderStats) => void;
  preferredLang: string;
  allowTranslateNetwork: boolean;
  viewportRefOut?: React.MutableRefObject<Viewport>;
  zoomDisplayCallback?: (zoom: number) => void;
}

type DragMode =
  | { kind: 'none' }
  | { kind: 'pan'; startScreenX: number; startScreenY: number; origPanX: number; origPanY: number }
  | {
      kind: 'move';
      startWorldX: number;
      startWorldY: number;
      origPositions: Array<{ id: string; x: number; y: number; x2: number; y2: number }>;
    }
  | {
      kind: 'resize';
      id: string;
      handle: ResizeHandle;
      startWorldX: number;
      startWorldY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
    }
  | {
      kind: 'marquee';
      startWorldX: number;
      startWorldY: number;
      curWorldX: number;
      curWorldY: number;
    }
  | {
      kind: 'connector';
      draft: ConnectorDraft;
    };

function hitTestResizeHandle(
  wx: number,
  wy: number,
  item: CanvasItemSnapshot,
  zoom: number
): ResizeHandle | null {
  if (item.type === 'connector') return null;
  const r = 10 / zoom;
  const corners: Array<{ handle: ResizeHandle; x: number; y: number }> = [
    { handle: 'nw', x: item.x, y: item.y },
    { handle: 'ne', x: item.x + item.width, y: item.y },
    { handle: 'se', x: item.x + item.width, y: item.y + item.height },
    { handle: 'sw', x: item.x, y: item.y + item.height },
  ];
  for (const c of corners) {
    if (Math.abs(wx - c.x) <= r && Math.abs(wy - c.y) <= r) {
      return c.handle;
    }
  }
  return null;
}

export const CanvasEngine: React.FC<CanvasEngineProps> = ({
  store,
  activeTool,
  onSelectTool,
  selectedIds,
  onSelectedIdsChange,
  onStatsUpdate,
  preferredLang,
  allowTranslateNetwork,
  viewportRefOut,
  zoomDisplayCallback,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewportRef = useRef<Viewport>({ x: 120, y: 80, zoom: 0.92 });
  const itemsRef = useRef<CanvasItemSnapshot[]>(store.getItems());
  const peersRef = useRef<PeerAwarenessState[]>(store.getPeers());
  const spatialRef = useRef<SpatialGrid>(new SpatialGrid());
  const selectedSetRef = useRef<Set<string>>(new Set(selectedIds));
  const dragModeRef = useRef<DragMode>({ kind: 'none' });
  const spaceDownRef = useRef<boolean>(false);
  const hoveredAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const lastCursorSentRef = useRef<number>(0);
  const preferredLangRef = useRef<string>(preferredLang);
  const allowTranslateNetworkRef = useRef<boolean>(allowTranslateNetwork);
  const [autoCombineOverlap, setAutoCombineOverlap] = useState<boolean>(true);
  const autoCombineRef = useRef<boolean>(true);
  const overlapTargetIdsRef = useRef<Set<string>>(new Set());
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const mergeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    autoCombineRef.current = autoCombineOverlap;
  }, [autoCombineOverlap]);

  useEffect(() => {
    preferredLangRef.current = preferredLang;
  }, [preferredLang]);

  useEffect(() => {
    allowTranslateNetworkRef.current = allowTranslateNetwork;
  }, [allowTranslateNetwork]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [, setOverlayTick] = useState(0);

  const editingItem = editingId ? itemsRef.current.find((i) => i.id === editingId) ?? null : null;

  useEffect(() => {
    editingIdRef.current = editingId;
    store.setEditingId(editingId);
  }, [editingId, store]);

  useEffect(() => {
    selectedSetRef.current = new Set(selectedIds);
    store.setSelectedIds(selectedIds);
  }, [selectedIds, store]);

  useEffect(() => {
    if (viewportRefOut) {
      viewportRefOut.current = viewportRef.current;
    }
    zoomDisplayCallback?.(viewportRef.current.zoom);
  }, [viewportRefOut, zoomDisplayCallback]);

  // Subscribe to CRDT items & awareness peers
  useEffect(() => {
    spatialRef.current.rebuild(itemsRef.current);

    const unsubItems = store.subscribeItems((nextItems) => {
      itemsRef.current = nextItems;
      spatialRef.current.rebuild(nextItems);
      if (editingIdRef.current) {
        setOverlayTick((t) => t + 1);
      }
    });

    const unsubPeers = store.subscribePeers((nextPeers) => {
      peersRef.current = nextPeers;
    });

    return () => {
      unsubItems();
      unsubPeers();
    };
  }, [store]);

  // Keyboard shortcuts (Undo/Redo, Delete, Tool hotkeys, Spacebar pan)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        return;
      }

      if (e.code === 'Space') {
        spaceDownRef.current = true;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        store.redo();
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedSetRef.current.size > 0) {
          e.preventDefault();
          store.deleteItems(Array.from(selectedSetRef.current));
          onSelectedIdsChange([]);
        }
        return;
      }

      if (e.key === 'Escape') {
        onSelectedIdsChange([]);
        onSelectTool('select');
        return;
      }

      if (!mod && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case 'v':
            onSelectTool('select');
            break;
          case 'h':
            onSelectTool('pan');
            break;
          case 's':
            onSelectTool('sticky');
            break;
          case 'r':
            onSelectTool('rect');
            break;
          case 'o':
            onSelectTool('circle');
            break;
          case 'f':
            onSelectTool('frame');
            break;
          case 'c':
            onSelectTool('connector');
            break;
          case 't':
            onSelectTool('text');
            break;
          case '0':
            viewportRef.current = { x: 120, y: 80, zoom: 1 };
            zoomDisplayCallback?.(1);
            setOverlayTick((n) => n + 1);
            break;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDownRef.current = false;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [store, onSelectedIdsChange, onSelectTool, zoomDisplayCallback]);

  // High-DPI ResizeObserver + 60 FPS requestAnimationFrame render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let cssWidth = container.clientWidth;
    let cssHeight = container.clientHeight;

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssWidth = container.clientWidth;
      cssHeight = container.clientHeight;
      canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
      canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    let rafId = 0;
    let frames = 0;
    let lastFpsSample = performance.now();
    let accumRenderMs = 0;

    const loop = (now: number) => {
      const t0 = performance.now();
      const vp = viewportRef.current;

      const worldBounds = {
        minX: -vp.x / vp.zoom - 60,
        minY: -vp.y / vp.zoom - 60,
        maxX: (cssWidth - vp.x) / vp.zoom + 60,
        maxY: (cssHeight - vp.y) / vp.zoom + 60,
      };

      const visibleItems = spatialRef.current.queryRect(worldBounds);
      const drag = dragModeRef.current;

      const marqueeRect =
        drag.kind === 'marquee'
          ? {
              x: Math.min(drag.startWorldX, drag.curWorldX),
              y: Math.min(drag.startWorldY, drag.curWorldY),
              width: Math.abs(drag.curWorldX - drag.startWorldX),
              height: Math.abs(drag.curWorldY - drag.startWorldY),
            }
          : null;

      renderCanvas({
        ctx,
        width: cssWidth,
        height: cssHeight,
        viewport: vp,
        visibleItems,
        byId: spatialRef.current.getByIdMap(),
        selectedIds: selectedSetRef.current,
        editingId: editingIdRef.current,
        peers: peersRef.current,
        connectorDraft: drag.kind === 'connector' ? drag.draft : null,
        marqueeRect,
        hoveredAnchor: hoveredAnchorRef.current,
        overlapTargetIds: overlapTargetIdsRef.current,
        preferredLang: preferredLangRef.current,
        allowTranslateNetwork: allowTranslateNetworkRef.current,
      });

      const dt = performance.now() - t0;
      accumRenderMs += dt;
      frames++;

      if (now - lastFpsSample >= 400) {
        const elapsed = now - lastFpsSample;
        const fps = Math.round((frames * 1000) / elapsed);
        const avgMs = Number((accumRenderMs / frames).toFixed(2));
        onStatsUpdate({
          fps,
          frameTimeMs: avgMs,
          totalItems: itemsRef.current.length,
          visibleItems: visibleItems.length,
        });
        frames = 0;
        accumRenderMs = 0;
        lastFpsSample = now;
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [onStatsUpdate]);

  const screenToWorld = (sx: number, sy: number) => {
    const vp = viewportRef.current;
    return {
      x: (sx - vp.x) / vp.zoom,
      y: (sy - vp.y) / vp.zoom,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy);

    if (editingIdRef.current) {
      setEditingId(null);
    }

    // Pan with spacebar, middle mouse, or pan tool
    if (e.button === 1 || spaceDownRef.current || activeTool === 'pan') {
      dragModeRef.current = {
        kind: 'pan',
        startScreenX: sx,
        startScreenY: sy,
        origPanX: viewportRef.current.x,
        origPanY: viewportRef.current.y,
      };
      return;
    }

    // Creation tools
    if (activeTool === 'sticky' || activeTool === 'rect' || activeTool === 'circle' || activeTool === 'frame' || activeTool === 'text') {
      const defaults: Record<string, { w: number; h: number; fill?: string; stroke?: string; text?: string; title?: string }> = {
        sticky: { w: 210, h: 180, fill: '#FEF08A', stroke: '#EAB308', text: 'New Idea' },
        rect: { w: 190, h: 120, fill: '#1E293B', stroke: '#818CF8', text: 'Component' },
        circle: { w: 140, h: 140, fill: '#0F766E', stroke: '#2DD4BF', text: 'Node' },
        frame: { w: 440, h: 320, fill: 'rgba(30, 41, 59, 0.45)', stroke: '#64748B', title: 'Layout Box' },
        text: { w: 220, h: 48, fill: 'transparent', stroke: '#F8FAFC', text: 'Heading' },
      };
      const cfg = defaults[activeTool];
      const newId = store.createItem({
        type: activeTool,
        x: Math.round(world.x - cfg.w / 2),
        y: Math.round(world.y - cfg.h / 2),
        width: cfg.w,
        height: cfg.h,
        fill: cfg.fill,
        stroke: cfg.stroke,
        text: cfg.text,
        title: cfg.title,
      });
      store.stopUndoCapturing();
      onSelectedIdsChange([newId]);
      onSelectTool('select');
      setEditingId(newId);
      return;
    }

    if (activeTool === 'connector') {
      const snap = spatialRef.current.findSnapAnchor(world.x, world.y, 26 / viewportRef.current.zoom);
      const startX = snap ? snap.x : world.x;
      const startY = snap ? snap.y : world.y;
      dragModeRef.current = {
        kind: 'connector',
        draft: {
          fromId: snap ? snap.item.id : null,
          fromAnchor: snap ? snap.side : 'right',
          startX,
          startY,
          endX: startX,
          endY: startY,
          toId: null,
          toAnchor: 'left',
        },
      };
      return;
    }

    // Select tool: check resize handles on single selected item first
    if (selectedSetRef.current.size === 1) {
      const selId = Array.from(selectedSetRef.current)[0];
      const selItem = spatialRef.current.getById(selId);
      if (selItem) {
        const handle = hitTestResizeHandle(world.x, world.y, selItem, viewportRef.current.zoom);
        if (handle) {
          store.stopUndoCapturing();
          dragModeRef.current = {
            kind: 'resize',
            id: selItem.id,
            handle,
            startWorldX: world.x,
            startWorldY: world.y,
            origX: selItem.x,
            origY: selItem.y,
            origW: selItem.width,
            origH: selItem.height,
          };
          return;
        }
      }
    }

    // Hit test items
    const hit = spatialRef.current.hitTestPoint(world.x, world.y, 12 / viewportRef.current.zoom);
    if (hit) {
      let nextSelection: string[];
      if (e.shiftKey) {
        const next = new Set(selectedSetRef.current);
        if (next.has(hit.id)) next.delete(hit.id);
        else next.add(hit.id);
        nextSelection = Array.from(next);
      } else if (selectedSetRef.current.has(hit.id)) {
        nextSelection = Array.from(selectedSetRef.current);
      } else {
        nextSelection = [hit.id];
      }

      onSelectedIdsChange(nextSelection);

      // If dragging a single frame (without Alt), also carry items contained inside it
      const moveIds = new Set(nextSelection);
      if (nextSelection.length === 1 && hit.type === 'frame' && !e.altKey) {
        for (const candidate of itemsRef.current) {
          if (candidate.id === hit.id || candidate.type === 'connector') continue;
          const b = getItemBounds(candidate, spatialRef.current.getByIdMap());
          if (
            b.minX >= hit.x &&
            b.maxX <= hit.x + hit.width &&
            b.minY >= hit.y &&
            b.maxY <= hit.y + hit.height
          ) {
            moveIds.add(candidate.id);
          }
        }
      }

      const origPositions: Array<{ id: string; x: number; y: number; x2: number; y2: number }> = [];
      for (const id of moveIds) {
        const it = spatialRef.current.getById(id);
        if (it) {
          origPositions.push({ id: it.id, x: it.x, y: it.y, x2: it.x2, y2: it.y2 });
        }
      }

      store.stopUndoCapturing();
      dragModeRef.current = {
        kind: 'move',
        startWorldX: world.x,
        startWorldY: world.y,
        origPositions,
      };
    } else {
      if (!e.shiftKey) {
        onSelectedIdsChange([]);
      }
      dragModeRef.current = {
        kind: 'marquee',
        startWorldX: world.x,
        startWorldY: world.y,
        curWorldX: world.x,
        curWorldY: world.y,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy);

    // Throttle awareness cursor broadcast (~30Hz)
    const now = performance.now();
    if (now - lastCursorSentRef.current > 32) {
      lastCursorSentRef.current = now;
      store.setCursor({ x: Math.round(world.x), y: Math.round(world.y) });
    }

    if (activeTool === 'connector') {
      const snap = spatialRef.current.findSnapAnchor(world.x, world.y, 26 / viewportRef.current.zoom);
      hoveredAnchorRef.current = snap ? { x: snap.x, y: snap.y } : null;
    } else {
      hoveredAnchorRef.current = null;
    }

    const drag = dragModeRef.current;
    if (drag.kind === 'none') return;

    if (drag.kind === 'pan') {
      viewportRef.current = {
        ...viewportRef.current,
        x: drag.origPanX + (sx - drag.startScreenX),
        y: drag.origPanY + (sy - drag.startScreenY),
      };
      if (viewportRefOut) viewportRefOut.current = viewportRef.current;
      if (editingIdRef.current) setOverlayTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'move') {
      const dx = world.x - drag.startWorldX;
      const dy = world.y - drag.startWorldY;
      if (Math.hypot(dx, dy) < 1) return;

      store.batchMoveItems(
        drag.origPositions.map((p) => ({
          id: p.id,
          x: Math.round(p.x + dx),
          y: Math.round(p.y + dy),
          x2: Math.round(p.x2 + dx),
          y2: Math.round(p.y2 + dy),
        }))
      );

      if (autoCombineRef.current && drag.origPositions.length === 1) {
        const moved = spatialRef.current.getById(drag.origPositions[0].id);
        if (moved && moved.text.trim().length > 0) {
          const hits = spatialRef.current.findOverlappingShapes(moved);
          overlapTargetIdsRef.current = new Set(hits.map((h) => h.id));
        } else {
          overlapTargetIdsRef.current = new Set();
        }
      } else {
        overlapTargetIdsRef.current = new Set();
      }
      return;
    }

    if (drag.kind === 'resize') {
      const dx = world.x - drag.startWorldX;
      const dy = world.y - drag.startWorldY;
      let nextX = drag.origX;
      let nextY = drag.origY;
      let nextW = drag.origW;
      let nextH = drag.origH;

      if (drag.handle.includes('e')) nextW = Math.max(60, drag.origW + dx);
      if (drag.handle.includes('s')) nextH = Math.max(44, drag.origH + dy);
      if (drag.handle.includes('w')) {
        const candidateW = Math.max(60, drag.origW - dx);
        nextX = drag.origX + (drag.origW - candidateW);
        nextW = candidateW;
      }
      if (drag.handle.includes('n')) {
        const candidateH = Math.max(44, drag.origH - dy);
        nextY = drag.origY + (drag.origH - candidateH);
        nextH = candidateH;
      }

      store.updateItemProps(drag.id, {
        x: Math.round(nextX),
        y: Math.round(nextY),
        width: Math.round(nextW),
        height: Math.round(nextH),
      });
      return;
    }

    if (drag.kind === 'marquee') {
      drag.curWorldX = world.x;
      drag.curWorldY = world.y;
      return;
    }

    if (drag.kind === 'connector') {
      const snap = spatialRef.current.findSnapAnchor(
        world.x,
        world.y,
        26 / viewportRef.current.zoom,
        drag.draft.fromId ?? undefined
      );
      drag.draft.endX = snap ? snap.x : world.x;
      drag.draft.endY = snap ? snap.y : world.y;
      drag.draft.toId = snap ? snap.item.id : null;
      drag.draft.toAnchor = snap ? (snap.side as AnchorSide) : 'left';
      hoveredAnchorRef.current = snap ? { x: snap.x, y: snap.y } : null;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    const drag = dragModeRef.current;
    dragModeRef.current = { kind: 'none' };
    overlapTargetIdsRef.current = new Set();

    if (drag.kind === 'move' || drag.kind === 'resize') {
      store.stopUndoCapturing();
      if (drag.kind === 'move' && autoCombineRef.current && drag.origPositions.length === 1) {
        const orig = drag.origPositions[0];
        const movedItem = spatialRef.current.getById(orig.id);
        if (
          movedItem &&
          movedItem.type !== 'frame' &&
          movedItem.type !== 'connector' &&
          movedItem.text.trim().length > 0 &&
          Math.hypot(movedItem.x - orig.x, movedItem.y - orig.y) > 4
        ) {
          const overlapped = spatialRef.current.findOverlappingShapes(movedItem);
          if (overlapped.length > 0) {
            const updated = store.combineOverlappedContent(
              movedItem.id,
              overlapped.map((o) => o.id)
            );
            store.stopUndoCapturing();
            if (updated.length > 0) {
              setMergeNotice(
                `Added content onto ${updated.length} overlapped shape${updated.length > 1 ? 's' : ''}`
              );
              if (mergeTimerRef.current !== null) {
                window.clearTimeout(mergeTimerRef.current);
              }
              mergeTimerRef.current = window.setTimeout(() => {
                setMergeNotice(null);
              }, 3600);
            }
          }
        }
      }
    } else if (drag.kind === 'marquee') {
      const minX = Math.min(drag.startWorldX, drag.curWorldX);
      const maxX = Math.max(drag.startWorldX, drag.curWorldX);
      const minY = Math.min(drag.startWorldY, drag.curWorldY);
      const maxY = Math.max(drag.startWorldY, drag.curWorldY);
      if (maxX - minX > 6 || maxY - minY > 6) {
        const found = spatialRef.current
          .queryRect({ minX, minY, maxX, maxY })
          .filter((it) => it.type !== 'frame')
          .map((it) => it.id);
        onSelectedIdsChange(found);
      }
    } else if (drag.kind === 'connector') {
      const { draft } = drag;
      const dist = Math.hypot(draft.endX - draft.startX, draft.endY - draft.startY);
      if (dist > 14 || (draft.fromId && draft.toId && draft.fromId !== draft.toId)) {
        const id = store.createItem({
          type: 'connector',
          x: Math.round(draft.startX),
          y: Math.round(draft.startY),
          x2: Math.round(draft.endX),
          y2: Math.round(draft.endY),
          fromId: draft.fromId,
          fromAnchor: draft.fromAnchor,
          toId: draft.toId,
          toAnchor: draft.toAnchor,
          stroke: '#38BDF8',
        });
        store.stopUndoCapturing();
        onSelectedIdsChange([id]);
      }
      onSelectTool('select');
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    const hit = spatialRef.current.hitTestPoint(world.x, world.y, 12 / viewportRef.current.zoom);
    if (hit && hit.type !== 'connector') {
      onSelectedIdsChange([hit.id]);
      setEditingId(hit.id);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const vp = viewportRef.current;

    if (e.ctrlKey || e.metaKey) {
      // Pinch / Ctrl+Wheel zoom toward cursor
      const factor = Math.exp(-e.deltaY * 0.004);
      const nextZoom = Math.min(3.0, Math.max(0.15, vp.zoom * factor));
      const worldX = (sx - vp.x) / vp.zoom;
      const worldY = (sy - vp.y) / vp.zoom;
      viewportRef.current = {
        x: sx - worldX * nextZoom,
        y: sy - worldY * nextZoom,
        zoom: nextZoom,
      };
      zoomDisplayCallback?.(nextZoom);
    } else {
      // Trackpad two-finger pan
      viewportRef.current = {
        ...vp,
        x: vp.x - e.deltaX,
        y: vp.y - e.deltaY,
      };
    }

    if (viewportRefOut) viewportRefOut.current = viewportRef.current;
    if (editingIdRef.current) setOverlayTick((t) => t + 1);
  };

  const cursorClass =
    activeTool === 'pan' || spaceDownRef.current
      ? 'cursor-grab'
      : activeTool === 'select'
        ? 'cursor-default'
        : 'cursor-crosshair';

  return (
    <div ref={containerRef} className="canvas-container">
      <canvas
        ref={canvasRef}
        className={`canvas-element ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => store.setCursor(null)}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      />
      {editingItem && (
        <TextEditorOverlay
          item={editingItem}
          viewport={viewportRef.current}
          onChange={(field, val) => store.updateItemText(editingItem.id, field, val)}
          onClose={() => {
            store.stopUndoCapturing();
            setEditingId(null);
          }}
        />
      )}

      <div className="overlap-hud">
        {mergeNotice && (
          <div className="overlap-toast">
            <span>{mergeNotice}</span>
            <button
              type="button"
              className="overlap-toast-undo"
              onClick={() => {
                store.undo();
                setMergeNotice(null);
              }}
            >
              Undo
            </button>
          </div>
        )}
        <button
          type="button"
          className={`overlap-toggle-btn ${autoCombineOverlap ? 'overlap-toggle-on' : ''}`}
          onClick={() => setAutoCombineOverlap((v) => !v)}
          title="When ON, overlaying a sticky note or shape onto other shapes adds its content onto them"
        >
          <Layers size={14} />
          <span>Overlap Combine: {autoCombineOverlap ? 'ON' : 'OFF'}</span>
        </button>
      </div>
    </div>
  );
};
