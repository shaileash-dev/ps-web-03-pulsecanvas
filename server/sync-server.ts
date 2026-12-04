import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const PORT = Number(process.env.PORT || 4444);
const DATA_DIR = path.resolve(process.cwd(), '.data', 'rooms');
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_PRESENCE = 2;

interface PresenceMember {
  id: string;
  name: string;
  color: string;
  lang?: string;
}

interface RoomState {
  name: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, Set<number>>;
  members: Map<WebSocket, PresenceMember>;
  passwordHash: string | null;
  createdAt: number;
  saveTimer: NodeJS.Timeout | null;
}

interface RoomMetaFile {
  name: string;
  passwordHash: string | null;
  createdAt: number;
}

function hashPassword(password: string): string | null {
  const trimmed = password.trim();
  if (!trimmed) return null;
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

function getUniqueMembers(room: RoomState): PresenceMember[] {
  const byId = new Map<string, PresenceMember>();
  for (const [ws, member] of room.members.entries()) {
    if (ws.readyState === WebSocket.OPEN && member && member.id) {
      byId.set(member.id, member);
    }
  }
  return Array.from(byId.values());
}

function broadcastPresence(room: RoomState): void {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_PRESENCE);
  encoding.writeVarString(encoder, JSON.stringify(getUniqueMembers(room)));
  const payload = encoding.toUint8Array(encoder);
  for (const conn of room.conns.keys()) {
    sendBinary(conn, payload);
  }
}

const rooms = new Map<string, RoomState>();
const isSocketAlive = new WeakMap<WebSocket, boolean>();
const translationCache = new Map<string, { translated: string; sourceLang: string }>();

const SUPPORTED_LANGS = new Set([
  'en',
  'hi',
  'es',
  'fr',
  'de',
  'ta',
  'te',
  'ja',
  'zh-CN',
]);

async function translateTextLive(
  text: string,
  tl: string
): Promise<{ translated: string | null; sourceLang: string; offline?: boolean }> {
  const trimmed = text.trim();
  if (!trimmed || !SUPPORTED_LANGS.has(tl)) {
    return { translated: null, sourceLang: 'auto' };
  }

  const cacheKey = `${tl}::${trimmed}`;
  const cached = translationCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const apiUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      tl
    )}&dt=t&q=${encodeURIComponent(trimmed)}`;
    const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(3500) });
    if (!resp.ok) {
      return { translated: null, sourceLang: 'auto', offline: true };
    }
    const json = (await resp.json()) as unknown[];
    const segments = Array.isArray(json[0]) ? (json[0] as unknown[][]) : [];
    const translated = segments
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');
    const sourceLang = typeof json[2] === 'string' ? json[2] : 'auto';

    if (translated) {
      if (translationCache.size > 5000) {
        translationCache.clear();
      }
      const entry = { translated, sourceLang };
      translationCache.set(cacheKey, entry);
      return entry;
    }
    return { translated: null, sourceLang };
  } catch {
    return { translated: null, sourceLang: 'auto', offline: true };
  }
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sanitizeRoomName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || 'default-studio';
}

function getRoomSnapshotPath(roomName: string): string {
  return path.join(DATA_DIR, `${sanitizeRoomName(roomName)}.bin`);
}

function getRoomMetaPath(roomName: string): string {
  return path.join(DATA_DIR, `${sanitizeRoomName(roomName)}.meta.json`);
}

function readRoomMeta(roomName: string): RoomMetaFile | null {
  const metaPath = getRoomMetaPath(roomName);
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as RoomMetaFile;
  } catch {
    return null;
  }
}

function writeRoomMeta(meta: RoomMetaFile): void {
  ensureDataDir();
  fs.writeFileSync(getRoomMetaPath(meta.name), JSON.stringify(meta, null, 2));
}

function roomExists(roomName: string): boolean {
  const key = sanitizeRoomName(roomName);
  return (
    rooms.has(key) ||
    fs.existsSync(getRoomSnapshotPath(key)) ||
    fs.existsSync(getRoomMetaPath(key))
  );
}

function listLobbyRooms(): Array<{
  name: string;
  members: number;
  locked: boolean;
  itemsCount: number;
}> {
  const names = new Set<string>(rooms.keys());
  if (fs.existsSync(DATA_DIR)) {
    for (const file of fs.readdirSync(DATA_DIR)) {
      if (file.endsWith('.bin')) {
        names.add(file.slice(0, -4));
      } else if (file.endsWith('.meta.json')) {
        names.add(file.slice(0, -10));
      }
    }
  }

  const list: Array<{ name: string; members: number; locked: boolean; itemsCount: number }> = [];
  for (const name of names) {
    const active = rooms.get(name);
    const meta = active ? null : readRoomMeta(name);
    const locked = active ? Boolean(active.passwordHash) : Boolean(meta?.passwordHash);
    const members = active ? getUniqueMembers(active).length : 0;
    const itemsCount = active ? active.doc.getMap('items').size : 0;
    list.push({ name, members, locked, itemsCount });
  }

  list.sort((a, b) => b.members - a.members || a.name.localeCompare(b.name));
  return list;
}

function scheduleSave(room: RoomState): void {
  if (room.saveTimer) {
    clearTimeout(room.saveTimer);
  }
  room.saveTimer = setTimeout(() => {
    room.saveTimer = null;
    try {
      ensureDataDir();
      const state = Y.encodeStateAsUpdate(room.doc);
      fs.writeFileSync(getRoomSnapshotPath(room.name), Buffer.from(state));
    } catch (err) {
      console.error(`[sync-server] Failed saving room ${room.name}:`, err);
    }
  }, 500);
}

function sendBinary(ws: WebSocket, message: Uint8Array): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(message, (err) => {
      if (err) {
        console.error('[sync-server] WebSocket send error:', err);
      }
    });
  }
}

function getOrCreateRoom(roomName: string): RoomState {
  const key = sanitizeRoomName(roomName);
  const existing = rooms.get(key);
  if (existing) {
    return existing;
  }

  const doc = new Y.Doc();
  const snapshotPath = getRoomSnapshotPath(key);
  if (fs.existsSync(snapshotPath)) {
    try {
      const data = fs.readFileSync(snapshotPath);
      if (data.byteLength > 0) {
        Y.applyUpdate(doc, new Uint8Array(data), 'disk-restore');
      }
    } catch (err) {
      console.error(`[sync-server] Failed restoring room ${key}:`, err);
    }
  }

  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);

  const meta = readRoomMeta(key);
  const room: RoomState = {
    name: key,
    doc,
    awareness,
    conns: new Map(),
    members: new Map(),
    passwordHash: meta?.passwordHash ?? null,
    createdAt: meta?.createdAt ?? Date.now(),
    saveTimer: null,
  };

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const payload = encoding.toUint8Array(encoder);

    for (const conn of room.conns.keys()) {
      if (conn !== origin) {
        sendBinary(conn, payload);
      }
    }

    if (origin !== 'disk-restore') {
      scheduleSave(room);
    }
  });

  awareness.on(
    'update',
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown
    ) => {
      const changedClients = added.concat(updated, removed);
      if (origin instanceof WebSocket) {
        const controlledIds = room.conns.get(origin);
        if (controlledIds) {
          for (const id of added) controlledIds.add(id);
          for (const id of removed) controlledIds.delete(id);
        }
      }

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
      );
      const payload = encoding.toUint8Array(encoder);

      for (const conn of room.conns.keys()) {
        if (conn !== origin) {
          sendBinary(conn, payload);
        }
      }
    }
  );

  rooms.set(key, room);
  return room;
}

function handleMessage(ws: WebSocket, room: RoomState, data: Uint8Array): void {
  try {
    const decoder = decoding.createDecoder(data);
    const messageType = decoding.readVarUint(decoder);

    if (messageType === MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
      if (encoding.length(encoder) > 1) {
        sendBinary(ws, encoding.toUint8Array(encoder));
      }
    } else if (messageType === MESSAGE_AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
    } else if (messageType === MESSAGE_PRESENCE) {
      const rawJson = decoding.readVarString(decoder);
      const member = JSON.parse(rawJson) as PresenceMember;
      if (member && typeof member.id === 'string' && typeof member.name === 'string') {
        room.members.set(ws, member);
        broadcastPresence(room);
      }
    }
  } catch (err) {
    console.error(`[sync-server] Error handling message in room ${room.name}:`, err);
  }
}

function closeConnection(ws: WebSocket, room: RoomState): void {
  const controlledIds = room.conns.get(ws);
  const hadMember = room.members.delete(ws);
  room.conns.delete(ws);

  if (controlledIds && controlledIds.size > 0) {
    awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlledIds), null);
  }

  if (hadMember) {
    broadcastPresence(room);
  }

  if (room.conns.size === 0) {
    // Ensure no stale awareness entries linger in an empty room
    const leftoverIds = Array.from(room.awareness.getStates().keys());
    if (leftoverIds.length > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, leftoverIds, 'room-empty');
    }

    // Persist immediately when last peer leaves
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    try {
      ensureDataDir();
      const state = Y.encodeStateAsUpdate(room.doc);
      fs.writeFileSync(getRoomSnapshotPath(room.name), Buffer.from(state));
    } catch (err) {
      console.error(`[sync-server] Failed final save for ${room.name}:`, err);
    }
  }
}

const server = http.createServer((req, res) => {
  void (async () => {
    try {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

      if (reqUrl.pathname === '/api/rooms' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ rooms: listLobbyRooms() }));
        return;
      }

      if (reqUrl.pathname === '/api/rooms/auth' && req.method === 'POST') {
        let body: { mode?: string; room?: string; password?: string } = {};
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          // ignore
        }

        const rawRoom = (body.room || '').trim();
        if (!rawRoom) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Please enter a room name.' }));
          return;
        }

        const key = sanitizeRoomName(rawRoom);
        const mode = body.mode === 'join' ? 'join' : 'create';
        const password = typeof body.password === 'string' ? body.password : '';
        const providedHash = hashPassword(password);

        if (mode === 'create') {
          if (roomExists(key)) {
            const existing = getOrCreateRoom(key);
            if (existing.passwordHash || getUniqueMembers(existing).length > 0) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: `Room "${key}" already exists. Switch to Join Room or pick a different name.`,
                })
              );
              return;
            }
          }
          const room = getOrCreateRoom(key);
          room.passwordHash = providedHash;
          room.createdAt = Date.now();
          writeRoomMeta({
            name: key,
            passwordHash: providedHash,
            createdAt: room.createdAt,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              room: key,
              locked: Boolean(providedHash),
              token: providedHash || '',
            })
          );
          return;
        }

        // Join mode
        if (!roomExists(key)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: false,
              error: `Room "${key}" does not exist yet. Switch to Create Room to start it.`,
            })
          );
          return;
        }

        const room = getOrCreateRoom(key);
        if (room.passwordHash && providedHash !== room.passwordHash) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Incorrect room password.' }));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            room: key,
            locked: Boolean(room.passwordHash),
            token: room.passwordHash || '',
          })
        );
        return;
      }

      if (reqUrl.pathname === '/api/translate') {
        let text = reqUrl.searchParams.get('text') || '';
        let tl = reqUrl.searchParams.get('tl') || 'en';

        if (req.method === 'POST') {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              text?: string;
              tl?: string;
            };
            if (typeof body.text === 'string') text = body.text;
            if (typeof body.tl === 'string') tl = body.tl;
          } catch {
            // ignore invalid json
          }
        }

        const result = await translateTextLive(text, tl);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
        return;
      }

      if (reqUrl.pathname === '/api/recognize-pen' && req.method === 'POST') {
        let clusters: Array<{ id?: string; imageDataUrl?: string }> = [];
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            clusters?: Array<{ id?: string; imageDataUrl?: string }>;
          };
          if (Array.isArray(body.clusters)) {
            clusters = body.clusters
              .filter(
                (c) =>
                  typeof c.id === 'string' &&
                  typeof c.imageDataUrl === 'string' &&
                  c.imageDataUrl.startsWith('data:image/png;base64,') &&
                  c.imageDataUrl.length < 450_000
              )
              .slice(0, 8);
          }
        } catch {
          clusters = [];
        }

        const geminiKey = process.env.GEMINI_API_KEY || '';
        const openaiKey = process.env.OPENAI_API_KEY || '';
        let ocrResult: { usedLlm: boolean; results: Array<{ id: string; text: string }> } = {
          usedLlm: false,
          results: [],
        };

        if (clusters.length > 0 && geminiKey) {
          try {
            const parts: Array<Record<string, unknown>> = [
              {
                text:
                  'Read the handwritten words or short labels in each numbered whiteboard crop below. ' +
                  'Return strict JSON `{ "results": [{ "id": string, "text": string }] }`. ' +
                  'Use exact transcribed text if legible, or "" if it is only a simple shape/line.',
              },
            ];
            for (const cl of clusters) {
              const b64 = cl.imageDataUrl!.split(',')[1];
              parts.push({ text: `Cluster ID: ${cl.id}` });
              parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
            }

            const resp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
                geminiKey
              )}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts }],
                  generationConfig: { responseMimeType: 'application/json' },
                }),
                signal: AbortSignal.timeout(7000),
              }
            );
            if (resp.ok) {
              const data = (await resp.json()) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              };
              const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
              if (text) {
                const parsed = JSON.parse(text) as { results?: Array<{ id?: string; text?: string }> };
                if (Array.isArray(parsed.results)) {
                  ocrResult = {
                    usedLlm: true,
                    results: parsed.results
                      .filter((r): r is { id: string; text: string } => typeof r.id === 'string' && typeof r.text === 'string')
                      .map((r) => ({ id: r.id, text: r.text.trim() })),
                  };
                }
              }
            }
          } catch {
            // fall through cleanly to client OCR
          }
        } else if (clusters.length > 0 && openaiKey) {
          try {
            const content: Array<Record<string, unknown>> = [
              {
                type: 'text',
                text:
                  'Transcribe any handwritten words or short labels in each labeled whiteboard crop. ' +
                  'Return strict JSON `{ "results": [{ "id": string, "text": string }] }`, with "" for plain scribbles.',
              },
            ];
            for (const cl of clusters) {
              content.push({ type: 'text', text: `Cluster ID: ${cl.id}` });
              content.push({ type: 'image_url', image_url: { url: cl.imageDataUrl } });
            }

            const resp = await fetch('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${openaiKey}`,
              },
              body: JSON.stringify({
                model: 'gpt-4o-mini',
                response_format: { type: 'json_object' },
                messages: [{ role: 'user', content }],
              }),
              signal: AbortSignal.timeout(7000),
            });
            if (resp.ok) {
              const data = (await resp.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
              };
              const text = data.choices?.[0]?.message?.content;
              if (text) {
                const parsed = JSON.parse(text) as { results?: Array<{ id?: string; text?: string }> };
                if (Array.isArray(parsed.results)) {
                  ocrResult = {
                    usedLlm: true,
                    results: parsed.results
                      .filter((r): r is { id: string; text: string } => typeof r.id === 'string' && typeof r.text === 'string')
                      .map((r) => ({ id: r.id, text: r.text.trim() })),
                  };
                }
              }
            }
          } catch {
            // fall through cleanly to client OCR
          }
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(ocrResult));
        return;
      }

      if (reqUrl.pathname === '/api/summarize' && req.method === 'POST') {
        let payload: unknown = {};
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          // ignore
        }

        const geminiKey = process.env.GEMINI_API_KEY || '';
        const openaiKey = process.env.OPENAI_API_KEY || '';

        const prompt =
          'Summarize this collaborative visual workspace JSON into strict JSON with keys ' +
          '`headline` (string, max 14 words), `overview` (string, 2 crisp sentences), and ' +
          '`actionItems` (array of up to 6 concise strings). Workspace data:\n' +
          JSON.stringify(payload).slice(0, 6000);

        let llmResult: { usedLlm: boolean; headline?: string; overview?: string; actionItems?: string[] } = {
          usedLlm: false,
        };

        if (geminiKey) {
          try {
            const resp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
                geminiKey
              )}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: prompt }] }],
                  generationConfig: { responseMimeType: 'application/json' },
                }),
                signal: AbortSignal.timeout(6000),
              }
            );
            if (resp.ok) {
              const data = (await resp.json()) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              };
              const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
              if (text) {
                const parsed = JSON.parse(text) as {
                  headline?: string;
                  overview?: string;
                  actionItems?: string[];
                };
                if (parsed.overview) {
                  llmResult = { usedLlm: true, ...parsed };
                }
              }
            }
          } catch {
            // fallback to smart-local
          }
        } else if (openaiKey) {
          try {
            const resp = await fetch('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${openaiKey}`,
              },
              body: JSON.stringify({
                model: 'gpt-4o-mini',
                response_format: { type: 'json_object' },
                messages: [{ role: 'user', content: prompt }],
              }),
              signal: AbortSignal.timeout(6000),
            });
            if (resp.ok) {
              const data = (await resp.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
              };
              const text = data.choices?.[0]?.message?.content;
              if (text) {
                const parsed = JSON.parse(text) as {
                  headline?: string;
                  overview?: string;
                  actionItems?: string[];
                };
                if (parsed.overview) {
                  llmResult = { usedLlm: true, ...parsed };
                }
              }
            }
          } catch {
            // fallback to smart-local
          }
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(llmResult));
        return;
      }

      if (reqUrl.pathname === '/health') {
        let totalConnections = 0;
        const activeRooms: Record<string, { connections: number; awareness: number }> = {};
        for (const [name, room] of rooms.entries()) {
          totalConnections += room.conns.size;
          activeRooms[name] = {
            connections: room.conns.size,
            awareness: room.awareness.getStates().size,
          };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            totalConnections,
            rooms: activeRooms,
            timestamp: Date.now(),
          })
        );
        return;
      }

      // Serve built Vite frontend (`dist/`) in production so one public URL hosts UI + API + WebSockets
      if (fs.existsSync(DIST_DIR)) {
        const cleanPath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
        const candidate = path.resolve(DIST_DIR, cleanPath.replace(/^\/+/, ''));
        if (candidate.startsWith(DIST_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const ext = path.extname(candidate).toLowerCase();
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          fs.createReadStream(candidate).pipe(res);
          return;
        }
        const indexHtml = path.join(DIST_DIR, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          fs.createReadStream(indexHtml).pipe(res);
          return;
        }
      }

      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('PulseCanvas Yjs Sync Server Running');
    } catch (err) {
      console.error('[sync-server] HTTP request error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      }
    }
  })();
});

const wss = new WebSocketServer({ server });

// Heartbeat removes dropped Wi-Fi / half-open sockets within ~5-10s so online peer counts stay accurate
const heartbeatTimer = setInterval(() => {
  for (const room of rooms.values()) {
    for (const ws of Array.from(room.conns.keys())) {
      try {
        if (isSocketAlive.get(ws) === false) {
          ws.terminate();
          closeConnection(ws, room);
          continue;
        }
        isSocketAlive.set(ws, false);
        if (ws.readyState === WebSocket.OPEN) {
          ws.ping();
        }
      } catch {
        closeConnection(ws, room);
      }
    }
  }
}, 5000);

wss.on('close', () => {
  clearInterval(heartbeatTimer);
});

wss.on('connection', (ws, req) => {
  isSocketAlive.set(ws, true);
  ws.on('pong', () => {
    isSocketAlive.set(ws, true);
  });

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let roomParam = reqUrl.searchParams.get('room') || '';
  if (!roomParam) {
    const pathname = reqUrl.pathname.replace(/^\/ws\/?/, '').replace(/^\/+/, '');
    roomParam = pathname || 'mobile-app-sprint';
  }
  const authToken = reqUrl.searchParams.get('token') || '';

  const room = getOrCreateRoom(roomParam);
  if (room.passwordHash && authToken !== room.passwordHash) {
    ws.close(4001, 'Unauthorized room password');
    return;
  }
  room.conns.set(ws, new Set());

  // Send SyncStep1 so client replies with missing updates and requests ours
  const syncEncoder = encoding.createEncoder();
  encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(syncEncoder, room.doc);
  sendBinary(ws, encoding.toUint8Array(syncEncoder));

  // Send existing awareness states (other active teammates)
  const awarenessStates = room.awareness.getStates();
  if (awarenessStates.size > 0) {
    const awarenessEncoder = encoding.createEncoder();
    encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      awarenessEncoder,
      awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys()))
    );
    sendBinary(ws, encoding.toUint8Array(awarenessEncoder));
  }

  // Send authoritative presence list for this room
  const presenceEncoder = encoding.createEncoder();
  encoding.writeVarUint(presenceEncoder, MESSAGE_PRESENCE);
  encoding.writeVarString(presenceEncoder, JSON.stringify(getUniqueMembers(room)));
  sendBinary(ws, encoding.toUint8Array(presenceEncoder));

  ws.on('message', (rawData) => {
    const uint8 =
      rawData instanceof Uint8Array
        ? rawData
        : Array.isArray(rawData)
          ? new Uint8Array(Buffer.concat(rawData))
          : new Uint8Array(rawData as ArrayBuffer);
    handleMessage(ws, room, uint8);
  });

  ws.on('close', () => {
    closeConnection(ws, room);
  });

  ws.on('error', () => {
    closeConnection(ws, room);
  });
});

server.listen(PORT, () => {
  console.log(`[sync-server] PulseCanvas Yjs WebSocket server listening on http://localhost:${PORT}`);
});
