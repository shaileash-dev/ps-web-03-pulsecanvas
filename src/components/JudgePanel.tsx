import React, { useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Flame,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Trash,
} from 'lucide-react';
import { RenderStats } from '../canvas/types';

interface JudgePanelProps {
  stats: RenderStats;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitBoard: () => void;
  onSpawnStress: (count: number) => void;
  onRunBotBurst: () => void;
  onResetTemplate: () => void;
  onClearBoard: () => void;
}

export const JudgePanel: React.FC<JudgePanelProps> = ({
  stats,
  zoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFitBoard,
  onSpawnStress,
  onRunBotBurst,
  onResetTemplate,
  onClearBoard,
}) => {
  const [expanded, setExpanded] = useState(false);

  const fpsColor = stats.fps >= 55 ? 'fps-good' : stats.fps >= 35 ? 'fps-warn' : 'fps-bad';

  return (
    <div className="judge-hud">
      {expanded && (
        <div className="judge-drawer">
          <div className="judge-drawer-title">Live Stress & CRDT Test Bench</div>
          <div className="judge-actions">
            <button type="button" className="judge-btn" onClick={() => onSpawnStress(500)}>
              <Flame size={14} className="text-amber" />
              <span>+500 Items Stress Test</span>
            </button>
            <button type="button" className="judge-btn" onClick={onRunBotBurst}>
              <Bot size={14} className="text-sky" />
              <span>Simulate Teammates</span>
            </button>
            <button type="button" className="judge-btn" onClick={onResetTemplate}>
              <RotateCcw size={14} className="text-emerald" />
              <span>Reset Starter Board</span>
            </button>
            <button type="button" className="judge-btn judge-btn-danger" onClick={onClearBoard}>
              <Trash size={14} />
              <span>Clear</span>
            </button>
          </div>
          <div className="judge-hint">
            Tip: Double-click any sticky/box to edit text. Open a 2nd tab with the Room link, toggle{' '}
            <strong>Offline</strong>, edit the same sticky note in both tabs, then reconnect!
          </div>
        </div>
      )}

      <div className="perf-bar">
        <div className="perf-metric">
          <Activity size={14} className={fpsColor} />
          <span className={`perf-val ${fpsColor}`}>{stats.fps} FPS</span>
          <span className="perf-sub">({stats.frameTimeMs} ms)</span>
        </div>
        <div className="divider-v-sm" />
        <div className="perf-metric">
          <span className="perf-val">{stats.visibleItems}</span>
          <span className="perf-sub">/ {stats.totalItems} items</span>
        </div>
        <div className="divider-v-sm" />
        <div className="perf-zoom-group">
          <button
            type="button"
            className="zoom-mini-btn"
            onClick={onZoomOut}
            title="Zoom Out (-)"
            aria-label="Zoom out"
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="zoom-pct-btn"
            onClick={onResetZoom}
            title="Reset Zoom to 100% (Shortcut: 0)"
            aria-label={`Reset zoom to 100 percent, currently ${Math.round(zoom * 100)} percent`}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="zoom-mini-btn"
            onClick={onZoomIn}
            title="Zoom In (+)"
            aria-label="Zoom in"
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className="zoom-fit-btn"
            onClick={onFitBoard}
            title="Fit All Items"
            aria-label="Fit all board items in view"
          >
            <Maximize2 size={11} />
            <span>Fit</span>
          </button>
        </div>
        <button
          type="button"
          className="perf-toggle"
          onClick={() => setExpanded((e) => !e)}
          title="Toggle Demo & Stress Test Controls"
          aria-expanded={expanded}
          aria-label="Toggle live stress and CRDT test bench"
        >
          {expanded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>
    </div>
  );
};
