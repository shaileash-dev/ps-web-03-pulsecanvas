import * as Y from 'yjs';

export type ItemType = 'sticky' | 'rect' | 'circle' | 'frame' | 'connector' | 'text' | 'pen';

export type AnchorSide = 'top' | 'right' | 'bottom' | 'left' | 'center';

export type TaskStatus = 'todo' | 'in_progress' | 'done';

export type TaskPriority = 'low' | 'medium' | 'high';

export interface CanvasItemSnapshot {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  width: number;
  height: number;
  x2: number;
  y2: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontSize: number;
  zIndex: number;
  text: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  fromId: string | null;
  fromAnchor: AnchorSide;
  toId: string | null;
  toAnchor: AnchorSide;
  arrowEnd: boolean;
  points: Array<[number, number]>;
  createdBy: string;
  updatedBy: string;
  updatedAt: number;
}

export interface CreateItemInput {
  id?: string;
  type: ItemType;
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  fontSize?: number;
  zIndex?: number;
  text?: string;
  title?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee?: string;
  fromId?: string | null;
  fromAnchor?: AnchorSide;
  toId?: string | null;
  toAnchor?: AnchorSide;
  arrowEnd?: boolean;
  points?: Array<[number, number]>;
  createdBy: string;
}

export function getItemsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>('items');
}

export function createItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Applies a minimal character-level diff from `nextValue` onto a `Y.Text`.
 * This is critical for true offline conflict-free collaboration: when two peers
 * edit different parts (or append/prepend) of the exact same sticky note or
 * layout box while offline, both edits merge cleanly on reconnect instead of
 * overwriting the entire string.
 */
export function patchYText(yText: Y.Text, nextValue: string): void {
  const current = yText.toString();
  if (current === nextValue) return;

  let prefixLen = 0;
  const minLen = Math.min(current.length, nextValue.length);
  while (prefixLen < minLen && current[prefixLen] === nextValue[prefixLen]) {
    prefixLen++;
  }

  let currentSuffix = current.length;
  let nextSuffix = nextValue.length;
  while (
    currentSuffix > prefixLen &&
    nextSuffix > prefixLen &&
    current[currentSuffix - 1] === nextValue[nextSuffix - 1]
  ) {
    currentSuffix--;
    nextSuffix--;
  }

  const deleteCount = currentSuffix - prefixLen;
  const insertText = nextValue.slice(prefixLen, nextSuffix);

  if (deleteCount > 0) {
    yText.delete(prefixLen, deleteCount);
  }
  if (insertText.length > 0) {
    yText.insert(prefixLen, insertText);
  }
}

export function createItemInDoc(doc: Y.Doc, input: CreateItemInput, origin: unknown): string {
  const id = input.id ?? createItemId();
  const items = getItemsMap(doc);

  doc.transact(() => {
    const yItem = new Y.Map<unknown>();
    yItem.set('id', id);
    yItem.set('type', input.type);
    yItem.set('x', input.x);
    yItem.set('y', input.y);
    yItem.set(
      'width',
      input.width ?? (input.type === 'frame' ? 420 : input.type === 'sticky' ? 210 : 180)
    );
    yItem.set(
      'height',
      input.height ?? (input.type === 'frame' ? 320 : input.type === 'sticky' ? 190 : 120)
    );
    yItem.set('x2', input.x2 ?? input.x + 160);
    yItem.set('y2', input.y2 ?? input.y + 80);
    yItem.set(
      'fill',
      input.fill ??
        (input.type === 'sticky'
          ? '#FEF08A'
          : input.type === 'frame'
            ? 'rgba(30, 41, 59, 0.45)'
            : input.type === 'text'
              ? 'transparent'
              : '#3B82F6')
    );
    yItem.set(
      'stroke',
      input.stroke ??
        (input.type === 'sticky'
          ? '#EAB308'
          : input.type === 'frame'
            ? '#64748B'
            : input.type === 'connector'
              ? '#38BDF8'
              : '#93C5FD')
    );
    yItem.set('strokeWidth', input.strokeWidth ?? (input.type === 'connector' ? 2.5 : 2));
    yItem.set('fontSize', input.fontSize ?? (input.type === 'text' ? 20 : 15));
    yItem.set('zIndex', input.zIndex ?? (input.type === 'frame' ? 0 : Date.now()));
    yItem.set('status', input.status ?? 'todo');
    yItem.set('priority', input.priority ?? 'medium');
    yItem.set('assignee', input.assignee ?? '');
    yItem.set('fromId', input.fromId ?? null);
    yItem.set('fromAnchor', input.fromAnchor ?? 'right');
    yItem.set('toId', input.toId ?? null);
    yItem.set('toAnchor', input.toAnchor ?? 'left');
    yItem.set('arrowEnd', input.arrowEnd ?? true);
    if (input.points) {
      yItem.set('points', input.points);
    }
    yItem.set('createdBy', input.createdBy);
    yItem.set('updatedBy', input.createdBy);
    yItem.set('updatedAt', Date.now());

    const yText = new Y.Text();
    if (input.text) {
      yText.insert(0, input.text);
    }
    yItem.set('text', yText);

    const yTitle = new Y.Text();
    if (input.title) {
      yTitle.insert(0, input.title);
    } else if (input.type === 'frame') {
      yTitle.insert(0, 'Layout Box');
    }
    yItem.set('title', yTitle);

    items.set(id, yItem);
  }, origin);

  return id;
}

export function updateItemPropsInDoc(
  doc: Y.Doc,
  id: string,
  updates: Partial<Omit<CanvasItemSnapshot, 'id' | 'type' | 'text' | 'title'>>,
  updatedBy: string,
  origin: unknown
): void {
  const yItem = getItemsMap(doc).get(id);
  if (!yItem) return;

  doc.transact(() => {
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined && yItem.get(key) !== value) {
        yItem.set(key, value);
      }
    }
    yItem.set('updatedBy', updatedBy);
    yItem.set('updatedAt', Date.now());
  }, origin);
}

export function updateItemTextInDoc(
  doc: Y.Doc,
  id: string,
  field: 'text' | 'title',
  nextValue: string,
  updatedBy: string,
  origin: unknown
): void {
  const yItem = getItemsMap(doc).get(id);
  if (!yItem) return;

  doc.transact(() => {
    let yText = yItem.get(field);
    if (!(yText instanceof Y.Text)) {
      yText = new Y.Text();
      yItem.set(field, yText);
    }
    patchYText(yText as Y.Text, nextValue);
    yItem.set('updatedBy', updatedBy);
    yItem.set('updatedAt', Date.now());
  }, origin);
}

export function deleteItemsInDoc(doc: Y.Doc, ids: string[], origin: unknown): void {
  const items = getItemsMap(doc);
  doc.transact(() => {
    for (const id of ids) {
      items.delete(id);
    }
  }, origin);
}

/**
 * Combines `sourceText` onto each target shape's `Y.Text` inside one CRDT
 * transaction so overlapping shapes receive the overlaid content cleanly and
 * the entire merge is reversible in one step via Personal Undo.
 */
export function combineContentOntoTargets(
  doc: Y.Doc,
  sourceText: string,
  targetIds: string[],
  updatedBy: string,
  origin: unknown
): string[] {
  const snippet = sourceText.trim();
  if (!snippet || targetIds.length === 0) return [];

  const items = getItemsMap(doc);
  const updatedIds: string[] = [];

  doc.transact(() => {
    for (const targetId of targetIds) {
      const yItem = items.get(targetId);
      if (!yItem) continue;

      let yText = yItem.get('text');
      if (!(yText instanceof Y.Text)) {
        yText = new Y.Text();
        yItem.set('text', yText);
      }

      const existing = (yText as Y.Text).toString();
      const existingNormalized = existing.trim();
      if (
        existingNormalized === snippet ||
        existingNormalized.endsWith(`\n${snippet}`) ||
        existingNormalized
          .split('\n')
          .map((l) => l.trim())
          .includes(snippet)
      ) {
        continue;
      }

      const nextText = existingNormalized ? `${existing.trimEnd()}\n${snippet}` : snippet;
      patchYText(yText as Y.Text, nextText);
      yItem.set('updatedBy', updatedBy);
      yItem.set('updatedAt', Date.now());
      updatedIds.push(targetId);
    }
  }, origin);

  return updatedIds;
}

export function readItemSnapshot(yItem: Y.Map<unknown>): CanvasItemSnapshot | null {
  const id = yItem.get('id');
  const type = yItem.get('type');
  if (typeof id !== 'string' || typeof type !== 'string') return null;

  const yText = yItem.get('text');
  const yTitle = yItem.get('title');

  return {
    id,
    type: type as ItemType,
    x: Number(yItem.get('x') ?? 0),
    y: Number(yItem.get('y') ?? 0),
    width: Number(yItem.get('width') ?? 160),
    height: Number(yItem.get('height') ?? 120),
    x2: Number(yItem.get('x2') ?? 160),
    y2: Number(yItem.get('y2') ?? 80),
    fill: String(yItem.get('fill') ?? '#FEF08A'),
    stroke: String(yItem.get('stroke') ?? '#EAB308'),
    strokeWidth: Number(yItem.get('strokeWidth') ?? 2),
    fontSize: Number(yItem.get('fontSize') ?? 15),
    zIndex: Number(yItem.get('zIndex') ?? 0),
    text: yText instanceof Y.Text ? yText.toString() : String(yText ?? ''),
    title: yTitle instanceof Y.Text ? yTitle.toString() : String(yTitle ?? ''),
    status: (yItem.get('status') as TaskStatus) || 'todo',
    priority: (yItem.get('priority') as TaskPriority) || 'medium',
    assignee: String(yItem.get('assignee') ?? ''),
    fromId: (yItem.get('fromId') as string | null) ?? null,
    fromAnchor: (yItem.get('fromAnchor') as AnchorSide) ?? 'right',
    toId: (yItem.get('toId') as string | null) ?? null,
    toAnchor: (yItem.get('toAnchor') as AnchorSide) ?? 'left',
    arrowEnd: Boolean(yItem.get('arrowEnd') ?? true),
    points: Array.isArray(yItem.get('points'))
      ? (yItem.get('points') as Array<[number, number]>)
      : [],
    createdBy: String(yItem.get('createdBy') ?? 'unknown'),
    updatedBy: String(yItem.get('updatedBy') ?? 'unknown'),
    updatedAt: Number(yItem.get('updatedAt') ?? 0),
  };
}

export function readAllItems(doc: Y.Doc): CanvasItemSnapshot[] {
  const itemsMap = getItemsMap(doc);
  const result: CanvasItemSnapshot[] = [];
  itemsMap.forEach((yItem) => {
    if (yItem instanceof Y.Map) {
      const snap = readItemSnapshot(yItem);
      if (snap) result.push(snap);
    }
  });
  result.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));
  return result;
}

/** Returns true if the given world center point falls inside a layout frame. */
export function isCenterInsideFrame(
  cx: number,
  cy: number,
  frame: Pick<CanvasItemSnapshot, 'x' | 'y' | 'width' | 'height'>
): boolean {
  return (
    cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height
  );
}

/** Returns true if an item's geometric center falls inside the specified layout frame. */
export function isItemInsideFrame(item: CanvasItemSnapshot, frame: CanvasItemSnapshot): boolean {
  return isCenterInsideFrame(item.x + item.width / 2, item.y + item.height / 2, frame);
}

/** Finds the enclosing layout frame title for an item, or null if standalone. */
export function findContainingFrameName(
  item: CanvasItemSnapshot,
  frames: CanvasItemSnapshot[]
): string | null {
  for (const frame of frames) {
    if (isItemInsideFrame(item, frame)) {
      return frame.title || 'Layout Box';
    }
  }
  return null;
}
