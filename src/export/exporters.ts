import { BoardSummary } from '../ai/summarizer';
import { renderCanvas } from '../canvas/renderer';
import { getItemBounds } from '../canvas/spatialIndex';
import { CanvasItemSnapshot } from '../crdt/docSchema';

function triggerDownload(filename: string, blobOrUrl: Blob | string): void {
  const url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (typeof blobOrUrl !== 'string') {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function safeSlug(raw: string): string {
  return (raw || 'board').replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders the full bounding box of all canvas items onto an offscreen high-DPI
 * canvas so exported PNGs and PDFs include the entire workspace cleanly.
 */
export function captureBoardPng(items: CanvasItemSnapshot[], preferredLang = 'off'): string | null {
  if (typeof document === 'undefined' || items.length === 0) return null;

  const byId = new Map<string, CanvasItemSnapshot>();
  for (const it of items) {
    byId.set(it.id, it);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const it of items) {
    const b = getItemBounds(it, byId);
    if (!Number.isFinite(b.minX) || !Number.isFinite(b.maxX)) continue;
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }

  if (!Number.isFinite(minX)) return null;

  const pad = 48;
  const worldW = Math.max(320, maxX - minX + pad * 2);
  const worldH = Math.max(220, maxY - minY + pad * 2);

  // Cap output resolution to keep PNG size fast & crisp
  const maxDim = 2200;
  const scale = Math.min(2, maxDim / Math.max(worldW, worldH));
  const outW = Math.round(worldW * scale);
  const outH = Math.round(worldH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  renderCanvas({
    ctx,
    width: outW,
    height: outH,
    viewport: {
      x: (-minX + pad) * scale,
      y: (-minY + pad) * scale,
      zoom: scale,
    },
    visibleItems: items,
    byId,
    selectedIds: new Set(),
    editingId: null,
    peers: [],
    connectorDraft: null,
    marqueeRect: null,
    hoveredAnchor: null,
    overlapTargetIds: new Set(),
    preferredLang,
    allowTranslateNetwork: false,
  });

  return canvas.toDataURL('image/png');
}

export function formatPlainTextReport(summary: BoardSummary, roomName: string): string {
  const lines: string[] = [
    `PULSECANVAS — CREATIVE SPACE SUMMARY`,
    `Room: ${roomName}`,
    `Generated: ${new Date(summary.generatedAt).toLocaleString()}`,
    `============================================================`,
    ``,
    summary.headline,
    summary.overview,
    ``,
    `Stats: ${summary.stats.frames} Layout Boxes | ${summary.stats.stickies} Sticky Notes | ${summary.stats.shapes} Shapes | ${summary.stats.connectors} Connectors` +
      (summary.stats.penStrokes > 0
        ? ` | ${summary.stats.penNotes} Ink Notes (${summary.stats.penStrokes} strokes)`
        : ''),
    ``,
  ];

  if (summary.handwrittenNotes.length > 0) {
    lines.push(`HANDWRITTEN PEN RECOGNITION`);
    lines.push(`---------------------------`);
    for (const hn of summary.handwrittenNotes) {
      lines.push(`  - [${hn.source}] ${hn.text}${hn.frameTitle ? ` (in ${hn.frameTitle})` : ''}`);
    }
    lines.push(``);
  }

  if (summary.sections.length > 0) {
    lines.push(`LAYOUT BOX BREAKDOWN`);
    lines.push(`--------------------`);
    for (const sec of summary.sections) {
      lines.push(`[${sec.frameTitle}]`);
      if (sec.items.length === 0) {
        lines.push(`  (Empty)`);
      } else {
        for (const it of sec.items) {
          lines.push(`  - (${it.type}) ${it.text}`);
        }
      }
      lines.push(``);
    }
  }

  if (summary.ungrouped.length > 0) {
    lines.push(`STANDALONE NOTES & SHAPES`);
    lines.push(`-------------------------`);
    for (const it of summary.ungrouped) {
      lines.push(`  - (${it.type}) ${it.text}`);
    }
    lines.push(``);
  }

  if (summary.flows.length > 0) {
    lines.push(`CONNECTED WORKFLOWS`);
    lines.push(`-------------------`);
    for (const f of summary.flows) {
      lines.push(`  * ${f}`);
    }
    lines.push(``);
  }

  if (summary.actionItems.length > 0) {
    lines.push(`KEY TAKEAWAYS & ACTION ITEMS`);
    lines.push(`----------------------------`);
    for (const a of summary.actionItems) {
      lines.push(`  [ ] ${a}`);
    }
  }

  return lines.join('\n');
}

export function buildExportJsonPayload(
  summary: BoardSummary,
  items: CanvasItemSnapshot[],
  roomName: string
): string {
  return JSON.stringify(
    {
      app: 'PulseCanvas (PS-WEB-03)',
      room: roomName,
      exportedAt: new Date(summary.generatedAt).toISOString(),
      summary: {
        headline: summary.headline,
        overview: summary.overview,
        stats: summary.stats,
        contributors: summary.contributors,
        sections: summary.sections,
        ungrouped: summary.ungrouped,
        handwrittenNotes: summary.handwrittenNotes,
        flows: summary.flows,
        actionItems: summary.actionItems,
      },
      items,
    },
    null,
    2
  );
}

export function buildPrintableReportHtml(
  summary: BoardSummary,
  roomName: string,
  boardPngDataUrl: string | null
): string {
  const sectionsHtml = summary.sections
    .map(
      (sec) => `
      <div class="card">
        <h3>${escapeHtml(sec.frameTitle)}</h3>
        ${
          sec.items.length === 0
            ? `<p class="muted">No items inside this layout box.</p>`
            : `<ul>${sec.items
                .map(
                  (it) =>
                    `<li><span class="tag">${escapeHtml(it.type)}</span> ${escapeHtml(it.text)}</li>`
                )
                .join('')}</ul>`
        }
      </div>`
    )
    .join('');

  const handwrittenHtml =
    summary.handwrittenNotes.length > 0
      ? `<div class="block">
          <h2>Handwritten Pen Recognition</h2>
          <ul>${summary.handwrittenNotes
            .map(
              (hn) =>
                `<li><span class="tag">${escapeHtml(hn.source)}</span> ${escapeHtml(hn.text)}${
                  hn.frameTitle ? ` <em>(${escapeHtml(hn.frameTitle)})</em>` : ''
                }</li>`
            )
            .join('')}</ul>
        </div>`
      : '';

  const ungroupedHtml =
    summary.ungrouped.length > 0
      ? `<div class="block">
          <h2>Standalone Notes & Shapes</h2>
          <ul>${summary.ungrouped
            .map(
              (it) =>
                `<li><span class="tag">${escapeHtml(it.type)}</span> ${escapeHtml(it.text)}</li>`
            )
            .join('')}</ul>
        </div>`
      : '';

  const flowsHtml =
    summary.flows.length > 0
      ? `<div class="block">
          <h2>Connected Workflows</h2>
          <ul>${summary.flows.map((f) => `<li class="mono">${escapeHtml(f)}</li>`).join('')}</ul>
        </div>`
      : '';

  const actionsHtml =
    summary.actionItems.length > 0
      ? `<div class="block">
          <h2>Key Takeaways & Action Items</h2>
          <ul>${summary.actionItems.map((a) => `<li>&#9744; ${escapeHtml(a)}</li>`).join('')}</ul>
        </div>`
      : '';

  const safePngUrl =
    boardPngDataUrl && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(boardPngDataUrl)
      ? boardPngDataUrl
      : null;

  const imageHtml = safePngUrl
    ? `<div class="block">
        <h2>Creative Canvas Snapshot</h2>
        <img src="${safePngUrl}" alt="Canvas snapshot" class="board-img" />
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';" />
  <title>PulseCanvas Summary — ${escapeHtml(roomName)}</title>
  <style>
    @page { margin: 16mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      line-height: 1.5;
      font-size: 13px;
    }
    .header {
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 12px;
      margin-bottom: 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .brand { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #0284c7; }
    h1 { margin: 4px 0 0; font-size: 20px; color: #0f172a; }
    .meta { font-size: 11px; color: #64748b; text-align: right; }
    .hero {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 14px;
      margin-bottom: 18px;
    }
    .headline { font-size: 15px; font-weight: 700; margin-bottom: 6px; }
    .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .stat {
      font-size: 11px;
      font-weight: 600;
      padding: 3px 9px;
      border-radius: 999px;
      background: #e0f2fe;
      color: #0369a1;
    }
    .block { margin-bottom: 18px; page-break-inside: avoid; }
    h2 {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #475569;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 4px;
      margin: 0 0 10px;
    }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      background: #ffffff;
      page-break-inside: avoid;
    }
    .card h3 { margin: 0 0 8px; font-size: 13px; color: #0f172a; }
    ul { margin: 0; padding-left: 16px; }
    li { margin-bottom: 5px; }
    .tag {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      padding: 1px 5px;
      border-radius: 4px;
      background: #e2e8f0;
      color: #334155;
      margin-right: 4px;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #0369a1; }
    .muted { color: #64748b; font-style: italic; margin: 0; }
    .board-img {
      width: 100%;
      max-height: 360px;
      object-fit: contain;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      background: #090d16;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">PulseCanvas • PS-WEB-03 Report</div>
      <h1>Creative Space Summary</h1>
    </div>
    <div class="meta">
      Room: <strong>${escapeHtml(roomName)}</strong><br/>
      Exported: ${escapeHtml(new Date(summary.generatedAt).toLocaleString())}
    </div>
  </div>

  <div class="hero">
    <div class="headline">${escapeHtml(summary.headline)}</div>
    <div>${escapeHtml(summary.overview)}</div>
    <div class="stats">
      <span class="stat">${summary.stats.frames} Layout Boxes</span>
      <span class="stat">${summary.stats.stickies} Sticky Notes</span>
      <span class="stat">${summary.stats.shapes} Shapes</span>
      <span class="stat">${summary.stats.connectors} Connectors</span>
      ${
        summary.stats.penStrokes > 0
          ? `<span class="stat">${summary.stats.penNotes} Ink Notes (${summary.stats.penStrokes} strokes)</span>`
          : ''
      }
    </div>
  </div>

  ${imageHtml}

  ${
    summary.sections.length > 0
      ? `<div class="block"><h2>Layout Box Breakdown</h2><div class="grid">${sectionsHtml}</div></div>`
      : ''
  }
  ${handwrittenHtml}
  ${ungroupedHtml}
  ${flowsHtml}
  ${actionsHtml}
</body>
</html>`;
}

export function exportSummaryMarkdown(summary: BoardSummary, roomName: string): void {
  triggerDownload(
    `pulsecanvas-${safeSlug(roomName)}-summary.md`,
    new Blob([summary.markdown], { type: 'text/markdown;charset=utf-8' })
  );
}

export function exportSummaryText(summary: BoardSummary, roomName: string): void {
  const txt = formatPlainTextReport(summary, roomName);
  triggerDownload(
    `pulsecanvas-${safeSlug(roomName)}-summary.txt`,
    new Blob([txt], { type: 'text/plain;charset=utf-8' })
  );
}

export function exportBoardJson(
  summary: BoardSummary,
  items: CanvasItemSnapshot[],
  roomName: string
): void {
  const json = buildExportJsonPayload(summary, items, roomName);
  triggerDownload(
    `pulsecanvas-${safeSlug(roomName)}-export.json`,
    new Blob([json], { type: 'application/json;charset=utf-8' })
  );
}

export function exportBoardPng(
  items: CanvasItemSnapshot[],
  roomName: string,
  preferredLang = 'off'
): boolean {
  const dataUrl = captureBoardPng(items, preferredLang);
  if (!dataUrl) return false;
  triggerDownload(`pulsecanvas-${safeSlug(roomName)}-board.png`, dataUrl);
  return true;
}

export function exportSummaryPdf(
  summary: BoardSummary,
  items: CanvasItemSnapshot[],
  roomName: string,
  preferredLang = 'off'
): void {
  const boardPng = captureBoardPng(items, preferredLang);
  const html = buildPrintableReportHtml(summary, roomName, boardPng);

  // Print via hidden iframe so popup blockers never interrupt Save as PDF
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const runPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  };

  const imgs = doc.querySelectorAll('img');
  if (imgs.length > 0 && !imgs[0].complete) {
    imgs[0].onload = runPrint;
    imgs[0].onerror = runPrint;
  } else {
    window.setTimeout(runPrint, 120);
  }
}
