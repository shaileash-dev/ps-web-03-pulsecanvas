import { AnchorSide, CanvasItemSnapshot } from '../crdt/docSchema';

export type WorkspaceMode = 'canvas' | 'kanban' | 'table' | 'mindmap';

export type ToolType =
  | 'select'
  | 'pan'
  | 'sticky'
  | 'rect'
  | 'circle'
  | 'frame'
  | 'connector'
  | 'text'
  | 'pen'
  | 'eraser';

export interface Viewport {
  x: number; // world X at top-left of screen (or pan offset: screenX = worldX * zoom + panX)
  y: number;
  zoom: number;
}

export interface WorldRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type ResizeHandle = 'nw' | 'ne' | 'se' | 'sw';

export interface HitResult {
  item: CanvasItemSnapshot;
  handle: ResizeHandle | null;
  anchor: AnchorSide | null;
}

export interface ConnectorDraft {
  fromId: string | null;
  fromAnchor: AnchorSide;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  toId: string | null;
  toAnchor: AnchorSide;
}

export interface RenderStats {
  fps: number;
  frameTimeMs: number;
  totalItems: number;
  visibleItems: number;
}
