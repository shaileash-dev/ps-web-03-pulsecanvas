import React, { useMemo, useState } from 'react';
import { Plus, Trash2, User } from 'lucide-react';
import { CanvasItemSnapshot, TaskPriority, TaskStatus } from '../crdt/docSchema';
import { StudioStore } from '../crdt/studioStore';
import { translator } from '../i18n/translator';

interface KanbanViewProps {
  store: StudioStore;
  items: CanvasItemSnapshot[];
  preferredLang: string;
  allowTranslateNetwork: boolean;
}

const COLUMNS: Array<{ id: TaskStatus; title: string; accent: string }> = [
  { id: 'todo', title: 'To Do', accent: '#94A3B8' },
  { id: 'in_progress', title: 'In Progress', accent: '#FBBF24' },
  { id: 'done', title: 'Done', accent: '#34D399' },
];

const PRIORITY_NEXT: Record<TaskPriority, TaskPriority> = {
  low: 'medium',
  medium: 'high',
  high: 'low',
};

function findParentFrameName(
  item: CanvasItemSnapshot,
  frames: CanvasItemSnapshot[]
): string | null {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  for (const f of frames) {
    if (cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height) {
      return f.title || 'Layout Box';
    }
  }
  return null;
}

export const KanbanView: React.FC<KanbanViewProps> = ({
  store,
  items,
  preferredLang,
  allowTranslateNetwork,
}) => {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<TaskStatus | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const { frames, tasksByCol } = useMemo(() => {
    const frameList = items.filter((i) => i.type === 'frame');
    const grouped: Record<TaskStatus, CanvasItemSnapshot[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };
    for (const it of items) {
      if (it.type === 'frame' || it.type === 'connector' || it.type === 'pen') continue;
      const col: TaskStatus = grouped[it.status] ? it.status : 'todo';
      grouped[col].push(it);
    }
    return { frames: frameList, tasksByCol: grouped };
  }, [items]);

  const handleAddCard = (status: TaskStatus) => {
    const count = tasksByCol[status].length;
    const colIndex = status === 'todo' ? 0 : status === 'in_progress' ? 1 : 2;
    const id = store.createItem({
      type: 'sticky',
      x: 120 + colIndex * 240,
      y: 540 + (count % 4) * 200,
      width: 210,
      height: 170,
      text: 'New Task',
      status,
      priority: 'medium',
      assignee: store.userProfile.name,
      fill: status === 'done' ? '#BBF7D0' : status === 'in_progress' ? '#FEF08A' : '#BAE6FD',
      stroke: status === 'done' ? '#16A34A' : status === 'in_progress' ? '#EAB308' : '#0284C7',
    });
    store.stopUndoCapturing();
    setEditingId(id);
  };

  return (
    <div className="morph-view-shell">
      <div className="morph-view-header">
        <div>
          <h2 className="morph-view-title">Kanban Board Mode</h2>
          <p className="morph-view-subtitle">
            Drag cards between To Do, In Progress, and Done — changes sync live with Canvas, Table, and Mind Map.
          </p>
        </div>
      </div>

      <div className="kanban-board">
        {COLUMNS.map((col) => {
          const colItems = tasksByCol[col.id];
          return (
            <section
              key={col.id}
              className={`kanban-column ${dropCol === col.id ? 'kanban-column-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDropCol(col.id);
              }}
              onDragLeave={() => setDropCol(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDropCol(null);
                const id = e.dataTransfer.getData('text/plain') || draggedId;
                if (id) {
                  store.updateItemProps(id, { status: col.id });
                  store.stopUndoCapturing();
                }
                setDraggedId(null);
              }}
            >
              <div className="kanban-col-header">
                <div className="kanban-col-title-wrap">
                  <span className="kanban-col-dot" style={{ backgroundColor: col.accent }} />
                  <span className="kanban-col-title">{col.title}</span>
                </div>
                <span className="kanban-col-count">{colItems.length}</span>
              </div>

              <div className="kanban-cards">
                {colItems.map((card) => {
                  const frameName = findParentFrameName(card, frames);
                  const display = translator.getDisplayText(
                    card.text || `(${card.type})`,
                    preferredLang,
                    allowTranslateNetwork
                  );

                  return (
                    <article
                      key={card.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggedId(card.id);
                        e.dataTransfer.setData('text/plain', card.id);
                      }}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDropCol(null);
                      }}
                      className="kanban-card"
                    >
                      <div className="kanban-card-top">
                        <span className="kanban-card-type">{card.type}</span>
                        {frameName && <span className="kanban-card-frame">{frameName}</span>}
                        <button
                          type="button"
                          className="kanban-delete-btn"
                          onClick={() => store.deleteItems([card.id])}
                          title="Delete item"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      {editingId === card.id ? (
                        <textarea
                          autoFocus
                          className="kanban-card-textarea"
                          value={card.text}
                          onChange={(e) => store.updateItemText(card.id, 'text', e.target.value)}
                          onBlur={() => {
                            store.stopUndoCapturing();
                            setEditingId(null);
                          }}
                          rows={3}
                        />
                      ) : (
                        <div
                          className="kanban-card-text"
                          onClick={() => setEditingId(card.id)}
                          title="Click to edit text"
                        >
                          {display.text}
                        </div>
                      )}

                      <div className="kanban-card-footer">
                        <button
                          type="button"
                          className={`priority-badge priority-${card.priority}`}
                          onClick={() =>
                            store.updateItemProps(card.id, {
                              priority: PRIORITY_NEXT[card.priority],
                            })
                          }
                          title="Click to cycle priority"
                        >
                          {card.priority.toUpperCase()}
                        </button>

                        <label className="kanban-assignee-wrap" title="Assigned person">
                          <User size={12} />
                          <input
                            className="kanban-assignee-input"
                            value={card.assignee}
                            placeholder="Assign..."
                            onChange={(e) =>
                              store.updateItemProps(card.id, { assignee: e.target.value })
                            }
                          />
                        </label>

                        <select
                          className="kanban-status-select"
                          value={card.status}
                          onChange={(e) =>
                            store.updateItemProps(card.id, {
                              status: e.target.value as TaskStatus,
                            })
                          }
                          aria-label="Move status"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="done">Done</option>
                        </select>
                      </div>
                    </article>
                  );
                })}
              </div>

              <button
                type="button"
                className="kanban-add-btn"
                onClick={() => handleAddCard(col.id)}
              >
                <Plus size={14} />
                <span>Add Task</span>
              </button>
            </section>
          );
        })}
      </div>
    </div>
  );
};
