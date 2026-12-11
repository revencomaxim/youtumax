import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LAYER_CLASS } from '../utils/layerScale';
import { useOverlay } from './OverlayPortal';
import { formatBrandDnaSystemBlock } from '../utils/brandDnaUtils';
import {
  clampSwipeDragOffset,
  resolveSwipeDrawerSnap,
} from '../utils/swipeDrawerUtils';
import {
  Archive,
  ArrowUp,
  BookmarkPlus,
  Brain,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Edit3,
  ExternalLink,
  Film,
  GraduationCap,
  History,
  Layers,
  LayoutGrid,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Pin,
  Play,
  Plus,
  Quote,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  TrendingUp,
  Undo2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { AgentConfigPopover } from './agent/AgentConfigPopover';
import { AgentToolsPopover, type AgentToolActionItem } from './agent/AgentToolsPopover';
import {
  type AgentPopoverKind,
  countActiveToolsState,
  hasNonDefaultAgentConfig,
  insertComposerTriggerToken,
  shouldShowLinkedContextStrip,
  toggleAgentPopover,
} from '../utils/aiAgentUiUtils';
import {
  AiCustomSkill,
  BrandProfile,
  ChatFocusPreset,
  CopilotSelectedContext,
  CopilotWorkspaceAction,
  ReadyProjectPayload,
  ReferenceVideoItem,
  SlashPromptItem,
  VaultItem,
  WebCitation,
} from '../types/aiBoard';
import { SLASH_PROMPTS } from '../data/aiBoardTemplates';
import { ProductionFormat, ReasoningLevel } from '../types/script';
import { aiFetch } from '../utils/aiClientUtils';
import {
  applyInlineTriggerSelection,
  convertReferenceVideoToVaultItem,
  detectInlineTrigger,
} from '../utils/aiBoardUtils';
import type { CreatorProfile } from '../utils/onboardingUtils';
import {
  AGENT_MEMORY_GROUP_META,
  countCreatorMemoryRules,
  createEmptyCreatorMemoryStore,
  groupCreatorMemoryForAgentModal,
  mapAgentUiGroupToCategory,
  mergeCreatorMemoryDeterministic,
  sanitizeCreatorMemoryStore,
  type AgentMemoryUiGroup,
  type CreatorMemoryRule,
  type CreatorMemoryStore,
} from '../utils/creatorMemoryUtils';
import type {
  CopilotActiveViewContext,
  CopilotAgentStepEvent,
  CopilotPendingConfirmation,
  NextMoveActionChip,
} from '../utils/copilotAgentUtils';
import type { CopilotStructuredMutation } from '../services/copilotCrossAppAgent';
import {
  buildAdaptiveCopilotSuggestions,
  buildAdaptiveQuickCommands,
  CopilotIdeaTabSnapshot,
  CopilotSuggestionCard,
  createFreshIdeaTabSnapshot,
} from '../utils/copilotSuggestions';
import { computeAutoResizeHeight } from '../utils/autoResizeUtils';
import {
  filterWorkspaceMentions,
  resolveMentionedWorkspaceContext,
  type WorkspaceMentionCategoryId,
  type WorkspaceMentionItem,
} from '../utils/workspaceMentionsUtils';
import { AgentMentionPopover } from './AgentMentionPopover';
import { LinkedContextTray } from './LinkedContextTray';
import { AgentActionReceiptsCard } from './AgentActionReceiptsCard';
import {
  emitActionsExecutedEvents,
  getLiveWorkspaceState,
  linkAssetToAgent,
  useLinkedAgentAssets,
  type AgentActionReceiptItem,
} from '../utils/ecosystemBus';
import {
  mergeHybridWorkspaceSearchResults,
  parseAtMentionTrigger,
  shouldIsolateBoardContextForLinkedAssets,
  stripAtMentionToken,
  type WorkspaceSearchMatch,
  type WorkspaceSearchTypeFilter,
} from '../utils/rootNetworkUtils';
import { StructuredAiMessage } from './StructuredAiMessage';
import {
  ActiveProjectCopilotContext,
  COPILOT_QUICK_MODES,
  CopilotQuickModeId,
  getCopilotQuickMode,
} from '../utils/todayHqUtils';
import {
  detectDoneToScriptCommand,
  isMetaConfirmationMessage,
  resolveScriptSourceFromMessages,
} from '../utils/chatToScriptUtils';
import {
  classifyCopilotIntent,
  formatMonochromeVideoMetrics,
  mapCopilotToolToMinimalPhase,
  shouldShowCopilotReplyActions,
  type CopilotContextScope,
  type VideoSearchRetryChip,
} from '../utils/copilotDiscoveryUtils';
import {
  PRODUCTION_FORMAT_META,
  buildReadyProjectDisplayText,
  normalizeReadyProjectPayload,
} from '../utils/productionFormatUtils';
import {
  buildFallbackThreadTitle,
  createNewAgentThread,
  groupThreadsByDateBucket,
  loadActiveAgentThreadId,
  loadAgentThreadsFromStorage,
  saveAgentThreadsToStorage,
  type PersistedAgentMessage,
  type PersistedAgentThread,
} from '../utils/copilotThreadUtils';
import type { AgentScriptFormat } from '../types/script';
import {
  AGENT_SCRIPT_FORMAT_LABELS,
  ALL_AGENT_SCRIPT_FORMATS,
  extractTypedScriptFromAssistantText,
  formatApprovedBriefPrompt,
  formatApprovedBriefToBoardMarkdown,
  isLikelyScriptDraftReply,
  mapAgentFormatToProductionFormat,
  resolveBoardContextScope,
  type ApprovedStrategyBrief,
  type BoardContextScope,
  type BrainstormBriefCardData,
  type SelectedBoardCardSummary,
  type TypedAgentScriptPayload,
} from '../utils/agentScriptPipelineUtils';
import { BrainstormBriefCard } from './BrainstormBriefCard';

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  reasoningLevel: ReasoningLevel;
  discoveredVideos?: ReferenceVideoItem[];
  citations?: WebCitation[];
  executedActions?: CopilotWorkspaceAction[];
  actionsExecuted?: AgentActionReceiptItem[];
  steps?: CopilotAgentStepEvent[];
  mutations?: CopilotStructuredMutation[];
  pendingConfirmations?: CopilotPendingConfirmation[];
  resolvedConfirmations?: Record<string, 'confirmed' | 'cancelled'>;
  nextMoveChips?: NextMoveActionChip[];
  retrySearchChips?: VideoSearchRetryChip[];
  isErrorOrFallback?: boolean;
  videoSearchZeroResults?: boolean;
  undoSnapshotId?: string;
  undoLabel?: string;
  undone?: boolean;
  isStreaming?: boolean;
  wasStopped?: boolean;
  imageDataUrl?: string;
  brainstormBrief?: BrainstormBriefCardData;
  briefLocked?: boolean;
  structuredScript?: TypedAgentScriptPayload;
  reasoningIntent?: string;
  createdAt: string;
}

interface AiBoardCopilotDrawerProps {
  isOpen: boolean;
  onOpen?: () => void;
  hideFloatingTrigger?: boolean;
  activeBrand: BrandProfile;
  creatorProfile?: CreatorProfile | null;
  creatorMemory?: CreatorMemoryStore | null;
  onUpdateCreatorMemory?: (next: CreatorMemoryStore) => void;
  cameraGear?: string;
  userId?: string;
  activeViewContext?: CopilotActiveViewContext | null;
  brands?: BrandProfile[];
  onSelectBrand?: (brandId: string) => void;
  reasoningLevel: ReasoningLevel;
  onChangeReasoningLevel: (level: ReasoningLevel) => void;
  activeViewLabel: string;
  selectedContext: CopilotSelectedContext | null;
  onClearSelectedContext: () => void;
  selectedBoardCards?: SelectedBoardCardSummary[];
  allBoardCards?: SelectedBoardCardSummary[];
  recentActions: string[];
  workspaceSummary: string;
  customSkills?: AiCustomSkill[];
  activeSkillId?: string | null;
  onSelectSkill?: (skillId: string | null) => void;
  onOpenSkillTrainer?: () => void;
  onClose: () => void;
  onSendVideoToInspiration?: (video: ReferenceVideoItem) => void;
  onSaveToVault?: (item: VaultItem) => void;
  onDropReplyToBoard?: (title: string, content: string) => void;
  onCreateIdeaNoteFromCopilot?: (title: string, content: string) => void;
  onCreateScriptFromCopilot?: (
    title: string,
    content: string,
    options?: {
      conversationContext?: string;
      readyProject?: ReadyProjectPayload;
      productionFormat?: ProductionFormat;
      sourceChatNodeId?: string;
      cameraGear?: string;
      typedScript?: TypedAgentScriptPayload;
    }
  ) => void | Promise<void>;
  onCreateCarouselFromCopilot?: (title: string, content: string) => void;
  onCreateStudioPostFromCopilot?: (title: string, content: string) => void;
  onExecuteWorkspaceActions?: (actions: CopilotWorkspaceAction[]) => void;
  onApplyAgentMutations?: (
    mutations: CopilotStructuredMutation[]
  ) => { undoSnapshotId?: string; undoLabel?: string } | void;
  onUndoAgentEdit?: (undoSnapshotId: string) => void;
  onNavigateAssetLink?: (link: CopilotStructuredMutation['assetLink']) => void;
  onOpenActionReceipt?: (receipt: AgentActionReceiptItem) => void;
  onConfirmPendingDestructiveAction?: (confirmItem: CopilotPendingConfirmation) => void;
  onTriggerNextMoveChip?: (chip: NextMoveActionChip) => void;
  customPrompts?: SlashPromptItem[];
  onSaveCustomPrompt?: (prompt: SlashPromptItem) => void;
  onDeleteCustomPrompt?: (id: string) => void;
  workspaceMentionCatalog?: WorkspaceMentionItem[];
  localSearchAssets?: WorkspaceSearchMatch[];
  advancedMode?: boolean;
  activeProjectContext?: ActiveProjectCopilotContext | null;
  pendingModeRequest?: {
    id: number;
    mode: CopilotQuickModeId;
    autoPrompt?: string;
    draftPrefill?: string;
  } | null;
  onConsumePendingModeRequest?: () => void;
}

const FOCUS_OPTIONS: Array<{ id: ChatFocusPreset; label: string }> = [
  { id: 'poppy-balanced', label: 'Agent Balanced' },
  { id: 'hook-specialist', label: 'Hook Specialist' },
  { id: 'deep-strategist', label: 'Deep Strategist' },
  { id: 'voice-match', label: 'Strict Voice Match' },
];

export const AiBoardCopilotDrawer: React.FC<AiBoardCopilotDrawerProps> = ({
  isOpen,
  onOpen,
  hideFloatingTrigger = false,
  activeBrand,
  creatorProfile = null,
  creatorMemory = null,
  onUpdateCreatorMemory,
  cameraGear = '',
  userId = 'guest',
  activeViewContext = null,
  brands = [],
  onSelectBrand,
  reasoningLevel,
  onChangeReasoningLevel,
  activeViewLabel,
  selectedContext,
  onClearSelectedContext,
  selectedBoardCards = [],
  allBoardCards = [],
  recentActions,
  workspaceSummary,
  customSkills = [],
  activeSkillId = null,
  onSelectSkill,
  onOpenSkillTrainer,
  onClose,
  onSendVideoToInspiration,
  onSaveToVault,
  onDropReplyToBoard,
  onCreateIdeaNoteFromCopilot,
  onCreateScriptFromCopilot,
  onCreateCarouselFromCopilot,
  onCreateStudioPostFromCopilot,
  onExecuteWorkspaceActions,
  onApplyAgentMutations,
  onUndoAgentEdit,
  onNavigateAssetLink,
  onOpenActionReceipt,
  onConfirmPendingDestructiveAction,
  onTriggerNextMoveChip,
  customPrompts = [],
  onSaveCustomPrompt,
  onDeleteCustomPrompt,
  workspaceMentionCatalog = [],
  localSearchAssets = [],
  advancedMode = false,
  activeProjectContext = null,
  pendingModeRequest = null,
  onConsumePendingModeRequest,
}) => {
  const [threads, setThreads] = useState<PersistedAgentThread[]>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    if (loaded.length > 0) return loaded;
    return [createNewAgentThread({ userId, contextScope: 'auto' })];
  });
  const [threadId, setThreadId] = useState<string>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    const savedActive = loadActiveAgentThreadId(userId);
    if (savedActive && loaded.some((t) => t.id === savedActive)) return savedActive;
    return loaded[0]?.id || `agent-thread-${Date.now()}`;
  });
  const [messages, setMessages] = useState<CopilotMessage[]>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    const savedActive = loadActiveAgentThreadId(userId);
    const match = loaded.find((t) => t.id === savedActive) || loaded[0];
    return match ? (match.messages as CopilotMessage[]) : [];
  });
  const [rollingSummary, setRollingSummary] = useState<string>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    const savedActive = loadActiveAgentThreadId(userId);
    const match = loaded.find((t) => t.id === savedActive) || loaded[0];
    return match?.rollingSummary || '';
  });
  const [draft, setDraft] = useState('');
  const [caretPos, setCaretPos] = useState(0);
  const [focusPreset, setFocusPreset] = useState<ChatFocusPreset>('poppy-balanced');
  const [quickMode, setQuickMode] = useState<CopilotQuickModeId>('general');
  const [contextScope, setContextScope] = useState<CopilotContextScope>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    const savedActive = loadActiveAgentThreadId(userId);
    const match = loaded.find((t) => t.id === savedActive) || loaded[0];
    return match?.contextScope || 'auto';
  });
  const [boardScopeManualOverride, setBoardScopeManualOverride] =
    useState<BoardContextScope | null>(null);
  const [brainstormMode, setBrainstormMode] = useState(false);
  const [approvedBrief, setApprovedBrief] = useState<ApprovedStrategyBrief | null>(null);
  const [messageFormatOverrides, setMessageFormatOverrides] = useState<
    Record<string, AgentScriptFormat>
  >({});
  const [openFormatDropdownMsgId, setOpenFormatDropdownMsgId] = useState<string | null>(null);
  const prevSelectedBoardCountRef = useRef<number>(selectedBoardCards.length);

  useEffect(() => {
    const prevCount = prevSelectedBoardCountRef.current;
    prevSelectedBoardCountRef.current = selectedBoardCards.length;
    if (prevCount === 0 && selectedBoardCards.length > 0 && boardScopeManualOverride === 'chat_only') {
      setBoardScopeManualOverride(null);
    }
    if (selectedBoardCards.length === 0 && boardScopeManualOverride === 'selected') {
      setBoardScopeManualOverride(null);
    }
  }, [selectedBoardCards.length, boardScopeManualOverride]);

  const effectiveBoardScope = resolveBoardContextScope({
    selectedCardCount: selectedBoardCards.length,
    manualOverride: boardScopeManualOverride,
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [newMemoryGroup, setNewMemoryGroup] = useState<AgentMemoryUiGroup>('rules_preferences');
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryPinned, setNewMemoryPinned] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editingRuleText, setEditingRuleText] = useState('');
  const [confirmClearMemory, setConfirmClearMemory] = useState(false);
  const [attachmentImageDataUrl, setAttachmentImageDataUrl] = useState<string | null>(null);
  const [savedVaultIds, setSavedVaultIds] = useState<Record<string, boolean>>({});
  const [isSending, setIsSending] = useState(false);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [freshTabs, setFreshTabs] = useState<CopilotIdeaTabSnapshot[]>([]);
  const [activeTabId, setActiveTabId] = useState<'contextual' | 'chat' | string>(() => {
    const loaded = loadAgentThreadsFromStorage(userId);
    const savedActive = loadActiveAgentThreadId(userId);
    const match = loaded.find((t) => t.id === savedActive) || loaded[0];
    return match && match.messages.length > 0 ? 'chat' : 'contextual';
  });
  const [slashDrawerOpen, setSlashDrawerOpen] = useState(false);
  const [slashHighlightIdx, setSlashHighlightIdx] = useState(0);
  const [mentionCategory, setMentionCategory] = useState<WorkspaceMentionCategoryId | null>(null);
  const [mentionSubType, setMentionSubType] = useState<string | null>(null);
  const [mentionHighlightIdx, setMentionHighlightIdx] = useState(0);
  const [newPromptOpen, setNewPromptOpen] = useState(false);
  const [newPromptCommand, setNewPromptCommand] = useState('');
  const [newPromptLabel, setNewPromptLabel] = useState('');
  const [newPromptText, setNewPromptText] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamMsgIdRef = useRef<string | null>(null);
  const hydratedUserIdRef = useRef<string>(userId);

  useOverlay('ai-board-copilot-drawer', 'drawer', isOpen);

  useEffect(() => {
    if (!isOpen) {
      setSlashDrawerOpen(false);
      setNewPromptOpen(false);
      setHistoryOpen(false);
      setMemoryOpen(false);
    }
  }, [isOpen]);

  // Switch stored threads cleanly whenever active Firebase/guest userId changes
  useEffect(() => {
    if (hydratedUserIdRef.current === userId) return;
    hydratedUserIdRef.current = userId;
    const loaded = loadAgentThreadsFromStorage(userId);
    const nextThreads =
      loaded.length > 0 ? loaded : [createNewAgentThread({ userId, contextScope: 'auto' })];
    const savedActive = loadActiveAgentThreadId(userId);
    const target = nextThreads.find((t) => t.id === savedActive) || nextThreads[0];
    setThreads(nextThreads);
    setThreadId(target.id);
    setMessages((target.messages as CopilotMessage[]) || []);
    setRollingSummary(target.rollingSummary || '');
    setContextScope(target.contextScope || 'auto');
    setActiveTabId(target.messages.length > 0 ? 'chat' : 'contextual');
    setHistoryOpen(false);
  }, [userId]);

  // Persist active thread updates to userId-scoped localStorage whenever messages/scope/summary change
  useEffect(() => {
    const nonStreamingMsgs: PersistedAgentMessage[] = messages
      .filter((m) => !m.isStreaming)
      .map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        reasoningLevel: m.reasoningLevel,
        ...(m.executedActions ? { executedActions: m.executedActions } : {}),
        ...(m.mutations ? { mutations: m.mutations } : {}),
        ...(m.citations ? { citations: m.citations } : {}),
        ...(m.discoveredVideos ? { discoveredVideos: m.discoveredVideos } : {}),
        ...(m.wasStopped ? { wasStopped: true } : {}),
        createdAt: m.createdAt,
      }));
    const firstUserText = nonStreamingMsgs.find((m) => m.role === 'user')?.text || '';
    const nowIso = new Date().toISOString();

    setThreads((prev) => {
      const idx = prev.findIndex((t) => t.id === threadId);
      const base =
        idx >= 0
          ? prev[idx]
          : createNewAgentThread({ userId, contextScope, quickMode });
      const derivedTitle =
        base.title === 'New Chat' && firstUserText
          ? buildFallbackThreadTitle(firstUserText)
          : base.title;
      const updatedThread: PersistedAgentThread = {
        ...base,
        id: threadId,
        userId,
        title: derivedTitle,
        contextScope,
        quickMode,
        rollingSummary,
        messages: nonStreamingMsgs,
        updatedAt:
          nonStreamingMsgs.length !== base.messages.length ? nowIso : base.updatedAt,
      };
      const nextList =
        idx >= 0
          ? prev.map((t, i) => (i === idx ? updatedThread : t))
          : [updatedThread, ...prev];
      saveAgentThreadsToStorage(userId, nextList, threadId);
      return nextList;
    });
  }, [messages, rollingSummary, contextScope, quickMode, threadId, userId]);

  const activeSkill = useMemo(
    () => customSkills.find((s) => s.id === activeSkillId) || null,
    [customSkills, activeSkillId]
  );

  const allSlashPrompts = useMemo(
    () => [...customPrompts, ...SLASH_PROMPTS],
    [customPrompts]
  );

  const linkedAssets = useLinkedAgentAssets();
  const [atTypeFilter, setAtTypeFilter] = useState<WorkspaceSearchTypeFilter>('all');
  const [atServerMatches, setAtServerMatches] = useState<WorkspaceSearchMatch[]>([]);
  const [isSearchingAt, setIsSearchingAt] = useState(false);
  const [atDismissedStartIdx, setAtDismissedStartIdx] = useState<number | null>(null);

  const isSlashTyping = draft.trimStart().startsWith('/');
  const slashQuery = isSlashTyping ? draft.trimStart().slice(1).toLowerCase() : '';
  const activeAtTrigger = useMemo(
    () => parseAtMentionTrigger(draft, caretPos),
    [draft, caretPos]
  );
  const showMentionPopup =
    Boolean(activeAtTrigger?.active) &&
    atDismissedStartIdx !== activeAtTrigger?.startIndex;
  const showSlashPopup = !showMentionPopup && (slashDrawerOpen || isSlashTyping);

  // Reset dismissal when user leaves the dismissed @ token
  useEffect(() => {
    if (!activeAtTrigger) {
      setAtDismissedStartIdx(null);
      setAtTypeFilter('all');
    } else if (
      atDismissedStartIdx !== null &&
      atDismissedStartIdx !== activeAtTrigger.startIndex
    ) {
      setAtDismissedStartIdx(null);
    }
  }, [activeAtTrigger, atDismissedStartIdx]);

  // Debounced (180ms) zero-cost read-only local Supabase search while @ popover is open
  useEffect(() => {
    if (!showMentionPopup || !activeAtTrigger) {
      setIsSearchingAt(false);
      return;
    }
    const controller = new AbortController();
    const queryStr = activeAtTrigger.query.trim();
    const timer = window.setTimeout(() => {
      setIsSearchingAt(true);
      const url = `/api/workspace/search?q=${encodeURIComponent(queryStr)}&type=${encodeURIComponent(
        atTypeFilter
      )}`;
      aiFetch(url, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { matches: [] }))
        .then((data: { matches?: WorkspaceSearchMatch[] }) => {
          if (!controller.signal.aborted && Array.isArray(data.matches)) {
            setAtServerMatches(data.matches);
          }
        })
        .catch(() => {
          // Local workspace items still render immediately even if offline
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsSearchingAt(false);
          }
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showMentionPopup, activeAtTrigger?.query, atTypeFilter]);

  const fallbackLocalAssetsFromCatalog = useMemo<WorkspaceSearchMatch[]>(() => {
    if (localSearchAssets.length > 0) return localSearchAssets;
    return workspaceMentionCatalog.map((item) => {
      const mappedType: WorkspaceSearchMatch['type'] =
        item.category === 'scripts'
          ? 'script'
          : item.category === 'vault'
            ? 'hook'
            : item.category === 'notes'
              ? 'timeline'
              : 'board_item';
      return {
        id: item.id,
        type: mappedType,
        title: item.label,
        subtitle: item.subTypeLabel || item.preview,
        payload: { content: item.contextText || item.preview },
      };
    });
  }, [localSearchAssets, workspaceMentionCatalog]);

  const mergedAtMatches = useMemo(
    () =>
      mergeHybridWorkspaceSearchResults({
        serverMatches: atServerMatches,
        localMatches: fallbackLocalAssetsFromCatalog,
        query: activeAtTrigger?.query || '',
        typeFilter: atTypeFilter,
        limit: 8,
      }),
    [atServerMatches, fallbackLocalAssetsFromCatalog, activeAtTrigger?.query, atTypeFilter]
  );

  const handleSelectAtMatch = (match: WorkspaceSearchMatch) => {
    if (activeAtTrigger) {
      const { nextText, nextCursor } = stripAtMentionToken(
        draft,
        activeAtTrigger.startIndex,
        activeAtTrigger.endIndex
      );
      setDraft(nextText);
      setCaretPos(nextCursor);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(nextCursor, nextCursor);
      });
    }
    linkAssetToAgent(
      {
        id: match.id,
        type: match.type,
        title: match.title,
        subtitle: match.subtitle,
        shortcode: match.shortcode,
        thumbnail_url: match.thumbnail_url,
        payload: match.payload,
      },
      { silent: true }
    );
    setMentionHighlightIdx(0);
    setAtDismissedStartIdx(null);
  };

  const filteredSlashPrompts = useMemo(() => {
    if (!slashQuery) return allSlashPrompts;
    return allSlashPrompts.filter(
      (p) =>
        p.command.toLowerCase().includes(slashQuery) ||
        p.label.toLowerCase().includes(slashQuery) ||
        p.description.toLowerCase().includes(slashQuery)
    );
  }, [allSlashPrompts, slashQuery]);

  const activeFreshTab = useMemo(
    () => freshTabs.find((t) => t.id === activeTabId) || null,
    [freshTabs, activeTabId]
  );

  const isDiscoveryScopeActive = contextScope === 'discovery';

  const contextualSuggestions = useMemo(
    () =>
      buildAdaptiveCopilotSuggestions(
        activeViewLabel,
        isDiscoveryScopeActive ? null : selectedContext,
        isDiscoveryScopeActive ? 'Creator Studio' : activeBrand?.name || 'Creator Studio',
        isDiscoveryScopeActive ? null : creatorProfile,
        0,
        isDiscoveryScopeActive
      ),
    [activeViewLabel, selectedContext, activeBrand?.name, creatorProfile, isDiscoveryScopeActive]
  );

  const suggestions = activeFreshTab ? activeFreshTab.cards : contextualSuggestions;

  const quickCommands = useMemo(
    () =>
      buildAdaptiveQuickCommands(
        activeViewLabel,
        isDiscoveryScopeActive ? null : selectedContext,
        isDiscoveryScopeActive ? 'Creator Studio' : activeBrand?.name || 'Creator Studio',
        isDiscoveryScopeActive
      ),
    [activeViewLabel, selectedContext, activeBrand?.name, isDiscoveryScopeActive]
  );

  const greetingName = useMemo(() => {
    if (isDiscoveryScopeActive) return 'Creator';
    const handle = creatorProfile?.instagramHandle?.replace(/^@+/, '').trim();
    if (handle && handle.toLowerCase() !== 'yourhandle') return `@${handle}`;
    if (activeBrand?.name && activeBrand.name !== 'Creator Studio') return activeBrand.name;
    return 'there';
  }, [isDiscoveryScopeActive, creatorProfile?.instagramHandle, activeBrand?.name]);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const { heightPx, overflowY } = computeAutoResizeHeight({
      scrollHeight: el.scrollHeight,
      minHeight: 36,
      maxHeight: 112,
    });
    el.style.height = `${heightPx}px`;
    el.style.overflowY = overflowY;
  }, [draft, isOpen]);

  const [activePopover, setActivePopover] = useState<AgentPopoverKind>(null);
  const [ideasExpandedInChat, setIdeasExpandedInChat] = useState(false);

  useEffect(() => {
    if (!activePopover) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setActivePopover(null);
      }
    };
    const handlePointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest('[data-testid="ai-agent-config-popover"]') ||
        target?.closest('[data-testid="ai-agent-tools-popover"]') ||
        target?.closest('[data-testid="ai-agent-config-btn"]') ||
        target?.closest('[data-testid="ai-agent-tools-btn"]')
      ) {
        return;
      }
      setActivePopover(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [activePopover]);

  const lastHandledModeReqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isOpen || !pendingModeRequest) return;
    if (lastHandledModeReqRef.current === pendingModeRequest.id) return;
    lastHandledModeReqRef.current = pendingModeRequest.id;
    setQuickMode(pendingModeRequest.mode);
    if (pendingModeRequest.mode === 'hook-rewrite') {
      setFocusPreset('hook-specialist');
    } else if (pendingModeRequest.mode === 'strategy') {
      setFocusPreset('deep-strategist');
    } else {
      setFocusPreset('poppy-balanced');
    }
    if (pendingModeRequest.autoPrompt) {
      void handleSend(pendingModeRequest.autoPrompt, pendingModeRequest.mode);
    } else {
      if (pendingModeRequest.draftPrefill) {
        setDraft(pendingModeRequest.draftPrefill);
        setCaretPos(pendingModeRequest.draftPrefill.length);
      }
      setActiveTabId('chat');
    }
    onConsumePendingModeRequest?.();
  }, [isOpen, pendingModeRequest]);

  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktopViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const panelRef = useRef<HTMLElement | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const closeDragRef = useRef<{
    startCoord: number;
    lastCoord: number;
    lastTime: number;
    velocity: number;
    panelSize: number;
  } | null>(null);
  const openSwipeRef = useRef<{
    startCoord: number;
    lastCoord: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setDragOffsetPx(0);
      setIsDraggingSheet(false);
      closeDragRef.current = null;
      setActivePopover(null);
    }
  }, [isOpen]);

  const handleCloseGrabPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const coord = isDesktopViewport ? e.clientX : e.clientY;
    const rect = panelRef.current?.getBoundingClientRect();
    const panelSize = isDesktopViewport
      ? rect?.width || 440
      : rect?.height || Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.86);
    closeDragRef.current = {
      startCoord: coord,
      lastCoord: coord,
      lastTime: performance.now(),
      velocity: 0,
      panelSize,
    };
    setIsDraggingSheet(true);
    setDragOffsetPx(0);
  };

  const handleCloseGrabPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = closeDragRef.current;
    if (!st) return;
    const coord = isDesktopViewport ? e.clientX : e.clientY;
    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocity = (coord - st.lastCoord) / dt;
    st.lastCoord = coord;
    st.lastTime = now;
    const clamped = clampSwipeDragOffset(coord - st.startCoord, st.panelSize, true);
    setDragOffsetPx(clamped);
  };

  const handleCloseGrabPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = closeDragRef.current;
    if (!st) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    const decision = resolveSwipeDrawerSnap({
      deltaPx: dragOffsetPx,
      dimensionPx: st.panelSize,
      velocityPxPerMs: st.velocity,
      isOpen: true,
    });
    closeDragRef.current = null;
    setIsDraggingSheet(false);
    setDragOffsetPx(0);
    if (!decision.nextOpen) {
      onClose();
    }
  };

  const handleOpenHandlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const coord = isDesktopViewport ? e.clientX : e.clientY;
    openSwipeRef.current = {
      startCoord: coord,
      lastCoord: coord,
      lastTime: performance.now(),
      velocity: 0,
      moved: false,
    };
  };

  const handleOpenHandlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = openSwipeRef.current;
    if (!st) return;
    const coord = isDesktopViewport ? e.clientX : e.clientY;
    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocity = (coord - st.lastCoord) / dt;
    st.lastCoord = coord;
    st.lastTime = now;
    if (Math.abs(coord - st.startCoord) > 6) {
      st.moved = true;
    }
  };

  const handleOpenHandlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = openSwipeRef.current;
    if (!st) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const deltaPx = st.lastCoord - st.startCoord;
    const shouldOpen =
      !st.moved ||
      resolveSwipeDrawerSnap({
        deltaPx,
        dimensionPx: 140,
        velocityPxPerMs: st.velocity,
        isOpen: false,
      }).nextOpen;
    openSwipeRef.current = null;
    if (shouldOpen) {
      onOpen?.();
    }
  };

  const handleRefreshIdeasTab = () => {
    const nextTab = createFreshIdeaTabSnapshot({
      existingTabs: freshTabs,
      activeViewLabel,
      selectedContext: isDiscoveryScopeActive ? null : selectedContext,
      brandName: isDiscoveryScopeActive ? 'Creator Studio' : activeBrand?.name || 'Creator Studio',
      creatorProfile: isDiscoveryScopeActive ? null : creatorProfile,
      contextualCards: contextualSuggestions,
      isDiscoveryMode: isDiscoveryScopeActive,
    });
    setFreshTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
  };

  const handleCloseFreshTab = (tabId: string) => {
    setFreshTabs((prev) => prev.filter((t) => t.id !== tabId));
    if (activeTabId === tabId) {
      setActiveTabId('contextual');
    }
  };

  const handleAttachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        setAttachmentImageDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleToggleVoiceCommand = () => {
    if (isListeningVoice) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      setIsListeningVoice(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      const sampleTarget = selectedContext?.title || 'my latest script';
      setDraft(`For next Monday, move "${sampleTarget}" into next Monday and prep 3 hook variations`);
      inputRef.current?.focus();
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        let transcript = '';
        for (let i = 0; i < ev.results.length; i++) {
          transcript += ev.results[i][0]?.transcript || '';
        }
        if (transcript.trim()) {
          setDraft(transcript.trim());
        }
      };
      rec.onerror = () => {
        setIsListeningVoice(false);
      };
      rec.onend = () => {
        setIsListeningVoice(false);
      };
      recognitionRef.current = rec;
      setIsListeningVoice(true);
      rec.start();
    } catch {
      setIsListeningVoice(false);
    }
  };

  const renderCardIcon = (key: CopilotSuggestionCard['iconKey']) => {
    const cls = 'w-4 h-4';
    switch (key) {
      case 'quote':
        return <Quote className={cls} />;
      case 'trend':
        return <TrendingUp className={cls} />;
      case 'users':
        return <Users className={cls} />;
      case 'film':
        return <Film className={cls} />;
      case 'layers':
        return <Layers className={cls} />;
      case 'calendar':
        return <Calendar className={cls} />;
      default:
        return <LayoutGrid className={cls} />;
    }
  };

  const renderContextIcon = (kind?: CopilotSelectedContext['kind']) => {
    const cls = 'w-3.5 h-3.5 shrink-0';
    switch (kind) {
      case 'video':
        return <Video className={cls} />;
      case 'carousel':
        return <Layers className={cls} />;
      case 'script':
        return <Film className={cls} />;
      case 'calendar-task':
        return <Calendar className={cls} />;
      default:
        return <LayoutGrid className={cls} />;
    }
  };

  const handleSaveVideoToVault = (vid: ReferenceVideoItem) => {
    if (!onSaveToVault) return;
    const item = convertReferenceVideoToVaultItem(vid, activeBrand?.id || 'brand-ottercrew');
    onSaveToVault(item);
    setSavedVaultIds((prev) => ({ ...prev, [vid.id]: true }));
  };

  const handleSaveReplyToVault = (msg: CopilotMessage) => {
    if (!onSaveToVault) return;
    const nowIso = new Date().toISOString();
    const title = msg.text.split('\n')[0].replace(/[*#]/g, '').trim().slice(0, 90) || 'YouTuMax AI Agent Insight';
    onSaveToVault({
      id: `vault-copilot-${Date.now()}`,
      brandId: activeBrand?.id || 'brand-ottercrew',
      kind: 'note',
      title,
      platform: 'instagram',
      content: msg.text,
      whyItWorks: `Saved from YouTuMax AI Agent (${activeSkill ? activeSkill.name : focusPreset})`,
      tags: ['copilot', ...(activeSkill ? [activeSkill.name.toLowerCase().slice(0, 20)] : [])],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setSavedVaultIds((prev) => ({ ...prev, [msg.id]: true }));
  };

  const handleStopGeneration = () => {
    try {
      abortControllerRef.current?.abort();
    } catch {
      // ignore
    }
    abortControllerRef.current = null;
    const streamMsgId = activeStreamMsgIdRef.current;
    activeStreamMsgIdRef.current = null;
    setIsSending(false);
    if (streamMsgId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamMsgId
            ? {
                ...m,
                isStreaming: false,
                wasStopped: true,
                text: m.text && m.text.trim() ? m.text : 'Stopped by you.',
              }
            : m
        )
      );
    }
  };

  const handleSend = async (
    overridePrompt?: string,
    quickModeOverride?: CopilotQuickModeId,
    extraOptions?: {
      approvedBriefOverride?: ApprovedStrategyBrief | null;
      brainstormModeOverride?: boolean;
    }
  ) => {
    const promptText = (overridePrompt ?? draft).trim();
    if (!promptText || isSending) return;

    const doneIntent = detectDoneToScriptCommand(promptText);
    if (doneIntent.isDone && onCreateScriptFromCopilot) {
      const nowIsoDone = new Date().toISOString();
      const userDoneMsg: CopilotMessage = {
        id: `cu-${Date.now()}`,
        role: 'user',
        text: promptText,
        reasoningLevel,
        createdAt: nowIsoDone,
      };
      const pendingDoneId = `ca-done-${Date.now() + 1}`;
      const pendingDoneMsg: CopilotMessage = {
        id: pendingDoneId,
        role: 'assistant',
        text: '',
        reasoningLevel,
        steps: [
          {
            id: 'step-done-extract',
            stepIndex: 0,
            toolName: 'extract_ready_post',
            label: 'Analyzing...',
            status: 'running',
          },
        ],
        isStreaming: true,
        createdAt: nowIsoDone,
      };
      setMessages((prev) => [...prev, userDoneMsg, pendingDoneMsg]);
      setActiveTabId('chat');
      if (!overridePrompt) setDraft('');
      setAttachmentImageDataUrl(null);
      setIsSending(true);
      setErrorMsg(null);

      try {
        const resp = await aiFetch('/api/board/extract-ready-post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            threadMessages: messages.map((m) => ({
              role: m.role,
              text: m.text,
              createdAt: m.createdAt,
            })),
            customNote: doneIntent.customNote,
            brandName: activeBrand?.name || 'Creator Studio',
            cameraGear: cameraGear || '',
            creatorMemory,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.error || 'Could not extract final deliverable.');
        }
        const extracted = normalizeReadyProjectPayload(data);
        if (!extracted.hasValidDeliverable || extracted.items.length < 2) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === pendingDoneId
                ? {
                    ...m,
                    isStreaming: false,
                    isErrorOrFallback: true,
                    text:
                      extracted.rejectionReason ||
                      'No finalized draft in this thread yet—tell me what to build or confirm your shot list/script first, then run /done.',
                  }
                : m
            )
          );
          return;
        }
        const fmtMeta = PRODUCTION_FORMAT_META[extracted.productionFormat];
        setMessages((prev) =>
          prev.map((m) =>
            m.id === pendingDoneId
              ? {
                  ...m,
                  isStreaming: false,
                  text: `**Sent to Production Studio!**\n\nExtracted **${extracted.title}** (${fmtMeta.label} · ${extracted.items.length} ${fmtMeta.itemNoun}) from your thread without meta-chatter.`,
                }
              : m
          )
        );
        void Promise.resolve(
          onCreateScriptFromCopilot(
            extracted.title,
            buildReadyProjectDisplayText(extracted),
            {
              readyProject: extracted,
              productionFormat: extracted.productionFormat,
              cameraGear,
            }
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Deliverable extraction failed.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === pendingDoneId
              ? { ...m, isStreaming: false, isErrorOrFallback: true, text: msg }
              : m
          )
        );
      } finally {
        setIsSending(false);
      }
      return;
    }

    const effectiveQuickModeId = quickModeOverride ?? quickMode;
    const activeModeObj = getCopilotQuickMode(effectiveQuickModeId);
    const currentAttachment = attachmentImageDataUrl;
    setErrorMsg(null);
    setIsSending(true);
    const nowIso = new Date().toISOString();
    const userMessage: CopilotMessage = {
      id: `cu-${Date.now()}`,
      role: 'user',
      text: promptText,
      reasoningLevel,
      ...(currentAttachment ? { imageDataUrl: currentAttachment } : {}),
      createdAt: nowIso,
    };

    const streamAssistantId = `ca-${Date.now() + 1}`;
    activeStreamMsgIdRef.current = streamAssistantId;

    const initialSteps: CopilotAgentStepEvent[] = [];
    const resolvedTurnIntent = classifyCopilotIntent({
      message: promptText,
      scopeOverride: contextScope,
      hasMention: /@\[[^\]]+\]|(?:^|\s)@(?:script|blueprint|board|card|video|note|vault|hook|scene|shot|studio|radar|calendar|analytics|profile|voice)\b/i.test(
        promptText
      ),
      hasSelectedContextExplicit: false,
    });

    if (
      resolvedTurnIntent.mode === 'workspace' &&
      activeViewContext?.activeVisualBlueprint &&
      activeViewContext.activeVisualBlueprint.sceneCount > 0 &&
      /\b(blueprint|cuts?|scenes?|shots?|filming\s+mode|remix|match)\b/i.test(promptText)
    ) {
      initialSteps.push({
        id: 'step-0-local-blueprint',
        stepIndex: 0,
        toolName: 'active_view_context',
        label: 'Analyzing...',
        status: 'running',
      });
    } else if (
      resolvedTurnIntent.mode === 'workspace' &&
      activeViewContext?.activeScript &&
      activeViewContext.activeScript.beatCount > 0 &&
      /\b(this\s+script|open\s+script|beat|carousel|stories|polish|filming\s+mode|tighten)\b/i.test(
        promptText
      )
    ) {
      initialSteps.push({
        id: 'step-0-local-script',
        stepIndex: 0,
        toolName: 'active_view_context',
        label: 'Analyzing...',
        status: 'running',
      });
    }

    const placeholderAssistantMessage: CopilotMessage = {
      id: streamAssistantId,
      role: 'assistant',
      text: '',
      reasoningLevel,
      steps: initialSteps,
      isStreaming: true,
      createdAt: new Date().toISOString(),
    };

    const historyForRequest = messages
      .filter((m) => !m.wasStopped && m.text.trim())
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        text: m.text,
      }));

    setMessages((prev) => [...prev, userMessage, placeholderAssistantMessage]);
    setActiveTabId('chat');
    if (!overridePrompt) setDraft('');
    setAttachmentImageDataUrl(null);

    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    });

    const mentionedCtx = resolveMentionedWorkspaceContext(promptText, workspaceMentionCatalog);
    const selectedBlueprintFallback =
      selectedContext?.kind === 'visual-blueprint' &&
      !mentionedCtx.matchedItems.some((m) => m.id === `board-node:${selectedContext.id}`)
        ? workspaceMentionCatalog.find(
            (m) =>
              m.id === `board-node:${selectedContext.id}` ||
              (m.subType === 'visual-blueprint' &&
                m.label.toLowerCase() === selectedContext.title.toLowerCase())
          )?.contextText || ''
        : '';
    const enrichedWorkspaceSummary = [
      activeModeObj ? `=== ACTIVE AGENT MODE ===\n${activeModeObj.systemGuidance}` : '',
      mentionedCtx.contextBlock,
      selectedBlueprintFallback ? `### SELECTED VISUAL BLUEPRINT CONTEXT\n${selectedBlueprintFallback}` : '',
      activeProjectContext?.fullContextBlock || '',
      workspaceSummary,
    ]
      .filter(Boolean)
      .join('\n\n');

    const effectiveSelectedContext =
      selectedContext ||
      (activeProjectContext
        ? {
            kind:
              activeProjectContext.kind === 'script'
                ? 'script'
                : activeProjectContext.kind === 'carousel'
                  ? 'carousel'
                  : 'node',
            id: activeProjectContext.id,
            title: activeProjectContext.title,
            summary: activeProjectContext.summaryLine,
          }
        : undefined);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const finalizeWithPayload = (data: {
      reply?: string;
      steps?: CopilotAgentStepEvent[];
      mutations?: CopilotStructuredMutation[];
      pendingConfirmations?: CopilotPendingConfirmation[];
      nextMoveChips?: NextMoveActionChip[];
      retrySearchChips?: VideoSearchRetryChip[];
      isErrorOrFallback?: boolean;
      videoSearchZeroResults?: boolean;
      rollingSummary?: string;
      updatedCreatorMemory?: CreatorMemoryStore;
      discoveredVideos?: ReferenceVideoItem[];
      citations?: WebCitation[];
      actions?: CopilotWorkspaceAction[];
      actions_executed?: AgentActionReceiptItem[];
      brainstormBrief?: BrainstormBriefCardData;
      structuredScript?: TypedAgentScriptPayload;
      reasoningIntent?: string;
    }) => {
      if (typeof data.rollingSummary === 'string') {
        setRollingSummary(data.rollingSummary);
      }

      if (
        data.updatedCreatorMemory &&
        resolvedTurnIntent.mode === 'workspace' &&
        onUpdateCreatorMemory
      ) {
        onUpdateCreatorMemory(sanitizeCreatorMemoryStore(data.updatedCreatorMemory));
      }

      if (Array.isArray(data.actions) && data.actions.length > 0 && onExecuteWorkspaceActions) {
        onExecuteWorkspaceActions(data.actions);
      }

      let undoInfo: { undoSnapshotId?: string; undoLabel?: string } | void = undefined;
      if (
        Array.isArray(data.mutations) &&
        data.mutations.length > 0 &&
        onApplyAgentMutations
      ) {
        undoInfo = onApplyAgentMutations(data.mutations);
      }

      if (Array.isArray(data.actions_executed) && data.actions_executed.length > 0) {
        emitActionsExecutedEvents(data.actions_executed);
      }

      const cleanReply = typeof data.reply === 'string' ? data.reply.trim() : '';
      const replyMissingOrFallback = Boolean(data.isErrorOrFallback || !cleanReply);
      const safeFinalText =
        cleanReply ||
        'Could not complete the response cleanly on this pass. Please try rephrasing or narrowing your prompt.';

      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamAssistantId
            ? {
                ...m,
                text: safeFinalText,
                isStreaming: false,
                ...(replyMissingOrFallback ? { isErrorOrFallback: true } : {}),
                ...(data.videoSearchZeroResults ? { videoSearchZeroResults: true } : {}),
                steps: Array.isArray(data.steps) ? data.steps : m.steps,
                ...(Array.isArray(data.mutations) && data.mutations.length > 0
                  ? { mutations: data.mutations }
                  : {}),
                ...(Array.isArray(data.pendingConfirmations) &&
                data.pendingConfirmations.length > 0
                  ? { pendingConfirmations: data.pendingConfirmations }
                  : {}),
                ...(Array.isArray(data.nextMoveChips) && data.nextMoveChips.length > 0
                  ? { nextMoveChips: data.nextMoveChips }
                  : {}),
                ...(Array.isArray(data.retrySearchChips) && data.retrySearchChips.length > 0
                  ? { retrySearchChips: data.retrySearchChips }
                  : {}),
                ...(undoInfo?.undoSnapshotId
                  ? {
                      undoSnapshotId: undoInfo.undoSnapshotId,
                      undoLabel: undoInfo.undoLabel || 'Undo AI Edit',
                    }
                  : {}),
                ...(Array.isArray(data.discoveredVideos) && data.discoveredVideos.length > 0
                  ? { discoveredVideos: data.discoveredVideos }
                  : {}),
                ...(Array.isArray(data.citations) && data.citations.length > 0
                  ? { citations: data.citations }
                  : {}),
                ...(Array.isArray(data.actions) && data.actions.length > 0
                  ? { executedActions: data.actions }
                  : {}),
                ...(Array.isArray(data.actions_executed) && data.actions_executed.length > 0
                  ? { actionsExecuted: data.actions_executed }
                  : {}),
                ...(data.brainstormBrief ? { brainstormBrief: data.brainstormBrief } : {}),
                ...(data.structuredScript ? { structuredScript: data.structuredScript } : {}),
                ...(data.reasoningIntent ? { reasoningIntent: data.reasoningIntent } : {}),
              }
            : m
        )
      );

      // Silently generate a concise 3-5 word thread title once per thread on first assistant reply
      const currentThreadObj = threads.find((t) => t.id === threadId);
      if (currentThreadObj && !currentThreadObj.autoTitled && data.reply?.trim()) {
        const targetThreadId = threadId;
        void aiFetch('/api/copilot/threads/title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userPrompt: promptText,
            assistantReply: data.reply,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((titled) => {
            if (titled && typeof titled.title === 'string' && titled.title.trim()) {
              setThreads((prev) => {
                const updated = prev.map((t) =>
                  t.id === targetThreadId
                    ? { ...t, title: titled.title.trim(), autoTitled: true }
                    : t
                );
                saveAgentThreadsToStorage(userId, updated, threadId);
                return updated;
              });
            }
          })
          .catch(() => {
            // Keep deterministic fallback title silently
          });
      }

      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      });
    };

    try {
      const resp = await aiFetch('/api/copilot/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson, application/json',
        },
        signal: abortController.signal,
        body: JSON.stringify({
          stream: true,
          message: promptText,
          contextScope,
          boardContextScope: effectiveBoardScope,
          selectedBoardCards: effectiveBoardScope === 'selected' ? selectedBoardCards : [],
          allBoardCards:
            effectiveBoardScope === 'entire_board' &&
            !shouldIsolateBoardContextForLinkedAssets({
              linkedAssetCount: linkedAssets.length,
              manualBoardScope: boardScopeManualOverride,
            })
              ? allBoardCards
              : [],
          linkedAssets: linkedAssets.map((a) => ({
            id: a.id,
            type: a.type,
            title: a.title,
            ...(a.subtitle ? { subtitle: a.subtitle } : {}),
            ...(a.shortcode ? { shortcode: a.shortcode } : {}),
            ...(a.payload ? { payload: a.payload } : {}),
          })),
          liveWorkspaceState: getLiveWorkspaceState(),
          brainstormMode:
            extraOptions?.brainstormModeOverride !== undefined
              ? extraOptions.brainstormModeOverride
              : brainstormMode,
          approvedBrief:
            extraOptions?.approvedBriefOverride !== undefined
              ? extraOptions.approvedBriefOverride
              : approvedBrief,
          brandDnaProfile: creatorProfile?.brandIdentity || undefined,
          history: historyForRequest,
          rollingSummary,
          threadId,
          reasoningLevel,
          focusPreset,
          quickMode: effectiveQuickModeId,
          brandName:
            creatorProfile?.brandIdentity?.brandName || activeBrand?.name || 'Creator Studio',
          brandId: activeBrand?.id,
          brandVoice: [
            activeBrand?.voiceSummary || '',
            activeBrand?.speakingStyle || '',
            formatBrandDnaSystemBlock(creatorProfile, activeBrand),
            `(Focus: ${activeModeObj ? activeModeObj.label : focusPreset})`,
          ]
            .filter(Boolean)
            .join(' ')
            .trim(),
          cameraGear: resolvedTurnIntent.mode === 'workspace' ? cameraGear || '' : '',
          activeView: activeViewLabel,
          activeViewContext:
            effectiveBoardScope === 'entire_board' && resolvedTurnIntent.mode === 'workspace'
              ? activeViewContext || undefined
              : undefined,
          selectedContext:
            effectiveBoardScope === 'selected' && resolvedTurnIntent.mode === 'workspace'
              ? effectiveSelectedContext
              : undefined,
          recentActions:
            effectiveBoardScope === 'entire_board' && resolvedTurnIntent.mode === 'workspace'
              ? recentActions.slice(-8)
              : [],
          workspaceSummary:
            effectiveBoardScope === 'entire_board' && resolvedTurnIntent.mode === 'workspace'
              ? enrichedWorkspaceSummary
              : '',
          creatorProfile:
            resolvedTurnIntent.mode === 'workspace' ? creatorProfile || undefined : undefined,
          creatorMemory:
            resolvedTurnIntent.mode === 'workspace' ? creatorMemory || undefined : undefined,
          ...(activeSkill && resolvedTurnIntent.mode === 'workspace' ? { activeSkill } : {}),
          ...(currentAttachment ? { attachmentImageDataUrl: currentAttachment } : {}),
        }),
      });

      const contentType = String(resp.headers.get('content-type') || '');
      if (contentType.includes('application/x-ndjson') && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let receivedFinal = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            let eventObj: any;
            try {
              eventObj = JSON.parse(line);
            } catch {
              continue;
            }
            if (eventObj?.type === 'step' && eventObj.step) {
              const incomingStep = eventObj.step as CopilotAgentStepEvent;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== streamAssistantId) return m;
                  const existing = (m.steps || []).filter(
                    (s) => s.id !== 'step-0-local-blueprint' && s.id !== 'step-0-local-script'
                  );
                  const idx = existing.findIndex((s) => s.id === incomingStep.id);
                  const nextSteps =
                    idx >= 0
                      ? existing.map((s, i) => (i === idx ? incomingStep : s))
                      : [...existing, incomingStep];
                  return {
                    ...m,
                    steps: nextSteps,
                  };
                })
              );
              requestAnimationFrame(() => {
                scrollRef.current?.scrollTo({
                  top: scrollRef.current.scrollHeight,
                  behavior: 'smooth',
                });
              });
            } else if (eventObj?.type === 'final' && eventObj.payload) {
              receivedFinal = true;
              finalizeWithPayload(eventObj.payload);
            } else if (eventObj?.type === 'error') {
              throw new Error(eventObj.error || 'YouTuMax AI Agent request failed.');
            }
          }
        }

        if (!receivedFinal && buffer.trim()) {
          try {
            const trailing = JSON.parse(buffer.trim());
            if (trailing?.type === 'final' && trailing.payload) {
              finalizeWithPayload(trailing.payload);
            } else if (trailing?.reply) {
              finalizeWithPayload(trailing);
            }
          } catch {
            // ignore trailing fragment
          }
        }
      } else {
        const data = (await resp.json()) as {
          reply?: string;
          steps?: CopilotAgentStepEvent[];
          mutations?: CopilotStructuredMutation[];
          pendingConfirmations?: CopilotPendingConfirmation[];
          nextMoveChips?: NextMoveActionChip[];
          rollingSummary?: string;
          discoveredVideos?: ReferenceVideoItem[];
          citations?: WebCitation[];
          actions?: CopilotWorkspaceAction[];
          actions_executed?: AgentActionReceiptItem[];
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || 'YouTuMax AI Agent request failed.');
        }

        finalizeWithPayload(data);
      }
    } catch (err) {
      const isAbort =
        abortController.signal.aborted ||
        (err instanceof Error &&
          (err.name === 'AbortError' || /aborted|stopped/i.test(err.message)));
      if (isAbort) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === streamAssistantId
              ? {
                  ...m,
                  isStreaming: false,
                  wasStopped: true,
                  text: m.text && m.text.trim() ? m.text : 'Stopped by you.',
                }
              : m
          )
        );
      } else {
        const errText = err instanceof Error ? err.message : 'Unable to reach AI Agent.';
        setErrorMsg(errText);
        setMessages((prev) => prev.filter((m) => m.id !== streamAssistantId));
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      if (activeStreamMsgIdRef.current === streamAssistantId) {
        activeStreamMsgIdRef.current = null;
      }
      setIsSending(false);
    }
  };

  return (
    <>
      {/* Closed-state Edge / Bottom Swipe-to-Open Handle (suppressed when controlled by WorkspaceShell) */}
      <AnimatePresence initial={false}>
        {!isOpen && onOpen && !hideFloatingTrigger && (
          isDesktopViewport ? (
            <motion.button
              key="ai-agent-closed-desktop-handle"
              type="button"
              data-testid="ai-agent-edge-handle"
              aria-label="Open AI Agent"
              title="Click or swipe left to open AI Agent"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              onPointerDown={handleOpenHandlePointerDown}
              onPointerMove={handleOpenHandlePointerMove}
              onPointerUp={handleOpenHandlePointerUp}
              onClick={() => {
                if (!openSwipeRef.current?.moved) onOpen();
              }}
              className={`fixed right-0 bottom-24 ${LAYER_CLASS.APP_CHROME} flex flex-col items-center gap-2 py-3.5 px-2 rounded-l-xl bg-[#13181E]/90 backdrop-blur-md border border-r-0 border-[#222B35] hover:border-[#E89D3C]/70 text-[#F3F5F7] shadow-[0_12px_32px_rgba(0,0,0,0.45)] cursor-grab active:cursor-grabbing select-none touch-none`}
            >
              <span className="w-1 h-7 rounded-full bg-[#3A4754]" aria-hidden="true" />
              <Sparkles className="w-3.5 h-3.5 text-[#E89D3C]" aria-hidden="true" />
              <span
                className="font-label text-[10px] font-bold uppercase tracking-[0.12em] text-[#D6DEE6]"
                style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
              >
                AI Agent
              </span>
            </motion.button>
          ) : (
            <motion.button
              key="ai-agent-closed-mobile-handle"
              type="button"
              data-testid="ai-agent-bottom-handle"
              aria-label="Open AI Agent"
              title="Tap or swipe up to open AI Agent"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              onPointerDown={handleOpenHandlePointerDown}
              onPointerMove={handleOpenHandlePointerMove}
              onPointerUp={handleOpenHandlePointerUp}
              onClick={() => {
                if (!openSwipeRef.current?.moved) onOpen();
              }}
              className={`fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 ${LAYER_CLASS.APP_CHROME} inline-flex flex-col items-center gap-1 px-5 py-2 rounded-full bg-[#13181E]/92 backdrop-blur-md border border-[#222B35] hover:border-[#E89D3C]/70 text-[#F3F5F7] shadow-[0_12px_32px_rgba(0,0,0,0.55)] cursor-grab active:cursor-grabbing select-none touch-none`}
            >
              <span className="w-9 h-1 rounded-full bg-[#4A5968]" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#F3F5F7]">
                <Sparkles className="w-3.5 h-3.5 text-[#E89D3C]" aria-hidden="true" />
                <span>AI Agent</span>
              </span>
            </motion.button>
          )
        )}
      </AnimatePresence>

      {/* Open-state Swipeable AI Agent Drawer (Desktop Right) / Bottom Sheet (Mobile) */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <>
            {!isDesktopViewport && (
              <motion.div
                key="ai-agent-mobile-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={onClose}
                aria-hidden="true"
                className={`fixed inset-0 ${LAYER_CLASS.SIDE_DRAWER} bg-[#0B0E11]/65 backdrop-blur-xs`}
              />
            )}
            <motion.aside
              key="ai-agent-open-drawer"
              ref={panelRef}
              data-testid="mr-copilot-drawer"
              data-tour="copilot-drawer"
              aria-label="AI Agent"
              initial={isDesktopViewport ? { x: '100%' } : { y: '100%' }}
              animate={
                isDesktopViewport
                  ? { x: isDraggingSheet ? dragOffsetPx : 0, y: 0 }
                  : { x: 0, y: isDraggingSheet ? dragOffsetPx : 0 }
              }
              exit={isDesktopViewport ? { x: '100%' } : { y: '100%' }}
              transition={
                isDraggingSheet
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 380, damping: 34 }
              }
              className={
                isDesktopViewport
                  ? `fixed inset-y-0 right-0 ${LAYER_CLASS.SIDE_DRAWER} w-full max-w-[440px] h-[100dvh] pt-[env(safe-area-inset-top,0px)] border-l border-white/[0.08] bg-[#111419] text-[#F3F4F6] flex flex-col shadow-[0_0_50px_rgba(0,0,0,0.65)] overflow-hidden`
                  : `fixed inset-x-0 bottom-0 ${LAYER_CLASS.SIDE_DRAWER} w-full h-[92dvh] max-h-[92dvh] rounded-t-2xl border-t border-white/10 bg-[#111419] text-[#F3F4F6] flex flex-col shadow-[0_-12px_48px_rgba(0,0,0,0.75)] overflow-hidden`
              }
            >
              {/* Desktop Inner-Left Vertical Swipe Grab-Pill */}
              {isDesktopViewport ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Swipe right to close AI Agent"
                  data-testid="ai-agent-desktop-grab-handle"
                  title="Drag right to close AI Agent"
                  onPointerDown={handleCloseGrabPointerDown}
                  onPointerMove={handleCloseGrabPointerMove}
                  onPointerUp={handleCloseGrabPointerUp}
                  onPointerCancel={handleCloseGrabPointerUp}
                  className="absolute left-0 inset-y-0 w-3.5 z-20 flex items-center justify-center cursor-ew-resize group touch-none select-none"
                >
                  <span className="w-1 h-12 rounded-full bg-white/15 group-hover:bg-[#F59E0B] transition-colors" />
                </div>
              ) : (
                /* Mobile Top Horizontal Swipe Grab-Pill */
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Swipe down to close AI Agent"
                  data-testid="ai-agent-mobile-grab-handle"
                  onPointerDown={handleCloseGrabPointerDown}
                  onPointerMove={handleCloseGrabPointerMove}
                  onPointerUp={handleCloseGrabPointerUp}
                  onPointerCancel={handleCloseGrabPointerUp}
                  className="w-full pt-2 pb-1 flex items-center justify-center cursor-ns-resize shrink-0 touch-none select-none bg-[#111419]"
                >
                  <span className="w-10 h-1 rounded-full bg-white/20" />
                </div>
              )}

      <input
        ref={attachInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleAttachFile}
      />

      <div className="flex flex-col flex-1 min-h-0 bg-[#0B0D10]">
        {/* 1-Row Slim Header */}
        {(() => {
          const configHasIndicator = hasNonDefaultAgentConfig({
            focusPreset,
            activeSkillId,
            boardScope: effectiveBoardScope,
            isDiscoveryScope: isDiscoveryScopeActive,
          });
          const memoryCount = countCreatorMemoryRules(creatorMemory);
          return (
            <div className="relative shrink-0 h-12 px-3 bg-[#111419] border-b border-white/[0.08] flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1 pl-1">
                <Sparkles className="w-4 h-4 text-[#F59E0B] shrink-0" />
                <span
                  data-testid="youtumax-copilot-title"
                  className="text-sm font-semibold tracking-tight text-[#F3F5F7] truncate"
                >
                  AI Agent
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="agent-new-chat-btn"
                  title="New chat thread"
                  aria-label="New AI Agent chat"
                  onClick={() => {
                    const fresh = createNewAgentThread({ userId, contextScope: 'auto' });
                    setThreads((prev) => {
                      const next = [fresh, ...prev];
                      saveAgentThreadsToStorage(userId, next, fresh.id);
                      return next;
                    });
                    setThreadId(fresh.id);
                    setMessages([]);
                    setRollingSummary('');
                    setContextScope('auto');
                    setErrorMsg(null);
                    setActiveTabId('contextual');
                    setIdeasExpandedInChat(false);
                    setHistoryOpen(false);
                    setMemoryOpen(false);
                    setActivePopover(null);
                  }}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-white/[0.08] bg-[#0B0D10] text-zinc-200 hover:text-white hover:border-white/[0.20] transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#F59E0B]" />
                </button>

                <button
                  type="button"
                  data-testid="agent-history-btn"
                  title="Chat thread history"
                  aria-label="Open chat history"
                  aria-expanded={historyOpen}
                  onClick={() => {
                    setHistoryOpen((v) => !v);
                    setMemoryOpen(false);
                    setActivePopover(null);
                  }}
                  className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                    historyOpen
                      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
                      : 'border-white/[0.08] bg-[#0B0D10] text-zinc-300 hover:text-white hover:border-white/[0.18]'
                  }`}
                >
                  <History className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  data-testid="ai-agent-config-btn"
                  title="AI Agent settings"
                  aria-label="Open AI Agent configuration"
                  aria-expanded={activePopover === 'config'}
                  onClick={() => {
                    setSlashDrawerOpen(false);
                    setActivePopover((cur) => toggleAgentPopover(cur, 'config'));
                  }}
                  className={`relative min-h-[36px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    activePopover === 'config'
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                      : 'border-white/[0.08] bg-[#0B0D10] text-zinc-200 hover:text-white hover:border-white/[0.18]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Config</span>
                  {configHasIndicator && (
                    <span
                      aria-label="Custom configuration active"
                      className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0"
                    />
                  )}
                </button>

                <button
                  type="button"
                  aria-label="Close AI Agent"
                  onClick={() => {
                    setActivePopover(null);
                    onClose();
                  }}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <AgentConfigPopover
                isOpen={activePopover === 'config'}
                onClose={() => setActivePopover(null)}
                brands={brands}
                selectedBrandId={activeBrand?.id || ''}
                onSelectBrand={onSelectBrand}
                focusOptions={FOCUS_OPTIONS}
                focusPreset={focusPreset}
                onSelectFocusPreset={(preset) => setFocusPreset(preset)}
                customSkills={customSkills}
                activeSkillId={activeSkillId}
                onSelectSkill={onSelectSkill}
                onOpenSkillTrainer={onOpenSkillTrainer}
                boardScope={{
                  effectiveBoardScope,
                  selectedBoardCardsCount: selectedBoardCards.length,
                  allBoardCardsCount: allBoardCards.length,
                  onSelectScope: (nextScope) => {
                    setBoardScopeManualOverride(nextScope);
                    setContextScope(nextScope === 'chat_only' ? 'auto' : 'workspace');
                  },
                }}
                memoryRuleCount={memoryCount}
                onOpenMemory={() => {
                  setMemoryOpen(true);
                  setHistoryOpen(false);
                  setConfirmClearMemory(false);
                }}
              />
            </div>
          );
        })()}

        {/* Body: Chat-First Scrollable Canvas */}
        <div
          ref={scrollRef}
          style={{ WebkitOverflowScrolling: 'touch' }}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-3.5 py-3.5 space-y-3.5 min-w-0"
        >
        {historyOpen ? (
          <div data-testid="agent-history-panel" className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  Chat History
                </h3>
                <p className="text-[11px] text-zinc-400">
                  Resume, search, or rename past AI Agent threads.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="px-2 py-1 rounded-md border border-white/[0.08] bg-[#121417] text-[11px] text-zinc-300 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="agent-history-search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search threads..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#121417] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#D6A662]/60"
              />
            </div>

            <div className="space-y-3">
              {groupThreadsByDateBucket(threads, historySearch).map((group) => (
                <div key={group.bucket} className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 px-1 flex items-center gap-1.5">
                    <Clock className="w-3 h-3" />
                    <span>{group.bucket}</span>
                  </div>
                  <div className="space-y-1">
                    {group.threads.map((t) => {
                      const isCurrent = t.id === threadId;
                      const isRenaming = renamingThreadId === t.id;
                      return (
                        <div
                          key={t.id}
                          className={`group rounded-lg border px-2.5 py-2 transition-colors min-w-0 ${
                            isCurrent
                              ? 'border-[#D6A662]/50 bg-[#14171B]'
                              : 'border-white/[0.08] bg-[#121417] hover:border-white/[0.18]'
                          }`}
                        >
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    const nextTitle = renameDraft.trim() || t.title;
                                    setThreads((prev) => {
                                      const updated = prev.map((x) =>
                                        x.id === t.id ? { ...x, title: nextTitle, autoTitled: true } : x
                                      );
                                      saveAgentThreadsToStorage(userId, updated, threadId);
                                      return updated;
                                    });
                                    setRenamingThreadId(null);
                                  } else if (e.key === 'Escape') {
                                    setRenamingThreadId(null);
                                  }
                                }}
                                autoFocus
                                className="flex-1 min-w-0 px-2 py-0.5 rounded border border-white/[0.16] bg-[#0B0C0E] text-xs text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextTitle = renameDraft.trim() || t.title;
                                  setThreads((prev) => {
                                    const updated = prev.map((x) =>
                                      x.id === t.id ? { ...x, title: nextTitle, autoTitled: true } : x
                                    );
                                    saveAgentThreadsToStorage(userId, updated, threadId);
                                    return updated;
                                  });
                                  setRenamingThreadId(null);
                                }}
                                className="px-2 py-0.5 rounded bg-[#D6A662] text-[#0B0C0E] text-[10.5px] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setThreadId(t.id);
                                  setMessages((t.messages as CopilotMessage[]) || []);
                                  setRollingSummary(t.rollingSummary || '');
                                  setContextScope(t.contextScope || 'auto');
                                  setActiveTabId(t.messages.length > 0 ? 'chat' : 'contextual');
                                  setHistoryOpen(false);
                                  saveAgentThreadsToStorage(userId, threads, t.id);
                                }}
                                className="flex-1 min-w-0 text-left cursor-pointer"
                              >
                                <div className="text-xs font-medium text-zinc-100 truncate">
                                  {t.title}
                                </div>
                                <div className="text-[10px] font-mono text-zinc-500 mt-0.5 truncate">
                                  {t.messages.length} msgs · Scope: {t.contextScope}
                                </div>
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-label={`Rename ${t.title}`}
                                  onClick={() => {
                                    setRenamingThreadId(t.id);
                                    setRenameDraft(t.title);
                                  }}
                                  className="p-1 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${t.title}`}
                                  onClick={() => {
                                    const remaining = threads.filter((x) => x.id !== t.id);
                                    const nextList =
                                      remaining.length > 0
                                        ? remaining
                                        : [createNewAgentThread({ userId, contextScope: 'auto' })];
                                    setThreads(nextList);
                                    if (t.id === threadId) {
                                      const fallback = nextList[0];
                                      setThreadId(fallback.id);
                                      setMessages((fallback.messages as CopilotMessage[]) || []);
                                      setRollingSummary(fallback.rollingSummary || '');
                                      setContextScope(fallback.contextScope || 'auto');
                                      setActiveTabId(
                                        fallback.messages.length > 0 ? 'chat' : 'contextual'
                                      );
                                      saveAgentThreadsToStorage(userId, nextList, fallback.id);
                                    } else {
                                      saveAgentThreadsToStorage(userId, nextList, threadId);
                                    }
                                  }}
                                  className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {groupThreadsByDateBucket(threads, historySearch).length === 0 && (
                <div className="text-center py-8 text-xs text-zinc-500">
                  No matching chat threads found.
                </div>
              )}
            </div>
          </div>
        ) : memoryOpen ? (
          <div data-testid="agent-memory-panel" className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  Unified Agent Memory
                </h3>
                <p className="text-[11px] text-zinc-400">
                  Durable creative preferences, camera gear & rules shared across all Workspace sessions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMemoryOpen(false)}
                className="px-2 py-1 rounded-md border border-white/[0.08] bg-[#121417] text-[11px] text-zinc-300 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>

            {/* Add Memory Rule Form */}
            {onUpdateCreatorMemory && (
              <div className="rounded-xl border border-white/[0.08] bg-[#121417] p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Memory rule group"
                    value={newMemoryGroup}
                    onChange={(e) => setNewMemoryGroup(e.target.value as AgentMemoryUiGroup)}
                    className="px-2 py-1 rounded-md border border-white/[0.10] bg-[#0B0C0E] text-[11px] text-zinc-200 focus:outline-none"
                  >
                    {AGENT_MEMORY_GROUP_META.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1 text-[11px] text-zinc-300 cursor-pointer ml-auto">
                    <input
                      type="checkbox"
                      checked={newMemoryPinned}
                      onChange={(e) => setNewMemoryPinned(e.target.checked)}
                      className="accent-[#D6A662]"
                    />
                    Pin
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    data-testid="agent-memory-add-input"
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    placeholder="Add rule (e.g. Always keep reels silent with moody color grade)"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#0B0C0E] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#D6A662]/60"
                  />
                  <button
                    type="button"
                    data-testid="agent-memory-add-btn"
                    disabled={!newMemoryText.trim()}
                    onClick={() => {
                      const trimmed = newMemoryText.trim();
                      if (!trimmed) return;
                      const merged = mergeCreatorMemoryDeterministic({
                        currentMemory: creatorMemory || createEmptyCreatorMemoryStore(),
                        newSignals: [
                          {
                            category: mapAgentUiGroupToCategory(newMemoryGroup),
                            memoryGroup: newMemoryGroup,
                            text: trimmed,
                            source: 'user',
                            pinned: newMemoryPinned,
                            priority: newMemoryPinned ? 95 : 85,
                          },
                        ],
                      });
                      onUpdateCreatorMemory(merged);
                      setNewMemoryText('');
                      setNewMemoryPinned(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#D6A662] text-[#0B0C0E] text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}

            {/* Grouped Memory Rules */}
            {(() => {
              const grouped = groupCreatorMemoryForAgentModal(creatorMemory);
              const totalCount = countCreatorMemoryRules(creatorMemory);
              const updateRules = (mutateRule: (r: CreatorMemoryRule) => CreatorMemoryRule | null) => {
                if (!onUpdateCreatorMemory) return;
                const store = sanitizeCreatorMemoryStore(creatorMemory);
                const applyCat = (list: CreatorMemoryRule[]) =>
                  list.map(mutateRule).filter((r): r is CreatorMemoryRule => r !== null);
                onUpdateCreatorMemory(
                  sanitizeCreatorMemoryStore({
                    ...store,
                    provenPatterns: applyCat(store.provenPatterns),
                    avoidList: applyCat(store.avoidList),
                    activeContext: applyCat(store.activeContext),
                    updatedAtIso: new Date().toISOString(),
                  })
                );
              };

              return (
                <div className="space-y-3">
                  {AGENT_MEMORY_GROUP_META.map((meta) => {
                    const rules = grouped[meta.id] || [];
                    return (
                      <div key={meta.id} className="space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                            {meta.label} ({rules.length})
                          </span>
                        </div>
                        {rules.length === 0 ? (
                          <div className="px-3 py-2 rounded-lg border border-white/[0.06] bg-[#121417]/60 text-[11px] text-zinc-500">
                            No saved items yet — {meta.description}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {rules.map((rule) => (
                              <div
                                key={rule.id}
                                className="rounded-lg border border-white/[0.08] bg-[#121417] px-2.5 py-2 space-y-1.5 min-w-0"
                              >
                                {editingRuleId === rule.id ? (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={editingRuleText}
                                      onChange={(e) => setEditingRuleText(e.target.value)}
                                      className="flex-1 min-w-0 px-2 py-1 rounded border border-white/[0.16] bg-[#0B0C0E] text-xs text-white focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const nextTxt = editingRuleText.trim();
                                        if (nextTxt) {
                                          updateRules((r) =>
                                            r.id === rule.id
                                              ? {
                                                  ...r,
                                                  text: nextTxt,
                                                  updatedAtIso: new Date().toISOString(),
                                                }
                                              : r
                                          );
                                        }
                                        setEditingRuleId(null);
                                      }}
                                      className="px-2 py-1 rounded bg-[#D6A662] text-[#0B0C0E] text-[10.5px] font-semibold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-start justify-between gap-2 min-w-0">
                                    <p className="text-xs text-zinc-200 leading-relaxed break-words flex-1 min-w-0">
                                      {rule.text}
                                    </p>
                                    {onUpdateCreatorMemory && (
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          title={rule.pinned ? 'Unpin rule' : 'Pin rule'}
                                          aria-label={rule.pinned ? 'Unpin memory rule' : 'Pin memory rule'}
                                          onClick={() =>
                                            updateRules((r) =>
                                              r.id === rule.id
                                                ? { ...r, pinned: !r.pinned, priority: !r.pinned ? 95 : 65 }
                                                : r
                                            )
                                          }
                                          className={`p-1 rounded cursor-pointer ${
                                            rule.pinned
                                              ? 'text-[#D6A662]'
                                              : 'text-zinc-500 hover:text-zinc-200'
                                          }`}
                                        >
                                          <Pin className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Edit memory rule"
                                          onClick={() => {
                                            setEditingRuleId(rule.id);
                                            setEditingRuleText(rule.text);
                                          }}
                                          className="p-1 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                                        >
                                          <Edit3 className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Delete memory rule"
                                          onClick={() =>
                                            updateRules((r) => (r.id === rule.id ? null : r))
                                          }
                                          className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {totalCount > 0 && onUpdateCreatorMemory && (
                    <div className="pt-2 border-t border-white/[0.07] flex justify-end">
                      {confirmClearMemory ? (
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-zinc-400">Clear all rules?</span>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateCreatorMemory(createEmptyCreatorMemoryStore());
                              setConfirmClearMemory(false);
                            }}
                            className="px-2 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-200 text-[11px] cursor-pointer"
                          >
                            Confirm Clear
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearMemory(false)}
                            className="px-2 py-0.5 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearMemory(true)}
                          className="text-[11px] text-zinc-500 hover:text-red-400 cursor-pointer"
                        >
                          Clear All Memory
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        ) : messages.length === 0 ? (
          <div className="min-h-full flex flex-col justify-center space-y-4 py-2 min-w-0">
            <div className="text-center space-y-1">
              <div className="w-10 h-10 mx-auto rounded-xl flex items-center justify-center border border-white/[0.08] bg-[#111419] text-[#F59E0B]">
                <Sparkles className="w-5 h-5" />
              </div>
              <h2 className="text-base font-display font-semibold tracking-tight text-[#F3F4F6]">
                Hey {greetingName}
              </h2>
              <p className="text-xs text-zinc-400">
                {isDiscoveryScopeActive ? (
                  <span className="font-medium text-zinc-300">
                    Unbiased viral research &amp; live video discovery
                  </span>
                ) : (
                  <>
                    {activeFreshTab ? 'Refreshed set for ' : 'Tuned to '}
                    <span className="font-medium text-zinc-200">
                      {activeFreshTab
                        ? activeFreshTab.sectionLabel
                        : selectedContext
                          ? selectedContext.title
                          : activeViewLabel}
                    </span>
                    {creatorProfile?.aiContext?.nicheLabel ? (
                      <>
                        {' · '}
                        <span className="text-zinc-300 font-medium">
                          {creatorProfile.aiContext.nicheLabel}
                        </span>
                      </>
                    ) : null}
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] min-w-0 flex-1">
                <button
                  type="button"
                  data-testid="mr-copilot-tab-contextual"
                  onClick={() => setActiveTabId('contextual')}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    activeTabId === 'contextual' || !activeFreshTab
                      ? 'bg-white/[0.08] text-zinc-100'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  Contextual Ideas
                </button>
                {freshTabs.map((tab) => {
                  const isTabActive = activeTabId === tab.id;
                  return (
                    <div
                      key={tab.id}
                      className={`inline-flex items-center rounded-md text-[10px] font-mono whitespace-nowrap shrink-0 border transition-colors ${
                        isTabActive
                          ? 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                          : 'border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`mr-copilot-tab-${tab.id}`}
                        onClick={() => setActiveTabId(tab.id)}
                        className="pl-2 pr-1 py-0.5 cursor-pointer"
                      >
                        {tab.label}
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${tab.label}`}
                        onClick={() => handleCloseFreshTab(tab.id)}
                        className="pr-1.5 pl-0.5 py-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                data-testid="mr-copilot-refresh-suggestions-btn"
                onClick={handleRefreshIdeasTab}
                title="Generate fresh contextual ideas"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] bg-[#111419] text-[10.5px] font-medium text-zinc-300 hover:text-white hover:border-white/[0.18] cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Refresh
              </button>
            </div>

            {/* 2x3 Adaptive Suggestion Cards */}
            <div
              data-testid="mr-copilot-suggestions-grid"
              className="grid grid-cols-2 gap-2 min-w-0"
            >
              {suggestions.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`mr-copilot-suggestion-${card.id}`}
                  onClick={() => void handleSend(card.prompt)}
                  className="text-left rounded-xl border border-white/[0.08] bg-[#111419] p-2.5 space-y-1 transition-colors hover:border-[#F59E0B]/40 cursor-pointer min-w-0"
                >
                  <div className="w-6 h-6 rounded-lg flex items-center justify-center bg-white/[0.05] text-[#F59E0B]">
                    {renderCardIcon(card.iconKey)}
                  </div>
                  <div className="text-xs font-semibold leading-snug line-clamp-2 text-[#F3F4F6]">
                    {card.title}
                  </div>
                  <div className="text-[11px] leading-tight line-clamp-1 text-zinc-400">
                    {card.subtitle}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3.5 min-w-0">
            {/* Compact Toggleable Contextual Ideas Pill during active chat */}
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="ai-agent-ideas-toggle"
                  aria-expanded={ideasExpandedInChat}
                  onClick={() => setIdeasExpandedInChat((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                    ideasExpandedInChat
                      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#F59E0B]'
                      : 'border-white/[0.08] bg-[#111419] text-zinc-300 hover:text-white hover:border-white/[0.18]'
                  }`}
                >
                  <Sparkles className="w-3 h-3 text-[#F59E0B]" />
                  <span>Ideas</span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${
                      ideasExpandedInChat ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {activeSkill && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[10px] font-mono text-[#F59E0B] truncate max-w-[180px]">
                    <GraduationCap className="w-3 h-3 shrink-0" />
                    <span className="truncate">{activeSkill.name}</span>
                  </span>
                )}
              </div>

              {ideasExpandedInChat && (
                <div
                  data-testid="ai-agent-ideas-expanded"
                  className="rounded-xl border border-white/[0.08] bg-[#111419] p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setActiveTabId('contextual')}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer ${
                          !activeFreshTab
                            ? 'bg-white/[0.10] text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Contextual Ideas
                      </button>
                      {freshTabs.map((tab) => {
                        const isTabActive = activeTabId === tab.id;
                        return (
                          <div
                            key={tab.id}
                            className={`inline-flex items-center rounded text-[10px] font-mono whitespace-nowrap shrink-0 border ${
                              isTabActive
                                ? 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                                : 'border-white/[0.07] text-zinc-400'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveTabId(tab.id)}
                              className="pl-1.5 pr-1 py-0.5 cursor-pointer"
                            >
                              {tab.label}
                            </button>
                            <button
                              type="button"
                              aria-label={`Close ${tab.label}`}
                              onClick={() => handleCloseFreshTab(tab.id)}
                              className="pr-1 py-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      data-testid="mr-copilot-refresh-suggestions-btn"
                      onClick={handleRefreshIdeasTab}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/[0.08] bg-[#0B0D10] text-[10px] font-medium text-zinc-300 hover:text-white cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-2.5 h-2.5" />
                      Refresh
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {suggestions.slice(0, 4).map((card) => (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => {
                          setIdeasExpandedInChat(false);
                          void handleSend(card.prompt);
                        }}
                        className="text-left rounded-lg border border-white/[0.07] bg-[#0B0D10] hover:border-[#F59E0B]/40 px-2.5 py-2 transition-colors cursor-pointer min-w-0"
                      >
                        <div className="text-[11px] font-semibold text-zinc-100 line-clamp-1">
                          {card.title}
                        </div>
                        <div className="text-[10px] text-zinc-400 line-clamp-1">
                          {card.subtitle}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {messages.map((msg) => {
              const latestStep =
                msg.steps && msg.steps.length > 0 ? msg.steps[msg.steps.length - 1] : null;
              const minimalPhaseLabel = mapCopilotToolToMinimalPhase(
                latestStep?.toolName || latestStep?.label
              );
              const showPlayableVideos =
                Array.isArray(msg.discoveredVideos) && msg.discoveredVideos.length >= 2;
              const msgActionVisibility = shouldShowCopilotReplyActions({
                replyText: msg.text,
                isErrorOrFallback: msg.isErrorOrFallback,
                wasStopped: msg.wasStopped,
                discoveredVideosCount: msg.discoveredVideos?.length ?? 0,
                mutationsCount: msg.mutations?.length ?? 0,
                pendingConfirmationsCount: msg.pendingConfirmations?.length ?? 0,
                videoSearchZeroResults: msg.videoSearchZeroResults,
              });

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col min-w-0 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`rounded-xl px-3.5 py-3 text-[13px] leading-relaxed min-w-0 max-w-full overflow-x-hidden ${
                      msg.role === 'user'
                        ? 'max-w-[88%] bg-[#1A1D22] border border-white/[0.12] text-[#F8FAFC] whitespace-pre-wrap break-words'
                        : 'w-full bg-[#121417] border border-white/[0.08] text-[#F3F4F6]'
                    }`}
                  >
                    {msg.imageDataUrl && (
                      <img
                        src={msg.imageDataUrl}
                        alt="Attached visual"
                        className="w-full max-h-44 object-contain rounded-lg mb-2 border border-white/10"
                      />
                    )}

                    {/* Minimal 1-Line Live Status Indicator — shown ONLY while streaming, completely removed when done */}
                    {msg.role === 'assistant' && msg.isStreaming && (
                      <div
                        data-testid="copilot-minimal-loading-status"
                        className="flex items-center justify-between gap-2 py-0.5 min-w-0"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#D6A662] animate-pulse shrink-0" />
                          <span className="text-xs font-medium text-zinc-300 truncate">
                            {minimalPhaseLabel}
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid="copilot-stop-btn"
                          onClick={handleStopGeneration}
                          title="Stop"
                          aria-label="Stop generation"
                          className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
                        >
                          <Square className="w-3 h-3 fill-current" />
                        </button>
                      </div>
                    )}

                    {/* Pre-Export Format Badge + Lossless Export Bar above generated scripts */}
                    {msg.role === 'assistant' &&
                      !msg.isStreaming &&
                      !msg.isErrorOrFallback &&
                      !msg.brainstormBrief &&
                      (msg.structuredScript || isLikelyScriptDraftReply(msg.text)) &&
                      (() => {
                        const basePayload =
                          msg.structuredScript ||
                          extractTypedScriptFromAssistantText({
                            text: msg.text,
                            titleHint: activeProjectContext?.title || 'AI Agent Script',
                          });
                        const activeExportFormat: AgentScriptFormat =
                          messageFormatOverrides[msg.id] || basePayload.format;
                        const exportPayload: TypedAgentScriptPayload = {
                          ...basePayload,
                          format: activeExportFormat,
                        };
                        const isMenuOpen = openFormatDropdownMsgId === msg.id;
                        return (
                          <div
                            data-testid="ai-agent-script-export-bar"
                            className="mb-2.5 pb-2 border-b border-[#222B35] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="relative">
                              <button
                                type="button"
                                data-testid={`ai-agent-format-badge-${msg.id}`}
                                aria-expanded={isMenuOpen}
                                onClick={() =>
                                  setOpenFormatDropdownMsgId(isMenuOpen ? null : msg.id)
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#222B35] bg-[#0B0E11] hover:border-[#E89D3C]/50 text-[11px] font-mono text-[#E89D3C] cursor-pointer transition-colors"
                              >
                                <span className="text-[#94A3B8]">Format:</span>
                                <span className="font-semibold">
                                  {AGENT_SCRIPT_FORMAT_LABELS[activeExportFormat].shortLabel}
                                </span>
                                <ChevronDown className="w-3 h-3 text-[#94A3B8]" />
                              </button>
                              {isMenuOpen && (
                                <div className="absolute left-0 top-full mt-1 z-30 w-52 rounded-lg border border-[#222B35] bg-[#13181E] shadow-xl p-1 space-y-0.5">
                                  {ALL_AGENT_SCRIPT_FORMATS.map((fmt) => {
                                    const chosen = activeExportFormat === fmt;
                                    return (
                                      <button
                                        key={fmt}
                                        type="button"
                                        onClick={() => {
                                          setMessageFormatOverrides((prev) => ({
                                            ...prev,
                                            [msg.id]: fmt,
                                          }));
                                          setOpenFormatDropdownMsgId(null);
                                        }}
                                        className={`w-full text-left px-2.5 py-1.5 rounded-md text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                          chosen
                                            ? 'bg-[#123138] text-[#F4F6F8] font-medium'
                                            : 'text-[#CBD5E1] hover:bg-white/[0.05]'
                                        }`}
                                      >
                                        <span>{AGENT_SCRIPT_FORMAT_LABELS[fmt].label}</span>
                                        {chosen && <Check className="w-3 h-3 text-[#38B27A]" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {onDropReplyToBoard && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDropReplyToBoard(exportPayload.title, msg.text)
                                  }
                                  className="px-2 py-1 rounded-lg border border-[#222B35] bg-[#0B0E11] hover:border-[#3A4754] text-[10.5px] font-medium text-[#CBD5E1] hover:text-white cursor-pointer transition-colors"
                                >
                                  + Drop to Board
                                </button>
                              )}
                              {onCreateScriptFromCopilot && (
                                <button
                                  type="button"
                                  data-testid="ai-agent-export-script-btn"
                                  onClick={() =>
                                    void Promise.resolve(
                                      onCreateScriptFromCopilot(exportPayload.title, msg.text, {
                                        typedScript: exportPayload,
                                        productionFormat:
                                          mapAgentFormatToProductionFormat(activeExportFormat),
                                      })
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-[#E89D3C] hover:bg-[#F2AA4C] text-[#0B0E11] text-[10.5px] font-semibold cursor-pointer transition-colors shadow-sm"
                                >
                                  Export to Script Studio
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                    {msg.role === 'assistant' ? (
                      msg.text ? (
                        <StructuredAiMessage text={msg.text} />
                      ) : null
                    ) : (
                      <div className="break-words">{msg.text}</div>
                    )}

                    {/* Interactive 4-Question Strategy Brief Card (Brainstorm Mode) */}
                    {msg.role === 'assistant' && !msg.isStreaming && msg.brainstormBrief && (
                      <BrainstormBriefCard
                        brief={msg.brainstormBrief}
                        isLocked={Boolean(msg.briefLocked)}
                        isSending={isSending}
                        onDropBriefToBoard={
                          onDropReplyToBoard
                            ? (briefData) => {
                                onDropReplyToBoard(
                                  `Brief · ${briefData.ideaSummary.slice(0, 56)}`,
                                  formatApprovedBriefToBoardMarkdown(briefData)
                                );
                              }
                            : undefined
                        }
                        onLockAndWrite={(lockedBrief) => {
                          setApprovedBrief(lockedBrief);
                          setBrainstormMode(false);
                          setMessages((prev) =>
                            prev.map((m) =>
                              m.id === msg.id ? { ...m, briefLocked: true } : m
                            )
                          );
                          void handleSend(formatApprovedBriefPrompt(lockedBrief), undefined, {
                            approvedBriefOverride: lockedBrief,
                            brainstormModeOverride: false,
                          });
                        }}
                      />
                    )}

                    {/* Clickable Created/Updated Asset Links (Monochrome) */}
                    {msg.mutations && msg.mutations.length > 0 && (
                      <div
                        data-testid="copilot-mutations-card"
                        className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1.5 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                            Updated ({msg.mutations.length})
                          </span>
                          {msg.undoSnapshotId && onUndoAgentEdit && (
                            <button
                              type="button"
                              data-testid="copilot-undo-ai-edit-btn"
                              disabled={Boolean(msg.undone)}
                              onClick={() => {
                                onUndoAgentEdit(msg.undoSnapshotId!);
                                setMessages((prev) =>
                                  prev.map((m) =>
                                    m.id === msg.id ? { ...m, undone: true } : m
                                  )
                                );
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium cursor-pointer transition-colors shrink-0 ${
                                msg.undone
                                  ? 'border-white/[0.06] text-zinc-500 cursor-default'
                                  : 'border-white/[0.12] bg-white/[0.04] text-zinc-300 hover:text-white hover:border-white/[0.22]'
                              }`}
                            >
                              <Undo2 className="w-2.5 h-2.5" />
                              <span>
                                {msg.undone ? 'Undone' : msg.undoLabel || 'Undo'}
                              </span>
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5 min-w-0">
                          {msg.mutations.map((mut) => (
                            <button
                              key={mut.id}
                              type="button"
                              data-testid={`copilot-open-asset-${mut.assetLink.kind}`}
                              onClick={() => onNavigateAssetLink?.(mut.assetLink)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.10] bg-[#0B0C0E] hover:border-[#D6A662]/50 text-zinc-200 hover:text-white text-[11px] font-medium cursor-pointer transition-colors max-w-full min-w-0"
                            >
                              <Check className="w-3 h-3 text-[#D6A662] shrink-0" />
                              <span className="truncate">{mut.assetLink.label}</span>
                              <ExternalLink className="w-2.5 h-2.5 text-zinc-500 shrink-0" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Inline Confirm / Cancel Card for Destructive Actions */}
                    {msg.pendingConfirmations && msg.pendingConfirmations.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-2 min-w-0">
                        {msg.pendingConfirmations.map((conf) => {
                          const resolution = msg.resolvedConfirmations?.[conf.id];
                          return (
                            <div
                              key={conf.id}
                              data-testid="copilot-confirm-card"
                              className="p-2.5 rounded-lg border border-[#D6A662]/35 bg-[#0B0C0E] space-y-2"
                            >
                              <div className="text-xs font-semibold text-[#F3F4F6]">{conf.title}</div>
                              <p className="text-[11px] text-zinc-400 leading-relaxed">
                                {conf.description}
                              </p>
                              {resolution ? (
                                <div className="text-[11px] font-mono text-zinc-300">
                                  {resolution === 'confirmed'
                                    ? 'Confirmed & executed'
                                    : 'Cancelled — nothing modified'}
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid="copilot-confirm-destructive-btn"
                                    onClick={() => {
                                      onConfirmPendingDestructiveAction?.(conf);
                                      setMessages((prev) =>
                                        prev.map((m) =>
                                          m.id === msg.id
                                            ? {
                                                ...m,
                                                resolvedConfirmations: {
                                                  ...(m.resolvedConfirmations || {}),
                                                  [conf.id]: 'confirmed',
                                                },
                                              }
                                            : m
                                        )
                                      );
                                    }}
                                    className="px-2.5 py-1 rounded bg-[#D6A662] hover:opacity-90 text-[#0B0C0E] text-[11px] font-semibold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="copilot-cancel-destructive-btn"
                                    onClick={() => {
                                      setMessages((prev) =>
                                        prev.map((m) =>
                                          m.id === msg.id
                                            ? {
                                                ...m,
                                                resolvedConfirmations: {
                                                  ...(m.resolvedConfirmations || {}),
                                                  [conf.id]: 'cancelled',
                                                },
                                              }
                                            : m
                                        )
                                      );
                                    }}
                                    className="px-2.5 py-1 rounded border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300 text-[11px] font-medium cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* 1-Click Refined Search Chips (shown when live video search found 0 verified matches) */}
                    {msg.role === 'assistant' &&
                      !msg.isStreaming &&
                      msg.retrySearchChips &&
                      msg.retrySearchChips.length > 0 && (
                        <div
                          data-testid="copilot-retry-search-chips"
                          className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1.5 min-w-0"
                        >
                          <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                            Refined Search
                          </div>
                          <div className="flex flex-wrap gap-1.5 min-w-0">
                            {msg.retrySearchChips.map((chip) => (
                              <button
                                key={chip.id}
                                type="button"
                                data-testid={`copilot-retry-chip-${chip.id}`}
                                onClick={() => void handleSend(chip.prompt)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.12] bg-[#0B0C0E] hover:border-[#D6A662]/50 text-zinc-200 hover:text-white text-[11px] font-medium cursor-pointer transition-colors max-w-full"
                              >
                                <Search className="w-3 h-3 text-[#D6A662] shrink-0" />
                                <span className="truncate">{chip.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Subtle Next-Move Chips (strictly suppressed on error/empty/fallback/zero-video states) */}
                    {msg.role === 'assistant' &&
                      !msg.isStreaming &&
                      msgActionVisibility.showNextMoves &&
                      msg.nextMoveChips &&
                      msg.nextMoveChips.length > 0 && (
                        <div
                          data-testid="copilot-next-move-chips"
                          className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1.5 min-w-0"
                        >
                          <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                            Next Moves
                          </div>
                          <div className="flex flex-wrap gap-1.5 min-w-0">
                            {msg.nextMoveChips
                              .filter(
                                (chip) =>
                                  msgActionVisibility.allowAdaptToWorkflow ||
                                  chip.id !== 'adapt-to-my-workflow'
                              )
                              .map((chip) => (
                                <button
                                  key={chip.id}
                                  type="button"
                                  data-testid={`copilot-next-move-chip-${chip.id}`}
                                  onClick={() => {
                                    if (chip.id === 'adapt-to-my-workflow') {
                                      setContextScope('workspace');
                                    }
                                    if (onTriggerNextMoveChip) {
                                      onTriggerNextMoveChip(chip);
                                    } else if (chip.prompt) {
                                      void handleSend(chip.prompt);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.10] bg-[#0B0C0E] hover:border-white/[0.22] text-zinc-300 hover:text-white text-[11px] font-medium cursor-pointer transition-colors max-w-full"
                                >
                                  <Sparkles className="w-3 h-3 text-[#D6A662] shrink-0" />
                                  <span className="truncate">{chip.label}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}

                    {/* Brain Action Receipts (Ecosystem Phase A) */}
                    {msg.actionsExecuted && msg.actionsExecuted.length > 0 && (
                      <AgentActionReceiptsCard
                        actions={msg.actionsExecuted}
                        onOpenReceipt={onOpenActionReceipt}
                      />
                    )}

                    {/* Executed Actions Badges (Monochrome) */}
                    {msg.executedActions && msg.executedActions.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1.5 min-w-0">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                          Workspace Actions ({msg.executedActions.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5 min-w-0">
                          {msg.executedActions.map((act) => (
                            <span
                              key={act.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#0B0C0E] text-zinc-300 text-[11px] max-w-full"
                            >
                              <Check className="w-3 h-3 text-[#D6A662] shrink-0" />
                              <span className="truncate">
                                {act.type.replace(/_/g, ' ')}: {act.title}
                                {act.targetDateKey || act.scheduledDateKey
                                  ? ` → ${act.targetDateKey || act.scheduledDateKey}`
                                  : ''}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Verified High-Relevance Playable Videos (Omitted cleanly if < 2 pass relevance gate) */}
                    {showPlayableVideos && msg.discoveredVideos && (
                      <div
                        data-testid="copilot-live-playable-videos"
                        className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-2 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 truncate">
                            Live Playable Videos ({msg.discoveredVideos.length})
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onSaveToVault && (
                              <button
                                type="button"
                                onClick={() =>
                                  msg.discoveredVideos?.forEach((v) => handleSaveVideoToVault(v))
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/[0.10] bg-[#0B0C0E] hover:border-white/[0.22] text-zinc-300 hover:text-white text-[10px] font-medium cursor-pointer transition-colors"
                              >
                                <Archive className="w-2.5 h-2.5" />
                                Save All
                              </button>
                            )}
                            {onSendVideoToInspiration && (
                              <button
                                type="button"
                                onClick={() => {
                                  const first = msg.discoveredVideos?.[0];
                                  if (first) onSendVideoToInspiration(first);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D6A662] text-[#0B0C0E] text-[10px] font-semibold hover:opacity-90 cursor-pointer transition-opacity"
                              >
                                <Plus className="w-2.5 h-2.5" />
                                Board
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="space-y-1.5 min-w-0">
                          {msg.discoveredVideos.map((vid) => {
                            const isSaved = Boolean(savedVaultIds[vid.id]);
                            const platLabel =
                              vid.platform === 'instagram'
                                ? 'IG REEL'
                                : vid.platform === 'tiktok'
                                  ? 'TIKTOK'
                                  : 'YT SHORT';
                            const metricStr = formatMonochromeVideoMetrics({
                              viewsLabel: vid.viewsLabel,
                              durationLabel: vid.durationLabel,
                            });
                            return (
                              <div
                                key={vid.id}
                                className="flex items-center gap-2.5 p-2 rounded-lg border border-white/[0.08] bg-[#0B0C0E] min-w-0"
                              >
                                {vid.thumbnailUrl && (
                                  <img
                                    src={vid.thumbnailUrl}
                                    alt={vid.title}
                                    referrerPolicy="no-referrer"
                                    className="w-11 h-14 rounded object-cover shrink-0 border border-white/[0.06]"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium text-[#F3F4F6] line-clamp-1">
                                    {vid.title}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 truncate mt-0.5">
                                    <span className="shrink-0 text-zinc-500">{platLabel}</span>
                                    <span className="truncate">{vid.creatorHandle}</span>
                                    {metricStr && (
                                      <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 shrink-0 tabular-nums">
                                        {metricStr}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2.5 mt-1.5">
                                    {onSaveToVault && (
                                      <button
                                        type="button"
                                        onClick={() => handleSaveVideoToVault(vid)}
                                        className={`inline-flex items-center gap-1 text-[10.5px] font-medium cursor-pointer transition-colors ${
                                          isSaved
                                            ? 'text-[#D6A662]'
                                            : 'text-zinc-400 hover:text-zinc-100'
                                        }`}
                                      >
                                        {isSaved ? (
                                          <>
                                            <Check className="w-2.5 h-2.5" />
                                            Saved
                                          </>
                                        ) : (
                                          <>
                                            <BookmarkPlus className="w-2.5 h-2.5" />
                                            Vault
                                          </>
                                        )}
                                      </button>
                                    )}
                                    {onSendVideoToInspiration && (
                                      <button
                                        type="button"
                                        onClick={() => onSendVideoToInspiration(vid)}
                                        className="text-[10.5px] font-medium text-zinc-300 hover:text-[#D6A662] cursor-pointer transition-colors"
                                      >
                                        + Send to Board
                                      </button>
                                    )}
                                    <a
                                      href={vid.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-zinc-100 transition-colors"
                                    >
                                      <Play className="w-2.5 h-2.5" />
                                      Watch
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Sleek Uniform Monochrome Footer Action Bar (strictly hidden on errors, empty, stopped, brainstorm briefs, or fallback-only replies) */}
                  {msg.role === 'assistant' &&
                    !msg.isStreaming &&
                    !msg.brainstormBrief &&
                    msgActionVisibility.showFooterActions && (
                    <div
                      data-testid="copilot-message-footer-actions"
                      className="mt-1.5 flex flex-wrap items-center gap-1.5 min-w-0 max-w-full"
                    >
                      {onSaveToVault && (
                        <button
                          type="button"
                          onClick={() => handleSaveReplyToVault(msg)}
                          className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium cursor-pointer transition-colors ${
                            savedVaultIds[msg.id]
                              ? 'border-[#D6A662]/40 bg-[#D6A662]/10 text-[#D6A662]'
                              : 'border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16]'
                          }`}
                        >
                          {savedVaultIds[msg.id] ? 'Saved to Vault' : 'Save to Vault'}
                        </button>
                      )}
                      {onDropReplyToBoard && (
                        <button
                          type="button"
                          data-testid="copilot-drop-on-board-btn"
                          onClick={() =>
                            onDropReplyToBoard(
                              msg.text.split('\n')[0].replace(/[*#]/g, '').slice(0, 72) || 'YouTuMax AI Agent Note',
                              msg.text
                            )
                          }
                          className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16] text-[10.5px] font-medium cursor-pointer transition-colors"
                        >
                          Drop on Board
                        </button>
                      )}
                      {onCreateIdeaNoteFromCopilot && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateIdeaNoteFromCopilot(
                              msg.text.split('\n')[0].replace(/[*#]/g, '').slice(0, 72) || 'AI Agent Idea',
                              msg.text
                            )
                          }
                          className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16] text-[10.5px] font-medium cursor-pointer transition-colors"
                        >
                          Save Note
                        </button>
                      )}
                      {onCreateScriptFromCopilot &&
                        (() => {
                          const isMeta = isMetaConfirmationMessage(msg.text);
                          const resolved = resolveScriptSourceFromMessages({
                            messages,
                            clickedMessageId: msg.id,
                            clickedMessageText: msg.text,
                            fallbackTitle: activeProjectContext?.title || 'AI Agent Script',
                          });
                          if (isMeta && !resolved.sourceText.trim()) return null;
                          const baseTyped =
                            msg.structuredScript ||
                            extractTypedScriptFromAssistantText({
                              text: resolved.sourceText,
                              titleHint: resolved.titleHint,
                            });
                          const chosenFormat: AgentScriptFormat =
                            messageFormatOverrides[msg.id] || baseTyped.format;
                          const losslessPayload: TypedAgentScriptPayload = {
                            ...baseTyped,
                            format: chosenFormat,
                          };
                          return (
                            <button
                              type="button"
                              data-testid={`copilot-msg-to-script-${msg.id}`}
                              onClick={() =>
                                void Promise.resolve(
                                  onCreateScriptFromCopilot(
                                    losslessPayload.title || resolved.titleHint,
                                    resolved.sourceText,
                                    {
                                      conversationContext: resolved.conversationContext,
                                      typedScript: losslessPayload,
                                      productionFormat:
                                        mapAgentFormatToProductionFormat(chosenFormat),
                                    }
                                  )
                                )
                              }
                              className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16] text-[10.5px] font-medium cursor-pointer transition-colors"
                            >
                              {isMeta ? 'Re-Send to Script' : 'Export to Script Studio'}
                            </button>
                          );
                        })()}
                      {onCreateCarouselFromCopilot && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateCarouselFromCopilot(
                              msg.text.split('\n')[0].replace(/[*#]/g, '').slice(0, 72) || 'AI Agent Carousel',
                              msg.text
                            )
                          }
                          className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16] text-[10.5px] font-medium cursor-pointer transition-colors"
                        >
                          To Carousel
                        </button>
                      )}
                      {onCreateStudioPostFromCopilot && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateStudioPostFromCopilot(
                              msg.text.split('\n')[0].replace(/[*#]/g, '').slice(0, 72) || 'AI Agent Studio Post',
                              msg.text
                            )
                          }
                          className="px-2 py-0.5 rounded-md border border-white/[0.08] bg-[#121417] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16] text-[10.5px] font-medium cursor-pointer transition-colors"
                        >
                          To Studio
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {errorMsg}
          </div>
        )}
      </div>

      {/* Slim Single-Row Linked Context Strip — renders ONLY when items are linked */}
      {(() => {
        const hasActiveProject = Boolean(activeProjectContext && contextScope !== 'discovery');
        const hasLinkedScript = linkedAssets.some((a) => a.type === 'script');
        const showStrip = shouldShowLinkedContextStrip({
          linkedAssetsCount: linkedAssets.length,
          hasActiveProject,
          hasApprovedBrief: Boolean(approvedBrief),
          hasAttachment: Boolean(attachmentImageDataUrl),
        });
        if (!showStrip) return null;

        return (
          <div
            data-testid="ai-agent-linked-strip"
            className="shrink-0 flex items-center gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] px-3 py-1.5 border-t border-white/[0.06] bg-[#0B0D10] min-w-0"
          >
            {hasActiveProject && activeProjectContext && (
              <div
                data-testid="copilot-active-project-strip"
                className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-md border border-white/[0.10] bg-[#111419] text-[11px] text-zinc-200 shrink-0 max-w-[240px]"
              >
                <Film className="w-3 h-3 text-[#F59E0B] shrink-0" aria-hidden="true" />
                <span className="truncate font-medium" title={activeProjectContext.title}>
                  {activeProjectContext.title}
                </span>
                {activeProjectContext.hasPopulatedScript && (
                  <button
                    type="button"
                    data-testid="copilot-audit-open-script-btn"
                    disabled={isSending}
                    onClick={() => {
                      setQuickMode('director-audit');
                      setContextScope('workspace');
                      void handleSend(
                        'Audit my currently open script beat by beat and tell me where viewers might drop off and how to fix each beat.',
                        'director-audit'
                      );
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B] text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 hover:bg-[#F59E0B]/25 transition-colors"
                  >
                    Audit Script
                  </button>
                )}
              </div>
            )}

            <LinkedContextTray assets={linkedAssets} inline />

            {hasLinkedScript && !activeProjectContext?.hasPopulatedScript && (
              <button
                type="button"
                disabled={isSending}
                onClick={() => {
                  setQuickMode('director-audit');
                  setContextScope('workspace');
                  void handleSend(
                    'Audit my linked script beat by beat and tell me where viewers might drop off and how to fix each beat.',
                    'director-audit'
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B] text-[10.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 hover:bg-[#F59E0B]/25 transition-colors"
              >
                Audit Script
              </button>
            )}

            {approvedBrief && (
              <div
                data-testid="ai-agent-approved-brief-chip"
                className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-md border border-[#38B27A]/40 bg-[#123138]/70 text-[11px] shrink-0 max-w-[220px]"
              >
                <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#38B27A] font-semibold shrink-0">
                  Brief:
                </span>
                <span className="text-zinc-200 truncate">
                  {AGENT_SCRIPT_FORMAT_LABELS[approvedBrief.deliveryFormat].shortLabel}
                </span>
                <button
                  type="button"
                  aria-label="Clear locked strategy brief"
                  onClick={() => setApprovedBrief(null)}
                  className="p-0.5 rounded text-zinc-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {attachmentImageDataUrl && (
              <div className="inline-flex items-center gap-1.5 pl-1.5 pr-1 py-0.5 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[11px] shrink-0">
                <img
                  src={attachmentImageDataUrl}
                  alt="Attached visual preview"
                  className="w-5 h-5 rounded object-cover"
                />
                <span className="text-[#F59E0B] font-medium">Image</span>
                <button
                  type="button"
                  aria-label="Remove attached image"
                  onClick={() => setAttachmentImageDataUrl(null)}
                  className="p-0.5 text-[#F59E0B] hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* 1-Row Clean Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSlashDrawerOpen(false);
          setActivePopover(null);
          void handleSend();
        }}
        className="relative shrink-0 px-3 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))] md:pb-3 border-t border-white/[0.08] bg-[#111419]"
      >
        {showMentionPopup && (
          <AgentMentionPopover
            query={activeAtTrigger?.query || ''}
            activeType={atTypeFilter}
            onChangeType={(nextType) => {
              setAtTypeFilter(nextType);
              setMentionHighlightIdx(0);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            matches={mergedAtMatches}
            isLoading={isSearchingAt}
            highlightIndex={mentionHighlightIdx}
            linkedAssets={linkedAssets}
            onHoverIndex={setMentionHighlightIdx}
            onSelectMatch={handleSelectAtMatch}
          />
        )}
        {showSlashPopup && (
          <div
            data-testid="mr-copilot-slash-menu"
            className={`absolute left-3 right-3 bottom-full mb-2 max-h-[320px] flex flex-col rounded-xl border shadow-2xl overflow-hidden ${LAYER_CLASS.DROPDOWN_POPOVER}`}
            style={{
              backgroundColor: 'var(--ab-surface, #11141B)',
              borderColor: 'var(--ab-border, #262B3A)',
            }}
          >
            <div className="px-3 py-2 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--ab-border, #222633)', backgroundColor: 'var(--ab-surface-elevated, #151923)' }}>
              <span className="text-[11px] font-mono font-semibold text-[var(--ab-accent,#F28C28)] flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                Slash Prompts ({filteredSlashPrompts.length})
              </span>
              <div className="flex items-center gap-1.5">
                {onSaveCustomPrompt && (
                  <button
                    type="button"
                    data-testid="mr-copilot-new-prompt-btn"
                    onClick={() => setNewPromptOpen((v) => !v)}
                    className="px-2 py-0.5 rounded-md border border-[var(--ab-accent,#F28C28)]/50 text-[10px] font-semibold text-[var(--ab-accent,#F28C28)] hover:bg-amber-500/10 cursor-pointer inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    New /Prompt
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close slash prompts menu"
                  onClick={() => {
                    setSlashDrawerOpen(false);
                    setNewPromptOpen(false);
                    if (isSlashTyping) setDraft('');
                  }}
                  className="p-0.5 text-[var(--ab-muted,#94A3B8)] hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {newPromptOpen && onSaveCustomPrompt && (
              <div className="p-2.5 border-b space-y-1.5 bg-black/25" style={{ borderColor: 'var(--ab-border, #222633)' }}>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={newPromptCommand}
                    onChange={(e) => setNewPromptCommand(e.target.value.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase())}
                    placeholder="/command (e.g. cold-open)"
                    data-testid="mr-copilot-new-prompt-cmd"
                    className="px-2 py-1 rounded border border-[var(--ab-border,#222633)] bg-[var(--ab-surface,#11141B)] text-xs focus:outline-none focus:border-[var(--ab-accent,#F28C28)]"
                  />
                  <input
                    value={newPromptLabel}
                    onChange={(e) => setNewPromptLabel(e.target.value)}
                    placeholder="Short Label (e.g. Cold Open)"
                    data-testid="mr-copilot-new-prompt-label"
                    className="px-2 py-1 rounded border border-[var(--ab-border,#222633)] bg-[var(--ab-surface,#11141B)] text-xs focus:outline-none focus:border-[var(--ab-accent,#F28C28)]"
                  />
                </div>
                <textarea
                  rows={2}
                  value={newPromptText}
                  onChange={(e) => {
                    setNewPromptText(e.target.value);
                    e.currentTarget.style.height = 'auto';
                    const { heightPx, overflowY } = computeAutoResizeHeight({
                      scrollHeight: e.currentTarget.scrollHeight,
                      minHeight: 48,
                      maxHeight: 200,
                    });
                    e.currentTarget.style.height = `${heightPx}px`;
                    e.currentTarget.style.overflowY = overflowY;
                  }}
                  placeholder="Write your reusable AI prompt template..."
                  data-testid="mr-copilot-new-prompt-text"
                  className="w-full px-2 py-1 rounded border border-[var(--ab-border,#222633)] bg-[var(--ab-surface,#11141B)] text-xs focus:outline-none focus:border-[var(--ab-accent,#F28C28)] resize-none whitespace-pre-wrap break-words overflow-x-hidden"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewPromptOpen(false)}
                    className="px-2 py-1 rounded text-[11px] text-[var(--ab-muted,#94A3B8)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="mr-copilot-save-prompt-btn"
                    disabled={!newPromptCommand.trim() || !newPromptText.trim()}
                    onClick={() => {
                      const cleanCmd = newPromptCommand.trim().replace(/^\/+/, '') || 'custom';
                      const created: SlashPromptItem = {
                        id: `custom-${Date.now()}`,
                        command: cleanCmd,
                        label: newPromptLabel.trim() || cleanCmd,
                        description: newPromptText.trim().slice(0, 64),
                        category: 'Strategy',
                        promptText: newPromptText.trim(),
                        toolMode: 'chat',
                        isCustom: true,
                      };
                      onSaveCustomPrompt(created);
                      setDraft(created.promptText);
                      setNewPromptOpen(false);
                      setSlashDrawerOpen(false);
                      setNewPromptCommand('');
                      setNewPromptLabel('');
                      setNewPromptText('');
                      requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                    className="px-2.5 py-1 rounded text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: 'var(--ab-accent, #F28C28)' }}
                  >
                    Save Prompt
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--ab-border,#222633)]/50">
              {filteredSlashPrompts.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[var(--ab-muted,#94A3B8)]">
                  No matching /prompts. Click <strong>New /Prompt</strong> above to create one!
                </div>
              ) : (
                filteredSlashPrompts.map((p, idx) => {
                  const active = idx === slashHighlightIdx;
                  return (
                    <div
                      key={p.id}
                      onClick={() => {
                        setDraft(p.promptText);
                        setSlashDrawerOpen(false);
                        requestAnimationFrame(() => inputRef.current?.focus());
                      }}
                      className={`px-3 py-2 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                        active ? 'bg-amber-500/12' : 'hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-[var(--ab-accent,#F28C28)]">
                            /{p.command.replace(/^\/+/, '')}
                          </span>
                          <span className="text-xs font-semibold truncate">{p.label}</span>
                          {p.isCustom && (
                            <span className="px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-mono">
                              Custom
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--ab-muted,#94A3B8)] line-clamp-1">
                          {p.description}
                        </div>
                      </div>
                      {p.isCustom && onDeleteCustomPrompt && (
                        <button
                          type="button"
                          aria-label={`Delete custom prompt ${p.command}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteCustomPrompt(p.id);
                          }}
                          className="p-1 text-[var(--ab-muted,#94A3B8)] hover:text-rose-400 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
        {/* Categorized + Tools Popover */}
        {(() => {
          const hasScriptToAudit = Boolean(
            (activeProjectContext &&
              contextScope !== 'discovery' &&
              activeProjectContext.hasPopulatedScript) ||
              linkedAssets.some((a) => a.type === 'script')
          );

          const quickAuditItems: AgentToolActionItem[] = [
            ...COPILOT_QUICK_MODES.map((m) => {
              const isActive = quickMode === m.id;
              return {
                id: `mode-${m.id}`,
                label: m.shortLabel,
                description: m.description,
                active: isActive,
                testId: `copilot-mode-${m.id}`,
                onClick: () => {
                  const nextMode = isActive ? 'general' : m.id;
                  setQuickMode(nextMode);
                  if (nextMode === 'hook-rewrite') setFocusPreset('hook-specialist');
                  else if (nextMode === 'strategy') setFocusPreset('deep-strategist');
                  else setFocusPreset('poppy-balanced');
                },
              };
            }),
            {
              id: 'audit-script',
              label: 'Audit Script',
              description: hasScriptToAudit
                ? 'Beat-by-beat retention audit of your linked or open script'
                : 'Open or @ link a script to run a beat-by-beat audit',
              disabled: !hasScriptToAudit || isSending,
              testId: 'ai-agent-tool-audit-script',
              onClick: () => {
                setQuickMode('director-audit');
                setContextScope('workspace');
                void handleSend(
                  'Audit my currently open or linked script beat by beat and tell me where viewers might drop off and how to fix each beat.',
                  'director-audit'
                );
              },
            },
            {
              id: 'brainstorm-toggle',
              label: brainstormMode ? 'Brainstorm · ON' : 'Brainstorm',
              description: 'Run 4-question strategy brief brainstorm mode',
              active: brainstormMode,
              testId: 'ai-agent-brainstorm-toggle',
              icon: <Sparkles className="w-3 h-3 text-[#F59E0B]" />,
              onClick: () => setBrainstormMode((prev) => !prev),
            },
          ];

          const boardActionItems: AgentToolActionItem[] = quickCommands.map((qc) => ({
            id: qc.id,
            label: qc.label,
            testId: qc.testId,
            onClick: () => {
              void handleSend(qc.prompt);
            },
          }));

          const activeToolsCount = countActiveToolsState({
            quickMode,
            brainstormMode,
          });

          return (
            <>
              <AgentToolsPopover
                isOpen={activePopover === 'tools'}
                onClose={() => setActivePopover(null)}
                quickAuditItems={quickAuditItems}
                onTriggerMention={() => {
                  setSlashDrawerOpen(false);
                  setAtDismissedStartIdx(null);
                  setAtTypeFilter('all');
                  setMentionHighlightIdx(0);
                  const { nextDraft, nextCaretPos } = insertComposerTriggerToken(draft, '@');
                  setDraft(nextDraft);
                  setCaretPos(nextCaretPos);
                  requestAnimationFrame(() => {
                    inputRef.current?.focus();
                    inputRef.current?.setSelectionRange(nextCaretPos, nextCaretPos);
                  });
                }}
                onTriggerSlashPrompts={() => {
                  setSlashHighlightIdx(0);
                  setSlashDrawerOpen(true);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                boardActionItems={boardActionItems}
              />

              <div
                className={`flex items-end gap-1.5 rounded-xl border px-2 py-1.5 bg-[#0B0D10] min-w-0 ${
                  isListeningVoice ? 'border-red-500/60' : 'border-white/[0.10] focus-within:border-[#F59E0B]/50'
                }`}
              >
                <button
                  type="button"
                  data-testid="ai-agent-tools-btn"
                  title="Quick audits, references, and board actions"
                  aria-label="Open AI Agent tools"
                  aria-expanded={activePopover === 'tools'}
                  onClick={() => {
                    setSlashDrawerOpen(false);
                    setActivePopover((cur) => toggleAgentPopover(cur, 'tools'));
                  }}
                  className={`relative min-h-[36px] px-2.5 rounded-lg border inline-flex items-center justify-center gap-1 text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                    activePopover === 'tools' || activeToolsCount > 0
                      ? 'border-[#F59E0B]/55 bg-[#F59E0B]/15 text-[#F59E0B]'
                      : 'border-white/[0.08] bg-[#111419] text-zinc-200 hover:text-white hover:border-white/[0.18]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="text-[11px] hidden xs:inline sm:inline">Tools</span>
                  {activeToolsCount > 0 && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" />
                  )}
                </button>

                <textarea
                  ref={inputRef}
                  rows={1}
                  data-testid="mr-copilot-input"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setCaretPos(e.target.selectionStart ?? e.target.value.length);
                    setSlashHighlightIdx(0);
                    setMentionHighlightIdx(0);
                  }}
                  onSelect={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    setCaretPos(target.selectionStart ?? draft.length);
                  }}
                  onKeyDown={(e) => {
                    if (showMentionPopup) {
                      const listLen = mergedAtMatches.length;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        if (listLen > 0) {
                          setMentionHighlightIdx((i) => (i + 1) % listLen);
                        }
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        if (listLen > 0) {
                          setMentionHighlightIdx((i) => (i - 1 + listLen) % listLen);
                        }
                        return;
                      }
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        e.preventDefault();
                        if (listLen > 0) {
                          const picked = mergedAtMatches[mentionHighlightIdx % listLen];
                          if (picked) {
                            handleSelectAtMatch(picked);
                          }
                        }
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (activeAtTrigger) {
                          setAtDismissedStartIdx(activeAtTrigger.startIndex);
                        }
                        return;
                      }
                    }
                    if (showSlashPopup && filteredSlashPrompts.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setSlashHighlightIdx((i) => (i + 1) % filteredSlashPrompts.length);
                        return;
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setSlashHighlightIdx(
                          (i) => (i - 1 + filteredSlashPrompts.length) % filteredSlashPrompts.length
                        );
                        return;
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setSlashDrawerOpen(false);
                        if (isSlashTyping) setDraft('');
                        return;
                      } else if (e.key === 'Enter' && isSlashTyping) {
                        e.preventDefault();
                        const picked =
                          filteredSlashPrompts[slashHighlightIdx] || filteredSlashPrompts[0];
                        if (picked) {
                          setDraft(picked.promptText);
                          setSlashDrawerOpen(false);
                        }
                        return;
                      }
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      setSlashDrawerOpen(false);
                      setActivePopover(null);
                      void handleSend();
                    }
                  }}
                  placeholder={
                    isListeningVoice
                      ? 'Listening... speak your command'
                      : 'Ask AI Agent... (@ link, / prompts)'
                  }
                  className="flex-1 bg-transparent text-base sm:text-sm leading-snug py-1.5 px-1 resize-none whitespace-pre-wrap break-words overflow-x-hidden focus:outline-none min-w-0 max-h-[112px] text-[#F3F4F6] placeholder:text-zinc-500"
                />

                <button
                  type="button"
                  title="Attach screenshot or image"
                  aria-label="Attach image to AI Agent"
                  onClick={() => attachInputRef.current?.click()}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer shrink-0 transition-colors"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  data-testid="mr-copilot-voice-btn"
                  title={
                    isListeningVoice
                      ? 'Listening... Click to stop voice dictation'
                      : 'Voice command dictation'
                  }
                  aria-label="Voice command dictation"
                  onClick={handleToggleVoiceCommand}
                  className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg cursor-pointer shrink-0 transition-colors ${
                    isListeningVoice
                      ? 'bg-red-500/15 text-red-300 animate-pulse'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]'
                  }`}
                >
                  {isListeningVoice ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                {isSending ? (
                  <button
                    type="button"
                    data-testid="copilot-composer-stop-btn"
                    onClick={handleStopGeneration}
                    aria-label="Stop AI Agent generation"
                    className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center border border-white/[0.14] bg-white/[0.08] text-zinc-100 hover:bg-white/[0.14] shrink-0 cursor-pointer transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    aria-label="Send message to AI Agent"
                    className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center bg-[#F59E0B] text-[#0B0D10] hover:bg-[#F59E0B]/90 shrink-0 disabled:opacity-35 cursor-pointer transition-opacity"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </div>
            </>
          );
        })()}
      </form>
      </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
};
