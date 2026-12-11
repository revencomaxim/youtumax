import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Copy,
  FileEdit,
  Film,
  FolderPlus,
  GitBranch,
  Layers,
  Link2,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  MoreHorizontal,
  Plus,
  Repeat2,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AiBoard,
  AiBoardGroup,
  AiBoardNode,
  BoardChatToolMode,
  BrandProfile,
  MindmapStructure,
  ReadyProjectPayload,
  SlashPromptItem,
} from '../types/aiBoard';
import type { ProductionFormat } from '../types/script';
import { getGroupMemberNodeIds } from '../utils/aiBoardUtils';
import {
  canCreateMindmapFromNode,
  computeInitialCollapsedGroupIds,
  formatSourceTypeBadge,
  matchesSourceFilter,
  SOURCE_FILTER_OPTIONS,
  SourceCategoryFilter,
} from '../utils/sourcesFilterUtils';
import { AiBoardChatNode } from './AiBoardChatNode';
import { SourceCardFocusEditor } from './SourceCardFocusEditor';

export type MobileBoardTab = 'chat' | 'sources' | 'canvas';

interface AiBoardMobileViewProps {
  board: AiBoard;
  brands: BrandProfile[];
  activeBrand: BrandProfile;
  mobileTab: MobileBoardTab;
  onChangeMobileTab: (tab: MobileBoardTab) => void;
  customPrompts?: SlashPromptItem[];
  pinnedPromptIds?: string[];
  ultraEcoMode: boolean;
  pendingPrompt?: { text: string; toolMode?: BoardChatToolMode; id: number } | null;
  onConsumePendingPrompt?: () => void;
  recordingNodeId: string | null;
  recordingSeconds: number;
  transcribingNodeId: string | null;
  mindmapLoadingId: string | null;
  isIngestingMedia: boolean;
  isSourceWiredToPrimary: (sourceId: string, sourceType: 'node' | 'group') => boolean;
  onToggleDirectWire: (sourceId: string, sourceType: 'node' | 'group', sourceLabel: string) => void;
  onUpdateNode: (nodeId: string, patch: Partial<AiBoardNode>) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onUpdateGroupTitle: (groupId: string, title: string) => void;
  onToggleVoiceRecord: (node: AiBoardNode) => void;
  onNodeToMindmap: (node: AiBoardNode) => void;
  onAddLink: () => void;
  onAddVoice: () => void;
  onAddNote: () => AiBoardNode | void;
  onAddNoteToGroup?: (groupId: string) => string | void;
  onAddMedia: () => void;
  onAddGroup: () => void;
  onAddChatNode: () => void;
  onForkChat: (chatNodeId: string) => void;
  onSpawnOutputCard: (params: {
    title: string;
    content: string;
    outputFormat?: AiBoardNode['outputFormat'];
    imageDataUrl?: string;
    nearNode: AiBoardNode;
  }) => void;
  onSpawnMindmap: (mindmap: MindmapStructure, nearNode: AiBoardNode) => void;
  onSaveToVault: (params: {
    title: string;
    content: string;
    kind: 'video' | 'hook' | 'script' | 'carousel' | 'note';
    sourceUrl?: string;
    platform?: AiBoardNode['platform'];
  }) => void;
  onSendToScriptStudio: (
    title: string,
    content: string,
    options?: {
      conversationContext?: string;
      readyProject?: ReadyProjectPayload;
      productionFormat?: ProductionFormat;
      sourceChatNodeId?: string;
      cameraGear?: string;
    }
  ) => void | Promise<void>;
  onSendToCarouselStudio: (title: string, content: string) => void;
  onOpenRepurposeWithText: (title: string, content: string) => void;
  onCreateReadyPostFromChat?: (payload: ReadyProjectPayload, sourceChatNodeId: string) => void;
  onGeneratingStateChange: (chatNodeId: string, generating: boolean) => void;
  cameraGear?: string;
  copilotOpen?: boolean;
  onToggleCopilot?: () => void;
  areBoardToolsHidden?: boolean;
  onToggleBoardToolsHidden?: () => void;
}

export const AiBoardMobileSegmentedBar: React.FC<{
  mobileTab: MobileBoardTab;
  onChangeMobileTab: (tab: MobileBoardTab) => void;
  sourceCount: number;
  wiredCount: number;
  copilotOpen?: boolean;
  onToggleCopilot?: () => void;
}> = ({
  mobileTab,
  onChangeMobileTab,
  sourceCount,
  wiredCount,
  copilotOpen = false,
  onToggleCopilot,
}) => (
  <div
    data-testid="ai-board-mobile-tabs"
    className="md:hidden shrink-0 px-3 py-2 border-b border-[var(--ab-border)] flex items-center gap-1.5"
    style={{ backgroundColor: 'var(--ab-surface)' }}
  >
    {(
      [
        { id: 'canvas', label: 'Canvas' },
        { id: 'sources', label: `Sources (${sourceCount})` },
        { id: 'chat', label: `AI Agent (${wiredCount})` },
      ] as const
    ).map((tab) => {
      const active =
        tab.id === 'chat' && onToggleCopilot ? copilotOpen : mobileTab === tab.id;
      return (
        <button
          key={tab.id}
          type="button"
          data-testid={`ai-board-mobile-tab-${tab.id}`}
          onClick={() => {
            if (tab.id === 'chat' && onToggleCopilot) {
              onToggleCopilot();
              return;
            }
            onChangeMobileTab(tab.id);
          }}
          className={`flex-1 min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap active:scale-[0.97] ${
            active
              ? 'border-[var(--ab-accent)] text-[#0B0E11]'
              : 'border-[var(--ab-border)] text-[var(--ab-muted)] hover:text-[var(--ab-text)]'
          }`}
          style={
            active
              ? { backgroundColor: 'var(--ab-accent)' }
              : { backgroundColor: 'var(--ab-surface-elevated)' }
          }
        >
          {tab.label}
        </button>
      );
    })}
  </div>
);

export const AiBoardMobileView: React.FC<AiBoardMobileViewProps> = ({
  board,
  brands,
  activeBrand,
  mobileTab,
  onChangeMobileTab,
  customPrompts = [],
  pinnedPromptIds = [],
  ultraEcoMode,
  pendingPrompt = null,
  onConsumePendingPrompt,
  recordingNodeId,
  recordingSeconds,
  transcribingNodeId,
  mindmapLoadingId,
  isIngestingMedia,
  isSourceWiredToPrimary,
  onToggleDirectWire,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onDeleteGroup,
  onUpdateGroupTitle: _onUpdateGroupTitle,
  onToggleVoiceRecord,
  onNodeToMindmap,
  onAddLink,
  onAddVoice,
  onAddNote,
  onAddNoteToGroup,
  onAddMedia,
  onAddGroup,
  onAddChatNode,
  onForkChat,
  onSpawnOutputCard,
  onSpawnMindmap,
  onSaveToVault,
  onSendToScriptStudio,
  onSendToCarouselStudio,
  onOpenRepurposeWithText,
  onCreateReadyPostFromChat,
  onGeneratingStateChange,
  cameraGear,
  copilotOpen = false,
  onToggleCopilot,
  areBoardToolsHidden = false,
  onToggleBoardToolsHidden,
}) => {
  const [sourceFilter, setSourceFilter] = useState<SourceCategoryFilter>('all');
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<string, boolean>>(() =>
    computeInitialCollapsedGroupIds(board.groups)
  );
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [autoFocusNodeId, setAutoFocusNodeId] = useState<string | null>(null);
  const [actionSheetNodeId, setActionSheetNodeId] = useState<string | null>(null);

  const prevBoardIdRef = useRef<string>(board.id);
  const knownGroupIdsRef = useRef<Set<string>>(new Set(board.groups.map((g) => g.id)));

  // Recompute initial collapse defaults only when switching boards
  useEffect(() => {
    if (prevBoardIdRef.current !== board.id) {
      prevBoardIdRef.current = board.id;
      knownGroupIdsRef.current = new Set(board.groups.map((g) => g.id));
      setCollapsedGroupIds(computeInitialCollapsedGroupIds(board.groups));
      setFocusedNodeId(null);
      setActionSheetNodeId(null);
      setSourceFilter('all');
      return;
    }

    // Ensure newly added groups appear expanded automatically
    const nextKnown = knownGroupIdsRef.current;
    const newlyAddedIds: string[] = [];
    board.groups.forEach((g) => {
      if (!nextKnown.has(g.id)) {
        nextKnown.add(g.id);
        newlyAddedIds.push(g.id);
      }
    });
    if (newlyAddedIds.length > 0) {
      setCollapsedGroupIds((prev) => {
        const next = { ...prev };
        newlyAddedIds.forEach((id) => {
          next[id] = false;
        });
        return next;
      });
    }
  }, [board.id, board.groups]);

  // Dismiss action sheet on Escape
  useEffect(() => {
    if (!actionSheetNodeId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setActionSheetNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [actionSheetNodeId]);

  const chatNodes = board.nodes.filter((n) => n.kind === 'chat');
  const primaryChat = chatNodes[0] || null;
  const sourceNodes = board.nodes.filter((n) => n.kind !== 'chat');

  const wiredCount =
    board.groups.filter((g) => isSourceWiredToPrimary(g.id, 'group')).length +
    sourceNodes.filter((n) => isSourceWiredToPrimary(n.id, 'node')).length;

  // Partition nodes by group membership
  const { groupBuckets, ungroupedNodes, groupTitleByNodeId } = useMemo(() => {
    const groupedNodeIds = new Set<string>();
    const titleByNodeId: Record<string, string> = {};
    const buckets: Array<{ group: AiBoardGroup; members: AiBoardNode[] }> = board.groups.map(
      (group) => {
        const ids = getGroupMemberNodeIds(group, board.nodes);
        ids.forEach((id) => {
          groupedNodeIds.add(id);
          if (!titleByNodeId[id]) titleByNodeId[id] = group.title;
        });
        const members = sourceNodes.filter((n) => ids.includes(n.id));
        return { group, members };
      }
    );
    const ungrouped = sourceNodes.filter((n) => !groupedNodeIds.has(n.id));
    return {
      groupBuckets: buckets,
      ungroupedNodes: ungrouped,
      groupTitleByNodeId: titleByNodeId,
    };
  }, [board.groups, board.nodes, sourceNodes]);

  const visibleGroupBuckets = useMemo(() => {
    return groupBuckets
      .map(({ group, members }) => {
        const filteredMembers = members.filter((node) =>
          matchesSourceFilter(node, sourceFilter, isSourceWiredToPrimary(node.id, 'node'))
        );
        return { group, members, filteredMembers };
      })
      .filter(({ group, filteredMembers }) => {
        if (sourceFilter === 'all') return true;
        if (sourceFilter === 'wired') {
          return filteredMembers.length > 0 || isSourceWiredToPrimary(group.id, 'group');
        }
        return filteredMembers.length > 0;
      });
  }, [groupBuckets, sourceFilter, isSourceWiredToPrimary]);

  const filteredUngroupedNodes = useMemo(
    () =>
      ungroupedNodes.filter((node) =>
        matchesSourceFilter(node, sourceFilter, isSourceWiredToPrimary(node.id, 'node'))
      ),
    [ungroupedNodes, sourceFilter, isSourceWiredToPrimary]
  );

  const areAllGroupsCollapsed =
    visibleGroupBuckets.length > 0 &&
    visibleGroupBuckets.every(({ group }) => Boolean(collapsedGroupIds[group.id]));

  const handleToggleAllGroups = () => {
    const targetCollapsed = !areAllGroupsCollapsed;
    setCollapsedGroupIds((prev) => {
      const next = { ...prev };
      visibleGroupBuckets.forEach(({ group }) => {
        next[group.id] = targetCollapsed;
      });
      return next;
    });
  };

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const focusedNode = useMemo(
    () => (focusedNodeId ? board.nodes.find((n) => n.id === focusedNodeId) || null : null),
    [board.nodes, focusedNodeId]
  );

  const actionSheetNode = useMemo(
    () =>
      actionSheetNodeId ? board.nodes.find((n) => n.id === actionSheetNodeId) || null : null,
    [board.nodes, actionSheetNodeId]
  );

  const openFocusEditor = (nodeId: string, autoFocus = false) => {
    setActionSheetNodeId(null);
    setAutoFocusNodeId(autoFocus ? nodeId : null);
    setFocusedNodeId(nodeId);
  };

  const handleQuickAddNoteInGroup = (groupId: string) => {
    if (!onAddNoteToGroup) return;
    setCollapsedGroupIds((prev) => ({ ...prev, [groupId]: false }));
    const createdId = onAddNoteToGroup(groupId);
    if (typeof createdId === 'string' && createdId) {
      openFocusEditor(createdId, true);
    }
  };

  const handleBottomAddNote = () => {
    const created = onAddNote();
    if (created && created.id) {
      openFocusEditor(created.id, true);
    }
  };

  const renderSourceCard = (node: AiBoardNode) => {
    const wired = isSourceWiredToPrimary(node.id, 'node');
    const isRecording = recordingNodeId === node.id;
    const isTranscribing = transcribingNodeId === node.id;
    const badge = formatSourceTypeBadge(node);
    const trimmedContent = node.content.trim();
    const highlights = Array.isArray(node.highlights) ? node.highlights.slice(0, 3) : [];

    return (
      <article
        key={node.id}
        role="button"
        tabIndex={0}
        data-testid={`ai-board-mobile-node-${node.id}`}
        onClick={() => openFocusEditor(node.id, false)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            openFocusEditor(node.id, false);
          }
        }}
        className="rounded-xl border border-white/[0.08] hover:border-white/[0.16] bg-[#0B0D10] p-3 transition-colors cursor-pointer text-left"
      >
        {/* Header Row: Dot + Title + Mono Badge | Wire Pill + Overflow Menu */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: node.accentColor }}
            />
            <h4 className="text-sm font-semibold text-[#F8FAFC] truncate min-w-0">
              {node.title || 'Untitled Card'}
            </h4>
            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.06] text-zinc-400 shrink-0">
              {badge}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {primaryChat && (
              <button
                type="button"
                data-testid={`source-card-wire-btn-${node.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleDirectWire(node.id, 'node', node.title);
                }}
                className={`min-h-[30px] px-2.5 py-0.5 rounded-full text-[11px] font-semibold border cursor-pointer whitespace-nowrap inline-flex items-center gap-1 transition-colors ${
                  wired
                    ? 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B]'
                    : 'border-white/[0.08] bg-[#111419] text-zinc-400 hover:text-[#F8FAFC]'
                }`}
              >
                {wired ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                {wired ? 'Wired' : 'Wire'}
              </button>
            )}
            <button
              type="button"
              data-testid={`source-card-actions-btn-${node.id}`}
              aria-label={`Card actions for ${node.title || 'card'}`}
              onClick={(e) => {
                e.stopPropagation();
                setActionSheetNodeId(node.id);
              }}
              className="min-w-[32px] min-h-[32px] rounded-lg border border-white/[0.08] bg-[#111419] text-zinc-400 hover:text-[#F8FAFC] inline-flex items-center justify-center cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Optional Single-Line Source Meta (Link / Voice / Media) */}
        {(node.sourceUrl || node.kind === 'voice' || node.fileName) && (
          <div className="mt-1.5 flex items-center gap-2 min-w-0 text-[11px] font-mono">
            {node.kind === 'voice' && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border shrink-0 ${
                  isRecording
                    ? 'border-red-500/40 bg-red-500/15 text-red-400'
                    : 'border-white/[0.08] bg-[#111419] text-zinc-300'
                }`}
              >
                {isTranscribing ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#F59E0B]" />
                ) : (
                  <Mic className="w-3 h-3 text-[#F59E0B]" />
                )}
                {isTranscribing
                  ? 'Transcribing...'
                  : isRecording
                    ? `Recording ${recordingSeconds}s`
                    : node.durationSeconds
                      ? `${node.durationSeconds}s clip`
                      : 'Voice'}
              </span>
            )}
            {node.sourceUrl && (
              <span className="truncate text-[#F59E0B]/90 min-w-0">{node.sourceUrl}</span>
            )}
            {!node.sourceUrl && node.fileName && (
              <span className="truncate text-zinc-400 min-w-0">{node.fileName}</span>
            )}
          </div>
        )}

        {/* Scannable 2-3 Line Body Excerpt */}
        {trimmedContent ? (
          <p className="line-clamp-3 text-xs sm:text-sm text-zinc-300 mt-1.5 break-words leading-relaxed">
            {trimmedContent}
          </p>
        ) : (
          <p className="text-xs text-zinc-500 italic mt-1.5">Tap to start writing...</p>
        )}

        {/* Compact Highlight Chips */}
        {highlights.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {highlights.map((hl, idx) => (
              <span
                key={`${idx}-${hl}`}
                className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-[11px] text-zinc-400 truncate max-w-[180px]"
              >
                {hl}
              </span>
            ))}
          </div>
        )}
      </article>
    );
  };

  return (
    <div
      data-testid="ai-board-mobile-view"
      className="md:hidden flex-1 min-h-0 flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--ab-canvas-bg)', color: 'var(--ab-text)' }}
    >
      <AiBoardMobileSegmentedBar
        mobileTab={mobileTab}
        onChangeMobileTab={onChangeMobileTab}
        sourceCount={sourceNodes.length}
        wiredCount={wiredCount}
        copilotOpen={copilotOpen}
        onToggleCopilot={onToggleCopilot}
      />

      {mobileTab === 'chat' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0B0D10]">
          {primaryChat ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <AiBoardChatNode
                board={board}
                node={primaryChat}
                brands={brands}
                customPrompts={customPrompts}
                pinnedPromptIds={pinnedPromptIds}
                ultraEcoMode={ultraEcoMode}
                isWireTargetActive={false}
                mobileFullScreen
                suppressComposer={Boolean(copilotOpen)}
                onFocusCopilot={onToggleCopilot}
                pendingPrompt={pendingPrompt}
                onConsumePendingPrompt={onConsumePendingPrompt}
                onStartDrag={() => {}}
                onStartResize={() => {}}
                onCompleteWireToChat={() => {}}
                onWireAllToChat={() => {
                  board.groups.forEach((grp) => {
                    if (!isSourceWiredToPrimary(grp.id, 'group')) {
                      onToggleDirectWire(grp.id, 'group', grp.title);
                    }
                  });
                  ungroupedNodes.forEach((n) => {
                    if (!isSourceWiredToPrimary(n.id, 'node')) {
                      onToggleDirectWire(n.id, 'node', n.title);
                    }
                  });
                }}
                onUpdateNode={onUpdateNode}
                onDeleteNode={onDeleteNode}
                onForkChat={onForkChat}
                onSpawnOutputCard={onSpawnOutputCard}
                onSpawnMindmap={onSpawnMindmap}
                onSaveToVault={onSaveToVault}
                onSendToScriptStudio={onSendToScriptStudio}
                onSendToCarouselStudio={onSendToCarouselStudio}
                onOpenRepurposeWithText={onOpenRepurposeWithText}
                onCreateReadyPostFromChat={onCreateReadyPostFromChat}
                onGeneratingStateChange={onGeneratingStateChange}
                cameraGear={cameraGear}
              />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
              <MessageSquare className="w-8 h-8 text-[var(--ab-accent)]" />
              <div className="text-base font-semibold">No AI Agent on this board yet</div>
              <p className="text-xs text-[var(--ab-muted)] max-w-xs">
                Add an AI Agent node wired into {activeBrand.name} Voice DNA and your board sources.
              </p>
              <button
                type="button"
                onClick={onAddChatNode}
                className="min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                style={{ backgroundColor: 'var(--ab-accent)' }}
              >
                <MessageSquarePlus className="w-4 h-4" />
                Add {activeBrand.name} AI Agent
              </button>
            </div>
          )}
        </div>
      )}

      {mobileTab === 'sources' && (
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0B0D10]">
          {/* Slim Filter Strip + Expand/Collapse All */}
          <div className="shrink-0 px-3 pt-2.5 pb-1.5 border-b border-white/[0.06] bg-[#0B0D10]/95 flex items-center gap-2">
            <div
              data-testid="sources-filter-strip"
              className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] pb-0.5"
            >
              {SOURCE_FILTER_OPTIONS.map((option) => {
                const isActive = sourceFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`sources-filter-pill-${option.id}`}
                    onClick={() => setSourceFilter(option.id)}
                    className={`min-h-[30px] px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
                        : 'bg-[#111419] text-zinc-400 border-white/[0.08] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            {visibleGroupBuckets.length > 0 && (
              <button
                type="button"
                data-testid="sources-collapse-all-btn"
                onClick={handleToggleAllGroups}
                className="min-h-[30px] px-2.5 py-1 rounded-lg border border-white/[0.08] bg-[#111419] text-[11px] font-medium text-zinc-300 hover:text-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {areAllGroupsCollapsed ? 'Expand All' : 'Collapse All'}
              </button>
            )}
          </div>

          {/* Scrollable Sources List */}
          <div
            className={`flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-3 pt-3 space-y-3 ${
              areBoardToolsHidden
                ? 'pb-[calc(76px+env(safe-area-inset-bottom))]'
                : 'pb-[calc(112px+env(safe-area-inset-bottom))]'
            }`}
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {isIngestingMedia && (
              <div className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 flex items-center gap-2 text-xs font-medium text-[#F8FAFC]">
                <Loader2 className="w-4 h-4 animate-spin text-[#F59E0B] shrink-0" />
                Analyzing your uploaded file (PDF, audio, or image)...
              </div>
            )}

            {/* Collapsible Group Accordions */}
            {visibleGroupBuckets.map(({ group, filteredMembers }) => {
              const wired = isSourceWiredToPrimary(group.id, 'group');
              const isCollapsed = Boolean(collapsedGroupIds[group.id]);

              return (
                <section
                  key={group.id}
                  data-testid={`sources-group-accordion-${group.id}`}
                  className="rounded-xl border border-white/[0.08] bg-[#111419] overflow-hidden"
                >
                  {/* Tidy Single-Row Accordion Header */}
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      data-testid={`sources-group-toggle-${group.id}`}
                      onClick={() => toggleGroupCollapsed(group.id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform duration-150 ${
                          isCollapsed ? '-rotate-90' : 'rotate-0'
                        }`}
                      />
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: group.accentColor }}
                      />
                      <span className="text-sm font-semibold text-[#F8FAFC] truncate min-w-0">
                        {group.title}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400 shrink-0 tabular-nums">
                        {filteredMembers.length} {filteredMembers.length === 1 ? 'card' : 'cards'}
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {primaryChat && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleDirectWire(group.id, 'group', group.title);
                          }}
                          className={`min-h-[30px] px-2.5 py-0.5 rounded-full text-[11px] font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
                            wired
                              ? 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B]'
                              : 'border-white/[0.08] bg-[#0B0D10] text-zinc-400 hover:text-[#F8FAFC]'
                          }`}
                        >
                          {wired ? 'Wired' : '+ Wire'}
                        </button>
                      )}
                      {onAddNoteToGroup && (
                        <button
                          type="button"
                          aria-label={`Add note to ${group.title}`}
                          data-testid={`sources-group-add-note-${group.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickAddNoteInGroup(group.id);
                          }}
                          className="min-w-[30px] min-h-[30px] rounded-lg border border-white/[0.08] bg-[#0B0D10] text-zinc-300 hover:text-[#F59E0B] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete group ${group.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteGroup(group.id);
                        }}
                        className="min-w-[30px] min-h-[30px] rounded-lg border border-white/[0.08] bg-[#0B0D10] text-zinc-500 hover:text-red-400 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Accordion Body */}
                  {!isCollapsed && (
                    <div className="px-2.5 pb-2.5 pt-2 space-y-2 border-t border-white/[0.06]">
                      {filteredMembers.length === 0 ? (
                        <div className="rounded-xl border border-white/[0.06] bg-[#0B0D10]/70 p-3 flex flex-col items-center text-center gap-2">
                          {onAddNoteToGroup && (
                            <button
                              type="button"
                              onClick={() => handleQuickAddNoteInGroup(group.id)}
                              className="min-h-[34px] px-3 py-1 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 text-xs font-medium text-[#F59E0B] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" /> Add Note
                            </button>
                          )}
                          <span className="text-[11px] text-zinc-500">
                            Or add a link, voice clip, or media card below.
                          </span>
                        </div>
                      ) : (
                        filteredMembers.map(renderSourceCard)
                      )}
                    </div>
                  )}
                </section>
              );
            })}

            {/* Ungrouped & Output Cards */}
            {filteredUngroupedNodes.length > 0 && (
              <section className="rounded-xl border border-white/[0.08] bg-[#111419]/60 p-2.5 space-y-2">
                <div className="px-1 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  Board Cards & Outputs ({filteredUngroupedNodes.length})
                </div>
                {filteredUngroupedNodes.map(renderSourceCard)}
              </section>
            )}

            {/* Empty states */}
            {sourceFilter !== 'all' &&
              visibleGroupBuckets.length === 0 &&
              filteredUngroupedNodes.length === 0 && (
                <div
                  data-testid="sources-filter-empty-state"
                  className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-center space-y-3"
                >
                  <div className="text-xs text-zinc-400">
                    No sources match the selected filter yet.
                  </div>
                  <button
                    type="button"
                    onClick={() => setSourceFilter('all')}
                    className="min-h-[34px] px-3.5 py-1.5 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 text-xs font-semibold text-[#F59E0B] cursor-pointer"
                  >
                    Show All Sources
                  </button>
                </div>
              )}

            {sourceFilter === 'all' && sourceNodes.length === 0 && board.groups.length === 0 && (
              <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-center text-xs text-zinc-400">
                Add a video link, voice brainstorm, note, or PDF/image below to feed{' '}
                {activeBrand.name} AI Agent.
              </div>
            )}
          </div>

          {/* Thumb-Zone Mobile Quick-Add Bar (clamped & collapsible) */}
          {!areBoardToolsHidden ? (
            <div className="shrink-0 px-3 pt-1 pb-[max(0.625rem,env(safe-area-inset-bottom))] bg-[#0B0D10]/90">
              <div
                data-testid="ai-board-mobile-add-bar"
                className="w-full max-w-full px-2 py-1.5 rounded-2xl border border-white/[0.08] bg-[#111419]/95 backdrop-blur-md shadow-xl flex items-center gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
              >
                <button
                  type="button"
                  onClick={onAddLink}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D10] text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5 text-[var(--ab-accent)]" /> Link
                </button>
                <button
                  type="button"
                  onClick={onAddVoice}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D10] text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Mic className="w-3.5 h-3.5 text-teal-400" /> Voice
                </button>
                <button
                  type="button"
                  data-testid="ai-board-mobile-add-note-btn"
                  onClick={handleBottomAddNote}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D10] text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <StickyNote className="w-3.5 h-3.5 text-purple-400" /> Note
                </button>
                <button
                  type="button"
                  onClick={onAddMedia}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D10] text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-400" /> PDF/Media
                </button>
                <button
                  type="button"
                  onClick={onAddGroup}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D10] text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-amber-400" /> Group
                </button>
                {onToggleBoardToolsHidden && (
                  <button
                    type="button"
                    data-testid="sources-toolbar-collapse-btn"
                    onClick={onToggleBoardToolsHidden}
                    aria-label="Hide sources dock"
                    title="Hide tools"
                    className="min-w-[32px] min-h-[32px] ml-auto rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#8D99A6] hover:text-[#F8FAFC] inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            onToggleBoardToolsHidden && (
              <button
                type="button"
                data-testid="sources-tools-restore-pill"
                onClick={onToggleBoardToolsHidden}
                aria-label="Show sources tools"
                className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 border border-[#F59E0B]/35 bg-[#111419]/95 backdrop-blur-md text-xs font-medium text-[#F8FAFC] shadow-xl active:scale-95 transition-all cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span>Tools</span>
              </button>
            )
          )}
        </div>
      )}

      {/* Portaled Overflow Card Action Sheet */}
      {actionSheetNode &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="source-card-action-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Actions for ${actionSheetNode.title || 'card'}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setActionSheetNodeId(null);
            }}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          >
            <div className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-white/[0.1] bg-[#111419] p-3 pb-[calc(16px+env(safe-area-inset-bottom))] sm:pb-3 space-y-1.5 shadow-2xl">
              <div className="px-2 py-1.5 flex items-center justify-between gap-2 border-b border-white/[0.06] mb-1">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#F8FAFC] truncate">
                    {actionSheetNode.title || 'Untitled Card'}
                  </div>
                  <div className="text-[10px] font-mono uppercase text-zinc-400">
                    {formatSourceTypeBadge(actionSheetNode)}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close action menu"
                  onClick={() => setActionSheetNodeId(null)}
                  className="min-w-[32px] min-h-[32px] rounded-lg text-zinc-400 hover:text-[#F8FAFC] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => openFocusEditor(actionSheetNode.id, false)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <FileEdit className="w-4 h-4 text-[#F59E0B]" />
                Edit in Focus
              </button>

              {primaryChat && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleDirectWire(actionSheetNode.id, 'node', actionSheetNode.title);
                    setActionSheetNodeId(null);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
                >
                  {isSourceWiredToPrimary(actionSheetNode.id, 'node') ? (
                    <>
                      <Check className="w-4 h-4 text-[#F59E0B]" />
                      Unwire from AI Agent
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 text-[#F59E0B]" />
                      Wire to AI Agent
                    </>
                  )}
                </button>
              )}

              {canCreateMindmapFromNode(actionSheetNode) && (
                <button
                  type="button"
                  disabled={
                    mindmapLoadingId === actionSheetNode.id ||
                    actionSheetNode.content.trim().length < 15
                  }
                  onClick={() => {
                    onNodeToMindmap(actionSheetNode);
                    setActionSheetNodeId(null);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] disabled:opacity-40 flex items-center gap-2.5 cursor-pointer"
                >
                  {mindmapLoadingId === actionSheetNode.id ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#F59E0B]" />
                  ) : (
                    <GitBranch className="w-4 h-4 text-zinc-400" />
                  )}
                  Mindmap
                </button>
              )}

              {actionSheetNode.kind === 'output' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSendToScriptStudio(actionSheetNode.title, actionSheetNode.content);
                      setActionSheetNodeId(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Film className="w-4 h-4 text-zinc-400" />
                    Send to Script
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSendToCarouselStudio(actionSheetNode.title, actionSheetNode.content);
                      setActionSheetNodeId(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Layers className="w-4 h-4 text-zinc-400" />
                    Send to Carousel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenRepurposeWithText(actionSheetNode.title, actionSheetNode.content);
                      setActionSheetNodeId(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Repeat2 className="w-4 h-4 text-zinc-400" />
                    Repurpose
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  onSaveToVault({
                    title: actionSheetNode.title,
                    content: actionSheetNode.content,
                    kind:
                      actionSheetNode.kind === 'link'
                        ? 'video'
                        : actionSheetNode.kind === 'output'
                          ? 'script'
                          : 'note',
                    sourceUrl: actionSheetNode.sourceUrl,
                    platform: actionSheetNode.platform,
                  });
                  setActionSheetNodeId(null);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <BookmarkPlus className="w-4 h-4 text-zinc-400" />
                Save to Vault
              </button>

              <button
                type="button"
                onClick={() => {
                  onDuplicateNode(actionSheetNode.id);
                  setActionSheetNodeId(null);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-[#F8FAFC] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-zinc-400" />
                Duplicate
              </button>

              <div className="my-1 border-t border-white/[0.08]" />

              <button
                type="button"
                onClick={() => {
                  onDeleteNode(actionSheetNode.id);
                  setActionSheetNodeId(null);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-sm font-medium text-red-400 hover:bg-red-500/10 flex items-center gap-2.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Delete Card
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Spacious Full-Screen Mobile Focus Editor */}
      <SourceCardFocusEditor
        node={focusedNode}
        groupTitle={focusedNode ? groupTitleByNodeId[focusedNode.id] || null : null}
        hasPrimaryChat={Boolean(primaryChat)}
        isWired={focusedNode ? isSourceWiredToPrimary(focusedNode.id, 'node') : false}
        isRecording={focusedNode ? recordingNodeId === focusedNode.id : false}
        recordingSeconds={recordingSeconds}
        isTranscribing={focusedNode ? transcribingNodeId === focusedNode.id : false}
        isMindmapping={focusedNode ? mindmapLoadingId === focusedNode.id : false}
        autoFocusContent={Boolean(focusedNode && autoFocusNodeId === focusedNode.id)}
        onClose={() => {
          setFocusedNodeId(null);
          setAutoFocusNodeId(null);
        }}
        onUpdateNode={onUpdateNode}
        onToggleDirectWire={onToggleDirectWire}
        onToggleVoiceRecord={onToggleVoiceRecord}
        onNodeToMindmap={onNodeToMindmap}
        onSaveToVault={onSaveToVault}
        onDuplicateNode={onDuplicateNode}
        onDeleteNode={onDeleteNode}
        onSendToScriptStudio={onSendToScriptStudio}
        onSendToCarouselStudio={onSendToCarouselStudio}
        onOpenRepurposeWithText={onOpenRepurposeWithText}
      />
    </div>
  );
};
