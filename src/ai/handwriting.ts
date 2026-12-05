import { CanvasItemSnapshot } from '../crdt/docSchema';

export type PenRecognitionSource = 'vision-llm' | 'ocr-local' | 'shape-fallback';

export interface PenCluster {
  id: string;
  strokeIds: string[];
  strokes: CanvasItemSnapshot[];
  x: number;
  y: number;
  width: number;
  height: number;
  createdBy: string;
  signature: string;
}

export interface RecognizedPenNote {
  clusterId: string;
  strokeIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  confidence: number;
  source: PenRecognitionSource;
  createdBy: string;
}

const recognitionCache = new Map<string, RecognizedPenNote>();

interface TesseractWorkerLike {
  setParameters: (params: Record<string, string>) => Promise<unknown>;
  recognize: (image: string) => Promise<{ data?: { text?: string; confidence?: number } }>;
}

let ocrWorkerPromise: Promise<TesseractWorkerLike> | null = null;

async function getOcrWorker(): Promise<TesseractWorkerLike> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const mod = await import('tesseract.js');
      const worker = (await mod.createWorker('eng')) as unknown as TesseractWorkerLike;
      await worker.setParameters({
        tessedit_char_whitelist:
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,!?-:/+&()'",
        tessedit_pageseg_mode: '7', // Treat isolated cluster crop as a single text line
      });
      return worker;
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

/**
 * Pre-warms the client-side Tesseract WASM + traineddata worker when the Pen tool
 * is activated so first-stroke recognition doesn't stall behind initial CDN load.
 */
export function warmupPenOcr(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  void getOcrWorker().catch(() => {
    // ignore background warmup errors offline
  });
}

function areStrokesRelated(a: CanvasItemSnapshot, b: CanvasItemSnapshot): boolean {
  const aRight = a.x + a.width;
  const bRight = b.x + b.width;
  const aBottom = a.y + a.height;
  const bBottom = b.y + b.height;

  const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(aRight, bRight));
  const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(aBottom, bBottom));

  const aCy = a.y + a.height / 2;
  const bCy = b.y + b.height / 2;
  const refH = Math.max(24, Math.max(a.height, b.height));

  // Same visual line / word letters or overlapping accents (dots, crossbars, underlines)
  const closeOverlap = gapX <= 30 && gapY <= 32;
  const sameLineWord =
    gapX <= Math.max(84, refH * 1.65) && Math.abs(aCy - bCy) <= Math.max(44, refH * 0.9);
  return closeOverlap || sameLineWord;
}

/**
 * Groups spatially adjacent freehand pen strokes into cohesive handwritten clusters
 * (single words, multi-stroke letters, or compact sketches).
 */
export function clusterPenStrokes(items: CanvasItemSnapshot[]): PenCluster[] {
  const pens = items
    .filter((i) => i.type === 'pen' && i.points.length > 0)
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));

  if (pens.length === 0) return [];

  const parent = pens.map((_, idx) => idx);
  const find = (idx: number): number => {
    while (parent[idx] !== idx) {
      parent[idx] = parent[parent[idx]];
      idx = parent[idx];
    }
    return idx;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < pens.length; i++) {
    for (let j = i + 1; j < pens.length; j++) {
      if (areStrokesRelated(pens[i], pens[j])) {
        unite(i, j);
      }
    }
  }

  const groups = new Map<number, CanvasItemSnapshot[]>();
  for (let i = 0; i < pens.length; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(pens[i]);
    groups.set(root, list);
  }

  const clusters: PenCluster[] = [];
  for (const strokes of groups.values()) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const s of strokes) {
      minX = Math.min(minX, s.x);
      minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x + s.width);
      maxY = Math.max(maxY, s.y + s.height);
    }

    const sortedIds = strokes.map((s) => s.id).sort();
    const signature = strokes
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => `${s.id}:${s.x},${s.y},${s.width},${s.height},${s.points.length}`)
      .join('|');

    const lastStroke = strokes[strokes.length - 1];
    clusters.push({
      id: `pen-cluster-${sortedIds[0]}`,
      strokeIds: sortedIds,
      strokes,
      x: minX,
      y: minY,
      width: Math.max(12, maxX - minX),
      height: Math.max(12, maxY - minY),
      createdBy: lastStroke.updatedBy || lastStroke.createdBy || 'Canvas Author',
      signature,
    });
  }

  clusters.sort((a, b) => a.y - b.y || a.x - b.x);
  return clusters;
}

/**
 * Deterministic offline geometric sketch description when network OCR is unavailable
 * or strokes represent an abstract drawing instead of readable text.
 */
export function classifyOfflineSketch(cluster: PenCluster): string {
  if (cluster.strokes.length === 1) {
    const s = cluster.strokes[0];
    if (s.points.length >= 6) {
      const start = s.points[0];
      const end = s.points[s.points.length - 1];
      const dist = Math.hypot((end[0] - start[0]) * s.width, (end[1] - start[1]) * s.height);
      const diag = Math.hypot(s.width, s.height);
      if (diag > 20 && dist / diag < 0.28) {
        return 'Handwritten circle / loop';
      }
    }
    if (s.width > s.height * 2.5 || s.height > s.width * 2.5) {
      return 'Handwritten line / arrow';
    }
    return 'Handwritten mark (1 stroke)';
  }

  return `Handwritten note / sketch (${cluster.strokes.length} strokes)`;
}

/**
 * Renders a pen stroke cluster onto an upscaled dark-ink-on-white PNG canvas
 * so Vision LLMs and OCR engines read bright neon strokes cleanly.
 */
export function renderClusterToPngDataUrl(cluster: PenCluster, strokeFactor = 1): string | null {
  if (typeof document === 'undefined') return null;

  const scale = Math.max(2, Math.min(3.5, 210 / Math.max(28, cluster.height)));
  const pad = 44;
  const innerH = cluster.height * scale;
  const outW = Math.min(1600, Math.max(160, Math.round(cluster.width * scale + pad * 2)));
  const outH = Math.min(960, Math.max(140, Math.round(innerH + pad * 2)));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  ctx.strokeStyle = '#0F172A';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Keep stroke thickness proportional to letter height so loops (a, e, o, d, p) stay open
  const targetStrokePx = Math.max(4.5, Math.min(11, Math.round(innerH * 0.055 * strokeFactor)));

  for (const stroke of cluster.strokes) {
    if (stroke.points.length === 0) continue;
    ctx.lineWidth = targetStrokePx;

    const pts = stroke.points.map(([nx, ny]): [number, number] => [
      pad + (stroke.x + nx * stroke.width - cluster.x) * scale,
      pad + (stroke.y + ny * stroke.height - cluster.y) * scale,
    ]);

    ctx.beginPath();
    if (pts.length === 1) {
      ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      continue;
    }

    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const [cx, cy] = pts[i];
      const [nx, ny] = pts[i + 1];
      ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }

  return canvas.toDataURL('image/png');
}

export function cleanRecognizedOcrText(raw: string, confidence: number): string {
  const collapsed = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[|_~`^*\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!collapsed) return '';
  const alnumCount = (collapsed.match(/[a-zA-Z0-9]/g) ?? []).length;
  if (alnumCount === 0) return '';
  if (alnumCount < 2 && confidence < 42) return '';
  if (confidence > 0 && confidence < 16 && alnumCount < 4) return '';
  return collapsed;
}

async function recognizeViaServerVision(
  pending: Array<{ cluster: PenCluster; imageDataUrl: string }>
): Promise<Map<string, string>> {
  const results = new Map<string, string>();
  if (pending.length === 0 || typeof fetch !== 'function') return results;

  try {
    const resp = await fetch('/api/recognize-pen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clusters: pending.slice(0, 8).map((p) => ({
          id: p.cluster.id,
          imageDataUrl: p.imageDataUrl,
        })),
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return results;

    const data = (await resp.json()) as {
      usedLlm?: boolean;
      results?: Array<{ id?: string; text?: string }>;
    };
    if (data.usedLlm && Array.isArray(data.results)) {
      for (const row of data.results) {
        if (row.id && row.text && row.text.trim()) {
          results.set(row.id, row.text.trim());
        }
      }
    }
  } catch {
    // gracefully fall through to browser OCR or offline sketch fallback
  }

  return results;
}

async function recognizeViaBrowserOcr(
  cluster: PenCluster,
  primaryDataUrl: string
): Promise<{ text: string; confidence: number }> {
  try {
    const worker = await Promise.race([
      getOcrWorker(),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('OCR init timeout')), 20000)
      ),
    ]);

    // Pass 1: Single-line mode (best for handwritten words & short phrases)
    await worker.setParameters({ tessedit_pageseg_mode: '7' });
    const res1 = await Promise.race([
      worker.recognize(primaryDataUrl),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('OCR read timeout')), 9000)
      ),
    ]);
    const conf1 = typeof res1.data?.confidence === 'number' ? res1.data.confidence : 0;
    const text1 = cleanRecognizedOcrText(res1.data?.text ?? '', conf1);
    if (text1 && conf1 >= 45) {
      return { text: text1, confidence: conf1 };
    }

    // Pass 2: Multi-line uniform block (PSM 6) + thinner ink render if multi-line or low confidence
    const thinUrl = renderClusterToPngDataUrl(cluster, 0.72) ?? primaryDataUrl;
    await worker.setParameters({ tessedit_pageseg_mode: '6' });
    const res2 = await Promise.race([
      worker.recognize(thinUrl),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('OCR read timeout')), 9000)
      ),
    ]);
    const conf2 = typeof res2.data?.confidence === 'number' ? res2.data.confidence : 0;
    const text2 = cleanRecognizedOcrText(res2.data?.text ?? '', conf2);

    if (text2 && (!text1 || conf2 > conf1)) {
      return { text: text2, confidence: conf2 };
    }
    return { text: text1, confidence: conf1 };
  } catch {
    return { text: '', confidence: 0 };
  }
}

/**
 * Clusters pen strokes and recognizes written text / labels via:
 * 1) Server Multimodal Vision LLM (when GEMINI_API_KEY / OPENAI_API_KEY is configured),
 * 2) Browser-side Tesseract OCR (`tesseract.js`) when online, or
 * 3) Deterministic offline geometric stroke classification.
 */
export async function recognizePenClusters(
  items: CanvasItemSnapshot[],
  allowNetwork: boolean
): Promise<RecognizedPenNote[]> {
  const clusters = clusterPenStrokes(items);
  if (clusters.length === 0) return [];

  const resolved = new Map<string, RecognizedPenNote>();
  const pendingRender: Array<{ cluster: PenCluster; imageDataUrl: string }> = [];

  for (const cluster of clusters) {
    const cached = recognitionCache.get(cluster.signature);
    if (cached && (allowNetwork ? cached.source !== 'shape-fallback' : true)) {
      resolved.set(cluster.id, cached);
      continue;
    }

    if (allowNetwork && typeof document !== 'undefined') {
      const imageDataUrl = renderClusterToPngDataUrl(cluster);
      if (imageDataUrl) {
        pendingRender.push({ cluster, imageDataUrl });
        continue;
      }
    }

    resolved.set(cluster.id, {
      clusterId: cluster.id,
      strokeIds: cluster.strokeIds,
      x: cluster.x,
      y: cluster.y,
      width: cluster.width,
      height: cluster.height,
      text: classifyOfflineSketch(cluster),
      confidence: 0,
      source: 'shape-fallback',
      createdBy: cluster.createdBy,
    });
  }

  if (pendingRender.length > 0 && allowNetwork) {
    const visionTexts = await recognizeViaServerVision(pendingRender);

    for (const { cluster, imageDataUrl } of pendingRender) {
      const visionText = visionTexts.get(cluster.id);
      if (visionText) {
        const note: RecognizedPenNote = {
          clusterId: cluster.id,
          strokeIds: cluster.strokeIds,
          x: cluster.x,
          y: cluster.y,
          width: cluster.width,
          height: cluster.height,
          text: visionText,
          confidence: 95,
          source: 'vision-llm',
          createdBy: cluster.createdBy,
        };
        recognitionCache.set(cluster.signature, note);
        resolved.set(cluster.id, note);
        continue;
      }

      const ocr = await recognizeViaBrowserOcr(cluster, imageDataUrl);
      if (ocr.text) {
        const note: RecognizedPenNote = {
          clusterId: cluster.id,
          strokeIds: cluster.strokeIds,
          x: cluster.x,
          y: cluster.y,
          width: cluster.width,
          height: cluster.height,
          text: ocr.text,
          confidence: Math.round(ocr.confidence),
          source: 'ocr-local',
          createdBy: cluster.createdBy,
        };
        recognitionCache.set(cluster.signature, note);
        resolved.set(cluster.id, note);
        continue;
      }

      resolved.set(cluster.id, {
        clusterId: cluster.id,
        strokeIds: cluster.strokeIds,
        x: cluster.x,
        y: cluster.y,
        width: cluster.width,
        height: cluster.height,
        text: classifyOfflineSketch(cluster),
        confidence: 0,
        source: 'shape-fallback',
        createdBy: cluster.createdBy,
      });
    }
  }

  return clusters.map((c) => resolved.get(c.id)!).filter(Boolean);
}

/**
 * Computes clean legible canvas `'text'` item bounds, font size, and ink color
 * matching a recognized handwritten pen cluster.
 */
export function computeLegibleTextPlacement(
  note: RecognizedPenNote,
  clusterStrokes: CanvasItemSnapshot[],
  fallbackColor = '#38BDF8'
): {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  stroke: string;
} {
  const fontSize = Math.max(20, Math.min(48, Math.round(note.height * 0.68)));
  const lastStroke = clusterStrokes[clusterStrokes.length - 1];
  const stroke = (lastStroke && lastStroke.stroke) || fallbackColor;
  const estCharW = fontSize * 0.62;
  const minTextW = Math.round(note.text.length * estCharW + 24);
  return {
    x: Math.round(note.x),
    y: Math.round(note.y),
    width: Math.max(120, Math.round(note.width + 28), minTextW),
    height: Math.max(44, Math.round(note.height + 16), Math.round(fontSize * 1.45)),
    fontSize,
    stroke,
  };
}
