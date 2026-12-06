# PulseCanvas — Zero-Lag Multiplayer Creative Studio

A 60 FPS real-time collaborative visual workspace built with **offline-first conflict-free CRDT sync**, **Personal Undo**, **PulseMorph (4 synchronized workspace views)**, **handwriting-to-text OCR**, **multilingual translation**, **AI board summarization**, and **multi-format export**.

> **Interactive Animated Walkthrough:** [Open demo.html](./demo.html)

---

## Core Engineering & Features

1. **60 FPS HTML5 Canvas Engine (`src/canvas/`)**
   - High-DPI `<canvas>` `requestAnimationFrame` loop decoupled from React reconciliations.
   - **`SpatialGrid` (`512px` spatial hash)** for fast viewport culling, hit-testing, and connector anchor snapping under 500–1,000+ items.
   - Memoized word-wrapped text layout (`getWrappedLines`) and bound connectors that stay attached to sticky notes, shapes, and layout boxes when moved.
   - Keyboard-accessible canvas controls (`Tab` focus, tool hotkeys `V/H/S/R/O/F/C/P/E/T`, `Enter` to create or edit, Arrow keys to move selection or pan, `=`/`-`/`0` to zoom).

2. **True Offline-First Conflict-Free Sync (`src/crdt/`, `server/sync-server.ts`)**
   - **Yjs CRDT (`Y.Doc`)** with per-field `Y.Map` properties (`x`, `y`, `width`, `height`, `status`, `priority`, `assignee`) and character-level `Y.Text` diffing (`patchYText`).
   - Concurrent offline edits to the **exact same sticky note and layout box** converge cleanly on reconnect without overwriting teammates' work.
   - **`y-indexeddb` persistence** preserves local edits across refreshes and offline sessions; the Node server persists room snapshots to `.data/rooms/<room>.bin` and metadata to `.data/rooms/<room>.meta.json`.
   - **Server-Authoritative Presence (`MESSAGE_PRESENCE`)** with a 5s `ping`/`pong` heartbeat, live cursor positions, and one-click camera jump to teammates.
   - **Room Lobby & Access Control (`src/components/LobbyPage.tsx`)**: Create or browse rooms, enter via `?room=<room-id>`, and optionally protect rooms with passwords.

3. **Personal Undo (`src/crdt/undoManager.ts`)**
   - Scoped `Y.UndoManager` tracking only `localOrigin` transactions.
   - Pressing **My Undo** (`Cmd/Ctrl + Z`) reverses only your own edits without erasing collaborators' work.

4. **Freehand Pen, Eraser & Ink-to-Text OCR (`src/ai/handwriting.ts`)**
   - Multi-color/width freehand sketching (`P`) and stroke-accurate Eraser (`E`).
   - Clusters handwritten ink strokes and converts handwriting into editable sticky notes automatically (or via `Ink → Sticky Note` in the Inspector) using two-pass local `Tesseract.js` OCR or an optional server-side Vision LLM (`GEMINI_API_KEY` / `OPENAI_API_KEY`).

5. **PulseMorph — 4 Synchronized Views (`src/views/`)**
   Switch instantly between four views backed by the exact same live CRDT document:
   - **Canvas Mode**: Freeform 60 FPS spatial workspace with sticky notes, shapes, layout boxes, connectors, and ink sketches.
   - **Kanban Mode** (`KanbanView.tsx`): Drag-and-drop **To Do**, **In Progress**, and **Done** columns with inline priority & assignee controls.
   - **Table Mode** (`TableView.tsx`): Live spreadsheet view with search/status filters and inline-editable cells.
   - **Mind Map Mode** (`MindMapView.tsx`): Hierarchical branch tree generated from layout boxes and connectors with one-click **`+ Branch`** creation.

6. **Multilingual Sticky Notes (`src/i18n/translator.ts`)**
   - Each collaborator can choose a preferred display language (`Original`, `English`, `हिन्दी Hindi`, `தமிழ் Tamil`, `Español`, `Français`, `Deutsch`, `తెలుగు Telugu`, `日本語`, `中文`) locally without mutating shared `Y.Text`.
   - Hybrid server `/api/translate` endpoint + local cache + built-in offline phrase glossary.

7. **AI Creative Space Summary & Multi-Format Export (`src/ai/summarizer.ts`, `src/export/exporters.ts`)**
   - Groups notes inside layout boxes, traces connected workflows, recognizes handwritten notes, extracts action items, and optionally upgrades via server-side `GEMINI_API_KEY` or `OPENAI_API_KEY`.
   - Export reports and board snapshots to **PDF** (sandboxed print frame with embedded PNG), **Markdown (`.md`)**, **JSON**, **Plain Text (`.txt`)**, and **Board PNG (`.png`)**.

8. **Overlap Content Combining (`src/canvas/CanvasEngine.tsx`)**
   - Dragging a sticky note, shape, or text item across one or more shapes highlights targets with a live **`+ Combine`** outline and appends its text onto overlapped targets in a single undoable CRDT transaction.

9. **Security & Accessibility (`server/security.ts`, `server/aiProviders.ts`)**
   - `scrypt` salted password hashing + HMAC-SHA256 room capability tokens (`crypto.timingSafeEqual`).
   - Strict origin validation (`isOriginAllowed`), sliding-window `RateLimiter` (`429` + `Retry-After`), request body byte limits (`413`), JSON schema/type checks (`400`), `2 MB` WebSocket frame caps, `resolveSafePath` path-traversal guards, HTTP security headers / CSP, and server-side-only AI API keys.
   - Semantic landmarks, `role="dialog"` / `aria-modal` modals with `Escape` dismissal, `aria-pressed` / `aria-expanded` / `aria-label` controls, `aria-live="polite"` status toasts, and `:focus-visible` keyboard focus rings.

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5.7, Vite 6, HTML5 Canvas 2D API, Lucide React, `tesseract.js`
- **CRDT & Offline:** Yjs (`Y.Doc`, `Y.Map`, `Y.Text`, `Y.UndoManager`), `y-indexeddb`, `y-protocols`, `lib0`
- **Backend:** Node.js HTTP + `ws` WebSocket server (`tsx`, `concurrently`)
- **Quality & Testing:** ESLint, Prettier, TypeScript (`tsc --noEmit`), Vitest

---

## Running Locally

```bash
npm install
npm run dev
```

- **Local App:** `http://localhost:5173/?room=mobile-app-sprint`
- **WebSocket Sync Server:** `http://localhost:4444` (proxied automatically at `/ws`)
- **Multi-Device LAN Demo:** Connect devices to the same network and open the `Network:` URL printed by `npm run dev` (for example `http://<HOST_IP>:5173/?room=team-sync`).
- **Optional Environment Variables (Server-Side Only):**
  - `PULSECANVAS_TOKEN_SECRET`: 32+ character HMAC secret for persistent room tokens across server restarts.
  - `ALLOWED_ORIGINS`: Comma-separated list of additional trusted browser origins.
  - `GEMINI_API_KEY` or `OPENAI_API_KEY`: Enables LLM synthesis for `/api/summarize` and Vision OCR for `/api/recognize-pen`.

---

## Verification, Linting & Production Build

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

Includes **26 automated tests across 6 test files** covering security hardening (`scrypt`, HMAC tokens, origin checks, rate limiting, path traversal, oversized/malformed payloads, CSP/XSS report escaping), real WebSocket 10-user concurrent sync & disk snapshot restart persistence, concurrent offline CRDT merges, Personal Undo, `SpatialGrid` 1,000-item performance, multilingual translation, AI summary generation, and multi-format exports.
