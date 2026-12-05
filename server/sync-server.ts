import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { WebSocket, WebSocketServer } from 'ws';
import { recognizePenWithLlm, summarizeBoardWithLlm } from './aiProviders';
import {
  getClientIp,
  getTokenSecret,
  hashRoomPassword,
  isOriginAllowed,
  issueRoomToken,
  MalformedJsonError,
  PayloadTooLargeError,
  RateLimiter,
  readJsonBody,
  resolveSafePath,
  sanitizePresenceMember,
  sanitizeRoomName,
  setSecurityHeaders,
  verifyRoomPassword,
  verifyRoomToken,
} from './security';

const DEFAULT_PORT = Number(process.env.PORT || 4444);
const DEFAULT_DATA_DIR = path.resolve(process.cwd(), '.data', 'rooms');
const DEFAULT_DIST_DIR = path.resolve(process.cwd(), 'dist');

const MAX_AUTH_BODY_BYTES = 8 * 1024;
const MAX_TRANSLATE_BODY_BYTES = 16 * 1024;
const MAX_SUMMARY_BODY_BYTES = 128 * 1024;
const MAX_OCR_BODY_BYTES = 2 * 1024 * 1024;
const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_TRANSLATE_TEXT_LEN = 2000;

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

const SUPPORTED_LANGS = new Set(['en', 'hi', 'es', 'fr', 'de', 'ta', 'te', 'ja', 'zh-CN']);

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

export interface SyncServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  distDir?: string;
  authRateMax?: number;
  apiRateMax?: number;
}

export interface SyncServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  port: number;
  close: () => Promise<void>;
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

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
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

export function createSyncServer(options: SyncServerOptions = {}): {
  server: http.Server;
  wss: WebSocketServer;
  start: () => Promise<SyncServerHandle>;
  close: () => Promise<void>;
} {
  const port = options.port ?? DEFAULT_PORT;
  const host = options.host;
  const dataDir = path.resolve(options.dataDir ?? DEFAULT_DATA_DIR);
  const distDir = path.resolve(options.distDir ?? DEFAULT_DIST_DIR);
  const tokenSecret = getTokenSecret(dataDir);

  const authLimiter = new RateLimiter(60_000, options.authRateMax ?? 30);
  const apiLimiter = new RateLimiter(60_000, options.apiRateMax ?? 90);
  const wsConnLimiter = new RateLimiter(60_000, 120);

  const rooms = new Map<string, RoomState>();
  const isSocketAlive = new WeakMap<WebSocket, boolean>();
  const translationCache = new Map<string, { translated: string; sourceLang: string }>();

  const ensureDataDir = () => {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  };

  const getRoomSnapshotPath = (roomName: string): string => {
    const safe = resolveSafePath(dataDir, `${sanitizeRoomName(roomName)}.bin`);
    if (!safe) throw new Error('Invalid room snapshot path');
    return safe;
  };

  const getRoomMetaPath = (roomName: string): string => {
    const safe = resolveSafePath(dataDir, `${sanitizeRoomName(roomName)}.meta.json`);
    if (!safe) throw new Error('Invalid room metadata path');
    return safe;
  };

  const readRoomMeta = (roomName: string): RoomMetaFile | null => {
    const metaPath = getRoomMetaPath(roomName);
    if (!fs.existsSync(metaPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as RoomMetaFile;
    } catch {
      return null;
    }
  };

  const writeRoomMeta = (meta: RoomMetaFile): void => {
    ensureDataDir();
    fs.writeFileSync(getRoomMetaPath(meta.name), JSON.stringify(meta, null, 2), { mode: 0o600 });
  };

  const roomExists = (roomName: string): boolean => {
    const key = sanitizeRoomName(roomName);
    return (
      rooms.has(key) ||
      fs.existsSync(getRoomSnapshotPath(key)) ||
      fs.existsSync(getRoomMetaPath(key))
    );
  };

  const listLobbyRooms = (): Array<{
    name: string;
    members: number;
    locked: boolean;
    itemsCount: number;
  }> => {
    const names = new Set<string>(rooms.keys());
    if (fs.existsSync(dataDir)) {
      for (const file of fs.readdirSync(dataDir)) {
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
  };

  const persistRoomNow = (room: RoomState): void => {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    try {
      ensureDataDir();
      const state = Y.encodeStateAsUpdate(room.doc);
      fs.writeFileSync(getRoomSnapshotPath(room.name), Buffer.from(state));
    } catch (err) {
      console.error(`[sync-server] Failed saving room ${room.name}:`, err);
    }
  };

  const scheduleSave = (room: RoomState): void => {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
    }
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      persistRoomNow(room);
    }, 500);
  };

  const broadcastPresence = (room: RoomState): void => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_PRESENCE);
    encoding.writeVarString(encoder, JSON.stringify(getUniqueMembers(room)));
    const payload = encoding.toUint8Array(encoder);
    for (const conn of room.conns.keys()) {
      sendBinary(conn, payload);
    }
  };

  const getOrCreateRoom = (roomName: string): RoomState => {
    const key = sanitizeRoomName(roomName);
    const existing = rooms.get(key);
    if (existing) return existing;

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
  };

  const handleMessage = (ws: WebSocket, room: RoomState, data: Uint8Array): void => {
    try {
      if (data.byteLength === 0 || data.byteLength > MAX_WS_PAYLOAD_BYTES) return;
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
        if (update.byteLength <= 32 * 1024) {
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        }
      } else if (messageType === MESSAGE_PRESENCE) {
        const rawJson = decoding.readVarString(decoder);
        if (rawJson.length > 2048) return;
        const sanitized = sanitizePresenceMember(JSON.parse(rawJson));
        if (sanitized) {
          room.members.set(ws, sanitized);
          broadcastPresence(room);
        }
      }
    } catch {
      // Ignore malformed / corrupted WebSocket frames safely without crashing server
    }
  };

  const closeConnection = (ws: WebSocket, room: RoomState): void => {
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
      const leftoverIds = Array.from(room.awareness.getStates().keys());
      if (leftoverIds.length > 0) {
        awarenessProtocol.removeAwarenessStates(room.awareness, leftoverIds, 'room-empty');
      }
      persistRoomNow(room);
    }
  };

  const translateTextLive = async (
    text: string,
    tl: string
  ): Promise<{ translated: string | null; sourceLang: string; offline?: boolean }> => {
    const trimmed = text.trim().slice(0, MAX_TRANSLATE_TEXT_LEN);
    if (!trimmed || !SUPPORTED_LANGS.has(tl)) {
      return { translated: null, sourceLang: 'auto' };
    }

    const cacheKey = `${tl}::${trimmed}`;
    const cached = translationCache.get(cacheKey);
    if (cached) return cached;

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
        if (translationCache.size > 5000) translationCache.clear();
        const entry = { translated, sourceLang };
        translationCache.set(cacheKey, entry);
        return entry;
      }
      return { translated: null, sourceLang };
    } catch {
      return { translated: null, sourceLang: 'auto', offline: true };
    }
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        setSecurityHeaders(res);

        const originHeader = req.headers.origin;
        if (!isOriginAllowed(originHeader, req.headers.host)) {
          sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected.' });
          return;
        }

        if (originHeader) {
          res.setHeader('Access-Control-Allow-Origin', originHeader);
          res.setHeader('Vary', 'Origin');
        }
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const clientIp = getClientIp(req);

        if (reqUrl.pathname === '/api/rooms' && req.method === 'GET') {
          sendJson(res, 200, { rooms: listLobbyRooms() });
          return;
        }

        if (reqUrl.pathname === '/api/rooms/auth' && req.method === 'POST') {
          const limit = authLimiter.check(clientIp);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { ok: false, error: 'Too many authentication attempts. Please wait a moment.' },
              { 'Retry-After': String(limit.retryAfterSec) }
            );
            return;
          }

          let body: { mode?: unknown; room?: unknown; password?: unknown };
          try {
            body = await readJsonBody<typeof body>(req, MAX_AUTH_BODY_BYTES);
          } catch (err) {
            if (err instanceof PayloadTooLargeError) {
              sendJson(res, 413, { ok: false, error: 'Request payload too large.' });
              return;
            }
            if (err instanceof MalformedJsonError) {
              sendJson(res, 400, { ok: false, error: 'Malformed JSON body.' });
              return;
            }
            throw err;
          }

          if (typeof body.room !== 'string' || !body.room.trim()) {
            sendJson(res, 400, { ok: false, error: 'Please enter a valid room name.' });
            return;
          }

          if (body.mode !== undefined && body.mode !== 'create' && body.mode !== 'join') {
            sendJson(res, 400, { ok: false, error: 'Invalid mode. Expected "create" or "join".' });
            return;
          }

          const rawRoom = body.room.trim();
          if (rawRoom.length > 80 || rawRoom.includes('\0') || rawRoom.includes('..')) {
            sendJson(res, 400, { ok: false, error: 'Invalid room name.' });
            return;
          }

          const password = typeof body.password === 'string' ? body.password : '';
          if (password.length > 128) {
            sendJson(res, 400, { ok: false, error: 'Password exceeds maximum length (128).' });
            return;
          }

          const key = sanitizeRoomName(rawRoom);
          const mode = body.mode === 'join' ? 'join' : 'create';

          if (mode === 'create') {
            if (roomExists(key)) {
              const existing = getOrCreateRoom(key);
              if (existing.passwordHash || getUniqueMembers(existing).length > 0) {
                sendJson(res, 409, {
                  ok: false,
                  error: `Room "${key}" already exists. Switch to Join Room or pick a different name.`,
                });
                return;
              }
            }

            const hashed = hashRoomPassword(password);
            const room = getOrCreateRoom(key);
            room.passwordHash = hashed;
            room.createdAt = Date.now();
            writeRoomMeta({ name: key, passwordHash: hashed, createdAt: room.createdAt });

            sendJson(res, 200, {
              ok: true,
              room: key,
              locked: Boolean(hashed),
              token: hashed ? issueRoomToken(key, hashed, tokenSecret) : '',
            });
            return;
          }

          if (!roomExists(key)) {
            sendJson(res, 404, {
              ok: false,
              error: `Room "${key}" does not exist yet. Switch to Create Room to start it.`,
            });
            return;
          }

          const room = getOrCreateRoom(key);
          if (room.passwordHash && !verifyRoomPassword(password, room.passwordHash)) {
            sendJson(res, 401, { ok: false, error: 'Incorrect room password.' });
            return;
          }

          sendJson(res, 200, {
            ok: true,
            room: key,
            locked: Boolean(room.passwordHash),
            token: room.passwordHash ? issueRoomToken(key, room.passwordHash, tokenSecret) : '',
          });
          return;
        }

        if (
          reqUrl.pathname === '/api/translate' &&
          (req.method === 'GET' || req.method === 'POST')
        ) {
          const limit = apiLimiter.check(`tr:${clientIp}`);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { error: 'Rate limit exceeded for translation requests.' },
              { 'Retry-After': String(limit.retryAfterSec) }
            );
            return;
          }

          let text = reqUrl.searchParams.get('text') || '';
          let tl = reqUrl.searchParams.get('tl') || 'en';

          if (req.method === 'POST') {
            try {
              const body = await readJsonBody<{ text?: unknown; tl?: unknown }>(
                req,
                MAX_TRANSLATE_BODY_BYTES
              );
              if (body.text !== undefined && typeof body.text !== 'string') {
                sendJson(res, 400, { error: 'Field "text" must be a string.' });
                return;
              }
              if (body.tl !== undefined && typeof body.tl !== 'string') {
                sendJson(res, 400, { error: 'Field "tl" must be a string.' });
                return;
              }
              if (typeof body.text === 'string') text = body.text;
              if (typeof body.tl === 'string') tl = body.tl;
            } catch (err) {
              if (err instanceof PayloadTooLargeError) {
                sendJson(res, 413, { error: 'Translation payload too large.' });
                return;
              }
              sendJson(res, 400, { error: 'Malformed JSON body.' });
              return;
            }
          }

          if (!SUPPORTED_LANGS.has(tl)) {
            sendJson(res, 400, { error: 'Unsupported target language.' });
            return;
          }

          const result = await translateTextLive(text, tl);
          sendJson(res, 200, result);
          return;
        }

        if (reqUrl.pathname === '/api/recognize-pen' && req.method === 'POST') {
          const limit = apiLimiter.check(`ocr:${clientIp}`);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { error: 'Rate limit exceeded for OCR requests.' },
              { 'Retry-After': String(limit.retryAfterSec) }
            );
            return;
          }

          let body: { clusters?: unknown };
          try {
            body = await readJsonBody<{ clusters?: unknown }>(req, MAX_OCR_BODY_BYTES);
          } catch (err) {
            if (err instanceof PayloadTooLargeError) {
              sendJson(res, 413, { error: 'OCR payload too large.' });
              return;
            }
            sendJson(res, 400, { error: 'Malformed JSON body.' });
            return;
          }

          if (!Array.isArray(body.clusters)) {
            sendJson(res, 400, { error: 'Expected "clusters" array.' });
            return;
          }

          const clusters = body.clusters
            .filter(
              (c): c is { id: string; imageDataUrl: string } =>
                Boolean(c) &&
                typeof (c as { id?: unknown }).id === 'string' &&
                typeof (c as { imageDataUrl?: unknown }).imageDataUrl === 'string' &&
                (c as { imageDataUrl: string }).imageDataUrl.startsWith('data:image/png;base64,') &&
                (c as { imageDataUrl: string }).imageDataUrl.length < 450_000
            )
            .slice(0, 8);

          const result = await recognizePenWithLlm(clusters);
          sendJson(res, 200, result);
          return;
        }

        if (reqUrl.pathname === '/api/summarize' && req.method === 'POST') {
          const limit = apiLimiter.check(`sum:${clientIp}`);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { error: 'Rate limit exceeded for summary requests.' },
              { 'Retry-After': String(limit.retryAfterSec) }
            );
            return;
          }

          let payload: unknown;
          try {
            payload = await readJsonBody(req, MAX_SUMMARY_BODY_BYTES);
          } catch (err) {
            if (err instanceof PayloadTooLargeError) {
              sendJson(res, 413, { error: 'Summary payload too large.' });
              return;
            }
            sendJson(res, 400, { error: 'Malformed JSON body.' });
            return;
          }

          const llmResult = await summarizeBoardWithLlm(payload);
          sendJson(res, 200, llmResult);
          return;
        }

        if (reqUrl.pathname === '/health' && req.method === 'GET') {
          let totalConnections = 0;
          const activeRooms: Record<string, { connections: number; awareness: number }> = {};
          for (const [name, room] of rooms.entries()) {
            totalConnections += room.conns.size;
            activeRooms[name] = {
              connections: room.conns.size,
              awareness: room.awareness.getStates().size,
            };
          }
          sendJson(res, 200, {
            status: 'ok',
            totalConnections,
            rooms: activeRooms,
            timestamp: Date.now(),
          });
          return;
        }

        // Serve built Vite frontend (`dist/`) safely against path traversal
        if (
          reqUrl.pathname.includes('..') ||
          reqUrl.pathname.includes('\0') ||
          reqUrl.pathname.includes('\\')
        ) {
          sendJson(res, 403, { error: 'Forbidden path.' });
          return;
        }

        if (fs.existsSync(distDir)) {
          const cleanPath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
          const candidate = resolveSafePath(distDir, cleanPath);
          if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            const ext = path.extname(candidate).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
            fs.createReadStream(candidate).pipe(res);
            return;
          }
          const indexHtml = path.join(distDir, 'index.html');
          if (fs.existsSync(indexHtml)) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            fs.createReadStream(indexHtml).pipe(res);
            return;
          }
        }

        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('PulseCanvas Yjs Sync Server Running');
      } catch (err) {
        console.error('[sync-server] HTTP request error:', err);
        if (!res.headersSent) {
          sendJson(res, 500, { error: 'Internal server error' });
        }
      }
    })();
  });

  const wss = new WebSocketServer({
    server,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    verifyClient: (info, done) => {
      if (!isOriginAllowed(info.origin, info.req.headers.host)) {
        done(false, 403, 'Origin not allowed');
        return;
      }
      const limit = wsConnLimiter.check(getClientIp(info.req));
      if (!limit.allowed) {
        done(false, 429, 'Too many WebSocket connections');
        return;
      }
      done(true);
    },
  });

  // Heartbeat removes dropped Wi-Fi / half-open sockets within ~5-10s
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
    if (
      room.passwordHash &&
      !verifyRoomToken(authToken, room.name, room.passwordHash, tokenSecret)
    ) {
      ws.close(4001, 'Unauthorized room password');
      return;
    }

    room.conns.set(ws, new Set());

    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, room.doc);
    sendBinary(ws, encoding.toUint8Array(syncEncoder));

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

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer);
    for (const room of rooms.values()) {
      for (const ws of Array.from(room.conns.keys())) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      persistRoomNow(room);
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  const start = async (): Promise<SyncServerHandle> => {
    await new Promise<void>((resolve) => {
      const onListen = () => {
        const addr = server.address();
        const boundPort = addr && typeof addr === 'object' ? addr.port : port;
        if (options.port === undefined) {
          console.log(
            `[sync-server] PulseCanvas Yjs WebSocket server listening on http://localhost:${boundPort}`
          );
        }
        resolve();
      };
      if (host) {
        server.listen(port, host, onListen);
      } else {
        server.listen(port, onListen);
      }
    });
    const addr = server.address();
    const boundPort = addr && typeof addr === 'object' ? addr.port : port;
    return { server, wss, port: boundPort, close };
  };

  return { server, wss, start, close };
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void createSyncServer().start();
}
