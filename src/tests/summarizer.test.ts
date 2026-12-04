import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createItemInDoc, readAllItems } from '../crdt/docSchema';
import { buildLocalBoardSummary } from '../ai/summarizer';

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
});
