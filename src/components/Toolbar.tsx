import React from 'react';
import { clashAudio } from '../audio/clashAudio';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Frame,
  Hand,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Type,
} from 'lucide-react';
import { ToolType } from '../canvas/types';

interface ToolbarProps {
  activeTool: ToolType;
  onSelectTool: (tool: ToolType) => void;
}

const TOOLS: Array<{ id: ToolType; label: string; shortcut: string; icon: React.ReactNode }> = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: <MousePointer2 size={18} /> },
  { id: 'pan', label: 'Pan Canvas', shortcut: 'H', icon: <Hand size={18} /> },
  { id: 'sticky', label: 'Sticky Note', shortcut: 'S', icon: <StickyNote size={18} /> },
  { id: 'rect', label: 'Shape / Card', shortcut: 'R', icon: <Square size={18} /> },
  { id: 'circle', label: 'Circle Node', shortcut: 'O', icon: <Circle size={18} /> },
  { id: 'frame', label: 'Layout Box', shortcut: 'F', icon: <Frame size={18} /> },
  { id: 'connector', label: 'Connector', shortcut: 'C', icon: <ArrowUpRight size={18} /> },
  { id: 'pen', label: 'Freehand Pen', shortcut: 'P', icon: <Pencil size={18} /> },
  { id: 'eraser', label: 'Eraser', shortcut: 'E', icon: <Eraser size={18} /> },
  { id: 'text', label: 'Text Label', shortcut: 'T', icon: <Type size={18} /> },
];

export const Toolbar: React.FC<ToolbarProps> = ({ activeTool, onSelectTool }) => {
  return (
    <aside className="toolbar" aria-label="Canvas tools">
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          onClick={() => {
            clashAudio.playClick();
            onSelectTool(tool.id);
          }}
          className={`tool-btn ${activeTool === tool.id ? 'tool-btn-active' : ''}`}
          title={`${tool.label} (${tool.shortcut})`}
          aria-label={`${tool.label} (${tool.shortcut})`}
          aria-pressed={activeTool === tool.id}
        >
          {tool.icon}
          <span className="tool-shortcut" aria-hidden="true">
            {tool.shortcut}
          </span>
        </button>
      ))}
    </aside>
  );
};
