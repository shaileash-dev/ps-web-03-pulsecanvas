# PulseCanvas — PS-WEB-03: Zero-Lag Multiplayer Creative Studio

A 60 FPS real-time collaborative visual workspace with **true offline-first conflict-free CRDT sync**, **Personal Undo**, **PulseMorph (4 live workspace modes)**, **multilingual auto-translation**, **AI board summarization**, and **multi-format export**.

> **Interactive Animated Walkthrough:** [Live Demo Walkthrough](https://shaileash-dev.github.io/ps-web-03-pulsecanvas/demo.html)

---

## Core Engineering & Features

1. **60 FPS HTML5 Canvas Engine (`src/canvas/`)**
   - High-DPI `<canvas>` `requestAnimationFrame` loop decoupled from React reconciliations.
   - **`SpatialGrid` (`512px` spatial hash)** for `O(1)` viewport culling, hit-testing, and anchor snapping under 500–1,000+ items.
   - Memoized word-wrapped text layout (`getWrappedLines`) and adaptive shadows for 1–3 ms frame times.
   - Bound connectors that stay snapped to sticky notes, shapes, and layout boxes when moved.

2. **True Offline-First Conflict-Free Sync (`src/crdt/`, `server/sync-server.ts`)**
   - **Yjs CRDT (`Y.Doc`)** with per-field `Y.Map` properties (`x`, `y`, `width`, `height`, `status`, `priority`, `assignee`) and character-level `Y.Text` diffing (`patchYText`).
   - Concurrent offline edits to the **exact same sticky note and layout box** merge cleanly on reconnect without overwriting each other.
   - **`y-indexeddb` persistence** preserves local work across refreshes and offline periods; server snapshots persist to `.data/rooms/<room>.bin`.
   - **Server-authoritative WebSocket presence (`MESSAGE_PRESENCE`)** with a 5s `ping`/`pong` heartbeat and inspectable online member list.
   - **Multi-Room Isolation**: Open separate `?room=<room-id>` URLs to run independent workspaces simultaneously.

3. **Personal Undo (`src/crdt/undoManager.ts`)**
   - Scoped `Y.UndoManager` tracking only `localOrigin` transactions.
   - Pressing **My Undo** (`Cmd/Ctrl + Z`) reverses only your own last change without erasing teammates' edits.

4. **PulseMorph — 4 Synchronized Views (`src/views/`)**
   Switch instantly between four views backed by the exact same live CRDT data:
   - **Canvas Mode**: Freeform 60 FPS spatial studio with sticky notes, shapes, layout boxes, and bound connectors.
   - **Kanban Mode** (`KanbanView.tsx`): Drag-and-drop **To Do**, **In Progress**, and **Done** columns with inline priority & assignee controls.
   - **Table Mode** (`TableView.tsx`): Live spreadsheet view with search/status filters and inline-editable cells.
   - **Mind Map Mode** (`MindMapView.tsx`): Hierarchical branch tree generated from Layout Boxes and Connectors with one-click **`+ Branch`** creation.

5. **Multilingual Sticky Notes (`src/i18n/translator.ts`)**
   - Each participant chooses their preferred language (`Original`, `English`, `हिन्दी Hindi`, `தமிழ் Tamil`, `Español`, `Français`, `Deutsch`, `తెలుగు Telugu`, `日本語`, `中文`) without mutating shared `Y.Text`.
   - Hybrid online `/api/translate` + `localStorage` cache + built-in offline phrase glossary.

6. **AI Creative Space Summary & Multi-Format Export (`src/ai/summarizer.ts`, `src/export/exporters.ts`)**
   - Groups items inside Layout Boxes, traces connected workflows, extracts action items, and optionally upgrades with `GEMINI_API_KEY` or `OPENAI_API_KEY` when configured.
   - Export reports and board snapshots to **PDF** (with embedded full-board PNG), **Markdown (`.md`)**, **JSON**, **Plain Text (`.txt`)**, and **Board PNG (`.png`)**.

7. **Overlap Content Combining (`src/canvas/CanvasEngine.tsx`)**
   - Dragging a sticky note, shape, or text item across one or more shapes highlights targets with a live **`+ Combine`** outline and appends its text onto all overlapped shapes in one undoable CRDT transaction.

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5.7, Vite 6, HTML5 Canvas 2D API, Lucide React
- **CRDT & Offline:** Yjs (`Y.Doc`, `Y.Map`, `Y.Text`, `Y.UndoManager`), `y-indexeddb`, `y-protocols`, `lib0`
- **Backend:** Node.js HTTP + `ws` WebSocket server (`tsx`, `concurrently`)
- **Testing:** Vitest

---

## Running Locally

```bash
npm install
npm run dev
```

- **Local App:** `http://localhost:5173/?room=mobile-app-sprint`
- **WebSocket Sync Server:** `http://localhost:4444` (proxied automatically at `/ws`)
- **Multi-Laptop Demo:** Connect both laptops to the same Wi-Fi/hotspot and open the `Network:` URL printed by `npm run dev` (e.g. `http://<HOST_IP>:5173/?room=team-sync`) on the second laptop.

---

## Running Automated Tests & Build

```bash
npm test
npm run build
```

Includes **12 automated tests across 5 test files** covering concurrent offline CRDT merges, Personal Undo, 10-peer convergence, `SpatialGrid` performance, WebSocket reconnect sync, multilingual translation, AI summary generation, multi-format exports, and overlap combining.
