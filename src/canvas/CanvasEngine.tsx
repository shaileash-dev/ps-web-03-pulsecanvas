import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Layers } from 'lucide-react';
import {
  clusterPenStrokes,
  computeLegibleTextPlacement,
  recognizePenClusters,
  warmupPenOcr,
} from '../ai/handwriting';
import { clashAudio } from '../audio/clashAudio';
import { AnchorSide, CanvasItemSnapshot } from '../crdt/docSchema';
import { PeerAwarenessState, StudioStore } from '../crdt/studioStore';
import { renderCanvas } from './renderer';
import { SpatialGrid, getItemBounds } from './spatialIndex';
import { ConnectorDraft, RenderStats, ResizeHandle, ToolType, Viewport } from './types';
import { TextEditorOverlay } from '../components/TextEditorOverlay';

const PEN_COLORS = ['#38BDF8', '#34D399', '#FACC15', '#FB7185', '#A78BFA', '#F8FAFC'];
const PEN_WIDTHS = [2, 4, 7];

type CreatableToolType = 'sticky' | 'rect' | 'circle' | 'frame' | 'text';

const TOOL_ITEM_DEFAULTS: Record<
  CreatableToolType,
  { w: number; h: number; fill?: string; stroke?: string; text?: string; title?: string }
> = {
  sticky: { w: 210, h: 180, fill: '#FEF08A', stroke: '#EAB308', text: 'New Idea' },
  rect: { w: 190, h: 120, fill: '#1E293B', stroke: '#818CF8', text: 'Component' },
  circle: { w: 140, h: 140, fill: '#0F766E', stroke: '#2DD4BF', text: 'Node' },
  frame: { w: 440, h: 320, fill: 'rgba(30, 41, 59, 0.45)', stroke: '#64748B', title: 'Layout Box' },
  text: { w: 220, h: 48, fill: 'transparent', stroke: '#F8FAFC', text: 'Heading' },
};

function isCreatableTool(tool: ToolType): tool is CreatableToolType {
  return (
    tool === 'sticky' || tool === 'rect' || tool === 'circle' || tool === 'frame' || tool === 'text'
  );
}

export interface CanvasControls {
  zoomBy: (factor: number) => void;
  resetZoom: () => void;
  fitBoard: () => void;
  focusPoint: (wx: number, wy: number) => void;
}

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
  controlsRefOut?: React.MutableRefObject<CanvasControls | null>;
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
    }
  | {
      kind: 'pen';
      points: Array<[number, number]>;
    }
  | {
      kind: 'eraser';
      lastWorldX: number;
      lastWorldY: number;
      erasedIds: Set<string>;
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
  controlsRefOut,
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
  const eraserCursorRef = useRef<{ x: number; y: number; radius: number } | null>(null);
  const lastCursorSentRef = useRef<number>(0);
  const preferredLangRef = useRef<string>(preferredLang);
  const allowTranslateNetworkRef = useRef<boolean>(allowTranslateNetwork);
  const [autoCombineOverlap, setAutoCombineOverlap] = useState<boolean>(true);
  const autoCombineRef = useRef<boolean>(true);
  const overlapTargetIdsRef = useRef<Set<string>>(new Set());
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const mergeTimerRef = useRef<number | null>(null);
  const [penColor, setPenColor] = useState<string>('#38BDF8');
  const [penWidth, setPenWidth] = useState<number>(4);
  const penColorRef = useRef<string>('#38BDF8');
  const penWidthRef = useRef<number>(4);
  const [autoInkToText, setAutoInkToText] = useState<boolean>(true);
  const autoInkToTextRef = useRef<boolean>(true);
  const pendingInkIdsRef = useRef<Set<string>>(new Set());
  const autoInkTimerRef = useRef<number | null>(null);
  const [showShortcuts, setShowShortcuts] = useState<boolean>(false);
  const activeToolRef = useRef<ToolType>(activeTool);

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    autoInkToTextRef.current = autoInkToText;
    if (!autoInkToText && autoInkTimerRef.current !== null) {
      window.clearTimeout(autoInkTimerRef.current);
      autoInkTimerRef.current = null;
      pendingInkIdsRef.current.clear();
    }
  }, [autoInkToText]);

  useEffect(() => {
    const pendingInkIds = pendingInkIdsRef.current;
    return () => {
      if (autoInkTimerRef.current !== null) {
        window.clearTimeout(autoInkTimerRef.current);
      }
      pendingInkIds.clear();
    };
  }, [store]);

  useEffect(() => {
    penColorRef.current = penColor;
  }, [penColor]);

  useEffect(() => {
    penWidthRef.current = penWidth;
  }, [penWidth]);

  useEffect(() => {
    autoCombineRef.current = autoCombineOverlap;
  }, [autoCombineOverlap]);

  useEffect(() => {
    preferredLangRef.current = preferredLang;
  }, [preferredLang]);

  useEffect(() => {
    allowTranslateNetworkRef.current = allowTranslateNetwork;
  }, [allowTranslateNetwork]);

  useEffect(() => {
    if (activeTool === 'pen' && autoInkToText && allowTranslateNetwork) {
      warmupPenOcr();
    }
    if (activeTool !== 'eraser') {
      eraserCursorRef.current = null;
    }
  }, [activeTool, autoInkToText, allowTranslateNetwork]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [, setOverlayTick] = useState(0);

  const editingItem = editingId ? (itemsRef.current.find((i) => i.id === editingId) ?? null) : null;

  useEffect(() => {
    editingIdRef.current = editingId;
    store.setEditingId(editingId);
  }, [editingId, store]);

  const createToolItemAt = useCallback(
    (tool: CreatableToolType, worldX: number, worldY: number) => {
      const cfg = TOOL_ITEM_DEFAULTS[tool];
      const newId = store.createItem({
        type: tool,
        x: Math.round(worldX - cfg.w / 2),
        y: Math.round(worldY - cfg.h / 2),
        width: cfg.w,
        height: cfg.h,
        fill: cfg.fill,
        stroke: cfg.stroke,
        text: cfg.text,
        title: cfg.title,
      });
      store.stopUndoCapturing();
      clashAudio.playPlace();
      onSelectedIdsChange([newId]);
      onSelectTool('select');
      setEditingId(newId);
    },
    [store, onSelectedIdsChange, onSelectTool]
  );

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

  useEffect(() => {
    if (!controlsRefOut) return;
    controlsRefOut.current = {
      zoomBy: (factor: number) => {
        const container = containerRef.current;
        const cx = container ? container.clientWidth / 2 : 480;
        const cy = container ? container.clientHeight / 2 : 320;
        const vp = viewportRef.current;
        const nextZoom = Math.min(3.0, Math.max(0.15, vp.zoom * factor));
        const worldX = (cx - vp.x) / vp.zoom;
        const worldY = (cy - vp.y) / vp.zoom;
        viewportRef.current = {
          x: cx - worldX * nextZoom,
          y: cy - worldY * nextZoom,
          zoom: nextZoom,
        };
        if (viewportRefOut) viewportRefOut.current = viewportRef.current;
        zoomDisplayCallback?.(nextZoom);
        setOverlayTick((t) => t + 1);
      },
      resetZoom: () => {
        viewportRef.current = { x: 120, y: 80, zoom: 1 };
        if (viewportRefOut) viewportRefOut.current = viewportRef.current;
        zoomDisplayCallback?.(1);
        setOverlayTick((t) => t + 1);
      },
      fitBoard: () => {
        const container = containerRef.current;
        const items = itemsRef.current;
        if (!container || items.length === 0) return;
        const byId = spatialRef.current.getByIdMap();
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        for (const it of items) {
          const b = getItemBounds(it, byId);
          minX = Math.min(minX, b.minX);
          minY = Math.min(minY, b.minY);
          maxX = Math.max(maxX, b.maxX);
          maxY = Math.max(maxY, b.maxY);
        }
        if (!Number.isFinite(minX)) return;
        const pad = 70;
        const bw = Math.max(100, maxX - minX);
        const bh = Math.max(100, maxY - minY);
        const w = container.clientWidth;
        const h = container.clientHeight;
        const nextZoom = Math.min(
          1.5,
          Math.max(0.15, Math.min((w - pad * 2) / bw, (h - pad * 2) / bh))
        );
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        viewportRef.current = {
          x: w / 2 - centerX * nextZoom,
          y: h / 2 - centerY * nextZoom,
          zoom: nextZoom,
        };
        if (viewportRefOut) viewportRefOut.current = viewportRef.current;
        zoomDisplayCallback?.(nextZoom);
        setOverlayTick((t) => t + 1);
      },
      focusPoint: (wx: number, wy: number) => {
        const container = containerRef.current;
        if (!container) return;
        const zoom = Math.max(0.75, viewportRef.current.zoom);
        viewportRef.current = {
          x: container.clientWidth / 2 - wx * zoom,
          y: container.clientHeight / 2 - wy * zoom,
          zoom,
        };
        if (viewportRefOut) viewportRefOut.current = viewportRef.current;
        zoomDisplayCallback?.(zoom);
        setOverlayTick((t) => t + 1);
      },
    };
    return () => {
      controlsRefOut.current = null;
    };
  }, [controlsRefOut, viewportRefOut, zoomDisplayCallback]);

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
      if (
        target &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Space') {
        spaceDownRef.current = true;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (store.undo()) clashAudio.playUndo();
        return;
      }
      if (
        (mod && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (mod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        if (store.redo()) clashAudio.playUndo();
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedSetRef.current.size > 0) {
          e.preventDefault();
          store.deleteItems(Array.from(selectedSetRef.current));
          clashAudio.playErase();
          onSelectedIdsChange([]);
        }
        return;
      }

      if (e.key === 'Escape') {
        onSelectedIdsChange([]);
        onSelectTool('select');
        return;
      }

      if (e.key === 'Enter' && !mod && !e.altKey) {
        if (editingIdRef.current) return;
        const tool = activeToolRef.current;
        if (isCreatableTool(tool)) {
          e.preventDefault();
          const container = containerRef.current;
          const cw = container ? container.clientWidth : 960;
          const ch = container ? container.clientHeight : 640;
          const vp = viewportRef.current;
          const worldX = (cw / 2 - vp.x) / vp.zoom;
          const worldY = (ch / 2 - vp.y) / vp.zoom;
          createToolItemAt(tool, worldX, worldY);
          return;
        }
        if (tool === 'select' && selectedSetRef.current.size === 1) {
          const [selectedId] = Array.from(selectedSetRef.current);
          const item = itemsRef.current.find((i) => i.id === selectedId);
          if (item && item.type !== 'connector' && item.type !== 'pen') {
            e.preventDefault();
            setEditingId(selectedId);
            return;
          }
        }
      }

      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        if (target && target !== document.body && target !== canvasRef.current) {
          return;
        }
        e.preventDefault();
        const step = e.shiftKey ? 48 : 16;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (selectedSetRef.current.size > 0) {
          const moves: Array<{ id: string; x: number; y: number; x2?: number; y2?: number }> = [];
          for (const id of selectedSetRef.current) {
            const it = itemsRef.current.find((item) => item.id === id);
            if (it) {
              moves.push({
                id,
                x: it.x + dx,
                y: it.y + dy,
                ...(it.type === 'connector' ? { x2: it.x2 + dx, y2: it.y2 + dy } : {}),
              });
            }
          }
          if (moves.length > 0) {
            store.batchMoveItems(moves);
            store.stopUndoCapturing();
          }
        } else {
          const panStep = e.shiftKey ? 120 : 48;
          const pdx = e.key === 'ArrowLeft' ? panStep : e.key === 'ArrowRight' ? -panStep : 0;
          const pdy = e.key === 'ArrowUp' ? panStep : e.key === 'ArrowDown' ? -panStep : 0;
          viewportRef.current = {
            ...viewportRef.current,
            x: viewportRef.current.x + pdx,
            y: viewportRef.current.y + pdy,
          };
          if (viewportRefOut) viewportRefOut.current = viewportRef.current;
          setOverlayTick((n) => n + 1);
        }
        return;
      }

      if (!mod && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case '=':
          case '+':
            e.preventDefault();
            controlsRefOut?.current?.zoomBy(1.15);
            break;
          case '-':
            e.preventDefault();
            controlsRefOut?.current?.zoomBy(1 / 1.15);
            break;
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
          case 'p':
            onSelectTool('pen');
            break;
          case 'e':
            onSelectTool('eraser');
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
  }, [
    store,
    onSelectedIdsChange,
    onSelectTool,
    zoomDisplayCallback,
    createToolItemAt,
    controlsRefOut,
    viewportRefOut,
  ]);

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
        penDraft: drag.kind === 'pen' ? drag.points : null,
        penColor: penColorRef.current,
        penWidth: penWidthRef.current,
        eraserCursor: eraserCursorRef.current,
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

  const eraseAlongSegment = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    erasedIds: Set<string>
  ) => {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const stepSize = Math.max(4, radius * 0.5);
    const steps = Math.max(1, Math.ceil(dist / stepSize));
    const batch: string[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = dist === 0 ? 0 : i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const hit = spatialRef.current.hitTestPoint(px, py, radius, true);
      if (hit && !erasedIds.has(hit.id)) {
        erasedIds.add(hit.id);
        batch.push(hit.id);
      }
    }

    if (batch.length > 0) {
      store.deleteItems(batch);
      clashAudio.playErase();
      const nextSelected = Array.from(selectedSetRef.current).filter((id) => !erasedIds.has(id));
      if (nextSelected.length !== selectedSetRef.current.size) {
        onSelectedIdsChange(nextSelected);
      }
    }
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
    if (isCreatableTool(activeTool)) {
      createToolItemAt(activeTool, world.x, world.y);
      return;
    }

    if (activeTool === 'pen') {
      if (autoInkTimerRef.current !== null) {
        window.clearTimeout(autoInkTimerRef.current);
        autoInkTimerRef.current = null;
      }
      dragModeRef.current = {
        kind: 'pen',
        points: [[world.x, world.y]],
      };
      return;
    }

    if (activeTool === 'eraser') {
      const radius = 14 / viewportRef.current.zoom;
      eraserCursorRef.current = { x: world.x, y: world.y, radius };
      const erasedIds = new Set<string>();
      store.stopUndoCapturing();
      eraseAlongSegment(world.x, world.y, world.x, world.y, radius, erasedIds);
      dragModeRef.current = {
        kind: 'eraser',
        lastWorldX: world.x,
        lastWorldY: world.y,
        erasedIds,
      };
      return;
    }

    if (activeTool === 'connector') {
      const snap = spatialRef.current.findSnapAnchor(
        world.x,
        world.y,
        26 / viewportRef.current.zoom
      );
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
      const snap = spatialRef.current.findSnapAnchor(
        world.x,
        world.y,
        26 / viewportRef.current.zoom
      );
      hoveredAnchorRef.current = snap ? { x: snap.x, y: snap.y } : null;
    } else {
      hoveredAnchorRef.current = null;
    }

    if (activeTool === 'eraser') {
      eraserCursorRef.current = {
        x: world.x,
        y: world.y,
        radius: 14 / viewportRef.current.zoom,
      };
    } else {
      eraserCursorRef.current = null;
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
      return;
    }

    if (drag.kind === 'pen') {
      const last = drag.points[drag.points.length - 1];
      if (
        !last ||
        Math.hypot(world.x - last[0], world.y - last[1]) >= 3 / viewportRef.current.zoom
      ) {
        drag.points.push([world.x, world.y]);
      }
      return;
    }

    if (drag.kind === 'eraser') {
      const radius = 14 / viewportRef.current.zoom;
      eraseAlongSegment(drag.lastWorldX, drag.lastWorldY, world.x, world.y, radius, drag.erasedIds);
      drag.lastWorldX = world.x;
      drag.lastWorldY = world.y;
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
              clashAudio.playElixirMagic();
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
        clashAudio.playPlace();
        onSelectedIdsChange([id]);
      }
      onSelectTool('select');
    } else if (drag.kind === 'pen') {
      const pts = drag.points;
      if (pts.length >= 2) {
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        for (const [px, py] of pts) {
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
        const w = Math.max(12, maxX - minX);
        const h = Math.max(12, maxY - minY);
        const normalized: Array<[number, number]> = pts.map(([px, py]) => [
          Number(((px - minX) / w).toFixed(4)),
          Number(((py - minY) / h).toFixed(4)),
        ]);
        const newPenId = store.createItem({
          type: 'pen',
          x: Math.round(minX),
          y: Math.round(minY),
          width: Math.round(w),
          height: Math.round(h),
          points: normalized,
          stroke: penColorRef.current,
          strokeWidth: penWidthRef.current,
        });
        store.stopUndoCapturing();
        clashAudio.playInkFinish();

        if (autoInkToTextRef.current) {
          pendingInkIdsRef.current.add(newPenId);
          if (autoInkTimerRef.current !== null) {
            window.clearTimeout(autoInkTimerRef.current);
          }
          autoInkTimerRef.current = window.setTimeout(() => {
            autoInkTimerRef.current = null;
            void (async () => {
              const batchIds = new Set(pendingInkIdsRef.current);
              pendingInkIdsRef.current.clear();
              if (batchIds.size === 0 || !autoInkToTextRef.current) return;

              const currentItems = itemsRef.current;
              const matchedClusters = clusterPenStrokes(currentItems).filter((cl) =>
                cl.strokeIds.some((sid) => batchIds.has(sid))
              );
              if (matchedClusters.length === 0) return;

              const targetStrokes = matchedClusters.flatMap((cl) => cl.strokes);
              setMergeNotice('Reading handwriting...');
              const recognized = await recognizePenClusters(
                targetStrokes,
                allowTranslateNetworkRef.current
              );
              // Abort cleanly if user kept drawing before OCR returned
              if (dragModeRef.current.kind === 'pen' || pendingInkIdsRef.current.size > 0) {
                setMergeNotice(null);
                for (const id of batchIds) pendingInkIdsRef.current.add(id);
                return;
              }

              const legible = recognized.filter(
                (n) => n.source !== 'shape-fallback' && n.text.trim().length > 0
              );
              if (legible.length === 0) {
                setMergeNotice(null);
                return;
              }

              const currentIds = new Set(itemsRef.current.map((it) => it.id));
              const labels: string[] = [];
              store.stopUndoCapturing();
              for (const note of legible) {
                if (!note.strokeIds.every((id) => currentIds.has(id))) continue;
                const cluster = matchedClusters.find((c) => c.id === note.clusterId);
                if (!cluster) continue;
                const placement = computeLegibleTextPlacement(
                  note,
                  cluster.strokes,
                  penColorRef.current
                );
                store.createItem({
                  type: 'text',
                  x: placement.x,
                  y: placement.y,
                  width: placement.width,
                  height: placement.height,
                  fontSize: placement.fontSize,
                  fill: 'transparent',
                  stroke: placement.stroke,
                  text: note.text,
                });
                store.deleteItems(note.strokeIds);
                labels.push(note.text);
              }
              store.stopUndoCapturing();

              if (labels.length > 0) {
                clashAudio.playElixirMagic();
                setMergeNotice(`Ink → "${labels.join(', ')}"`);
                if (mergeTimerRef.current !== null) {
                  window.clearTimeout(mergeTimerRef.current);
                }
                mergeTimerRef.current = window.setTimeout(() => {
                  setMergeNotice(null);
                }, 3800);
              }
            })();
          }, 1800);
        }
      }
    } else if (drag.kind === 'eraser') {
      if (drag.erasedIds.size > 0) {
        store.stopUndoCapturing();
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    const hit = spatialRef.current.hitTestPoint(world.x, world.y, 12 / viewportRef.current.zoom);
    if (hit && hit.type !== 'connector' && hit.type !== 'pen') {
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
        tabIndex={0}
        role="application"
        aria-label="Interactive collaborative whiteboard canvas. Select a tool and press Enter to place an item at the center, use Arrow keys to move selected items or pan, and press Plus or Minus to zoom."
        className={`canvas-element ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          store.setCursor(null);
          eraserCursorRef.current = null;
        }}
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

      {activeTool === 'pen' && (
        <div className="pen-palette" aria-label="Pen ink color and stroke width">
          <div className="pen-palette-colors">
            {PEN_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`pen-swatch ${penColor === c ? 'pen-swatch-active' : ''}`}
                style={{ backgroundColor: c }}
                onClick={() => setPenColor(c)}
                title={`Ink ${c}`}
                aria-label={`Select ink color ${c}`}
                aria-pressed={penColor === c}
              />
            ))}
          </div>
          <div className="pen-palette-divider" />
          <div className="pen-palette-widths">
            {PEN_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                className={`pen-width-btn ${penWidth === w ? 'pen-width-active' : ''}`}
                onClick={() => setPenWidth(w)}
                title={`${w}px stroke`}
                aria-label={`${w}px stroke width`}
                aria-pressed={penWidth === w}
              >
                <span
                  className="pen-width-dot"
                  style={{ width: w + 3, height: w + 3, backgroundColor: penColor }}
                />
              </button>
            ))}
          </div>
          <div className="pen-palette-divider" />
          <button
            type="button"
            className={`pen-auto-btn ${autoInkToText ? 'pen-auto-active' : ''}`}
            onClick={() => {
              clashAudio.playClick();
              setAutoInkToText((v) => !v);
            }}
            title={
              autoInkToText
                ? 'Auto Ink → Letters: ON (converts handwriting to typed text 1s after writing)'
                : 'Auto Ink → Letters: OFF (keep raw freehand sketches)'
            }
            aria-pressed={autoInkToText}
          >
            Aa
          </button>
        </div>
      )}

      <div className="overlap-hud">
        {mergeNotice && (
          <div className="overlap-toast" role="status" aria-live="polite">
            <span>{mergeNotice}</span>
            {!mergeNotice.endsWith('...') && (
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
            )}
          </div>
        )}
        {showShortcuts && (
          <div className="shortcuts-popover" role="region" aria-label="Keyboard shortcuts">
            <div className="shortcuts-title">Quick Shortcuts</div>
            <div className="shortcuts-grid">
              <span>
                <kbd>V</kbd> Select
              </span>
              <span>
                <kbd>H</kbd> Pan
              </span>
              <span>
                <kbd>S</kbd> Sticky
              </span>
              <span>
                <kbd>R</kbd> Card
              </span>
              <span>
                <kbd>O</kbd> Circle
              </span>
              <span>
                <kbd>F</kbd> Frame
              </span>
              <span>
                <kbd>C</kbd> Arrow
              </span>
              <span>
                <kbd>P</kbd> Pen
              </span>
              <span>
                <kbd>E</kbd> Eraser
              </span>
              <span>
                <kbd>T</kbd> Text
              </span>
              <span>
                <kbd>Enter</kbd> Create / Edit
              </span>
              <span>
                <kbd>Arrows</kbd> Move / Pan
              </span>
              <span>
                <kbd>Space</kbd> Hold Pan
              </span>
              <span>
                <kbd>0</kbd> Reset 100%
              </span>
            </div>
          </div>
        )}
        <div className="overlap-hud-row">
          <button
            type="button"
            className={`overlap-toggle-btn ${autoCombineOverlap ? 'overlap-toggle-on' : ''}`}
            onClick={() => setAutoCombineOverlap((v) => !v)}
            aria-pressed={autoCombineOverlap}
            title="When ON, overlaying a sticky note or shape onto other shapes adds its content onto them"
          >
            <Layers size={14} />
            <span>Overlap Combine: {autoCombineOverlap ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            className={`overlap-toggle-btn shortcuts-btn ${showShortcuts ? 'overlap-toggle-on' : ''}`}
            onClick={() => setShowShortcuts((v) => !v)}
            aria-expanded={showShortcuts}
            title="View keyboard shortcuts"
          >
            <HelpCircle size={14} />
            <span>Shortcuts</span>
          </button>
        </div>
      </div>
    </div>
  );
};
