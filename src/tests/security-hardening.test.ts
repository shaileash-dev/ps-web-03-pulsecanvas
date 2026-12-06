import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyncServer, SyncServerHandle } from '../../server/sync-server';
import {
  hashRoomPassword,
  isOriginAllowed,
  issueRoomToken,
  RateLimiter,
  resolveSafePath,
  sanitizePresenceMember,
  verifyRoomPassword,
  verifyRoomToken,
} from '../../server/security';
import { buildPrintableReportHtml } from '../export/exporters';
import type { BoardSummary } from '../ai/summarizer';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Security Primitives & Hardening Suite', () => {
  it('blocks directory traversal paths cleanly in resolveSafePath', () => {
    const base = '/tmp/pulsecanvas-dist';
    expect(resolveSafePath(base, '/index.html')).toBe(path.resolve(base, 'index.html'));
    expect(resolveSafePath(base, '../../etc/passwd')).toBeNull();
    expect(resolveSafePath(base, '../secret.txt')).toBeNull();
    expect(resolveSafePath(base, 'assets/app\0.js')).toBeNull();
  });

  it('hashes passwords with scrypt and validates HMAC room tokens timing-safely', () => {
    const hash = hashRoomPassword('hunter2-studio');
    expect(hash).toBeTruthy();
    expect(hash!.startsWith('scrypt:')).toBe(true);
    expect(verifyRoomPassword('hunter2-studio', hash)).toBe(true);
    expect(verifyRoomPassword('wrong-pass', hash)).toBe(false);

    const secret = 'test-secret-0123456789abcdef';
    const token = issueRoomToken('war-room', hash, secret);
    expect(verifyRoomToken(token, 'war-room', hash, secret)).toBe(true);
    // Reject token minted for a different room or using raw hash instead of signed token
    expect(verifyRoomToken(token, 'other-room', hash, secret)).toBe(false);
    expect(verifyRoomToken(hash!, 'war-room', hash, secret)).toBe(false);
  });

  it('validates HTTP/WS origins and clamps presence metadata', () => {
    expect(isOriginAllowed(undefined, 'localhost:4001')).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', 'localhost:4001')).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:4001', '127.0.0.1:4001')).toBe(true);
    expect(isOriginAllowed('https://attacker.example', 'localhost:4001')).toBe(false);

    const member = sanitizePresenceMember({
      id: 'u-1',
      name: '  Archer   Queen '.repeat(4),
      color: 'javascript:alert(1)',
      lang: 'es-ES',
    });
    expect(member).not.toBeNull();
    expect(member!.name.length).toBeLessThanOrEqual(32);
    expect(member!.color).toBe('#38BDF8');
    expect(member!.lang).toBe('es-ES');
  });

  it('enforces sliding-window RateLimiter caps accurately', () => {
    const limiter = new RateLimiter(10_000, 3);
    expect(limiter.check('ip1', 1000).allowed).toBe(true);
    expect(limiter.check('ip1', 2000).allowed).toBe(true);
    expect(limiter.check('ip1', 3000).allowed).toBe(true);
    const blocked = limiter.check('ip1', 4000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(limiter.check('ip2', 4000).allowed).toBe(true);
  });

  it('strips untrusted image URLs and embeds CSP in printable HTML reports', () => {
    const sampleSummary: BoardSummary = {
      mode: 'smart-local',
      headline: 'Sprint Planning Board',
      overview: 'Plan tasks cleanly.',
      stats: {
        total: 2,
        frames: 1,
        stickies: 1,
        shapes: 0,
        connectors: 0,
        penStrokes: 0,
        penNotes: 0,
      },
      sections: [],
      ungrouped: [],
      handwrittenNotes: [],
      flows: [],
      actionItems: ['Ship audit'],
      contributors: ['Alex'],
      generatedAt: Date.now(),
      markdown: '# Sprint Planning Board',
    };

    const html = buildPrintableReportHtml(
      sampleSummary,
      '<script>alert(1)</script>',
      'javascript:alert(document.cookie)'
    );

    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('javascript:alert');
    expect(html).not.toContain('<img');
  });
});

describe('SyncServer HTTP & WebSocket Security Integration', () => {
  let tmpDataDir: string;
  let tmpDistDir: string;
  let handle: SyncServerHandle;
  let baseUrl: string;
  let wsBaseUrl: string;

  beforeAll(async () => {
    tmpDataDir = makeTmpDir('pc-sec-data-');
    tmpDistDir = makeTmpDir('pc-sec-dist-');
    fs.writeFileSync(path.join(tmpDistDir, 'index.html'), '<html><body>OK</body></html>');

    const srv = createSyncServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDataDir,
      distDir: tmpDistDir,
      authRateMax: 12,
      apiRateMax: 20,
    });
    handle = await srv.start();
    baseUrl = `http://127.0.0.1:${handle.port}`;
    wsBaseUrl = `ws://127.0.0.1:${handle.port}`;
  });

  afterAll(async () => {
    await handle.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(tmpDistDir, { recursive: true, force: true });
  });

  it('sets HTTP security headers and rejects path traversal and untrusted origins', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

    const evilOriginRes = await fetch(`${baseUrl}/api/rooms`, {
      headers: { Origin: 'https://evil-site.example' },
    });
    expect(evilOriginRes.status).toBe(403);

    const traversalRes = await fetch(`${baseUrl}/..%2F..%2Fetc%2Fpasswd`);
    expect(traversalRes.status).toBe(403);
  });

  it('rejects malformed JSON, invalid types, and oversized payloads (400 / 413)', async () => {
    const badJsonRes = await fetch(`${baseUrl}/api/rooms/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"mode":"create", invalid-json',
    });
    expect(badJsonRes.status).toBe(400);

    const badTypeRes = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 12345, tl: 'es' }),
    });
    expect(badTypeRes.status).toBe(400);

    const badLangRes = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello', tl: 'xx-invalid' }),
    });
    expect(badLangRes.status).toBe(400);

    const hugeText = 'A'.repeat(20_000);
    const tooLargeRes = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: hugeText, tl: 'es' }),
    });
    expect(tooLargeRes.status).toBe(413);
  });

  it('enforces password authentication, HMAC tokens, and origin checks on WebSocket upgrades', async () => {
    const createRes = await fetch(`${baseUrl}/api/rooms/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'create', room: 'vault-alpha', password: 'secret-room-key' }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { ok: boolean; token: string; locked: boolean };
    expect(created.ok).toBe(true);
    expect(created.locked).toBe(true);
    expect(created.token.length).toBeGreaterThan(20);

    // Wrong password rejected with 401
    const wrongPassRes = await fetch(`${baseUrl}/api/rooms/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'join', room: 'vault-alpha', password: 'wrong' }),
    });
    expect(wrongPassRes.status).toBe(401);

    // Missing token closes WebSocket with 4001
    const noTokenCloseCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/vault-alpha`);
      ws.on('close', (code) => resolve(code));
    });
    expect(noTokenCloseCode).toBe(4001);

    // Spoofed token closes WebSocket with 4001
    const spoofCloseCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/vault-alpha?token=bad-token`);
      ws.on('close', (code) => resolve(code));
    });
    expect(spoofCloseCode).toBe(4001);

    // Valid token connects cleanly
    const validOpened = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(
        `${wsBaseUrl}/ws/vault-alpha?token=${encodeURIComponent(created.token)}`
      );
      ws.on('open', () => {
        ws.close();
        resolve(true);
      });
      ws.on('close', () => resolve(false));
    });
    expect(validOpened).toBe(true);

    // Untrusted Origin header on WS handshake fails
    const badWsOriginRejected = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(
        `${wsBaseUrl}/ws/vault-alpha?token=${encodeURIComponent(created.token)}`,
        {
          headers: { Origin: 'https://evil-site.example' },
        }
      );
      ws.on('error', () => resolve(true));
      ws.on('open', () => {
        ws.close();
        resolve(false);
      });
    });
    expect(badWsOriginRejected).toBe(true);
  });

  it('returns 429 Too Many Requests when /api/rooms/auth rate limit is exceeded', async () => {
    const tightData = makeTmpDir('pc-rl-data-');
    const tightDist = makeTmpDir('pc-rl-dist-');
    const srv = createSyncServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tightData,
      distDir: tightDist,
      authRateMax: 3,
    });
    const tightHandle = await srv.start();
    try {
      const url = `http://127.0.0.1:${tightHandle.port}/api/rooms/auth`;
      for (let i = 0; i < 3; i++) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'join', room: 'nonexistent-room' }),
        });
        expect(res.status).toBe(404);
      }
      const throttled = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'join', room: 'nonexistent-room' }),
      });
      expect(throttled.status).toBe(429);
      expect(Number(throttled.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      await tightHandle.close();
      fs.rmSync(tightData, { recursive: true, force: true });
      fs.rmSync(tightDist, { recursive: true, force: true });
    }
  });
});
