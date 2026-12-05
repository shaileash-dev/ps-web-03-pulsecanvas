import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { createSyncServer, SyncServerHandle } from '../../server/sync-server';
import {
  createItemInDoc,
  readAllItems,
  updateItemPropsInDoc,
  updateItemTextInDoc,
} from '../crdt/docSchema';
import { PersonalUndoController } from '../crdt/undoManager';

const MESSAGE_SYNC = 0;

function connectClient(url: string, doc: Y.Doc): Promise<{ ws: WebSocket; close: () => void }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';

    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === ws || ws.readyState !== WebSocket.OPEN) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      ws.send(encoding.toUint8Array(encoder));
    };

    doc.on('update', onDocUpdate);

    ws.on('open', () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, doc);
      ws.send(encoding.toUint8Array(encoder));
      resolve({
        ws,
        close: () => {
          doc.off('update', onDocUpdate);
          ws.close();
        },
      });
    });

    ws.on('message', (raw) => {
      const data = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
      const decoder = decoding.createDecoder(data);
      const msgType = decoding.readVarUint(decoder);
      if (msgType === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, doc, ws);
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(encoder));
        }
      }
    });

    ws.on('error', reject);
  });
}

async function waitForCondition(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Real WebSocket Yjs Sync Integration', () => {
  let tmpDataDir: string;
  let tmpDistDir: string;
  let handle: SyncServerHandle;
  let wsUrlBase: string;

  beforeAll(async () => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-ws-data-'));
    tmpDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-ws-dist-'));
    const srv = createSyncServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDataDir,
      distDir: tmpDistDir,
    });
    handle = await srv.start();
    wsUrlBase = `ws://127.0.0.1:${handle.port}`;
  });

  afterAll(async () => {
    await handle.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDistDir, { recursive: true, force: true });
  });

  it('syncs live, survives offline edits on both peers, and merges on reconnect over WebSocket', async () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const originA = Symbol('A');
    const originB = Symbol('B');

    let clientA = await connectClient(`${wsUrlBase}/ws/room-offline-test`, docA);
    let clientB = await connectClient(`${wsUrlBase}/ws/room-offline-test`, docB);

    const stickyId = createItemInDoc(
      docA,
      { id: 'ws-sticky', type: 'sticky', x: 50, y: 50, text: 'App Plan', createdBy: 'A' },
      originA
    );

    await waitForCondition(() => readAllItems(docB).some((i) => i.id === stickyId));

    // Both clients disconnect (offline)
    clientA.close();
    clientB.close();
    await new Promise((r) => setTimeout(r, 60));

    // Offline edits on the exact same sticky note
    updateItemTextInDoc(docA, stickyId, 'text', 'App Plan + Offline Sync', 'A', originA);
    updateItemTextInDoc(docB, stickyId, 'text', 'Urgent: App Plan', 'B', originB);

    // Reconnect both clients
    clientA = await connectClient(`${wsUrlBase}/ws/room-offline-test`, docA);
    clientB = await connectClient(`${wsUrlBase}/ws/room-offline-test`, docB);

    await waitForCondition(
      () =>
        readAllItems(docA).find((i) => i.id === stickyId)?.text ===
          'Urgent: App Plan + Offline Sync' &&
        readAllItems(docB).find((i) => i.id === stickyId)?.text ===
          'Urgent: App Plan + Offline Sync'
    );

    clientA.close();
    clientB.close();
  });

  it('synchronizes 10 concurrent users, handles offline disconnect/reconnect, and preserves Personal Undo over real WebSockets', async () => {
    const clients: Array<{
      doc: Y.Doc;
      origin: symbol;
      undo: PersonalUndoController;
      conn: { ws: WebSocket; close: () => void };
    }> = [];

    const roomUrl = `${wsUrlBase}/ws/room-ten-users`;
    for (let idx = 0; idx < 10; idx++) {
      const doc = new Y.Doc();
      const origin = Symbol(`user-${idx}`);
      const undo = new PersonalUndoController(doc, origin);
      const conn = await connectClient(roomUrl, doc);
      clients.push({ doc, origin, undo, conn });
    }

    try {
      // All 10 users concurrently create sticky notes and shapes
      for (let idx = 0; idx < 10; idx++) {
        const c = clients[idx];
        createItemInDoc(
          c.doc,
          {
            id: `ten-user-item-${idx}`,
            type: idx % 2 === 0 ? 'sticky' : 'rect',
            x: 100 + idx * 140,
            y: 120,
            text: `Item by User ${idx}`,
            createdBy: `User-${idx}`,
          },
          c.origin
        );
        c.undo.stopCapturing();
      }

      // Disconnect User 3 temporarily, perform an offline move, then reconnect
      clients[3].conn.close();
      await new Promise((r) => setTimeout(r, 40));
      updateItemPropsInDoc(
        clients[3].doc,
        'ten-user-item-3',
        { x: 999, y: 420 },
        'User-3',
        clients[3].origin
      );
      clients[3].undo.stopCapturing();
      clients[3].conn = await connectClient(roomUrl, clients[3].doc);

      await waitForCondition(() =>
        clients.every((c) => {
          const items = readAllItems(c.doc);
          const moved = items.find((i) => i.id === 'ten-user-item-3');
          return items.length === 10 && moved?.x === 999 && moved?.y === 420;
        })
      );

      // Personal Undo by User 0 only removes/reverts User 0's item while preserving Users 1..9
      expect(clients[0].undo.undo()).toBe(true);
      await waitForCondition(() =>
        clients.every((c) => {
          const items = readAllItems(c.doc);
          return items.length === 9 && !items.some((i) => i.id === 'ten-user-item-0');
        })
      );
    } finally {
      for (const c of clients) {
        c.conn.close();
        c.undo.destroy();
      }
    }
  });

  it('persists room Yjs state to disk and restores it across server restart (1,000-item snapshot)', async () => {
    const persistDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-persist-data-'));
    const persistDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-persist-dist-'));

    try {
      const srv1 = createSyncServer({
        port: 0,
        host: '127.0.0.1',
        dataDir: persistDataDir,
        distDir: persistDistDir,
      });
      const h1 = await srv1.start();

      const writerDoc = new Y.Doc();
      const writerOrigin = Symbol('writer');
      const writerConn = await connectClient(
        `ws://127.0.0.1:${h1.port}/ws/room-persist-1k`,
        writerDoc
      );

      writerDoc.transact(() => {
        for (let i = 0; i < 1000; i++) {
          createItemInDoc(
            writerDoc,
            {
              id: `persist-${i}`,
              type: 'sticky',
              x: (i % 40) * 220,
              y: Math.floor(i / 40) * 190,
              text: `Note ${i}`,
              createdBy: 'Bench',
            },
            writerOrigin
          );
        }
      }, writerOrigin);

      await new Promise((r) => setTimeout(r, 150));
      writerConn.close();
      await h1.close();

      // Start second server pointing at same data directory
      const srv2 = createSyncServer({
        port: 0,
        host: '127.0.0.1',
        dataDir: persistDataDir,
        distDir: persistDistDir,
      });
      const h2 = await srv2.start();
      const readerDoc = new Y.Doc();
      const readerConn = await connectClient(
        `ws://127.0.0.1:${h2.port}/ws/room-persist-1k`,
        readerDoc
      );

      try {
        await waitForCondition(() => readAllItems(readerDoc).length === 1000, 6000);
        const restored = readAllItems(readerDoc);
        expect(restored).toHaveLength(1000);
        expect(restored.some((i) => i.id === 'persist-999' && i.text === 'Note 999')).toBe(true);
      } finally {
        readerConn.close();
        await h2.close();
      }
    } finally {
      fs.rmSync(persistDataDir, { recursive: true, force: true });
      fs.rmSync(persistDistDir, { recursive: true, force: true });
    }
  });
});
