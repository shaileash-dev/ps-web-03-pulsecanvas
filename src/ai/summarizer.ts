import { CanvasItemSnapshot } from '../crdt/docSchema';
import { translator } from '../i18n/translator';
import { RecognizedPenNote, recognizePenClusters } from './handwriting';

export interface FrameSummarySection {
  frameId: string;
  frameTitle: string;
  items: Array<{ id: string; type: string; text: string; updatedBy: string }>;
}

export interface HandwrittenSummaryNote {
  id: string;
  text: string;
  strokeCount: number;
  source: 'vision-llm' | 'ocr-local' | 'shape-fallback';
  frameTitle?: string;
  createdBy: string;
}

export interface BoardSummary {
  headline: string;
  overview: string;
  sections: FrameSummarySection[];
  ungrouped: Array<{ id: string; type: string; text: string; updatedBy: string }>;
  handwrittenNotes: HandwrittenSummaryNote[];
  flows: string[];
  actionItems: string[];
  contributors: string[];
  stats: {
    total: number;
    frames: number;
    stickies: number;
    shapes: number;
    connectors: number;
    penStrokes: number;
    penNotes: number;
  };
  mode: 'ai-llm' | 'smart-local';
  generatedAt: number;
  markdown: string;
}

function cleanSnippet(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function isCenterInsideFrame(cx: number, cy: number, frame: CanvasItemSnapshot): boolean {
  return (
    cx >= frame.x &&
    cx <= frame.x + frame.width &&
    cy >= frame.y &&
    cy <= frame.y + frame.height
  );
}

function isInsideFrame(item: CanvasItemSnapshot, frame: CanvasItemSnapshot): boolean {
  return isCenterInsideFrame(item.x + item.width / 2, item.y + item.height / 2, frame);
}

/**
 * Deterministic spatial + connector-graph analyzer that works 100% offline
 * with zero API key, grouping sticky notes & recognized handwritten pen notes
 * inside Layout Boxes, tracing connector edges, and extracting action items.
 */
export function buildLocalBoardSummary(
  items: CanvasItemSnapshot[],
  recognizedPenNotes: RecognizedPenNote[] = []
): BoardSummary {
  const frames = items.filter((i) => i.type === 'frame');
  const stickies = items.filter((i) => i.type === 'sticky');
  const connectors = items.filter((i) => i.type === 'connector');
  const penStrokes = items.filter((i) => i.type === 'pen');
  const shapes = items.filter((i) => i.type === 'rect' || i.type === 'circle' || i.type === 'text');
  const contentItems = items.filter((i) => i.type !== 'frame' && i.type !== 'connector' && i.type !== 'pen');

  const byId = new Map<string, CanvasItemSnapshot>();
  for (const it of items) {
    byId.set(it.id, it);
  }

  const assignedIds = new Set<string>();
  const penFrameByCluster = new Map<string, string>();
  const sections: FrameSummarySection[] = frames.map((frame) => {
    const inside = contentItems
      .filter((it) => !assignedIds.has(it.id) && isInsideFrame(it, frame))
      .map((it) => {
        assignedIds.add(it.id);
        return {
          id: it.id,
          type: it.type,
          text: cleanSnippet(it.text) || `(${it.type})`,
          updatedBy: it.updatedBy,
        };
      });

    for (const penNote of recognizedPenNotes) {
      if (penFrameByCluster.has(penNote.clusterId)) continue;
      if (
        isCenterInsideFrame(
          penNote.x + penNote.width / 2,
          penNote.y + penNote.height / 2,
          frame
        )
      ) {
        const frameLabel = cleanSnippet(frame.title) || 'Layout Box';
        penFrameByCluster.set(penNote.clusterId, frameLabel);
        inside.push({
          id: penNote.clusterId,
          type: 'pen',
          text: penNote.text,
          updatedBy: penNote.createdBy,
        });
      }
    }

    return {
      frameId: frame.id,
      frameTitle: cleanSnippet(frame.title) || 'Layout Box',
      items: inside,
    };
  });

  const handwrittenNotes: HandwrittenSummaryNote[] = recognizedPenNotes.map((pn) => ({
    id: pn.clusterId,
    text: pn.text,
    strokeCount: pn.strokeIds.length,
    source: pn.source,
    frameTitle: penFrameByCluster.get(pn.clusterId),
    createdBy: pn.createdBy,
  }));

  const ungrouped = contentItems
    .filter((it) => !assignedIds.has(it.id))
    .slice(0, 20)
    .map((it) => ({
      id: it.id,
      type: it.type,
      text: cleanSnippet(it.text) || `(${it.type})`,
      updatedBy: it.updatedBy,
    }));

  const labelFor = (id: string | null): string => {
    if (!id) return 'Free Endpoint';
    const item = byId.get(id);
    if (!item) return 'Deleted Item';
    const raw = item.type === 'frame' ? item.title : item.text;
    const text = cleanSnippet(raw || item.type);
    return text.length > 36 ? `${text.slice(0, 33)}...` : text;
  };

  const flows: string[] = [];
  for (const conn of connectors) {
    if (conn.fromId || conn.toId) {
      flows.push(`${labelFor(conn.fromId)} -> ${labelFor(conn.toId)}`);
    }
    if (flows.length >= 12) break;
  }

  // Extract bullet points, priority items, and key sticky topics
  const actionItems: string[] = [];
  const seenActions = new Set<string>();
  for (const item of contentItems) {
    const raw = item.text || '';
    const lines = raw.split('\n');
    for (const line of lines) {
      const cleaned = line.replace(/^[•\-*]\s*/, '').trim();
      if (!cleaned || /^Item #\d+/.test(cleaned)) continue;
      const isBullet = /^[•\-*]/.test(line.trim());
      const isPriority = /priority|urgent|todo|fix|sync|auth|offline|api/i.test(cleaned);
      if ((isBullet || isPriority || item.type === 'sticky' || item.type === 'text') && !seenActions.has(cleaned)) {
        seenActions.add(cleaned);
        actionItems.push(cleaned);
      }
      if (actionItems.length >= 10) break;
    }
    if (actionItems.length >= 10) break;
  }

  // Include legible handwritten pen notes in action items & takeaways
  for (const pn of recognizedPenNotes) {
    if (pn.source === 'shape-fallback') continue;
    const cleaned = cleanSnippet(pn.text);
    if (cleaned && !seenActions.has(cleaned) && actionItems.length < 10) {
      seenActions.add(cleaned);
      actionItems.push(`Ink note: ${cleaned}`);
    }
  }

  const contributorSet = new Set<string>();
  for (const it of items) {
    if (it.createdBy && it.createdBy !== 'unknown') contributorSet.add(it.createdBy);
    if (it.updatedBy && it.updatedBy !== 'unknown') contributorSet.add(it.updatedBy);
  }
  const contributors = Array.from(contributorSet);

  const frameNames = sections.map((s) => `"${s.frameTitle}"`).slice(0, 3).join(', ');
  const headline =
    frames.length > 0
      ? `Workspace covers ${frames.length} layout section(s): ${frameNames}`
      : `Creative space contains ${contentItems.length + handwrittenNotes.length} visual notes & components`;

  const penSummaryClause =
    penStrokes.length > 0
      ? `, and ${handwrittenNotes.length} handwritten pen cluster(s) (${penStrokes.length} strokes)`
      : '';

  const overview =
    items.length === 0
      ? 'The canvas is currently empty. Add sticky notes, layout boxes, pen sketches, or shapes to generate a summary.'
      : `Analyzed ${items.length} canvas elements (${frames.length} layout boxes, ${stickies.length} sticky notes, ${shapes.length} shapes, ${connectors.length} connectors${penSummaryClause})` +
        (contributors.length > 0 ? ` authored by ${contributors.join(', ')}.` : '.');

  const mdLines: string[] = [
    `# Creative Space Summary`,
    ``,
    `**${headline}**`,
    ``,
    overview,
    ``,
  ];

  if (handwrittenNotes.length > 0) {
    mdLines.push(`## Handwritten Pen Notes`);
    for (const hn of handwrittenNotes) {
      const scope = hn.frameTitle ? ` *(in ${hn.frameTitle})*` : '';
      mdLines.push(`- **[pen • ${hn.strokeCount} strokes]** ${hn.text}${scope}`);
    }
    mdLines.push(``);
  }

  if (sections.length > 0) {
    mdLines.push(`## Sections by Layout Box`);
    for (const sec of sections) {
      mdLines.push(`### ${sec.frameTitle}`);
      if (sec.items.length === 0) {
        mdLines.push(`- *(Empty layout box)*`);
      } else {
        for (const it of sec.items) {
          mdLines.push(`- **[${it.type}]** ${it.text}`);
        }
      }
      mdLines.push(``);
    }
  }

  if (ungrouped.length > 0) {
    mdLines.push(`## Standalone Notes & Components`);
    for (const it of ungrouped) {
      mdLines.push(`- **[${it.type}]** ${it.text}`);
    }
    mdLines.push(``);
  }

  if (flows.length > 0) {
    mdLines.push(`## Connected Workflows`);
    for (const f of flows) {
      mdLines.push(`- ${f}`);
    }
    mdLines.push(``);
  }

  if (actionItems.length > 0) {
    mdLines.push(`## Key Takeaways & Action Items`);
    for (const a of actionItems) {
      mdLines.push(`- ${a}`);
    }
  }

  return {
    headline,
    overview,
    sections,
    ungrouped,
    handwrittenNotes,
    flows,
    actionItems,
    contributors,
    stats: {
      total: items.length,
      frames: frames.length,
      stickies: stickies.length,
      shapes: shapes.length,
      connectors: connectors.length,
      penStrokes: penStrokes.length,
      penNotes: handwrittenNotes.length,
    },
    mode: 'smart-local',
    generatedAt: Date.now(),
    markdown: mdLines.join('\n'),
  };
}

export async function summarizeCreativeSpace(
  items: CanvasItemSnapshot[],
  allowNetwork: boolean,
  preferredLang: string
): Promise<BoardSummary> {
  const recognizedPenNotes = await recognizePenClusters(items, allowNetwork);
  const local = buildLocalBoardSummary(items, recognizedPenNotes);

  // If online and server has an LLM key configured, upgrade headline/overview/actionItems
  if (allowNetwork && items.length > 0 && typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stats: local.stats,
          sections: local.sections,
          ungrouped: local.ungrouped,
          handwrittenNotes: local.handwrittenNotes,
          flows: local.flows,
          contributors: local.contributors,
        }),
      });
      if (resp.ok) {
        const ai = (await resp.json()) as {
          usedLlm?: boolean;
          headline?: string;
          overview?: string;
          actionItems?: string[];
        };
        if (ai.usedLlm && ai.overview) {
          local.mode = 'ai-llm';
          if (ai.headline) local.headline = ai.headline;
          local.overview = ai.overview;
          if (Array.isArray(ai.actionItems) && ai.actionItems.length > 0) {
            local.actionItems = ai.actionItems;
          }
        }
      }
    } catch {
      // gracefully stay on smart-local summary
    }
  }

  // Translate summary fields into participant's preferred language if active
  if (preferredLang && preferredLang !== 'off') {
    local.headline = translator.getDisplayText(local.headline, preferredLang, allowNetwork).text;
    local.overview = translator.getDisplayText(local.overview, preferredLang, allowNetwork).text;
    local.sections = local.sections.map((sec) => ({
      ...sec,
      frameTitle: translator.getDisplayText(sec.frameTitle, preferredLang, allowNetwork).text,
      items: sec.items.map((it) => ({
        ...it,
        text: translator.getDisplayText(it.text, preferredLang, allowNetwork).text,
      })),
    }));
    local.ungrouped = local.ungrouped.map((it) => ({
      ...it,
      text: translator.getDisplayText(it.text, preferredLang, allowNetwork).text,
    }));
    local.handwrittenNotes = local.handwrittenNotes.map((hn) => ({
      ...hn,
      text: translator.getDisplayText(hn.text, preferredLang, allowNetwork).text,
      frameTitle: hn.frameTitle
        ? translator.getDisplayText(hn.frameTitle, preferredLang, allowNetwork).text
        : undefined,
    }));
    local.actionItems = local.actionItems.map(
      (a) => translator.getDisplayText(a, preferredLang, allowNetwork).text
    );
  }

  return local;
}
