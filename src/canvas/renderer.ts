import { AnchorSide, CanvasItemSnapshot } from '../crdt/docSchema';
import { PeerAwarenessState } from '../crdt/studioStore';
import { getLanguageShort, translator } from '../i18n/translator';
import { getAnchorPoint, resolveConnectorEndpoints } from './spatialIndex';
import { ConnectorDraft, Viewport } from './types';

const textWrapCache = new Map<string, string[]>();

function getWrappedLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  if (!text) return [];
  const key = `${font}|${Math.round(maxWidth)}|${text}`;
  const cached = textWrapCache.get(key);
  if (cached) return cached;

  if (textWrapCache.size > 4000) {
    textWrapCache.clear();
  }

  ctx.font = font;
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  const safeMax = Math.max(24, maxWidth);

  for (const para of paragraphs) {
    if (para === '') {
      lines.push('');
      continue;
    }
    const words = para.split(' ');
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(testLine).width <= safeMax) {
        currentLine = testLine;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = word;
        } else {
          // Single very long word: break by char
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > safeMax && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        }
      }
    }
    if (currentLine) lines.push(currentLine);
  }

  textWrapCache.set(key, lines);
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function isLightColor(hex: string): boolean {
  if (!hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) return false;
  let r: number;
  let g: number;
  let b: number;
  if (hex.length === 7) {
    r = parseInt(hex.slice(1, 3), 16);
    g = parseInt(hex.slice(3, 5), 16);
    b = parseInt(hex.slice(5, 7), 16);
  } else {
    r = parseInt(hex[1] + hex[1], 16);
    g = parseInt(hex[2] + hex[2], 16);
    b = parseInt(hex[3] + hex[3], 16);
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: Viewport
): void {
  const { x: panX, y: panY, zoom } = viewport;
  const baseStep = zoom < 0.35 ? 160 : zoom < 0.7 ? 80 : 40;
  const screenStep = baseStep * zoom;
  if (screenStep < 12) return;

  const startX = ((panX % screenStep) + screenStep) % screenStep;
  const startY = ((panY % screenStep) + screenStep) % screenStep;

  ctx.fillStyle = zoom > 0.5 ? 'rgba(234, 179, 8, 0.22)' : 'rgba(234, 179, 8, 0.13)';
  for (let x = startX; x < width; x += screenStep) {
    for (let y = startY; y < height; y += screenStep) {
      ctx.fillRect(Math.round(x), Math.round(y), 1.5, 1.5);
    }
  }

  // Subtle Clan War blueprint major grid ticks
  const majorStep = screenStep * 4;
  if (majorStep >= 48) {
    const mStartX = ((panX % majorStep) + majorStep) % majorStep;
    const mStartY = ((panY % majorStep) + majorStep) % majorStep;
    ctx.strokeStyle = 'rgba(212, 155, 53, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = mStartX; x < width; x += majorStep) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, height);
    }
    for (let y = mStartY; y < height; y += majorStep) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(width, Math.round(y) + 0.5);
    }
    ctx.stroke();
  }
}

export interface RenderParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  viewport: Viewport;
  visibleItems: CanvasItemSnapshot[];
  byId: Map<string, CanvasItemSnapshot>;
  selectedIds: Set<string>;
  editingId: string | null;
  peers: PeerAwarenessState[];
  connectorDraft: ConnectorDraft | null;
  marqueeRect: { x: number; y: number; width: number; height: number } | null;
  hoveredAnchor: { x: number; y: number } | null;
  overlapTargetIds: Set<string>;
  penDraft?: Array<[number, number]> | null;
  penColor?: string;
  penWidth?: number;
  eraserCursor?: { x: number; y: number; radius: number } | null;
  preferredLang: string;
  allowTranslateNetwork: boolean;
}

export function renderCanvas(params: RenderParams): void {
  const {
    ctx,
    width,
    height,
    viewport,
    visibleItems,
    byId,
    selectedIds,
    editingId,
    peers,
    connectorDraft,
    marqueeRect,
    hoveredAnchor,
    overlapTargetIds,
    penDraft,
    penColor = '#38BDF8',
    penWidth = 4,
    eraserCursor,
    preferredLang,
    allowTranslateNetwork,
  } = params;

  // Clear background with sunlit Clash Village Grass Meadow terrain
  const terrainGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.45,
    Math.min(width, height) * 0.08,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.8
  );
  terrainGrad.addColorStop(0, '#275923');
  terrainGrad.addColorStop(0.65, '#1b4019');
  terrainGrad.addColorStop(1, '#112a10');
  ctx.fillStyle = terrainGrad;
  ctx.fillRect(0, 0, width, height);

  drawGrid(ctx, width, height, viewport);

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);

  const highDetail = viewport.zoom > 0.32;
  const drawShadows = highDetail && visibleItems.length < 120;

  // Build quick map of peer selections
  const peerSelectedByItem = new Map<string, PeerAwarenessState>();
  for (const peer of peers) {
    for (const sid of peer.selectedIds) {
      peerSelectedByItem.set(sid, peer);
    }
  }

  for (const item of visibleItems) {
    const isSelected = selectedIds.has(item.id);
    const peerSel = peerSelectedByItem.get(item.id);

    if (item.type === 'connector') {
      const { x1, y1, x2, y2 } = resolveConnectorEndpoints(item, byId);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;

      ctx.strokeStyle = isSelected ? '#FACC15' : item.stroke || '#38BDF8';
      ctx.lineWidth = isSelected ? item.strokeWidth + 1.5 : item.strokeWidth;
      ctx.lineCap = 'round';

      // Smooth cubic bezier curve for connectors
      const cpOffset = Math.min(120, Math.max(36, Math.abs(dx) * 0.45));
      let c1x = x1 + cpOffset;
      let c1y = y1;
      let c2x = x2 - cpOffset;
      let c2y = y2;
      if (Math.abs(dy) > Math.abs(dx) * 1.4) {
        const vOff = Math.min(120, Math.max(36, Math.abs(dy) * 0.45));
        c1x = x1;
        c1y = y1 + (dy >= 0 ? vOff : -vOff);
        c2x = x2;
        c2y = y2 - (dy >= 0 ? vOff : -vOff);
      }

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
      ctx.stroke();

      if (item.arrowEnd) {
        const angle = Math.atan2(y2 - c2y, x2 - c2x);
        const headLen = 11;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - headLen * Math.cos(angle - Math.PI / 6),
          y2 - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          x2 - headLen * Math.cos(angle + Math.PI / 6),
          y2 - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      }
      continue;
    }

    if (item.type === 'frame') {
      const isDefaultFrameFill = !item.fill || item.fill === 'rgba(30, 41, 59, 0.45)';
      const isDefaultFrameStroke = !item.stroke || item.stroke === '#64748B';
      drawRoundedRectPath(ctx, item.x, item.y, item.width, item.height, 14);
      ctx.fillStyle = isDefaultFrameFill ? 'rgba(34, 22, 10, 0.56)' : item.fill;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = isSelected ? '#FACC15' : isDefaultFrameStroke ? '#EAB308' : item.stroke;
      ctx.stroke();
      ctx.setLineDash([]);

      if (highDetail && editingId !== item.id) {
        // Title pill at top-left of layout box
        const titleView = translator.getDisplayText(
          item.title || 'Layout Box',
          preferredLang,
          allowTranslateNetwork
        );
        const titleFont = '700 13px Nunito, Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.font = titleFont;
        ctx.fillStyle = '#FEF08A';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillText(titleView.text, item.x + 12, item.y + 10, Math.max(40, item.width - 24));
      }
    } else if (item.type === 'sticky') {
      if (drawShadows) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        drawRoundedRectPath(ctx, item.x + 4, item.y + 6, item.width, item.height, 10);
        ctx.fill();
      }
      drawRoundedRectPath(ctx, item.x, item.y, item.width, item.height, 10);
      ctx.fillStyle = item.fill || '#FEF08A';
      ctx.fill();

      // Subtle folded corner accent
      ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
      ctx.fillRect(item.x, item.y, item.width, 8);

      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.strokeStyle = isSelected ? '#38BDF8' : item.stroke || '#EAB308';
      ctx.stroke();

      if (highDetail && editingId !== item.id && item.text) {
        const view = translator.getDisplayText(item.text, preferredLang, allowTranslateNetwork);
        const font = `500 ${item.fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const lines = getWrappedLines(ctx, view.text, item.width - 24, font);
        ctx.font = font;
        ctx.fillStyle = isLightColor(item.fill) ? '#0F172A' : '#F8FAFC';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        const lineHeight = item.fontSize * 1.35;
        let ty = item.y + 18;
        const showMetaChip = visibleItems.length < 120 && !/^Item #\d+/.test(item.text);
        const maxBottom = item.y + item.height - (view.translated || showMetaChip ? 28 : 12);
        for (const line of lines) {
          if (ty + lineHeight > maxBottom) break;
          ctx.fillText(line, item.x + 12, ty);
          ty += lineHeight;
        }
        if (showMetaChip) {
          const statusLabel =
            item.status === 'done' ? 'DONE' : item.status === 'in_progress' ? 'DOING' : 'TO DO';
          const statusColor =
            item.status === 'done'
              ? '#34D399'
              : item.status === 'in_progress'
                ? '#FBBF24'
                : '#94A3B8';
          const metaText = item.assignee ? `${statusLabel} • ${item.assignee}` : statusLabel;
          ctx.font = '700 10px Inter, sans-serif';
          const mw = Math.min(item.width - 18, ctx.measureText(metaText).width + 10);
          const mx = item.x + 8;
          const my = item.y + item.height - 22;
          drawRoundedRectPath(ctx, mx, my, mw, 16, 4);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
          ctx.fill();
          ctx.fillStyle = statusColor;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(metaText, mx + 5, my + 8, mw - 10);
        }
        if (view.translated) {
          const badge = `AUTO • ${getLanguageShort(preferredLang)}`;
          ctx.font = '700 10px Inter, sans-serif';
          const bw = ctx.measureText(badge).width + 10;
          const bx = item.x + item.width - bw - 8;
          const by = item.y + item.height - 22;
          drawRoundedRectPath(ctx, bx, by, bw, 16, 4);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          ctx.fill();
          ctx.fillStyle = '#7DD3FC';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(badge, bx + bw / 2, by + 8);
        }
      }
    } else if (item.type === 'rect') {
      if (drawShadows) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        drawRoundedRectPath(ctx, item.x + 3, item.y + 5, item.width, item.height, 12);
        ctx.fill();
      }
      drawRoundedRectPath(ctx, item.x, item.y, item.width, item.height, 12);
      ctx.fillStyle = item.fill || '#1E293B';
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : item.strokeWidth || 2;
      ctx.strokeStyle = isSelected ? '#38BDF8' : item.stroke || '#818CF8';
      ctx.stroke();

      if (highDetail && editingId !== item.id && item.text) {
        const view = translator.getDisplayText(item.text, preferredLang, allowTranslateNetwork);
        const font = `500 ${item.fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const lines = getWrappedLines(ctx, view.text, item.width - 24, font);
        ctx.font = font;
        ctx.fillStyle = isLightColor(item.fill) ? '#0F172A' : '#F8FAFC';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        const lineHeight = item.fontSize * 1.32;
        const startY = item.y + item.height / 2 - ((lines.length - 1) * lineHeight) / 2;
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], item.x + item.width / 2, startY + i * lineHeight);
        }
      }
    } else if (item.type === 'circle') {
      const cx = item.x + item.width / 2;
      const cy = item.y + item.height / 2;
      const rx = Math.max(4, item.width / 2);
      const ry = Math.max(4, item.height / 2);

      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = item.fill || '#0F766E';
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : item.strokeWidth || 2;
      ctx.strokeStyle = isSelected ? '#38BDF8' : item.stroke || '#2DD4BF';
      ctx.stroke();

      if (highDetail && editingId !== item.id && item.text) {
        const view = translator.getDisplayText(item.text, preferredLang, allowTranslateNetwork);
        const font = `600 ${item.fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const lines = getWrappedLines(ctx, view.text, item.width * 0.72, font);
        ctx.font = font;
        ctx.fillStyle = isLightColor(item.fill) ? '#0F172A' : '#F8FAFC';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        const lineHeight = item.fontSize * 1.28;
        const startY = cy - ((lines.length - 1) * lineHeight) / 2;
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], cx, startY + i * lineHeight);
        }
      }
    } else if (item.type === 'pen') {
      if (item.points.length >= 2) {
        ctx.save();
        ctx.strokeStyle = isSelected ? '#FACC15' : item.stroke || '#38BDF8';
        ctx.lineWidth = item.strokeWidth || 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const p0 = item.points[0];
        ctx.moveTo(item.x + p0[0] * item.width, item.y + p0[1] * item.height);
        for (let i = 1; i < item.points.length - 1; i++) {
          const cur = item.points[i];
          const next = item.points[i + 1];
          const cx = item.x + cur[0] * item.width;
          const cy = item.y + cur[1] * item.height;
          const nx = item.x + next[0] * item.width;
          const ny = item.y + next[1] * item.height;
          ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
        }
        const last = item.points[item.points.length - 1];
        ctx.lineTo(item.x + last[0] * item.width, item.y + last[1] * item.height);
        ctx.stroke();
        if (isSelected) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
          ctx.lineWidth = 1 / viewport.zoom;
          ctx.setLineDash([4 / viewport.zoom, 4 / viewport.zoom]);
          ctx.strokeRect(item.x, item.y, item.width, item.height);
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    } else if (item.type === 'text') {
      if (isSelected) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(item.x, item.y, item.width, item.height);
        ctx.setLineDash([]);
      }
      if (highDetail && editingId !== item.id) {
        const rawText = item.text || 'Text';
        const view = translator.getDisplayText(rawText, preferredLang, allowTranslateNetwork);
        const font = `600 ${item.fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const lines = getWrappedLines(ctx, view.text, item.width - 12, font);
        ctx.font = font;
        ctx.fillStyle = item.stroke || '#F8FAFC';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        const lineHeight = item.fontSize * 1.3;
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], item.x + 6, item.y + 6 + i * lineHeight);
        }
      }
    }

    // Highlight overlap combine targets live while dragging
    if (overlapTargetIds.has(item.id)) {
      ctx.save();
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 3 / viewport.zoom;
      ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
      ctx.strokeRect(item.x - 4, item.y - 4, item.width + 8, item.height + 8);
      ctx.setLineDash([]);

      const badge = '+ Combine';
      ctx.font = `700 ${11 / viewport.zoom}px Inter, sans-serif`;
      const bw = ctx.measureText(badge).width + 10 / viewport.zoom;
      const bh = 18 / viewport.zoom;
      ctx.fillStyle = '#10B981';
      ctx.fillRect(item.x - 4, item.y - bh - 6 / viewport.zoom, bw, bh);
      ctx.fillStyle = '#090D16';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(badge, item.x + 1 / viewport.zoom, item.y - bh / 2 - 6 / viewport.zoom);
      ctx.restore();
    }

    // Peer selection outline + tag
    if (peerSel && !isSelected) {
      ctx.strokeStyle = peerSel.user.color;
      ctx.lineWidth = 2 / viewport.zoom;
      ctx.strokeRect(item.x - 3, item.y - 3, item.width + 6, item.height + 6);

      ctx.font = `600 ${11 / viewport.zoom}px Inter, sans-serif`;
      const tagW = ctx.measureText(peerSel.user.name).width + 10 / viewport.zoom;
      const tagH = 18 / viewport.zoom;
      ctx.fillStyle = peerSel.user.color;
      ctx.fillRect(item.x - 3, item.y - tagH - 4 / viewport.zoom, tagW, tagH);
      ctx.fillStyle = '#FFFFFF';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(
        peerSel.user.name,
        item.x + 2 / viewport.zoom,
        item.y - tagH / 2 - 4 / viewport.zoom
      );
    }

    // Local selection resize handles & connector anchors
    if (isSelected && selectedIds.size === 1) {
      const hs = 8 / viewport.zoom;
      const corners = [
        { x: item.x, y: item.y },
        { x: item.x + item.width, y: item.y },
        { x: item.x + item.width, y: item.y + item.height },
        { x: item.x, y: item.y + item.height },
      ];
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 2 / viewport.zoom;
      for (const c of corners) {
        ctx.fillRect(c.x - hs / 2, c.y - hs / 2, hs, hs);
        ctx.strokeRect(c.x - hs / 2, c.y - hs / 2, hs, hs);
      }

      // Draw subtle anchor dots on the 4 sides
      const sides: AnchorSide[] = ['top', 'right', 'bottom', 'left'];
      for (const s of sides) {
        const pt = getAnchorPoint(item, s);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.5 / viewport.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#38BDF8';
        ctx.fill();
      }
    }
  }

  // Hovered connector snap anchor
  if (hoveredAnchor) {
    ctx.beginPath();
    ctx.arc(hoveredAnchor.x, hoveredAnchor.y, 7 / viewport.zoom, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fill();
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.strokeStyle = '#38BDF8';
    ctx.stroke();
  }

  // Connector draft preview
  if (connectorDraft) {
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2.5 / viewport.zoom;
    ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    ctx.beginPath();
    ctx.moveTo(connectorDraft.startX, connectorDraft.startY);
    ctx.lineTo(connectorDraft.endX, connectorDraft.endY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Active freehand pen stroke preview
  if (penDraft && penDraft.length >= 2) {
    ctx.save();
    ctx.strokeStyle = penColor;
    ctx.lineWidth = penWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(penDraft[0][0], penDraft[0][1]);
    for (let i = 1; i < penDraft.length - 1; i++) {
      const cx = penDraft[i][0];
      const cy = penDraft[i][1];
      const nx = penDraft[i + 1][0];
      const ny = penDraft[i + 1][1];
      ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
    }
    const last = penDraft[penDraft.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
    ctx.restore();
  }

  // Eraser ring indicator
  if (eraserCursor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(eraserCursor.x, eraserCursor.y, eraserCursor.radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(251, 113, 133, 0.16)';
    ctx.fill();
    ctx.lineWidth = 1.75 / viewport.zoom;
    ctx.strokeStyle = '#FB7185';
    ctx.stroke();
    ctx.restore();
  }

  // Marquee selection box
  if (marqueeRect) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.fillRect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.5 / viewport.zoom;
    ctx.strokeRect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height);
  }

  // Live Multiplayer Cursors
  for (const peer of peers) {
    if (!peer.cursor) continue;
    const { x, y } = peer.cursor;
    const s = 1 / viewport.zoom;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);

    // Cursor arrow
    ctx.fillStyle = peer.user.color;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 17);
    ctx.lineTo(5, 13);
    ctx.lineTo(10, 20);
    ctx.lineTo(13, 18);
    ctx.lineTo(8, 11);
    ctx.lineTo(14, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Name pill
    const langTag =
      peer.user.lang && peer.user.lang !== 'off' ? ` • ${getLanguageShort(peer.user.lang)}` : '';
    const cursorLabel = `${peer.user.name}${langTag}`;
    ctx.font = '600 11px Inter, -apple-system, sans-serif';
    const labelW = ctx.measureText(cursorLabel).width + 12;
    drawRoundedRectPath(ctx, 14, 14, labelW, 20, 6);
    ctx.fillStyle = peer.user.color;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(cursorLabel, 20, 24);

    ctx.restore();
  }

  ctx.restore();
}
