import { AnchorSide, CanvasItemSnapshot } from '../crdt/docSchema';
import { WorldRect } from './types';

const CELL_SIZE = 512;

export function getAnchorPoint(
  item: CanvasItemSnapshot,
  side: AnchorSide
): { x: number; y: number } {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  switch (side) {
    case 'top':
      return { x: cx, y: item.y };
    case 'right':
      return { x: item.x + item.width, y: cy };
    case 'bottom':
      return { x: cx, y: item.y + item.height };
    case 'left':
      return { x: item.x, y: cy };
    case 'center':
    default:
      return { x: cx, y: cy };
  }
}

export function resolveConnectorEndpoints(
  item: CanvasItemSnapshot,
  byId: Map<string, CanvasItemSnapshot>
): { x1: number; y1: number; x2: number; y2: number } {
  let x1 = item.x;
  let y1 = item.y;
  let x2 = item.x2;
  let y2 = item.y2;

  if (item.fromId) {
    const src = byId.get(item.fromId);
    if (src) {
      const pt = getAnchorPoint(src, item.fromAnchor);
      x1 = pt.x;
      y1 = pt.y;
    }
  }
  if (item.toId) {
    const dst = byId.get(item.toId);
    if (dst) {
      const pt = getAnchorPoint(dst, item.toAnchor);
      x2 = pt.x;
      y2 = pt.y;
    }
  }
  return { x1, y1, x2, y2 };
}

export function getItemBounds(
  item: CanvasItemSnapshot,
  byId: Map<string, CanvasItemSnapshot>
): WorldRect {
  if (item.type === 'connector') {
    const { x1, y1, x2, y2 } = resolveConnectorEndpoints(item, byId);
    const pad = 16;
    return {
      minX: Math.min(x1, x2) - pad,
      minY: Math.min(y1, y2) - pad,
      maxX: Math.max(x1, x2) + pad,
      maxY: Math.max(y1, y2) + pad,
    };
  }
  return {
    minX: item.x,
    minY: item.y,
    maxX: item.x + item.width,
    maxY: item.y + item.height,
  };
}

export function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export class SpatialGrid {
  private cells = new Map<string, CanvasItemSnapshot[]>();
  private byId = new Map<string, CanvasItemSnapshot>();
  private orderedItems: CanvasItemSnapshot[] = [];

  rebuild(items: CanvasItemSnapshot[]): void {
    this.cells.clear();
    this.byId.clear();
    this.orderedItems = items;

    for (const item of items) {
      this.byId.set(item.id, item);
    }

    for (const item of items) {
      const bounds = getItemBounds(item, this.byId);
      const cMinX = Math.floor(bounds.minX / CELL_SIZE);
      const cMaxX = Math.floor(bounds.maxX / CELL_SIZE);
      const cMinY = Math.floor(bounds.minY / CELL_SIZE);
      const cMaxY = Math.floor(bounds.maxY / CELL_SIZE);

      // Guard against huge connectors spanning too many cells
      const spanX = cMaxX - cMinX + 1;
      const spanY = cMaxY - cMinY + 1;
      if (spanX * spanY > 256) {
        const key = 'global';
        let list = this.cells.get(key);
        if (!list) {
          list = [];
          this.cells.set(key, list);
        }
        list.push(item);
        continue;
      }

      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cy = cMinY; cy <= cMaxY; cy++) {
          const key = `${cx},${cy}`;
          let list = this.cells.get(key);
          if (!list) {
            list = [];
            this.cells.set(key, list);
          }
          list.push(item);
        }
      }
    }
  }

  getById(id: string): CanvasItemSnapshot | undefined {
    return this.byId.get(id);
  }

  getByIdMap(): Map<string, CanvasItemSnapshot> {
    return this.byId;
  }

  queryRect(rect: WorldRect): CanvasItemSnapshot[] {
    const cMinX = Math.floor(rect.minX / CELL_SIZE);
    const cMaxX = Math.floor(rect.maxX / CELL_SIZE);
    const cMinY = Math.floor(rect.minY / CELL_SIZE);
    const cMaxY = Math.floor(rect.maxY / CELL_SIZE);

    if ((cMaxX - cMinX + 1) * (cMaxY - cMinY + 1) > 400) {
      // Very zoomed out: direct linear cull is faster than hashing hundreds of cells
      return this.orderedItems.filter((item) => {
        const b = getItemBounds(item, this.byId);
        return !(
          b.maxX < rect.minX ||
          b.minX > rect.maxX ||
          b.maxY < rect.minY ||
          b.minY > rect.maxY
        );
      });
    }

    const seen = new Set<string>();
    const results: CanvasItemSnapshot[] = [];

    const addFromBucket = (bucket: CanvasItemSnapshot[] | undefined) => {
      if (!bucket) return;
      for (const item of bucket) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const b = getItemBounds(item, this.byId);
        if (!(
          b.maxX < rect.minX ||
          b.minX > rect.maxX ||
          b.maxY < rect.minY ||
          b.minY > rect.maxY
        )) {
          results.push(item);
        }
      }
    };

    addFromBucket(this.cells.get('global'));
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cy = cMinY; cy <= cMaxY; cy++) {
        addFromBucket(this.cells.get(`${cx},${cy}`));
      }
    }

    results.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));
    return results;
  }

  hitTestPoint(
    wx: number,
    wy: number,
    tolerance = 10,
    skipFrames = false
  ): CanvasItemSnapshot | null {
    const cx = Math.floor(wx / CELL_SIZE);
    const cy = Math.floor(wy / CELL_SIZE);
    const candidates: CanvasItemSnapshot[] = [];
    const seen = new Set<string>();

    const collect = (bucket: CanvasItemSnapshot[] | undefined) => {
      if (!bucket) return;
      for (const item of bucket) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          candidates.push(item);
        }
      }
    };

    collect(this.cells.get('global'));
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        collect(this.cells.get(`${cx + dx},${cy + dy}`));
      }
    }

    candidates.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));

    // Check top-most items first
    for (let i = candidates.length - 1; i >= 0; i--) {
      const item = candidates[i];
      if (skipFrames && item.type === 'frame') continue;
      if (item.type === 'connector') {
        const { x1, y1, x2, y2 } = resolveConnectorEndpoints(item, this.byId);
        if (distanceToSegment(wx, wy, x1, y1, x2, y2) <= tolerance) {
          return item;
        }
      } else if (item.type === 'circle') {
        const rx = item.width / 2;
        const ry = item.height / 2;
        if (rx > 0 && ry > 0) {
          const nx = (wx - (item.x + rx)) / rx;
          const ny = (wy - (item.y + ry)) / ry;
          if (nx * nx + ny * ny <= 1.05) {
            return item;
          }
        }
      } else if (item.type === 'pen') {
        if (
          wx >= item.x - tolerance &&
          wx <= item.x + item.width + tolerance &&
          wy >= item.y - tolerance &&
          wy <= item.y + item.height + tolerance
        ) {
          if (item.points.length < 2) return item;
          for (let j = 0; j < item.points.length - 1; j++) {
            const p1 = item.points[j];
            const p2 = item.points[j + 1];
            const x1 = item.x + p1[0] * item.width;
            const y1 = item.y + p1[1] * item.height;
            const x2 = item.x + p2[0] * item.width;
            const y2 = item.y + p2[1] * item.height;
            if (distanceToSegment(wx, wy, x1, y1, x2, y2) <= Math.max(tolerance, 10)) {
              return item;
            }
          }
        }
      } else if (item.type === 'frame') {
        // Frames hit on title bar or border, or inside if nothing else is above
        if (
          wx >= item.x &&
          wx <= item.x + item.width &&
          wy >= item.y &&
          wy <= item.y + item.height
        ) {
          return item;
        }
      } else {
        if (
          wx >= item.x &&
          wx <= item.x + item.width &&
          wy >= item.y &&
          wy <= item.y + item.height
        ) {
          return item;
        }
      }
    }
    return null;
  }

  findSnapAnchor(
    wx: number,
    wy: number,
    maxDist = 22,
    excludeId?: string
  ): { item: CanvasItemSnapshot; side: AnchorSide; x: number; y: number } | null {
    const cx = Math.floor(wx / CELL_SIZE);
    const cy = Math.floor(wy / CELL_SIZE);
    let best: {
      item: CanvasItemSnapshot;
      side: AnchorSide;
      x: number;
      y: number;
      dist: number;
    } | null = null;

    const sides: AnchorSide[] = ['top', 'right', 'bottom', 'left'];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.cells.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const item of bucket) {
          if (item.type === 'connector' || item.id === excludeId) continue;
          for (const side of sides) {
            const pt = getAnchorPoint(item, side);
            const dist = Math.hypot(wx - pt.x, wy - pt.y);
            if (dist <= maxDist && (!best || dist < best.dist)) {
              best = { item, side, x: pt.x, y: pt.y, dist };
            }
          }
        }
      }
    }

    return best ? { item: best.item, side: best.side, x: best.x, y: best.y } : null;
  }

  findOverlappingShapes(source: CanvasItemSnapshot, minOverlapRatio = 0.01): CanvasItemSnapshot[] {
    if (source.type === 'frame' || source.type === 'connector' || source.type === 'pen') return [];
    const sourceArea = Math.max(1, source.width * source.height);
    const candidates = this.queryRect({
      minX: source.x,
      minY: source.y,
      maxX: source.x + source.width,
      maxY: source.y + source.height,
    });

    const overlapped: CanvasItemSnapshot[] = [];
    for (const cand of candidates) {
      if (
        cand.id === source.id ||
        cand.type === 'frame' ||
        cand.type === 'connector' ||
        cand.type === 'pen'
      ) {
        continue;
      }
      const ix1 = Math.max(source.x, cand.x);
      const iy1 = Math.max(source.y, cand.y);
      const ix2 = Math.min(source.x + source.width, cand.x + cand.width);
      const iy2 = Math.min(source.y + source.height, cand.y + cand.height);
      const iw = ix2 - ix1;
      const ih = iy2 - iy1;
      if (iw < 6 || ih < 6) continue;

      const interArea = iw * ih;
      const candArea = Math.max(1, cand.width * cand.height);
      if (interArea / Math.min(sourceArea, candArea) >= minOverlapRatio) {
        overlapped.push(cand);
      }
    }
    return overlapped;
  }
}
