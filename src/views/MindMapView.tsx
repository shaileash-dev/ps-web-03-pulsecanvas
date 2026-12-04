import React, { useMemo, useState } from 'react';
import { GitBranch, Plus } from 'lucide-react';
import { CanvasItemSnapshot } from '../crdt/docSchema';
import { StudioStore } from '../crdt/studioStore';
import { translator } from '../i18n/translator';

interface MindMapViewProps {
  store: StudioStore;
  items: CanvasItemSnapshot[];
  roomName: string;
  preferredLang: string;
  allowTranslateNetwork: boolean;
}

interface BranchNode {
  item: CanvasItemSnapshot;
  children: BranchNode[];
}

function isInsideFrame(item: CanvasItemSnapshot, frame: CanvasItemSnapshot): boolean {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
}

export const MindMapView: React.FC<MindMapViewProps> = ({
  store,
  items,
  roomName,
  preferredLang,
  allowTranslateNetwork,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);

  const { branches, standalone } = useMemo(() => {
    const frames = items.filter((i) => i.type === 'frame');
    const connectors = items.filter((i) => i.type === 'connector');
    const content = items.filter((i) => i.type !== 'frame' && i.type !== 'connector' && i.type !== 'pen');

    const childrenByParent = new Map<string, CanvasItemSnapshot[]>();
    const hasIncoming = new Set<string>();
    const byId = new Map<string, CanvasItemSnapshot>();
    for (const it of items) byId.set(it.id, it);

    for (const c of connectors) {
      if (c.fromId && c.toId && c.fromId !== c.toId) {
        const dst = byId.get(c.toId);
        if (dst && dst.type !== 'frame') {
          hasIncoming.add(dst.id);
          const list = childrenByParent.get(c.fromId) ?? [];
          if (!list.some((x) => x.id === dst.id)) list.push(dst);
          childrenByParent.set(c.fromId, list);
        }
      }
    }

    const buildSubtree = (root: CanvasItemSnapshot, visited: Set<string>): BranchNode => {
      visited.add(root.id);
      const next = (childrenByParent.get(root.id) ?? []).filter((ch) => !visited.has(ch.id));
      return {
        item: root,
        children: next.map((ch) => buildSubtree(ch, new Set(visited))),
      };
    };

    const assignedToFrame = new Set<string>();
    const frameBranches = frames.map((frame) => {
      const inside = content.filter((it) => isInsideFrame(it, frame));
      for (const it of inside) assignedToFrame.add(it.id);

      // Roots inside the frame are items without incoming edges from inside the same frame
      const insideIds = new Set(inside.map((x) => x.id));
      const roots = inside.filter((it) => {
        const incomingFromSameFrame = connectors.some(
          (c) => c.toId === it.id && c.fromId && insideIds.has(c.fromId)
        );
        return !incomingFromSameFrame;
      });

      const subNodes: BranchNode[] = (roots.length > 0 ? roots : inside).map((r) =>
        buildSubtree(r, new Set([frame.id]))
      );
      return { frame, nodes: subNodes };
    });

    const ungrouped = content.filter((it) => !assignedToFrame.has(it.id) && !hasIncoming.has(it.id));
    const standaloneNodes = ungrouped.map((it) => buildSubtree(it, new Set()));

    return { branches: frameBranches, standalone: standaloneNodes };
  }, [items]);

  const handleAddBranch = (parentItem: CanvasItemSnapshot) => {
    const newId = store.createItem({
      type: 'sticky',
      x: parentItem.x + parentItem.width + 70,
      y: parentItem.y + 20,
      width: 195,
      height: 150,
      text: 'Branch Idea',
      status: 'todo',
      priority: 'medium',
      assignee: store.userProfile.name,
      fill: '#DDD6FE',
      stroke: '#7C3AED',
    });

    store.createItem({
      type: 'connector',
      x: 0,
      y: 0,
      fromId: parentItem.id,
      fromAnchor: 'right',
      toId: newId,
      toAnchor: 'left',
      stroke: '#A855F7',
    });
    store.stopUndoCapturing();
    setEditingId(newId);
  };

  const renderNodeCard = (node: BranchNode, depth = 0) => {
    const { item, children } = node;
    const raw = item.type === 'frame' ? item.title : item.text;
    const display = translator.getDisplayText(
      raw || `(${item.type})`,
      preferredLang,
      allowTranslateNetwork
    );

    return (
      <div key={item.id} className="mindmap-node-group">
        <div className="mindmap-node-row">
          {depth > 0 && <div className="mindmap-connector-line" />}
          <div className="mindmap-node-card" style={{ borderLeftColor: item.stroke || '#38BDF8' }}>
            <div className="mindmap-node-head">
              <span className="mindmap-type-tag">{item.type}</span>
              <span className={`priority-badge priority-${item.priority}`}>
                {item.priority}
              </span>
              {item.assignee && <span className="mindmap-assignee">@{item.assignee}</span>}
              <button
                type="button"
                className="mindmap-branch-btn"
                onClick={() => handleAddBranch(item)}
                title="Add connected child branch"
              >
                <Plus size={12} /> Branch
              </button>
            </div>

            {editingId === item.id ? (
              <input
                autoFocus
                className="mindmap-edit-input"
                value={raw}
                onChange={(e) =>
                  store.updateItemText(
                    item.id,
                    item.type === 'frame' ? 'title' : 'text',
                    e.target.value
                  )
                }
                onBlur={() => {
                  store.stopUndoCapturing();
                  setEditingId(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setEditingId(null);
                }}
              />
            ) : (
              <div
                className="mindmap-node-text"
                onClick={() => setEditingId(item.id)}
                title="Click to edit"
              >
                {display.text}
              </div>
            )}
          </div>
        </div>

        {children.length > 0 && (
          <div className="mindmap-children">
            {children.map((ch) => renderNodeCard(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="morph-view-shell">
      <div className="morph-view-header">
        <div>
          <h2 className="morph-view-title">Mind Map Mode (Connected Branches)</h2>
          <p className="morph-view-subtitle">
            Visualizes Layout Boxes and Connectors as hierarchical branches. Click <strong>+ Branch</strong> on any node to grow your diagram.
          </p>
        </div>
      </div>

      <div className="mindmap-canvas">
        <div className="mindmap-tree">
          <div className="mindmap-root-node">
            <GitBranch size={16} />
            <span>{roomName}</span>
          </div>

          <div className="mindmap-branches">
            {branches.map(({ frame, nodes }) => {
              const titleView = translator.getDisplayText(
                frame.title || 'Layout Box',
                preferredLang,
                allowTranslateNetwork
              );
              return (
                <div key={frame.id} className="mindmap-branch-cluster">
                  <div className="mindmap-connector-line" />
                  <div className="mindmap-frame-pill">
                    <span>{titleView.text}</span>
                    <button
                      type="button"
                      className="mindmap-branch-btn"
                      onClick={() => handleAddBranch(frame)}
                    >
                      <Plus size={12} /> Branch
                    </button>
                  </div>
                  <div className="mindmap-children">
                    {nodes.map((n) => renderNodeCard(n, 1))}
                  </div>
                </div>
              );
            })}

            {standalone.length > 0 && (
              <div className="mindmap-branch-cluster">
                <div className="mindmap-connector-line" />
                <div className="mindmap-frame-pill mindmap-frame-pill-muted">
                  <span>Standalone Ideas</span>
                </div>
                <div className="mindmap-children">
                  {standalone.map((n) => renderNodeCard(n, 1))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
