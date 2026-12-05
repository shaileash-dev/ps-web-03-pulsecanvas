import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildLocalBoardSummary } from '../ai/summarizer';
import { createItemInDoc, readAllItems } from '../crdt/docSchema';
import {
  buildExportJsonPayload,
  buildPrintableReportHtml,
  formatPlainTextReport,
} from '../export/exporters';

describe('Multi-Format Summary & Board Exporters', () => {
  it('formats Plain Text, JSON, and Printable PDF HTML with escaped content', () => {
    const doc = new Y.Doc();
    const origin = Symbol('export-test');
    createItemInDoc(
      doc,
      {
        type: 'sticky',
        x: 20,
        y: 30,
        text: 'Launch <MVP> & Sync',
        createdBy: 'Alice',
      },
      origin
    );
    const items = readAllItems(doc);
    const summary = buildLocalBoardSummary(items);

    const txt = formatPlainTextReport(summary, 'sprint-room');
    expect(txt).toContain('PULSECANVAS — CREATIVE SPACE SUMMARY');
    expect(txt).toContain('Room: sprint-room');
    expect(txt).toContain('Launch <MVP> & Sync');

    const jsonStr = buildExportJsonPayload(summary, items, 'sprint-room');
    const parsed = JSON.parse(jsonStr) as {
      room: string;
      items: unknown[];
      summary: { stats: { stickies: number } };
    };
    expect(parsed.room).toBe('sprint-room');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.summary.stats.stickies).toBe(1);

    const html = buildPrintableReportHtml(summary, 'sprint-room', 'data:image/png;base64,AAA');
    expect(html).toContain('<img src="data:image/png;base64,AAA"');
    expect(html).toContain('Launch &lt;MVP&gt; &amp; Sync');
    expect(html).toContain('@page { margin: 16mm; }');
  });
});
