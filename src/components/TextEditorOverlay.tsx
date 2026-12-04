import React, { useEffect, useRef } from 'react';
import { CanvasItemSnapshot } from '../crdt/docSchema';
import { Viewport } from '../canvas/types';

interface TextEditorOverlayProps {
  item: CanvasItemSnapshot;
  viewport: Viewport;
  onChange: (field: 'text' | 'title', value: string) => void;
  onClose: () => void;
}

export const TextEditorOverlay: React.FC<TextEditorOverlayProps> = ({
  item,
  viewport,
  onChange,
  onClose,
}) => {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isFrame = item.type === 'frame';
  const field: 'text' | 'title' = isFrame ? 'title' : 'text';
  const value = isFrame ? item.title : item.text;

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [item.id]);

  const screenX = item.x * viewport.zoom + viewport.x;
  const screenY = item.y * viewport.zoom + viewport.y;
  const screenW = item.width * viewport.zoom;
  const screenH = item.height * viewport.zoom;

  const isLightFill =
    item.type === 'sticky' ||
    (item.fill.startsWith('#') &&
      (item.fill.toLowerCase().startsWith('#fe') ||
        item.fill.toLowerCase().startsWith('#ba') ||
        item.fill.toLowerCase().startsWith('#bb') ||
        item.fill.toLowerCase().startsWith('#fb') ||
        item.fill.toLowerCase().startsWith('#dd')));

  const style: React.CSSProperties = isFrame
    ? {
        left: screenX + 8 * viewport.zoom,
        top: screenY + 6 * viewport.zoom,
        width: Math.max(160, screenW - 16 * viewport.zoom),
        height: Math.max(28, 30 * viewport.zoom),
        fontSize: `${Math.max(11, 13 * viewport.zoom)}px`,
        color: '#F8FAFC',
        background: 'rgba(15, 23, 42, 0.92)',
        border: '1px solid #38BDF8',
        borderRadius: '6px',
        padding: '4px 8px',
        textAlign: 'left',
      }
    : {
        left: screenX + 6 * viewport.zoom,
        top: screenY + (item.type === 'sticky' ? 14 : 6) * viewport.zoom,
        width: Math.max(80, screenW - 12 * viewport.zoom),
        height: Math.max(60, screenH - (item.type === 'sticky' ? 20 : 12) * viewport.zoom),
        fontSize: `${Math.max(11, item.fontSize * viewport.zoom)}px`,
        lineHeight: 1.32,
        color: isLightFill ? '#0F172A' : '#F8FAFC',
        background: item.type === 'text' ? 'rgba(15, 23, 42, 0.85)' : 'transparent',
        border: '1.5px dashed rgba(56, 189, 248, 0.85)',
        borderRadius: '8px',
        padding: `${6 * viewport.zoom}px`,
        textAlign: item.type === 'rect' || item.type === 'circle' ? 'center' : 'left',
      };

  return (
    <textarea
      ref={inputRef}
      value={value}
      onChange={(e) => onChange(field, e.target.value)}
      onBlur={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (isFrame && e.key === 'Enter')) {
          e.preventDefault();
          onClose();
        }
        e.stopPropagation();
      }}
      placeholder={isFrame ? 'Layout Box Title...' : 'Type note...'}
      className="canvas-text-editor"
      style={style}
    />
  );
};
