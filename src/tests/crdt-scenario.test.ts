import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  combineContentOntoTargets,
  createItemInDoc,
  deleteItemsInDoc,
  readAllItems,
  updateItemPropsInDoc,
  updateItemTextInDoc,
} from '../crdt/docSchema';
import { PersonalUndoController } from '../crdt/undoManager';
import { SpatialGrid } from '../canvas/spatialIndex';

function syncDocs(a: Y.Doc, b: Y.Doc): void {
  const stateA = Y.encodeStateAsUpdate(a);
  const stateB = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, stateB, 'sync');
  Y.applyUpdate(b, stateA, 'sync');
}

describe('PulseCanvas CRDT Offline Merge & Personal Undo', () => {
  it('merges concurrent offline edits to the exact same sticky note and layout box cleanly', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const originA = Symbol('userA');
    const originB = Symbol('userB');

    // Initial synced state
    const stickyId = createItemInDoc(
      docA,
      {
        id: 'sticky-1',
        type: 'sticky',
        x: 120,
        y: 150,
        text: 'Auth Flow',
        createdBy: 'Alice',
      },
      originA
    );

    const frameId = createItemInDoc(
      docA,
      {
        id: 'frame-1',
        type: 'frame',
        x: 100,
        y: 100,
        width: 400,
        height: 300,
        title: 'Mobile App',
        createdBy: 'Alice',
      },
      originA
    );

    syncDocs(docA, docB);

    // --- Both teammates turn off Wi-Fi (offline) ---
    // Alice appends to the sticky note and moves the layout box
    updateItemTextInDoc(docA, stickyId, 'text', 'Auth Flow + Biometrics', 'Alice', originA);
    updateItemPropsInDoc(docA, frameId, { x: 180, y: 140 }, 'Alice', originA);

    // Bob prepends to the SAME sticky note, resizes the SAME layout box, and edits its title
    updateItemTextInDoc(docB, stickyId, 'text', 'Priority: Auth Flow', 'Bob', originB);
    updateItemPropsInDoc(docB, frameId, { width: 560, height: 420 }, 'Bob', originB);
    updateItemTextInDoc(docB, frameId, 'title', 'Mobile App v2', 'Bob', originB);

    // --- Five minutes later, both reconnect ---
    syncDocs(docA, docB);

    const itemsA = readAllItems(docA);
    const itemsB = readAllItems(docB);
    expect(itemsA).toEqual(itemsB);

    const mergedSticky = itemsA.find((i) => i.id === stickyId)!;
    const mergedFrame = itemsA.find((i) => i.id === frameId)!;

    // Neither user's sticky note edit vanished!
    expect(mergedSticky.text).toBe('Priority: Auth Flow + Biometrics');

    // Both position (Alice) and dimensions + title (Bob) merged cleanly on the layout box!
    expect(mergedFrame.x).toBe(180);
    expect(mergedFrame.y).toBe(140);
    expect(mergedFrame.width).toBe(560);
    expect(mergedFrame.height).toBe(420);
    expect(mergedFrame.title).toBe('Mobile App v2');
  });

  it('reverses only the user own last change on Personal Undo without erasing friend work', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const originA = Symbol('userA');
    const originB = Symbol('userB');

    const undoA = new PersonalUndoController(docA, originA);
    const undoB = new PersonalUndoController(docB, originB);

    const stickyId = createItemInDoc(
      docA,
      {
        id: 'sticky-shared',
        type: 'sticky',
        x: 100,
        y: 100,
        text: 'Sprint Plan',
        createdBy: 'Alice',
      },
      originA
    );
    undoA.stopCapturing();
    syncDocs(docA, docB);

    // Alice moves the sticky note and adds text
    updateItemPropsInDoc(docA, stickyId, { x: 500 }, 'Alice', originA);
    undoA.stopCapturing();

    // Bob concurrently edits the text on the same sticky note and creates his own card
    updateItemTextInDoc(docB, stickyId, 'text', 'Sprint Plan + API Specs', 'Bob', originB);
    const bobRectId = createItemInDoc(
      docB,
      { id: 'bob-rect', type: 'rect', x: 600, y: 200, text: 'Backend', createdBy: 'Bob' },
      originB
    );
    undoB.stopCapturing();

    syncDocs(docA, docB);

    // Alice presses Undo: should revert ONLY her move (x: 500 -> 100), leaving Bob's text & rect intact!
    expect(undoA.undo()).toBe(true);
    syncDocs(docA, docB);

    const afterAliceUndo = readAllItems(docA);
    const sharedSticky = afterAliceUndo.find((i) => i.id === stickyId)!;
    const bobRect = afterAliceUndo.find((i) => i.id === bobRectId);

    expect(sharedSticky.x).toBe(100);
    expect(sharedSticky.text).toBe('Sprint Plan + API Specs');
    expect(bobRect).toBeDefined();

    // Bob presses Undo: removes Bob's rect creation, leaving Alice's sticky note intact!
    expect(undoB.undo()).toBe(true);
    syncDocs(docA, docB);

    const afterBobUndo = readAllItems(docA);
    expect(afterBobUndo.find((i) => i.id === bobRectId)).toBeUndefined();
    expect(afterBobUndo.find((i) => i.id === stickyId)).toBeDefined();

    undoA.destroy();
    undoB.destroy();
  });

  it('converges 10 concurrent collaborators editing shapes, notes, and connectors', () => {
    const docs = Array.from({ length: 10 }, () => new Y.Doc());
    const origins = docs.map((_, i) => Symbol(`peer-${i}`));

    // All 10 peers edit simultaneously
    docs.forEach((doc, idx) => {
      createItemInDoc(
        doc,
        {
          id: `item-${idx}`,
          type: idx % 2 === 0 ? 'sticky' : 'rect',
          x: idx * 220,
          y: 100,
          text: `Peer ${idx} Note`,
          createdBy: `Peer ${idx}`,
        },
        origins[idx]
      );
    });

    // Full mesh sync via hub doc
    const hub = new Y.Doc();
    for (const d of docs) {
      Y.applyUpdate(hub, Y.encodeStateAsUpdate(d));
    }
    const finalState = Y.encodeStateAsUpdate(hub);
    for (const d of docs) {
      Y.applyUpdate(d, finalState);
    }

    const expected = readAllItems(hub);
    expect(expected).toHaveLength(10);
    for (const d of docs) {
      expect(readAllItems(d)).toEqual(expected);
    }
  });

  it('culls and hit-tests 1,000 items quickly with SpatialGrid', () => {
    const doc = new Y.Doc();
    const origin = Symbol('perf');
    doc.transact(() => {
      for (let i = 0; i < 1000; i++) {
        createItemInDoc(
          doc,
          {
            id: `p-${i}`,
            type: 'sticky',
            x: (i % 40) * 240,
            y: Math.floor(i / 40) * 210,
            width: 190,
            height: 150,
            text: `Stress ${i}`,
            createdBy: 'Bench',
          },
          origin
        );
      }
    }, origin);

    const items = readAllItems(doc);
    const grid = new SpatialGrid();
    const t0 = performance.now();
    grid.rebuild(items);
    const visible = grid.queryRect({ minX: 0, minY: 0, maxX: 1200, maxY: 800 });
    const hit = grid.hitTestPoint(250, 220);
    const elapsed = performance.now() - t0;

    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(60);
    expect(hit?.id).toBe('p-41');
    expect(elapsed).toBeLessThan(50);
  });

  it('merges PulseMorph task status, priority, and assignee edits across offline peers', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const originA = Symbol('kanban-peer');
    const originB = Symbol('table-peer');

    const cardId = createItemInDoc(
      docA,
      {
        id: 'morph-1',
        type: 'sticky',
        x: 50,
        y: 50,
        text: 'Build PulseMorph',
        status: 'todo',
        priority: 'low',
        assignee: '',
        createdBy: 'Alice',
      },
      originA
    );
    syncDocs(docA, docB);

    // Offline edits in two different modes: Alice moves card to Done in Kanban, Bob sets High priority + Assignee in Table
    updateItemPropsInDoc(docA, cardId, { status: 'done' }, 'Alice', originA);
    updateItemPropsInDoc(docB, cardId, { priority: 'high', assignee: 'Bob' }, 'Bob', originB);

    syncDocs(docA, docB);

    const finalItem = readAllItems(docA).find((i) => i.id === cardId)!;
    expect(finalItem.status).toBe('done');
    expect(finalItem.priority).toBe('high');
    expect(finalItem.assignee).toBe('Bob');
  });

  it('adds overlaid content onto two overlapped shapes via SpatialGrid and supports Personal Undo', () => {
    const doc = new Y.Doc();
    const origin = Symbol('overlay');
    const undo = new PersonalUndoController(doc, origin);

    const shape1 = createItemInDoc(
      doc,
      {
        id: 's1',
        type: 'rect',
        x: 100,
        y: 100,
        width: 160,
        height: 120,
        text: 'Frontend',
        createdBy: 'Alice',
      },
      origin
    );
    const shape2 = createItemInDoc(
      doc,
      {
        id: 's2',
        type: 'rect',
        x: 280,
        y: 100,
        width: 160,
        height: 120,
        text: 'Backend',
        createdBy: 'Alice',
      },
      origin
    );
    const frameBg = createItemInDoc(
      doc,
      {
        id: 'f1',
        type: 'frame',
        x: 50,
        y: 50,
        width: 500,
        height: 300,
        title: 'System',
        createdBy: 'Alice',
      },
      origin
    );
    const overlay = createItemInDoc(
      doc,
      {
        id: 'ov',
        type: 'sticky',
        x: 180,
        y: 110,
        width: 180,
        height: 100,
        text: '+ Auth Token',
        createdBy: 'Alice',
      },
      origin
    );
    undo.stopCapturing();

    const items = readAllItems(doc);
    const grid = new SpatialGrid();
    grid.rebuild(items);

    const overlaySnap = items.find((i) => i.id === overlay)!;
    const overlapped = grid.findOverlappingShapes(overlaySnap);
    expect(overlapped.map((o) => o.id)).toEqual(expect.arrayContaining([shape1, shape2]));
    expect(overlapped.map((o) => o.id)).not.toContain(frameBg);

    const updated = combineContentOntoTargets(
      doc,
      overlaySnap.text,
      overlapped.map((o) => o.id),
      'Alice',
      origin
    );
    expect(updated).toHaveLength(2);

    const afterMerge = readAllItems(doc);
    expect(afterMerge.find((i) => i.id === shape1)?.text).toBe('Frontend\n+ Auth Token');
    expect(afterMerge.find((i) => i.id === shape2)?.text).toBe('Backend\n+ Auth Token');

    // Undo reverses both target updates in one step
    expect(undo.undo()).toBe(true);
    const afterUndo = readAllItems(doc);
    expect(afterUndo.find((i) => i.id === shape1)?.text).toBe('Frontend');
    expect(afterUndo.find((i) => i.id === shape2)?.text).toBe('Backend');

    undo.destroy();
  });

  it('creates freehand pen strokes and detects hits via SpatialGrid.hitTestPoint', () => {
    const doc = new Y.Doc();
    const origin = Symbol('pen');
    const penId = createItemInDoc(
      doc,
      {
        id: 'pen-1',
        type: 'pen',
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        points: [
          [0, 0],
          [0.5, 0.5],
          [1, 1],
        ],
        stroke: '#38bdf8',
        createdBy: 'Alice',
      },
      origin
    );

    const items = readAllItems(doc);
    const penSnap = items.find((i) => i.id === penId);
    expect(penSnap).toBeDefined();
    expect(penSnap?.points).toEqual([
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ]);

    const grid = new SpatialGrid();
    grid.rebuild(items);

    // Along diagonal segment (200, 150) should hit
    expect(grid.hitTestPoint(200, 150)?.id).toBe(penId);
    // Far from diagonal segment inside bounding box (100, 200) should miss
    expect(grid.hitTestPoint(100, 200)).toBeNull();
  });

  it('eraser hit-testing skips frames, deletes touched pen strokes, and restores on Personal Undo', () => {
    const doc = new Y.Doc();
    const origin = Symbol('eraser');
    const undo = new PersonalUndoController(doc, origin);

    const frameId = createItemInDoc(
      doc,
      {
        id: 'f-bg',
        type: 'frame',
        x: 0,
        y: 0,
        width: 500,
        height: 400,
        title: 'Sketchpad',
        createdBy: 'Alice',
      },
      origin
    );
    const penId = createItemInDoc(
      doc,
      {
        id: 'pen-in-frame',
        type: 'pen',
        x: 80,
        y: 80,
        width: 120,
        height: 80,
        points: [
          [0, 0],
          [1, 1],
        ],
        stroke: '#38bdf8',
        createdBy: 'Alice',
      },
      origin
    );
    undo.stopCapturing();

    const grid = new SpatialGrid();
    grid.rebuild(readAllItems(doc));

    // Near empty space inside frame: normal hitTestPoint finds frame, eraser mode (skipFrames=true) returns null
    expect(grid.hitTestPoint(40, 40, 14, false)?.id).toBe(frameId);
    expect(grid.hitTestPoint(40, 40, 14, true)).toBeNull();

    // Along the pen stroke inside the frame: eraser mode finds the pen stroke
    const target = grid.hitTestPoint(140, 120, 14, true);
    expect(target?.id).toBe(penId);

    deleteItemsInDoc(doc, [target!.id], origin);
    undo.stopCapturing();
    expect(readAllItems(doc).some((i) => i.id === penId)).toBe(false);
    expect(readAllItems(doc).some((i) => i.id === frameId)).toBe(true);

    expect(undo.undo()).toBe(true);
    expect(readAllItems(doc).some((i) => i.id === penId)).toBe(true);

    undo.destroy();
  });
});
