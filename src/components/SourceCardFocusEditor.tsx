import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  Film,
  GitBranch,
  Layers,
  Loader2,
  Mic,
  MoreHorizontal,
  Play,
  Plus,
  Repeat2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { AiBoardNode } from '../types/aiBoard';
import { resolveVideoEmbedInfo } from '../utils/aiBoardUtils';
import { canCreateMindmapFromNode, formatSourceTypeBadge } from '../utils/sourcesFilterUtils';

interface SourceCardFocusEditorProps {
  node: AiBoardNode | null;
  groupTitle?: string | null;
  hasPrimaryChat: boolean;
  isWired: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  isTranscribing: boolean;
  isMindmapping: boolean;
  autoFocusContent?: boolean;
  onClose: () => void;
  onUpdateNode: (nodeId: string, patch: Partial<AiBoardNode>) => void;
  onToggleDirectWire: (sourceId: string, sourceType: 'node' | 'group', sourceLabel: string) => void;
  onToggleVoiceRecord: (node: AiBoardNode) => void;
  onNodeToMindmap: (node: AiBoardNode) => void;
  onSaveToVault: (params: {
    title: string;
    content: string;
    kind: 'video' | 'hook' | 'script' | 'carousel' | 'note';
    sourceUrl?: string;
    platform?: AiBoardNode['platform'];
  }) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onSendToScriptStudio: (title: string, content: string) => void | Promise<void>;
  onSendToCarouselStudio: (title: string, content: string) => void;
  onOpenRepurposeWithText: (title: string, content: string) => void;
}

export const SourceCardFocusEditor: React.FC<SourceCardFocusEditorProps> = ({
  node,
  groupTitle,
  hasPrimaryChat,
  isWired,
  isRecording,
  recordingSeconds,
  isTranscribing,
  isMindmapping,
  autoFocusContent = false,
  onClose,
  onUpdateNode,
  onToggleDirectWire,
  onToggleVoiceRecord,
  onNodeToMindmap,
  onSaveToVault,
  onDuplicateNode,
  onDeleteNode,
  onSendToScriptStudio,
  onSendToCarouselStudio,
  onOpenRepurposeWithText,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [playingEmbed, setPlayingEmbed] = useState(false);
  const [newHighlight, setNewHighlight] = useState('');

  useEffect(() => {
    setMenuOpen(false);
    setPlayingEmbed(false);
    setNewHighlight('');
  }, [node?.id]);

  // Body scroll lock & Escape dismissal while open
  useEffect(() => {
    if (!node || typeof document === 'undefined') return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevDocOverflow = document.documentElement.style.overflow;
    const prevOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'contain';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (menuOpen) {
          setMenuOpen(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevDocOverflow;
      document.documentElement.style.overscrollBehavior = prevOverscroll;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [node, menuOpen, onClose]);

  if (!node || typeof document === 'undefined') return null;

  const badgeLabel = formatSourceTypeBadge(node);
  const nodeEmbed = node.sourceUrl
    ? resolveVideoEmbedInfo(node.sourceUrl, { autoplay: true })
    : null;
  const previewSrc = node.imageDataUrl || node.thumbnailUrl || nodeEmbed?.thumbnailUrl || '';
  const showsLinkSection =
    node.kind === 'link' || node.kind === 'website' || Boolean(node.sourceUrl);
  const highlights = Array.isArray(node.highlights) ? node.highlights : [];
  const mindmapAllowed = canCreateMindmapFromNode(node);

  const handleAddHighlight = () => {
    const trimmed = newHighlight.trim();
    if (!trimmed) return;
    onUpdateNode(node.id, { highlights: [...highlights, trimmed] });
    setNewHighlight('');
  };

  const handleRemoveHighlight = (index: number) => {
    onUpdateNode(node.id, {
      highlights: highlights.filter((_, idx) => idx !== index),
    });
  };

  return createPortal(
    <div
      data-testid="source-card-focus-editor"
      role="dialog"
      aria-modal="true"
      aria-label={node.title || 'Source Card Focus Editor'}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center sm:p-4"
    >
      <div className="relative w-full h-[100dvh] sm:h-auto sm:max-h-[88dvh] sm:max-w-2xl bg-[#0B0D10] sm:bg-[#111419] sm:border sm:border-white/[0.1] rounded-none sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Sticky Top Bar */}
        <header className="shrink-0 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:pt-3 border-b border-white/[0.08] bg-[#111419] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {groupTitle && (
              <span className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[11px] font-medium text-zinc-300 truncate max-w-[130px] sm:max-w-[200px]">
                {groupTitle}
              </span>
            )}
            <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.06] text-[10px] font-mono uppercase tracking-wider text-zinc-400 shrink-0">
              {badgeLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            {hasPrimaryChat && (
              <button
                type="button"
                data-testid="focus-editor-wire-btn"
                onClick={() => onToggleDirectWire(node.id, 'node', node.title)}
                className={`min-h-[34px] px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer whitespace-nowrap inline-flex items-center gap-1 transition-colors ${
                  isWired
                    ? 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B]'
                    : 'border-white/[0.08] bg-[#0B0D10] text-zinc-300 hover:text-[#F8FAFC]'
                }`}
              >
                {isWired ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {isWired ? 'Wired' : 'Wire'}
              </button>
            )}

            <button
              type="button"
              data-testid="focus-editor-more-btn"
              aria-label="More card actions"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="min-w-[34px] min-h-[34px] rounded-lg border border-white/[0.08] bg-[#0B0D10] text-zinc-400 hover:text-[#F8FAFC] inline-flex items-center justify-center cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="focus-editor-done-btn"
              onClick={onClose}
              className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#fbbf24] text-black font-semibold text-xs cursor-pointer transition-colors"
            >
              Done
            </button>

            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setMenuOpen(false)}
                  aria-hidden="true"
                />
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+6px)] z-20 w-48 rounded-xl border border-white/[0.1] bg-[#161A22] shadow-2xl p-1.5 space-y-0.5"
                >
                  {mindmapAllowed && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isMindmapping || node.content.trim().length < 15}
                      onClick={() => {
                        setMenuOpen(false);
                        onNodeToMindmap(node);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-[#F8FAFC] hover:bg-white/[0.06] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                    >
                      {isMindmapping ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F59E0B]" />
                      ) : (
                        <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
                      )}
                      Mindmap
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSaveToVault({
                        title: node.title,
                        content: node.content,
                        kind:
                          node.kind === 'link'
                            ? 'video'
                            : node.kind === 'output'
                              ? 'script'
                              : 'note',
                        sourceUrl: node.sourceUrl,
                        platform: node.platform,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2 cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-zinc-400" />
                    Save to Vault
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onDuplicateNode(node.id);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                    Duplicate
                  </button>
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onDeleteNode(node.id);
                      onClose();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-red-400 hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Card
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Spacious Scrollable Body */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 sm:px-6 py-4 pb-[calc(28px+env(safe-area-inset-bottom))] space-y-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Card Title (>=16px so iOS Safari never auto-zooms) */}
          <input
            type="text"
            aria-label="Focus card title"
            value={node.title}
            onChange={(e) => onUpdateNode(node.id, { title: e.target.value })}
            placeholder="Card title..."
            className="w-full bg-transparent border-b border-white/[0.08] focus:border-[#F59E0B]/60 pb-2.5 text-base sm:text-lg font-semibold text-[#F8FAFC] placeholder:text-zinc-500 focus:outline-none"
          />

          {/* Voice Recording Control for Voice Cards */}
          {node.kind === 'voice' && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-white/[0.08] bg-[#111419] sm:bg-[#0B0D10]">
              <button
                type="button"
                disabled={isTranscribing}
                onClick={() => onToggleVoiceRecord(node)}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  isRecording
                    ? 'bg-red-500 text-white'
                    : 'bg-[#F59E0B] text-black hover:bg-[#fbbf24]'
                }`}
              >
                {isTranscribing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isRecording ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Mic className="w-3.5 h-3.5" />
                )}
                {isTranscribing
                  ? 'Transcribing...'
                  : isRecording
                    ? `Stop (${recordingSeconds}s)`
                    : 'Record Voice'}
              </button>
              <span className="text-xs font-mono tabular-nums text-zinc-400">
                {node.durationSeconds ? `${node.durationSeconds}s clip` : 'Ready'}
              </span>
            </div>
          )}

          {/* Spacious Apple-Notes-Comfort Editor (>=16px font-size) */}
          <textarea
            aria-label="Focus card content"
            autoFocus={autoFocusContent}
            value={node.content}
            onChange={(e) => onUpdateNode(node.id, { content: e.target.value })}
            placeholder="Start writing your note, hook angle, outline, or context..."
            className="w-full min-h-[42dvh] sm:min-h-[300px] resize-y bg-[#111419]/60 sm:bg-[#0B0D10] rounded-xl border border-white/[0.08] focus:border-[#F59E0B]/50 px-3.5 py-3 text-base leading-relaxed text-[#F8FAFC] placeholder:text-zinc-500 focus:outline-none"
          />

          {/* Link URL & Embedded Video / Media Preview */}
          {showsLinkSection && (
            <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#111419]/70 sm:bg-[#0B0D10]/70 p-3">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Source Link
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  aria-label="Source URL"
                  value={node.sourceUrl || ''}
                  onChange={(e) => onUpdateNode(node.id, { sourceUrl: e.target.value })}
                  placeholder="https://..."
                  className="flex-1 min-w-0 bg-[#0B0D10] sm:bg-[#111419] rounded-lg border border-white/[0.08] px-3 py-2 text-base sm:text-xs font-mono text-[#F59E0B] focus:outline-none focus:border-[#F59E0B]/50"
                />
                {node.sourceUrl && (
                  <a
                    href={node.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open external link"
                    className="min-w-[38px] min-h-[38px] rounded-lg border border-white/[0.08] bg-[#0B0D10] sm:bg-[#111419] text-zinc-300 hover:text-[#F8FAFC] inline-flex items-center justify-center shrink-0"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>
          )}

          {(previewSrc || (playingEmbed && nodeEmbed?.embedUrl)) && (
            <div className="space-y-2">
              {playingEmbed && nodeEmbed?.embedUrl ? (
                <div className="space-y-2">
                  <div className="w-full aspect-video rounded-xl overflow-hidden border border-white/[0.08] bg-black">
                    <iframe
                      data-testid={`focus-editor-inline-player-${node.id}`}
                      src={nodeEmbed.embedUrl}
                      title={node.title}
                      className="w-full h-full border-0"
                      allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen"
                      allowFullScreen
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setPlayingEmbed(false)}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#111419] text-xs font-medium text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop video
                  </button>
                </div>
              ) : (
                previewSrc && (
                  <div className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-black/40">
                    <img
                      src={previewSrc}
                      alt={node.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-full max-h-56 object-cover"
                    />
                    {nodeEmbed?.isEmbeddable && (
                      <button
                        type="button"
                        data-testid={`mobile-board-card-play-btn-${node.id}`}
                        onClick={() => setPlayingEmbed(true)}
                        className="absolute bottom-2.5 right-2.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-black/80 hover:bg-[#F59E0B] hover:text-black text-white border border-white/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play Live
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          )}

          {node.fileName && (
            <div className="text-xs font-mono text-zinc-400 px-3 py-2 rounded-lg border border-white/[0.08] bg-[#111419]/60 truncate">
              File: {node.fileName}
            </div>
          )}

          {/* Highlights / Key Takeaways */}
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#111419]/50 sm:bg-[#0B0D10]/50 p-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Highlights & Tags ({highlights.length})
            </div>
            {highlights.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {highlights.map((hl, idx) => (
                  <span
                    key={`${idx}-${hl}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-xs text-zinc-200 max-w-full"
                  >
                    <span className="truncate">{hl}</span>
                    <button
                      type="button"
                      aria-label={`Remove highlight ${hl}`}
                      onClick={() => handleRemoveHighlight(idx)}
                      className="text-zinc-500 hover:text-red-400 shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                aria-label="Add highlight or tag"
                value={newHighlight}
                onChange={(e) => setNewHighlight(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddHighlight();
                  }
                }}
                placeholder="Add takeaway or key bullet..."
                className="flex-1 min-w-0 bg-[#0B0D10] sm:bg-[#111419] rounded-lg border border-white/[0.08] px-3 py-1.5 text-base sm:text-xs text-[#F8FAFC] placeholder:text-zinc-500 focus:outline-none focus:border-[#F59E0B]/50"
              />
              <button
                type="button"
                disabled={!newHighlight.trim()}
                onClick={handleAddHighlight}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#111419] text-xs font-medium text-[#F8FAFC] disabled:opacity-40 cursor-pointer shrink-0"
              >
                Add
              </button>
            </div>
          </div>

          {/* Output Transfers */}
          {node.kind === 'output' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onSendToScriptStudio(node.title, node.content)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#111419] text-xs font-medium text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5 text-[#F59E0B]" /> Script
              </button>
              <button
                type="button"
                onClick={() => onSendToCarouselStudio(node.title, node.content)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#111419] text-xs font-medium text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#F59E0B]" /> Carousel
              </button>
              <button
                type="button"
                onClick={() => onOpenRepurposeWithText(node.title, node.content)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#111419] text-xs font-medium text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Repeat2 className="w-3.5 h-3.5 text-[#F59E0B]" /> Repurpose
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
