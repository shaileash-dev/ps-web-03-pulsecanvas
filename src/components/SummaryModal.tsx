import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import { ClashElixirSvg } from './ClashEmblems';
import { BoardSummary } from '../ai/summarizer';
import { CanvasItemSnapshot } from '../crdt/docSchema';
import {
  exportBoardJson,
  exportBoardPng,
  exportSummaryMarkdown,
  exportSummaryPdf,
  exportSummaryText,
} from '../export/exporters';
import { getLanguageShort } from '../i18n/translator';

interface SummaryModalProps {
  open: boolean;
  loading: boolean;
  summary: BoardSummary | null;
  items: CanvasItemSnapshot[];
  roomName: string;
  preferredLang: string;
  onRefresh: () => void;
  onClose: () => void;
}

export const SummaryModal: React.FC<SummaryModalProps> = ({
  open,
  loading,
  summary,
  items,
  roomName,
  preferredLang,
  onRefresh,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    modalRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyMarkdown = () => {
    if (!summary) return;
    navigator.clipboard?.writeText(summary.markdown);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="summary-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        className="summary-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="summary-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="summary-header">
          <div className="summary-title-group">
            <div className="summary-icon">
              <ClashElixirSvg size={20} />
            </div>
            <div>
              <div id="summary-modal-title" className="summary-title">
                AI Creative Space Summary
              </div>
              <div className="summary-subtitle">
                {summary?.mode === 'ai-llm' ? 'LLM Synthesis' : 'Spatial & Graph Analysis'}
                {preferredLang !== 'off' ? ` • ${getLanguageShort(preferredLang)}` : ''}
              </div>
            </div>
          </div>

          <div className="summary-header-actions">
            <button
              type="button"
              className="summary-action-btn"
              onClick={handleCopyMarkdown}
              disabled={!summary}
              title="Copy summary as Markdown"
            >
              {copied ? <Check size={14} className="text-emerald" /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy MD'}</span>
            </button>
            <button
              type="button"
              className="summary-action-btn"
              onClick={onRefresh}
              disabled={loading}
              title="Re-analyze current board"
            >
              <RefreshCw size={14} className={loading ? 'spin-anim' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="summary-close-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {summary && (
          <div className="summary-export-bar">
            <span className="summary-export-label">
              <Download size={13} /> Export:
            </span>
            <button
              type="button"
              className="export-pill export-pill-pdf"
              onClick={() => exportSummaryPdf(summary, items, roomName, preferredLang)}
              title="Print / Save formatted report + board snapshot as PDF"
            >
              <Printer size={13} />
              <span>PDF</span>
            </button>
            <button
              type="button"
              className="export-pill"
              onClick={() => exportSummaryMarkdown(summary, roomName)}
              title="Download summary as Markdown (.md)"
            >
              <FileText size={13} />
              <span>Markdown (.md)</span>
            </button>
            <button
              type="button"
              className="export-pill"
              onClick={() => exportBoardJson(summary, items, roomName)}
              title="Download full summary + canvas items as JSON"
            >
              <FileCode2 size={13} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              className="export-pill"
              onClick={() => exportSummaryText(summary, roomName)}
              title="Download plain text report (.txt)"
            >
              <FileText size={13} />
              <span>TXT</span>
            </button>
            <button
              type="button"
              className="export-pill"
              onClick={() => exportBoardPng(items, roomName, preferredLang)}
              disabled={items.length === 0}
              title="Download full-board canvas snapshot (.png)"
            >
              <ImageIcon size={13} />
              <span>Board PNG</span>
            </button>
          </div>
        )}

        <div className="summary-body">
          {loading && !summary ? (
            <div className="summary-loading">
              Analyzing layout boxes, sticky notes, handwritten pen strokes, and connector flows...
            </div>
          ) : summary ? (
            <>
              <div className="summary-hero">
                <div className="summary-headline">{summary.headline}</div>
                <p className="summary-overview">{summary.overview}</p>
                <div className="summary-stats">
                  <span className="summary-stat">{summary.stats.frames} Layout Boxes</span>
                  <span className="summary-stat">{summary.stats.stickies} Sticky Notes</span>
                  <span className="summary-stat">{summary.stats.shapes} Shapes</span>
                  <span className="summary-stat">{summary.stats.connectors} Connectors</span>
                  {summary.stats.penStrokes > 0 && (
                    <span className="summary-stat">
                      {summary.stats.penNotes} Ink Notes ({summary.stats.penStrokes} strokes)
                    </span>
                  )}
                </div>
              </div>

              {summary.handwrittenNotes.length > 0 && (
                <div className="summary-block">
                  <div className="summary-block-title">Handwritten Pen Recognition</div>
                  <ul className="summary-list">
                    {summary.handwrittenNotes.map((hn) => (
                      <li key={hn.id}>
                        <span className="summary-type-pill">
                          {hn.source === 'vision-llm'
                            ? 'Vision AI'
                            : hn.source === 'ocr-local'
                              ? 'OCR'
                              : 'Sketch'}
                        </span>
                        <span>
                          {hn.text}
                          {hn.frameTitle ? ` (${hn.frameTitle})` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.sections.length > 0 && (
                <div className="summary-block">
                  <div className="summary-block-title">Layout Box Breakdown</div>
                  <div className="summary-sections-grid">
                    {summary.sections.map((sec) => (
                      <div key={sec.frameId} className="summary-section-card">
                        <div className="summary-section-name">{sec.frameTitle}</div>
                        {sec.items.length === 0 ? (
                          <div className="summary-empty-note">No items inside yet</div>
                        ) : (
                          <ul className="summary-list">
                            {sec.items.map((it) => (
                              <li key={it.id}>
                                <span className="summary-type-pill">{it.type}</span>
                                <span>{it.text}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {summary.ungrouped.length > 0 && (
                <div className="summary-block">
                  <div className="summary-block-title">Standalone Notes & Shapes</div>
                  <ul className="summary-list">
                    {summary.ungrouped.map((it) => (
                      <li key={it.id}>
                        <span className="summary-type-pill">{it.type}</span>
                        <span>{it.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.flows.length > 0 && (
                <div className="summary-block">
                  <div className="summary-block-title">Connected Workflows</div>
                  <ul className="summary-list">
                    {summary.flows.map((flow, idx) => (
                      <li key={idx} className="summary-flow-item">
                        {flow}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.actionItems.length > 0 && (
                <div className="summary-block">
                  <div className="summary-block-title">Key Takeaways & Action Items</div>
                  <ul className="summary-list">
                    {summary.actionItems.map((act, idx) => (
                      <li key={idx}>• {act}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
