# PulseCanvas — PS-WEB-03: Zero-Lag Multiplayer Creative Studio

A 60 FPS real-time collaborative visual studio built with **React + TypeScript + HTML5 Canvas + Yjs CRDT + WebSocket + IndexedDB**.

## Key Engineering Highlights

1. **60 FPS Canvas Engine (`src/canvas/`)**:
   - High-DPI HTML5 `<canvas>` `requestAnimationFrame` loop decoupled from React re-renders.
   - **Grid Spatial Hash (`SpatialGrid`)** for \(O(1)\) viewport culling and hit-testing under 500–1,000+ items.
   - Cached word-wrapped text layout so dragging, panning, and zooming stay under 2–4 ms per frame.
   - Bound connectors that automatically track shape/sticky anchors (`top`, `right`, `bottom`, `left`).

2. **True Offline-First Conflict-Free Sync (`src/crdt/`)**:
   - **Yjs CRDT (`Y.Doc`)** with per-field `Y.Map` properties and character-level `Y.Text` diff patching (`patchYText`).
   - Two offline teammates editing the **exact same sticky note text and layout box** merge cleanly on reconnect without overwriting each other.
   - **IndexedDB persistence (`y-indexeddb`)** preserves local work across refreshes and disconnects.
   - Binary WebSocket sync + Awareness server (`server/sync-server.ts`) using `y-protocols`.

3. **Personal Undo (`src/crdt/undoManager.ts`)**:
   - Scoped `Y.UndoManager` tracking only `localOrigin` transactions.
   - Pressing **My Undo** (`Cmd/Ctrl + Z`) reverses only your own last change without erasing concurrent or subsequent edits made by teammates.

## Running Locally

```bash
npm install
npm run dev
```

- Client: `http://localhost:5173`
- Sync Server: `ws://localhost:4444` (proxied automatically via `/ws`)

## Running Automated Tests

```bash
npm test
npm run build
```
