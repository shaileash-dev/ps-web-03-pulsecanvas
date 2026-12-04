import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { createItemInDoc, readAllItems, updateItemTextInDoc } from '../crdt/docSchema';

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

describe('Real WebSocket Yjs Sync Integration', () => {
  let server: http.Server;
  let wss: WebSocketServer;
  let port = 0;
  const serverDoc = new Y.Doc();
  const conns = new Set<WebSocket>();

  beforeAll(async () => {
    serverDoc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const payload = encoding.toUint8Array(encoder);
      for (const c of conns) {
        if (c !== origin && c.readyState === WebSocket.OPEN) {
          c.send(payload);
        }
      }
    });

    server = http.createServer();
    wss = new WebSocketServer({ server });
    wss.on('connection', (ws) => {
      conns.add(ws);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, serverDoc);
      ws.send(encoding.toUint8Array(encoder));

      ws.on('message', (raw) => {
        const data = raw instanceof Uint8Array ? raw : new Uint8Array(Buffer.from(raw as ArrayBuffer));
        const decoder = decoding.createDecoder(data);
        const msgType = decoding.readVarUint(decoder);
        if (msgType === MESSAGE_SYNC) {
          const out = encoding.createEncoder();
          encoding.writeVarUint(out, MESSAGE_SYNC);
          syncProtocol.readSyncMessage(decoder, out, serverDoc, ws);
          if (encoding.length(out) > 1 && ws.readyState === WebSocket.OPEN) {
            ws.send(encoding.toUint8Array(out));
          }
        }
      });

      ws.on('close', () => conns.delete(ws));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          port = addr.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    for (const c of conns) c.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('syncs live, survives offline edits on both peers, and merges on reconnect over WebSocket', async () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const originA = Symbol('A');
    const originB = Symbol('B');

    let clientA = await connectClient(`ws://127.0.0.1:${port}/ws/room-test`, docA);
    let clientB = await connectClient(`ws://127.0.0.1:${port}/ws/room-test`, docB);

    const stickyId = createItemInDoc(
      docA,
      { id: 'ws-sticky', type: 'sticky', x: 50, y: 50, text: 'App Plan', createdBy: 'A' },
      originA
    );

    await new Promise((r) => setTimeout(r, 120));
    expect(readAllItems(docB).find((i) => i.id === stickyId)?.text).toBe('App Plan');

    // Both clients disconnect (offline)
    clientA.close();
    clientB.close();
    await new Promise((r) => setTimeout(r, 60));

    // Offline edits on the exact same sticky note
    updateItemTextInDoc(docA, stickyId, 'text', 'App Plan + Offline Sync', 'A', originA);
    updateItemTextInDoc(docB, stickyId, 'text', 'Urgent: App Plan', 'B', originB);

    // Reconnect both clients
    clientA = await connectClient(`ws://127.0.0.1:${port}/ws/room-test`, docA);
    clientB = await connectClient(`ws://127.0.0.1:${port}/ws/room-test`, docB);

    await new Promise((r) => setTimeout(r, 150));

    const textA = readAllItems(docA).find((i) => i.id === stickyId)?.text;
    const textB = readAllItems(docB).find((i) => i.id === stickyId)?.text;

    expect(textA).toBe('Urgent: App Plan + Offline Sync');
    expect(textB).toBe('Urgent: App Plan + Offline Sync');

    clientA.close();
    clientB.close();
  });
});
