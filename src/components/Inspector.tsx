import React from 'react';
import { ArrowDownToLine, ArrowUpToLine, Sparkles, Trash2 } from 'lucide-react';
import { CanvasItemSnapshot, TaskPriority, TaskStatus } from '../crdt/docSchema';

interface InspectorProps {
  selectedItems: CanvasItemSnapshot[];
  onUpdateProps: (id: string, updates: Partial<CanvasItemSnapshot>) => void;
  onDeleteSelected: () => void;
  onConvertPenToNote?: () => void;
  convertingPen?: boolean;
}

const FILL_SWATCHES = [
  { fill: '#FEF08A', stroke: '#EAB308', label: 'Yellow' },
  { fill: '#BAE6FD', stroke: '#0284C7', label: 'Sky' },
  { fill: '#BBF7D0', stroke: '#16A34A', label: 'Mint' },
  { fill: '#FBCFE8', stroke: '#DB2777', label: 'Rose' },
  { fill: '#DDD6FE', stroke: '#7C3AED', label: 'Violet' },
  { fill: '#1E293B', stroke: '#818CF8', label: 'Slate' },
  { fill: '#0F766E', stroke: '#2DD4BF', label: 'Teal' },
];

export const Inspector: React.FC<InspectorProps> = ({
  selectedItems,
  onUpdateProps,
  onDeleteSelected,
  onConvertPenToNote,
  convertingPen = false,
}) => {
  if (selectedItems.length === 0) return null;

  const primary = selectedItems[0];

  const applyToAll = (updates: Partial<CanvasItemSnapshot>) => {
    for (const item of selectedItems) {
      onUpdateProps(item.id, updates);
    }
  };

  return (
    <aside className="inspector" aria-label="Selected item inspector">
      <div className="inspector-header">
        <span className="inspector-title">
          {selectedItems.length === 1
            ? primary.type.toUpperCase()
            : `${selectedItems.length} ITEMS`}
        </span>
        <button
          type="button"
          className="inspector-delete-btn"
          onClick={onDeleteSelected}
          title="Delete selected (Backspace)"
          aria-label="Delete selected items"
        >
          <Trash2 size={15} />
        </button>
      </div>

      {primary.type !== 'connector' && primary.type !== 'pen' && (
        <div className="inspector-section">
          <div className="inspector-label">Color Theme</div>
          <div className="swatch-row">
            {FILL_SWATCHES.map((sw) => (
              <button
                key={sw.fill}
                type="button"
                className={`swatch-btn ${primary.fill === sw.fill ? 'swatch-active' : ''}`}
                style={{ backgroundColor: sw.fill, borderColor: sw.stroke }}
                title={sw.label}
                aria-label={`${sw.label} color theme`}
                aria-pressed={primary.fill === sw.fill}
                onClick={() =>
                  applyToAll(
                    primary.type === 'frame'
                      ? { stroke: sw.stroke }
                      : { fill: sw.fill, stroke: sw.stroke }
                  )
                }
              />
            ))}
          </div>
        </div>
      )}

      {(primary.type === 'connector' || primary.type === 'pen') && (
        <>
          <div className="inspector-section">
            <div className="inspector-label">
              {primary.type === 'pen' ? 'Ink Color' : 'Connector Stroke'}
            </div>
            <div className="swatch-row">
              {['#38BDF8', '#34D399', '#FACC15', '#FB7185', '#A78BFA', '#F8FAFC'].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch-btn ${primary.stroke === c ? 'swatch-active' : ''}`}
                  style={{ backgroundColor: c, borderColor: '#FFFFFF' }}
                  aria-label={`Stroke color ${c}`}
                  aria-pressed={primary.stroke === c}
                  onClick={() => applyToAll({ stroke: c })}
                />
              ))}
            </div>
          </div>

          {primary.type === 'pen' && (
            <>
              <div className="inspector-section">
                <div className="inspector-label">Stroke Width ({primary.strokeWidth}px)</div>
                <div className="size-row">
                  {[2, 4, 7].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={`size-pill ${primary.strokeWidth === w ? 'size-pill-active' : ''}`}
                      aria-pressed={primary.strokeWidth === w}
                      onClick={() => applyToAll({ strokeWidth: w })}
                    >
                      {w}px
                    </button>
                  ))}
                </div>
              </div>

              {onConvertPenToNote && (
                <div className="inspector-section">
                  <button
                    type="button"
                    className="inspector-ocr-btn"
                    onClick={onConvertPenToNote}
                    disabled={convertingPen}
                    title="Recognize handwritten ink and convert it into an editable Sticky Note"
                  >
                    <Sparkles size={14} />
                    <span>{convertingPen ? 'Reading Ink...' : 'Ink → Sticky Note'}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {primary.type !== 'connector' && primary.type !== 'frame' && primary.type !== 'pen' && (
        <div className="inspector-section">
          <div className="inspector-label">Text Size ({primary.fontSize}px)</div>
          <div className="size-row">
            {[13, 15, 18, 22].map((sz) => (
              <button
                key={sz}
                type="button"
                className={`size-pill ${primary.fontSize === sz ? 'size-pill-active' : ''}`}
                aria-label={`Text size ${sz} pixels`}
                aria-pressed={primary.fontSize === sz}
                onClick={() => applyToAll({ fontSize: sz })}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      )}

      {primary.type !== 'connector' && primary.type !== 'frame' && primary.type !== 'pen' && (
        <>
          <div className="inspector-section">
            <div className="inspector-label">Task Status</div>
            <select
              className="inspector-select"
              aria-label="Task status"
              value={primary.status}
              onChange={(e) => applyToAll({ status: e.target.value as TaskStatus })}
            >
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
            </select>
          </div>

          <div className="inspector-section">
            <div className="inspector-label">Priority</div>
            <div className="size-row">
              {(['low', 'medium', 'high'] as TaskPriority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`size-pill ${primary.priority === p ? 'size-pill-active' : ''}`}
                  aria-pressed={primary.priority === p}
                  onClick={() => applyToAll({ priority: p })}
                >
                  {p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="inspector-section">
            <div className="inspector-label">Assigned Person</div>
            <input
              className="inspector-input"
              aria-label="Assigned person"
              value={primary.assignee}
              placeholder="Unassigned..."
              maxLength={28}
              onChange={(e) => applyToAll({ assignee: e.target.value })}
            />
          </div>
        </>
      )}

      <div className="inspector-section">
        <div className="inspector-label">Layering</div>
        <div className="layer-row">
          <button
            type="button"
            className="layer-btn"
            onClick={() => applyToAll({ zIndex: Date.now() })}
          >
            <ArrowUpToLine size={14} /> Front
          </button>
          <button type="button" className="layer-btn" onClick={() => applyToAll({ zIndex: 1 })}>
            <ArrowDownToLine size={14} /> Back
          </button>
        </div>
      </div>

      {selectedItems.length === 1 && (
        <div className="inspector-meta">
          Last edited by <strong>{primary.updatedBy}</strong>
        </div>
      )}
    </aside>
  );
};
