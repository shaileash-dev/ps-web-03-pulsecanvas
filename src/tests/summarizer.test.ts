import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createItemInDoc, readAllItems } from '../crdt/docSchema';
import { buildLocalBoardSummary } from '../ai/summarizer';
import {
  cleanRecognizedOcrText,
  clusterPenStrokes,
  computeLegibleTextPlacement,
  recognizePenClusters,
} from '../ai/handwriting';

describe('AI Creative Space Summarizer', () => {
  it('groups items by layout box, traces connector flows, and extracts action items', () => {
    const doc = new Y.Doc();
    const origin = Symbol('summary-test');

    const frameId = createItemInDoc(
      doc,
      {
        type: 'frame',
        x: 0,
        y: 0,
        width: 500,
        height: 400,
        title: 'Auth Module',
        createdBy: 'Alice',
      },
      origin
    );

    const sticky1 = createItemInDoc(
      doc,
      {
        type: 'sticky',
        x: 40,
        y: 60,
        width: 180,
        height: 150,
        text: 'Priority: Add FaceID\n• Cache offline token',
        createdBy: 'Alice',
      },
      origin
    );

    const rect1 = createItemInDoc(
      doc,
      {
        type: 'rect',
        x: 620,
        y: 100,
        width: 180,
        height: 120,
        text: 'Sync Engine',
        createdBy: 'Bob',
      },
      origin
    );

    createItemInDoc(
      doc,
      {
        type: 'connector',
        x: 0,
        y: 0,
        fromId: sticky1,
        toId: rect1,
        createdBy: 'Bob',
      },
      origin
    );

    const summary = buildLocalBoardSummary(readAllItems(doc));

    expect(summary.stats.frames).toBe(1);
    expect(summary.stats.stickies).toBe(1);
    expect(summary.stats.connectors).toBe(1);
    expect(summary.sections).toHaveLength(1);
    expect(summary.sections[0].frameTitle).toBe('Auth Module');
    expect(summary.sections[0].items.map((i) => i.id)).toContain(sticky1);
    expect(summary.ungrouped.map((i) => i.id)).toContain(rect1);
    expect(summary.flows[0]).toContain('-> Sync Engine');
    expect(summary.actionItems).toContain('Priority: Add FaceID');
    expect(summary.actionItems).toContain('Cache offline token');
    expect(summary.contributors).toEqual(expect.arrayContaining(['Alice', 'Bob']));
    expect(summary.markdown).toContain('# Creative Space Summary');
    expect(frameId).toBeTruthy();
  });

  it('clusters adjacent pen strokes, filters OCR noise, and summarizes handwritten notes inside frames', async () => {
    const doc = new Y.Doc();
    const origin = Symbol('pen-summary');

    const frameId = createItemInDoc(
      doc,
      {
        type: 'frame',
        x: 0,
        y: 0,
        width: 600,
        height: 400,
        title: 'Whiteboard Ideas',
        createdBy: 'Alice',
      },
      origin
    );

    // Two adjacent strokes forming one handwritten cluster inside the frame
    createItemInDoc(
      doc,
      {
        type: 'pen',
        x: 60,
        y: 90,
        width: 30,
        height: 50,
        points: [
          [0, 1],
          [0.5, 0],
          [1, 1],
        ],
        createdBy: 'Alice',
      },
      origin
    );
    createItemInDoc(
      doc,
      {
        type: 'pen',
        x: 110,
        y: 92,
        width: 32,
        height: 48,
        points: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        createdBy: 'Alice',
      },
      origin
    );

    // One distant standalone circular sketch outside the frame
    createItemInDoc(
      doc,
      {
        type: 'pen',
        x: 780,
        y: 220,
        width: 80,
        height: 80,
        points: [
          [0.5, 0],
          [1, 0.5],
          [0.5, 1],
          [0, 0.5],
          [0.5, 0.05],
          [0.52, 0.02],
        ],
        createdBy: 'Bob',
      },
      origin
    );

    const items = readAllItems(doc);
    const clusters = clusterPenStrokes(items);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].strokeIds).toHaveLength(2);
    expect(clusters[1].strokeIds).toHaveLength(1);

    // Offline fallback summarizes clusters deterministically without network
    const offlineRecognized = await recognizePenClusters(items, false);
    expect(offlineRecognized).toHaveLength(2);
    expect(offlineRecognized[1].text).toBe('Handwritten circle / loop');

    // Feed recognized text into buildLocalBoardSummary and verify integration
    const withTranscribed = [
      {
        ...offlineRecognized[0],
        text: 'FIX API SYNC',
        source: 'ocr-local' as const,
        confidence: 88,
      },
      offlineRecognized[1],
    ];
    const summary = buildLocalBoardSummary(items, withTranscribed);

    expect(summary.stats.penStrokes).toBe(3);
    expect(summary.stats.penNotes).toBe(2);
    expect(summary.handwrittenNotes).toHaveLength(2);
    expect(summary.handwrittenNotes[0].frameTitle).toBe('Whiteboard Ideas');
    expect(
      summary.sections
        .find((s) => s.frameId === frameId)
        ?.items.some((i) => i.text === 'FIX API SYNC')
    ).toBe(true);
    expect(summary.actionItems).toContain('Ink note: FIX API SYNC');
    expect(summary.markdown).toContain('## Handwritten Pen Notes');
    expect(cleanRecognizedOcrText('|~_', 10)).toBe('');
    expect(cleanRecognizedOcrText('FIX API\n', 82)).toBe('FIX API');

    // Converting legible handwriting cluster into a crisp canvas 'text' item keeps it in AI Summary
    const placement = computeLegibleTextPlacement(
      withTranscribed[0],
      clusters[0].strokes,
      '#FFE36E'
    );
    expect(placement.fontSize).toBeGreaterThanOrEqual(20);
    expect(placement.width).toBeGreaterThanOrEqual(120);

    const textId = createItemInDoc(
      doc,
      {
        type: 'text',
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
        fontSize: placement.fontSize,
        fill: 'transparent',
        stroke: placement.stroke,
        text: withTranscribed[0].text,
        createdBy: 'Alice',
      },
      origin
    );
    const itemsAfterConvert = readAllItems(doc).filter(
      (i) => !clusters[0].strokeIds.includes(i.id)
    );
    const afterSummary = buildLocalBoardSummary(itemsAfterConvert, [offlineRecognized[1]]);
    expect(
      afterSummary.sections
        .find((s) => s.frameId === frameId)
        ?.items.some((i) => i.id === textId && i.text === 'FIX API SYNC')
    ).toBe(true);
    expect(afterSummary.actionItems).toContain('FIX API SYNC');
  });
});
