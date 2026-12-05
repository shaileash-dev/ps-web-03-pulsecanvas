import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { CanvasItemSnapshot, TaskPriority, TaskStatus } from '../crdt/docSchema';
import { StudioStore } from '../crdt/studioStore';
import { translator } from '../i18n/translator';

interface TableViewProps {
  store: StudioStore;
  items: CanvasItemSnapshot[];
  preferredLang: string;
  allowTranslateNetwork: boolean;
}

function findFrameTitle(item: CanvasItemSnapshot, frames: CanvasItemSnapshot[]): string {
  if (item.type === 'frame') return '—';
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  for (const f of frames) {
    if (cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height) {
      return f.title || 'Layout Box';
    }
  }
  return 'Standalone';
}

export const TableView: React.FC<TableViewProps> = ({
  store,
  items,
  preferredLang,
  allowTranslateNetwork,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');

  const frames = useMemo(() => items.filter((i) => i.type === 'frame'), [items]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (it.type === 'connector' || it.type === 'pen') return false;
      if (statusFilter !== 'all' && it.status !== statusFilter) return false;
      if (!q) return true;
      const content = (it.type === 'frame' ? it.title : it.text).toLowerCase();
      return (
        content.includes(q) ||
        it.assignee.toLowerCase().includes(q) ||
        it.type.toLowerCase().includes(q)
      );
    });
  }, [items, query, statusFilter]);

  const handleAddRow = () => {
    store.createItem({
      type: 'sticky',
      x: 140 + (rows.length % 4) * 220,
      y: 540 + Math.floor(rows.length / 4) * 190,
      text: 'New Spreadsheet Task',
      status: statusFilter === 'all' ? 'todo' : statusFilter,
      priority: 'medium',
      assignee: store.userProfile.name,
    });
    store.stopUndoCapturing();
  };

  return (
    <div className="morph-view-shell">
      <div className="morph-view-header">
        <div>
          <h2 className="morph-view-title">Table Mode (Live Spreadsheet)</h2>
          <p className="morph-view-subtitle">
            Edit any cell inline — updates immediately across Canvas, Kanban, and Mind Map via Yjs
            CRDT.
          </p>
        </div>

        <div className="table-toolbar">
          <div className="table-search">
            <Search size={14} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter tasks or assignees..."
            />
          </div>

          <select
            className="table-filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TaskStatus)}
          >
            <option value="all">All Statuses</option>
            <option value="todo">To Do</option>
            <option value="in_progress">In Progress</option>
            <option value="done">Done</option>
          </select>

          <button type="button" className="table-add-btn" onClick={handleAddRow}>
            <Plus size={14} />
            <span>Add Row</span>
          </button>
        </div>
      </div>

      <div className="table-scroll-wrap">
        <table className="morph-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Type</th>
              <th>Content / Title</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Assigned To</th>
              <th>Layout Box</th>
              <th>Updated By</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const isFrame = row.type === 'frame';
              const rawText = isFrame ? row.title : row.text;
              const translated =
                preferredLang !== 'off'
                  ? translator.getDisplayText(rawText, preferredLang, allowTranslateNetwork)
                  : { text: rawText, translated: false };

              return (
                <tr key={row.id}>
                  <td className="table-num">{idx + 1}</td>
                  <td>
                    <span className="table-type-pill">{row.type}</span>
                  </td>
                  <td className="table-content-cell">
                    <input
                      className="table-cell-input"
                      aria-label={`Content for ${row.type} row ${idx + 1}`}
                      value={rawText}
                      onChange={(e) =>
                        store.updateItemText(row.id, isFrame ? 'title' : 'text', e.target.value)
                      }
                    />
                    {translated.translated && (
                      <div className="table-translated-hint">{translated.text}</div>
                    )}
                  </td>
                  <td>
                    {isFrame ? (
                      <span className="table-muted">—</span>
                    ) : (
                      <select
                        className={`table-status-select status-${row.status}`}
                        aria-label={`Status for ${rawText || `row ${idx + 1}`}`}
                        value={row.status}
                        onChange={(e) =>
                          store.updateItemProps(row.id, { status: e.target.value as TaskStatus })
                        }
                      >
                        <option value="todo">To Do</option>
                        <option value="in_progress">In Progress</option>
                        <option value="done">Done</option>
                      </select>
                    )}
                  </td>
                  <td>
                    {isFrame ? (
                      <span className="table-muted">—</span>
                    ) : (
                      <select
                        className={`table-priority-select priority-${row.priority}`}
                        aria-label={`Priority for ${rawText || `row ${idx + 1}`}`}
                        value={row.priority}
                        onChange={(e) =>
                          store.updateItemProps(row.id, {
                            priority: e.target.value as TaskPriority,
                          })
                        }
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                      </select>
                    )}
                  </td>
                  <td>
                    {isFrame ? (
                      <span className="table-muted">—</span>
                    ) : (
                      <input
                        className="table-cell-input"
                        aria-label={`Assignee for ${rawText || `row ${idx + 1}`}`}
                        value={row.assignee}
                        placeholder="Unassigned"
                        onChange={(e) =>
                          store.updateItemProps(row.id, { assignee: e.target.value })
                        }
                      />
                    )}
                  </td>
                  <td className="table-muted">{findFrameTitle(row, frames)}</td>
                  <td className="table-muted">{row.updatedBy}</td>
                  <td>
                    <button
                      type="button"
                      className="table-delete-btn"
                      onClick={() => store.deleteItems([row.id])}
                      title="Delete item"
                      aria-label={`Delete ${rawText || `${row.type} row ${idx + 1}`}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="table-empty">
                  No matching items. Click <strong>Add Row</strong> to create one.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
