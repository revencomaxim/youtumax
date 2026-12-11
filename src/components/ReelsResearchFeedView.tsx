import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LinkToAgentButton } from './LinkToAgentButton';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  Clock,
  Compass,
  EyeOff,
  Film,
  History,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { aiFetch } from '../utils/aiClientUtils';
import { OverlayPortal } from './OverlayPortal';
import { ReelNativePlayerModal } from './ReelNativePlayerModal';
import type { ReelInteractionType } from '../utils/freshMixUtils';
import {
  createInitialUniversalLaneState,
  detectUniversalSearchIntent,
  type UniversalSearchCreatorMatch,
  type UniversalSearchLane,
  type UniversalSearchLaneState,
  type UniversalSearchScope,
} from '../utils/universalSearchUtils';
import {
  canAutoTriggerSearchLoadMore,
  formatSearchSourceBannerText,
  mergeDeduplicatedReels,
  parseNumericMinViews,
  shouldRenderVideoRadarSkeletons,
  toSearchApiSortParam,
  type VideoRadarMode,
} from '../utils/videoRadarStateUtils';
import {
  formatCompactMetric,
  formatEngagementPercent,
  formatOutlierMultiplier,
  formatRelativeReelAge,
  getSafeR2MediaUrl,
  getSafeStreamProxyUrl,
  isTrendOnlyOutlier,
  normalizeNicheKey,
  type DissectReelPayload,
  type GlobalCreatorItem,
  type GlobalReelItem,
  type ReelWorkspaceTransferPayload,
  type ReelsFeedSortOption,
  type ReelsFeedTabOption,
  type UserRadarStatusPayload,
} from '../types/reelsFeed';

const FEED_PAGE_SIZE = 16;
const SEARCH_PAGE_SIZE = 20;
const SAVED_TOPICS_STORAGE_KEY = 'youtumax_radar_topics_v1';

interface SavedRadarTopic {
  label: string;
  key: string;
  batches: number;
  usedQueries?: string[];
}

interface ReelsResearchFeedViewProps {
  initialMode?: 'feed' | 'vault' | 'tracked';
  defaultNicheLabel?: string;
  userId?: string;
  initialReelShortcode?: string | null;
  onConsumeInitialReelShortcode?: () => void;
  initialSearchQuery?: string | null;
  onConsumeInitialSearchQuery?: () => void;
  onDissectReelIntoScript?: (payload: DissectReelPayload) => void;
  onSendReelToVideoAnalyzer?: (payload: ReelWorkspaceTransferPayload) => void;
  onSendReelToBoardAgent?: (payload: ReelWorkspaceTransferPayload) => void;
  onAddReelToBoard?: (reel: GlobalReelItem) => Promise<void> | void;
  onAdaptInStudio?: (reel: GlobalReelItem) => void;
}

function formatCooldownLabel(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '';
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.ceil(totalMinutes / 60);
  return `${hours}h`;
}

function loadSavedTopics(): SavedRadarTopic[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SAVED_TOPICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.label === 'string' && item.label.trim().length > 0)
      .map((item) => ({
        label: String(item.label).trim(),
        key: normalizeNicheKey(String(item.key || item.label)),
        batches: typeof item.batches === 'number' && item.batches > 0 ? item.batches : 1,
        usedQueries: Array.isArray(item.usedQueries)
          ? item.usedQueries.map((q: unknown) => String(q)).filter(Boolean)
          : [],
      }));
  } catch {
    return [];
  }
}

function persistSavedTopics(topics: SavedRadarTopic[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SAVED_TOPICS_STORAGE_KEY, JSON.stringify(topics));
  } catch {
    // ignore storage errors
  }
}

const POSTED_WITHIN_OPTIONS: Array<{ label: string; days: number | '' }> = [
  { label: 'Any time', days: '' },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
  { label: 'Last 6 months', days: 180 },
  { label: 'Last year', days: 365 },
];

const SORT_OPTIONS: Array<{ value: ReelsFeedSortOption; label: string }> = [
  { value: 'fresh_mix', label: 'Fresh Mix' },
  { value: 'views', label: 'Top Views' },
  { value: 'outlier_score', label: 'Highest Outlier' },
  { value: 'posted_at', label: 'Newest' },
  { value: 'engagement_rate', label: 'Engagement' },
];

const PRIMARY_SORT_PILLS: Array<{ value: ReelsFeedSortOption; label: string }> = [
  { value: 'fresh_mix', label: 'Fresh Mix' },
  { value: 'views', label: 'Top Views' },
  { value: 'outlier_score', label: 'Highest Outlier' },
  { value: 'posted_at', label: 'Newest' },
];

const UNIVERSAL_SEARCH_SCOPES: Array<{ id: UniversalSearchScope; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'topic', label: 'Topics & Brands' },
  { id: 'creator', label: 'Creators' },
  { id: 'hashtag', label: 'Hashtags' },
  { id: 'audio', label: 'Audio' },
];

const INTERACTION_PRIORITY: Record<ReelInteractionType, number> = {
  viewed: 1,
  played: 2,
  saved: 3,
  skipped: 4,
};

const QUALITY_VIEW_PILL_OPTIONS: Array<{
  label: string;
  value: string;
  numericValue: number;
}> = [
  { label: 'All', value: '', numericValue: 0 },
  { label: '10K+', value: '10000', numericValue: 10_000 },
  { label: '25K+', value: '25000', numericValue: 25_000 },
  { label: '100K+', value: '100000', numericValue: 100_000 },
  { label: '500K+', value: '500000', numericValue: 500_000 },
];

export const ReelsResearchFeedView: React.FC<ReelsResearchFeedViewProps> = ({
  initialMode = 'feed',
  defaultNicheLabel = '',
  userId = 'local-user',
  initialReelShortcode = null,
  onConsumeInitialReelShortcode,
  initialSearchQuery = null,
  onConsumeInitialSearchQuery,
  onDissectReelIntoScript,
  onSendReelToVideoAnalyzer,
  onSendReelToBoardAgent,
  onAddReelToBoard,
  onAdaptInStudio,
}) => {
  const [activeTab, setActiveTab] = useState<ReelsFeedTabOption>(
    initialMode === 'vault' ? 'vault' : initialMode === 'tracked' ? 'tracked' : 'all'
  );
  const [activeNicheLabel, setActiveNicheLabel] = useState<string>('');
  const [savedTopics, setSavedTopics] = useState<SavedRadarTopic[]>(() => loadSavedTopics());
  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  const [statusStripDismissed, setStatusStripDismissed] = useState(false);

  const [sessionSeed, setSessionSeed] = useState<string>(() =>
    Math.random().toString(36).slice(2, 10)
  );
  const [sortBy, setSortBy] = useState<ReelsFeedSortOption>('fresh_mix');
  const [unseenRemaining, setUnseenRemaining] = useState<number | null>(null);
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [minOutlier, setMinOutlier] = useState<string>('');
  const [maxOutlier, setMaxOutlier] = useState<string>('');
  const [minViews, setMinViews] = useState<string>('25000');
  const [maxViews, setMaxViews] = useState<string>('');
  const [minEngagement, setMinEngagement] = useState<string>('');
  const [maxEngagement, setMaxEngagement] = useState<string>('');
  const [postedWithinDays, setPostedWithinDays] = useState<number | ''>('');
  const [keywordInput, setKeywordInput] = useState<string>('');
  const [debouncedKeyword, setDebouncedKeyword] = useState<string>('');
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);

  // Unified VideoRadar mode & Universal Search state
  const [activeMode, setActiveMode] = useState<VideoRadarMode>('feed');
  const [universalQuery, setUniversalQuery] = useState<string>('');
  const [universalScope, setUniversalScope] = useState<UniversalSearchScope>('auto');
  const [localPreview, setLocalPreview] = useState<{
    query: string;
    cachedCount: number;
  } | null>(null);
  const [activeSearchQuery, setActiveSearchQuery] = useState<string | null>(null);
  const [activeSearchMeta, setActiveSearchMeta] = useState<{
    liveFetched: boolean;
    source: 'local_cache' | 'live_instagram';
    cachedCount: number;
    totalMatching: number;
    creditsUsed: number;
    newlyAddedCount: number;
    livePageShown: number;
    liveCount: number;
    localCount: number;
    lane: UniversalSearchLane;
    intent: string;
  } | null>(null);
  const [matchedCreators, setMatchedCreators] = useState<UniversalSearchCreatorMatch[]>([]);
  const [previewingCreatorHandle, setPreviewingCreatorHandle] = useState<string | null>(null);
  const [newShortcodes, setNewShortcodes] = useState<Record<string, boolean>>({});
  const [totalMatching, setTotalMatching] = useState<number>(0);

  const [reels, setReels] = useState<GlobalReelItem[]>([]);
  const [creators, setCreators] = useState<GlobalCreatorItem[]>([]);
  const [trackedHandles, setTrackedHandles] = useState<string[]>([]);
  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [backendUnconfigured, setBackendUnconfigured] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [addedToBoardCodes, setAddedToBoardCodes] = useState<Record<string, boolean>>({});

  // Two-stage infinite scroll & Live-First waterfall pagination state
  const [hasMoreLocal, setHasMoreLocal] = useState<boolean>(false);
  const [canFetchMoreLive, setCanFetchMoreLive] = useState<boolean>(initialMode !== 'vault');
  const [nextDbOffset, setNextDbOffset] = useState<number>(0);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [loadingMoreStage, setLoadingMoreStage] = useState<'local' | 'live'>('local');
  const [livePage, setLivePage] = useState<number>(2);
  const [laneState, setLaneState] = useState<UniversalSearchLaneState>(() =>
    createInitialUniversalLaneState('topic', 1)
  );
  const [hasMoreSearch, setHasMoreSearch] = useState<boolean>(true);
  const [searchEmptyNeedsClick, setSearchEmptyNeedsClick] = useState<boolean>(false);

  // Active player modal & cover error tracking
  const [activeReel, setActiveReel] = useState<GlobalReelItem | null>(null);
  const [failedThumbCodes, setFailedThumbCodes] = useState<Record<string, boolean>>({});

  // Track Channel dialog
  const [showTrackChannelModal, setShowTrackChannelModal] = useState(false);
  const [channelHandleInput, setChannelHandleInput] = useState('');
  const [isSyncingChannel, setIsSyncingChannel] = useState(false);
  const [syncingHandle, setSyncingHandle] = useState<string | null>(null);
  const [channelModalError, setChannelModalError] = useState<string | null>(null);

  // Scout Fresh Batch / New Topic dialog + Batch New Videos + radar status
  const [showScoutNicheModal, setShowScoutNicheModal] = useState(false);
  const [nicheScoutInput, setNicheScoutInput] = useState(defaultNicheLabel);
  const [isScoutingNiche, setIsScoutingNiche] = useState(false);
  const [isBatchingMore, setIsBatchingMore] = useState(false);
  const [nicheModalError, setNicheModalError] = useState<string | null>(null);
  const [radarStatus, setRadarStatus] = useState<UserRadarStatusPayload | null>(null);

  // Add Video URL dialog
  const [showAddUrlModal, setShowAddUrlModal] = useState(false);
  const [reelUrlInput, setReelUrlInput] = useState('');
  const [isIngestingUrl, setIsIngestingUrl] = useState(false);
  const [urlModalError, setUrlModalError] = useState<string | null>(null);
  const [isRepairingCovers, setIsRepairingCovers] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const lastPolledSeededCountRef = useRef<number>(0);
  const isLoadingMoreRef = useRef<boolean>(false);
  const consecutiveEmptyLiveRef = useRef<number>(0);
  const hasAutoRetriedEmptyRef = useRef<boolean>(false);
  const reelsRef = useRef<GlobalReelItem[]>(reels);
  reelsRef.current = reels;
  const laneStateRef = useRef<UniversalSearchLaneState>(laneState);
  laneStateRef.current = laneState;
  const searchOriginRef = useRef<'universal' | 'creator_preview'>('universal');
  const pendingSearchFetchOptsRef = useRef<{
    forceLive: boolean;
    allowAutoLive: boolean;
    livePage: number;
  } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<number>(0);
  const isSentinelIntersectingRef = useRef<boolean>(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const topicMenuRef = useRef<HTMLDivElement | null>(null);
  const viewedSentRef = useRef<Set<string>>(new Set());
  const pendingImpressionsRef = useRef<Map<string, ReelInteractionType>>(new Map());
  const dwellTimersRef = useRef<Map<string, number>>(new Map());
  const cardRefsMap = useRef<Map<string, HTMLElement>>(new Map());

  useEffect(() => {
    setActiveTab(initialMode === 'vault' ? 'vault' : initialMode === 'tracked' ? 'tracked' : 'all');
  }, [initialMode]);

  useEffect(() => {
    if (!topicMenuOpen) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (topicMenuRef.current && !topicMenuRef.current.contains(e.target as Node)) {
        setTopicMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [topicMenuOpen]);

  const upsertSavedTopic = useCallback(
    (label: string, updates?: Partial<SavedRadarTopic>) => {
      const cleaned = label.trim();
      const key = normalizeNicheKey(cleaned);
      if (!key) return;
      setSavedTopics((prev) => {
        const existing = prev.find((t) => t.key === key);
        const nextList: SavedRadarTopic[] = existing
          ? prev.map((t) =>
              t.key === key
                ? {
                    ...t,
                    label: cleaned || t.label,
                    batches: updates?.batches ?? t.batches,
                    usedQueries: updates?.usedQueries ?? t.usedQueries,
                  }
                : t
            )
          : [
              {
                label: cleaned,
                key,
                batches: updates?.batches ?? 1,
                usedQueries: updates?.usedQueries ?? [],
              },
              ...prev,
            ];
        persistSavedTopics(nextList);
        return nextList;
      });
    },
    []
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 4500);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keywordInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const preferred = (radarStatus?.nicheLabel || defaultNicheLabel || '').trim();
    if (preferred) {
      upsertSavedTopic(preferred);
      if (!nicheScoutInput.trim()) setNicheScoutInput(preferred);
    }
  }, [defaultNicheLabel, radarStatus?.nicheLabel, nicheScoutInput, upsertSavedTopic]);

  const fetchRadarStatus = useCallback(async (): Promise<UserRadarStatusPayload | null> => {
    try {
      const res = await aiFetch('/api/radar/status');
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as UserRadarStatusPayload | null;
      if (data && typeof data.radarStatus === 'string') {
        setRadarStatus(data);
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const buildFeedQueryParams = useCallback(
    (offsetVal: number, limitVal: number = FEED_PAGE_SIZE) => {
      const qs = new URLSearchParams();
      qs.set('tab', activeTab);
      if (activeTab === 'all' && activeNicheLabel.trim()) {
        const canonicalKey = normalizeNicheKey(activeNicheLabel);
        if (canonicalKey) qs.set('nicheKey', canonicalKey);
      }
      if (selectedChannels.length > 0) qs.set('channels', selectedChannels.join(','));
      if (minOutlier.trim()) qs.set('minOutlier', minOutlier.trim());
      if (maxOutlier.trim()) qs.set('maxOutlier', maxOutlier.trim());
      const isDiscoveryView = activeTab === 'all' && selectedChannels.length === 0;
      if (minViews.trim() && (isDiscoveryView || minViews.trim() !== '25000')) {
        qs.set('minViews', minViews.trim());
      } else if (isDiscoveryView && !minViews.trim()) {
        qs.set('minViews', '0');
      }
      if (maxViews.trim()) qs.set('maxViews', maxViews.trim());
      if (minEngagement.trim()) qs.set('minEngagement', minEngagement.trim());
      if (maxEngagement.trim()) qs.set('maxEngagement', maxEngagement.trim());
      if (postedWithinDays !== '') qs.set('postedWithinDays', String(postedWithinDays));
      if (debouncedKeyword) qs.set('keyword', debouncedKeyword);
      qs.set('sort', sortBy);
      qs.set('sortBy', sortBy);
      if (sortBy === 'fresh_mix') {
        qs.set('seed', sessionSeed);
      }
      qs.set('limit', String(limitVal));
      qs.set('offset', String(offsetVal));
      return qs;
    },
    [
      activeTab,
      activeNicheLabel,
      selectedChannels,
      minOutlier,
      maxOutlier,
      minViews,
      maxViews,
      minEngagement,
      maxEngagement,
      postedWithinDays,
      debouncedKeyword,
      sortBy,
      sessionSeed,
    ]
  );

  const queueImpression = useCallback(
    (shortcode: string, interaction: ReelInteractionType) => {
      if (!shortcode) return;
      const prev = pendingImpressionsRef.current.get(shortcode);
      if (!prev || INTERACTION_PRIORITY[interaction] >= INTERACTION_PRIORITY[prev]) {
        pendingImpressionsRef.current.set(shortcode, interaction);
      }
    },
    []
  );

  const flushImpressions = useCallback(async () => {
    if (pendingImpressionsRef.current.size === 0) return;
    const items = Array.from(pendingImpressionsRef.current.entries()).map(
      ([shortcode, interaction]) => ({ shortcode, interaction })
    );
    pendingImpressionsRef.current.clear();
    try {
      await aiFetch('/api/reels/impressions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
        keepalive: true,
      });
    } catch {
      // Non-fatal: restore unsent items if transient network issue
      for (const item of items) {
        queueImpression(item.shortcode, item.interaction);
      }
    }
  }, [queueImpression]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      void flushImpressions();
    }, 3000);
    return () => {
      window.clearInterval(intervalId);
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
      void flushImpressions();
    };
  }, [flushImpressions]);

  const openReelModal = useCallback(
    (reel: GlobalReelItem) => {
      setActiveReel(reel);
      queueImpression(reel.shortcode, 'played');
      void flushImpressions();
    },
    [queueImpression, flushImpressions]
  );

  const fetchFeed = useCallback(
    async (opts?: { silent?: boolean }) => {
      const reqId = ++requestIdRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (!opts?.silent) {
        setIsLoadingInitial(true);
      }
      setFeedError(null);
      setBackendUnconfigured(false);
      consecutiveEmptyLiveRef.current = 0;
      setLivePage(2);
      setCanFetchMoreLive(activeTab !== 'vault');
      try {
        const qs = buildFeedQueryParams(0, FEED_PAGE_SIZE);
        const res = await aiFetch(`/api/reels/feed?${qs.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted || requestIdRef.current !== reqId) return;
        if (!res.ok) {
          if (res.status === 503 || data.code === 'REELS_BACKEND_UNCONFIGURED') {
            setBackendUnconfigured(true);
          }
          throw new Error(data.error || 'Could not load Reels feed.');
        }
        const loadedReels = Array.isArray(data.reels)
          ? (data.reels as GlobalReelItem[])
          : Array.isArray(data.items)
            ? (data.items as GlobalReelItem[])
            : [];
        setReels(loadedReels);
        const nextOff = typeof data.nextOffset === 'number' ? data.nextOffset : loadedReels.length;
        const totalMatch =
          typeof data.total_matching === 'number'
            ? data.total_matching
            : typeof data.totalMatchingCount === 'number'
              ? data.totalMatchingCount
              : loadedReels.length;
        const dbHasMore =
          typeof data.has_more_local === 'boolean'
            ? data.has_more_local
            : typeof data.hasMoreInDb === 'boolean'
              ? data.hasMoreInDb
              : nextOff < totalMatch;

        setTotalMatching(totalMatch);
        setNextDbOffset(nextOff);
        setHasMoreLocal(dbHasMore);
        setCanFetchMoreLive(activeTab !== 'vault');
        setUnseenRemaining(
          typeof data.unseen_remaining === 'number' ? data.unseen_remaining : null
        );

        if (Array.isArray(data.creators)) {
          setCreators(data.creators as GlobalCreatorItem[]);
        }
        if (Array.isArray(data.trackedHandles)) {
          setTrackedHandles(data.trackedHandles as string[]);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || requestIdRef.current !== reqId) {
          return;
        }
        setFeedError(err instanceof Error ? err.message : 'Unable to load Reels feed.');
      } finally {
        if (requestIdRef.current === reqId) {
          setIsLoadingInitial(false);
        }
      }
    },
    [activeTab, buildFeedQueryParams]
  );

  const executeUniversalSearch = useCallback(
    async (
      queryOverride?: string,
      scopeOverride?: UniversalSearchScope,
      opts?: {
        live?: boolean;
        allowAutoLive?: boolean;
        livePage?: number;
        silent?: boolean;
        laneState?: UniversalSearchLaneState;
        excludeShortcodes?: string[];
      }
    ) => {
      const q = (queryOverride ?? activeSearchQuery ?? universalQuery).trim();
      const scopeToUse = scopeOverride ?? universalScope;
      if (!q) {
        setIsLoadingInitial(false);
        return;
      }

      const reqId = ++requestIdRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      searchOriginRef.current = 'universal';
      if (!opts?.silent) {
        setIsLoadingInitial(true);
      }
      setFeedError(null);
      consecutiveEmptyLiveRef.current = 0;
      hasAutoRetriedEmptyRef.current = false;
      setSearchEmptyNeedsClick(false);

      const requestedLivePage = opts?.livePage ?? 1;
      const forceLive = opts?.live !== false;
      const allowAutoLive = opts?.allowAutoLive ?? forceLive;
      const parsedIntent = detectUniversalSearchIntent(q, scopeToUse);
      const initialLaneState =
        opts?.laneState ??
        createInitialUniversalLaneState(parsedIntent.intent, requestedLivePage);

      try {
        const res = await aiFetch('/api/reels/universal-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            query: q,
            scope: scopeToUse,
            sort: toSearchApiSortParam(sortBy),
            min_views: parseNumericMinViews(minViews),
            offset: 0,
            limit: SEARCH_PAGE_SIZE,
            seed: sessionSeed,
            force_live: forceLive,
            allow_auto_live: allowAutoLive,
            live_page: requestedLivePage,
            exclude_shortcodes: opts?.excludeShortcodes ?? [],
            lane_state: initialLaneState,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted || requestIdRef.current !== reqId) return;
        if (!res.ok) {
          throw new Error(data.error || 'Universal search failed.');
        }
        const foundReels = Array.isArray(data.reels)
          ? (data.reels as GlobalReelItem[])
          : Array.isArray(data.items)
            ? (data.items as GlobalReelItem[])
            : [];
        const foundCreators = Array.isArray(data.creators)
          ? (data.creators as UniversalSearchCreatorMatch[])
          : [];
        const resolvedSource: 'local_cache' | 'live_instagram' =
          data.source === 'live_instagram' || data.liveFetched
            ? 'live_instagram'
            : 'local_cache';
        const totalMatch =
          typeof data.total_matching === 'number' ? data.total_matching : foundReels.length;
        const newlyAddedCodes = Array.isArray(data.newly_added_shortcodes)
          ? (data.newly_added_shortcodes as string[])
          : [];
        const nextLaneState = (data.lane_state ?? initialLaneState) as UniversalSearchLaneState;
        const serverHasMore =
          typeof data.has_more === 'boolean' ? data.has_more : true;
        const serverLiveCount =
          typeof data.live_count === 'number' ? data.live_count : newlyAddedCodes.length;
        const serverLocalCount =
          typeof data.local_count === 'number'
            ? data.local_count
            : Math.max(0, foundReels.length - serverLiveCount);

        if (newlyAddedCodes.length > 0) {
          setNewShortcodes(() => {
            const next: Record<string, boolean> = {};
            for (const code of newlyAddedCodes) next[code] = true;
            return next;
          });
        } else {
          setNewShortcodes({});
        }

        reelsRef.current = foundReels;
        setReels(foundReels);
        laneStateRef.current = nextLaneState;
        setLaneState(nextLaneState);
        setMatchedCreators(foundCreators);
        setActiveMode('search');
        setActiveSearchQuery(q);
        setTotalMatching(totalMatch);
        setNextDbOffset(foundReels.length);
        setHasMoreLocal(false);
        setHasMoreSearch(serverHasMore);
        setCanFetchMoreLive(serverHasMore);
        setLivePage(
          typeof data.next_live_page === 'number'
            ? data.next_live_page
            : requestedLivePage + 1
        );
        setActiveSearchMeta({
          liveFetched: resolvedSource === 'live_instagram',
          source: resolvedSource,
          cachedCount:
            typeof data.cached_count === 'number'
              ? data.cached_count
              : typeof data.cachedCount === 'number'
                ? data.cachedCount
                : totalMatch,
          totalMatching: totalMatch,
          creditsUsed: typeof data.creditsUsed === 'number' ? data.creditsUsed : 0,
          newlyAddedCount: newlyAddedCodes.length,
          livePageShown: requestedLivePage,
          liveCount: serverLiveCount,
          localCount: serverLocalCount,
          lane: nextLaneState.lane || 'popular',
          intent:
            typeof data.resolved_scope === 'string'
              ? data.resolved_scope
              : typeof data.intent === 'string'
                ? data.intent
                : 'topic',
        });
        setLocalPreview(null);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || requestIdRef.current !== reqId) {
          return;
        }
        showToast(err instanceof Error ? err.message : 'Universal search failed.');
      } finally {
        if (requestIdRef.current === reqId) {
          setIsLoadingInitial(false);
        }
      }
    },
    [activeSearchQuery, universalQuery, universalScope, sortBy, minViews, sessionSeed, showToast]
  );

  // Trigger unified reload whenever mode, query, or filter/sort controls change.
  // Note: explicit search submit sets `pendingSearchFetchOptsRef` so initial submit never double-fires!
  useEffect(() => {
    if (activeMode === 'search' && activeSearchQuery) {
      if (searchOriginRef.current === 'creator_preview') return;
      const pendingOpts = pendingSearchFetchOptsRef.current;
      pendingSearchFetchOptsRef.current = null;
      void executeUniversalSearch(activeSearchQuery, universalScope, {
        live: pendingOpts?.forceLive ?? true,
        allowAutoLive: pendingOpts?.allowAutoLive ?? true,
        livePage: pendingOpts?.livePage ?? 1,
      });
      return;
    }
    void fetchFeed();
  }, [activeMode, activeSearchQuery, universalScope, executeUniversalSearch, fetchFeed]);

  const loadMore = useCallback(
    async (opts?: { manual?: boolean }) => {
      if (isLoadingInitial || isLoadingMoreRef.current) return;

      if (activeMode === 'search' && activeSearchQuery) {
        if (searchOriginRef.current !== 'universal') return;
        if (!hasMoreSearch) return;
        if (opts?.manual) {
          hasAutoRetriedEmptyRef.current = false;
          setSearchEmptyNeedsClick(false);
        } else if (searchEmptyNeedsClick) {
          return;
        }

        isLoadingMoreRef.current = true;
        setIsLoadingMore(true);
        setLoadingMoreStage('live');
        let shouldAutoRetry = false;
        try {
          const excludeShortcodes = reelsRef.current.map((r) => r.shortcode);
          const res = await aiFetch('/api/reels/universal-search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: activeSearchQuery,
              scope: universalScope,
              sort: toSearchApiSortParam(sortBy),
              min_views: parseNumericMinViews(minViews),
              offset: 0,
              limit: SEARCH_PAGE_SIZE,
              seed: sessionSeed,
              force_live: true,
              allow_auto_live: true,
              exclude_shortcodes: excludeShortcodes,
              lane_state: laneStateRef.current,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setSearchEmptyNeedsClick(true);
            return;
          }
          const incoming = Array.isArray(data.reels)
            ? (data.reels as GlobalReelItem[])
            : Array.isArray(data.items)
              ? (data.items as GlobalReelItem[])
              : [];
          const incomingCreators = Array.isArray(data.creators)
            ? (data.creators as UniversalSearchCreatorMatch[])
            : [];

          const prevSet = new Set(reelsRef.current.map((r) => r.shortcode));
          const merged = mergeDeduplicatedReels(reelsRef.current, incoming);
          const actuallyAdded = merged.length - prevSet.size;
          reelsRef.current = merged;
          setReels(merged);

          if (incomingCreators.length > 0) {
            setMatchedCreators((prev) => {
              const seen = new Set(prev.map((c) => c.handle.toLowerCase()));
              const additions = incomingCreators.filter(
                (c) => c.handle && !seen.has(c.handle.toLowerCase())
              );
              return additions.length > 0 ? [...prev, ...additions].slice(0, 12) : prev;
            });
          }

          const newlyAddedCodes = Array.isArray(data.newly_added_shortcodes)
            ? (data.newly_added_shortcodes as string[])
            : [];
          if (newlyAddedCodes.length > 0) {
            setNewShortcodes((prev) => {
              const next = { ...prev };
              for (const code of newlyAddedCodes) next[code] = true;
              return next;
            });
          }

          const nextLaneState = (data.lane_state ?? laneStateRef.current) as UniversalSearchLaneState;
          laneStateRef.current = nextLaneState;
          setLaneState(nextLaneState);

          const serverHasMore =
            typeof data.has_more === 'boolean' ? data.has_more : true;
          setHasMoreSearch(serverHasMore);
          setHasMoreLocal(false);
          setCanFetchMoreLive(serverHasMore);

          if (typeof data.next_live_page === 'number') {
            setLivePage(data.next_live_page);
          }

          const totalMatch =
            typeof data.total_matching === 'number'
              ? data.total_matching
              : merged.length;
          setTotalMatching(totalMatch);
          setNextDbOffset(merged.length);

          const batchLiveCount =
            typeof data.live_count === 'number' ? data.live_count : newlyAddedCodes.length;
          const batchLocalCount =
            typeof data.local_count === 'number'
              ? data.local_count
              : Math.max(0, actuallyAdded - batchLiveCount);

          setActiveSearchMeta((prev) =>
            prev
              ? {
                  ...prev,
                  liveFetched: prev.liveFetched || batchLiveCount > 0,
                  source: batchLiveCount > 0 ? 'live_instagram' : prev.source,
                  totalMatching: totalMatch,
                  creditsUsed:
                    prev.creditsUsed + (typeof data.creditsUsed === 'number' ? data.creditsUsed : 0),
                  newlyAddedCount: newlyAddedCodes.length || actuallyAdded,
                  livePageShown: nextLaneState.reels_page ?? prev.livePageShown,
                  liveCount: batchLiveCount,
                  localCount: batchLocalCount,
                  lane: nextLaneState.lane || prev.lane,
                }
              : prev
          );

          if (actuallyAdded > 0) {
            hasAutoRetriedEmptyRef.current = false;
            setSearchEmptyNeedsClick(false);
          } else if (serverHasMore) {
            if (!hasAutoRetriedEmptyRef.current) {
              hasAutoRetriedEmptyRef.current = true;
              shouldAutoRetry = true;
            } else {
              setSearchEmptyNeedsClick(true);
            }
          } else {
            setSearchEmptyNeedsClick(false);
          }
        } catch {
          setSearchEmptyNeedsClick(true);
        } finally {
          isLoadingMoreRef.current = false;
          setIsLoadingMore(false);
          if (shouldAutoRetry) {
            window.setTimeout(() => {
              void loadMore({ manual: false });
            }, 0);
          }
        }
        return;
      }

    // Feed Mode two-stage infinite scroll
    const canFeedStageA = hasMoreLocal;
    const canFeedStageB =
      !hasMoreLocal &&
      activeTab !== 'vault' &&
      canFetchMoreLive &&
      livePage <= 11 &&
      consecutiveEmptyLiveRef.current < 2;
    if (!canFeedStageA && !canFeedStageB) return;

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);
    setLoadingMoreStage(canFeedStageA ? 'local' : 'live');
    try {
      if (canFeedStageA) {
        const qs = buildFeedQueryParams(nextDbOffset, FEED_PAGE_SIZE);
        const res = await aiFetch(`/api/reels/feed?${qs.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.reels)) {
          const nextBatch = data.reels as GlobalReelItem[];
          setReels((prev) => mergeDeduplicatedReels(prev, nextBatch));
          const nextOff =
            typeof data.nextOffset === 'number'
              ? data.nextOffset
              : nextDbOffset + nextBatch.length;
          const totalMatch =
            typeof data.total_matching === 'number'
              ? data.total_matching
              : typeof data.totalMatchingCount === 'number'
                ? data.totalMatchingCount
                : nextOff;
          const dbHasMore =
            typeof data.has_more_local === 'boolean'
              ? data.has_more_local
              : typeof data.hasMoreInDb === 'boolean'
                ? data.hasMoreInDb
                : nextOff < totalMatch;

          setTotalMatching(totalMatch);
          setNextDbOffset(nextOff);
          setHasMoreLocal(dbHasMore);
        }
        return;
      }

      const effectiveNiche =
        activeNicheLabel.trim() || radarStatus?.nicheLabel || defaultNicheLabel || '';
      const effectiveDiscoveryMinViews = parseNumericMinViews(minViews);
      const res = await aiFetch('/api/reels/load-more', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tab: activeTab,
          nicheLabel: effectiveNiche,
          nicheKey: normalizeNicheKey(effectiveNiche),
          channels: selectedChannels.length > 0 ? selectedChannels : undefined,
          page: livePage,
          minViews: effectiveDiscoveryMinViews,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        consecutiveEmptyLiveRef.current += 1;
        if (consecutiveEmptyLiveRef.current >= 2) setCanFetchMoreLive(false);
        return;
      }
      const newlyAdded = Array.isArray(data.reels) ? (data.reels as GlobalReelItem[]) : [];
      let actuallyAdded = 0;
      if (newlyAdded.length > 0) {
        setReels((prev) => {
          const prevSet = new Set(prev.map((r) => r.shortcode));
          const merged = mergeDeduplicatedReels(prev, newlyAdded);
          actuallyAdded = merged.length - prevSet.size;
          return merged;
        });
        setNewShortcodes((prev) => {
          const next = { ...prev };
          for (const r of newlyAdded) next[r.shortcode] = true;
          return next;
        });
      }

      const nextP = Number(data.nextPage || livePage + 1);
      setLivePage(nextP);
      const serverExhausted = Boolean(data.exhausted) || nextP > 11;
      if (actuallyAdded === 0) {
        consecutiveEmptyLiveRef.current += 1;
      } else {
        consecutiveEmptyLiveRef.current = 0;
        setNextDbOffset((prev) => prev + actuallyAdded);
      }

      const stillHasLive =
        !serverExhausted && nextP <= 11 && consecutiveEmptyLiveRef.current < 2;
      setCanFetchMoreLive(stillHasLive);
    } catch {
      if (!canFeedStageA) {
        consecutiveEmptyLiveRef.current += 1;
        if (consecutiveEmptyLiveRef.current >= 2) setCanFetchMoreLive(false);
      }
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [
    isLoadingInitial,
    activeMode,
    activeSearchQuery,
    hasMoreSearch,
    searchEmptyNeedsClick,
    hasMoreLocal,
    canFetchMoreLive,
    livePage,
    universalScope,
    sortBy,
    minViews,
    nextDbOffset,
    sessionSeed,
    activeTab,
    buildFeedQueryParams,
    activeNicheLabel,
    radarStatus?.nicheLabel,
    defaultNicheLabel,
    selectedChannels,
  ]);

  // 0-credit local Universal Search preview as user types
  useEffect(() => {
    const trimmed = universalQuery.trim();
    if (trimmed.length < 2) {
      setLocalPreview(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void aiFetch('/api/reels/universal-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          scope: universalScope,
          min_views: parseNumericMinViews(minViews),
          live: false,
          localOnly: true,
          limit: 1,
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data) return;
          setLocalPreview({
            query: trimmed,
            cachedCount:
              typeof data.total_matching === 'number'
                ? data.total_matching
                : typeof data.cached_count === 'number'
                  ? data.cached_count
                  : typeof data.cachedCount === 'number'
                    ? data.cachedCount
                    : 0,
          });
        })
        .catch(() => {
          // Non-fatal preview
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [universalQuery, universalScope, minViews]);

  const resetSearchWaterfallState = useCallback(
    (queryStr: string, scopeToUse: UniversalSearchScope) => {
      const parsed = detectUniversalSearchIntent(queryStr, scopeToUse);
      const freshLane = createInitialUniversalLaneState(parsed.intent, 1);
      laneStateRef.current = freshLane;
      setLaneState(freshLane);
      setHasMoreSearch(true);
      setSearchEmptyNeedsClick(false);
      hasAutoRetriedEmptyRef.current = false;
      consecutiveEmptyLiveRef.current = 0;
      return freshLane;
    },
    []
  );

  const submitUniversalSearch = useCallback(
    (
      queryOverride?: string,
      scopeOverride?: UniversalSearchScope,
      opts?: { live?: boolean; livePage?: number }
    ) => {
      const q = (queryOverride ?? universalQuery).trim();
      const scopeToUse = scopeOverride ?? universalScope;
      if (!q) return;
      searchOriginRef.current = 'universal';
      setNewShortcodes({});
      const freshLane = resetSearchWaterfallState(q, scopeToUse);
      const useLive = opts?.live !== false;
      if (activeMode === 'search' && activeSearchQuery === q && universalScope === scopeToUse) {
        void executeUniversalSearch(q, scopeToUse, {
          live: useLive,
          allowAutoLive: useLive,
          livePage: opts?.livePage ?? 1,
          laneState: freshLane,
          excludeShortcodes: [],
        });
        return;
      }
      pendingSearchFetchOptsRef.current = {
        forceLive: useLive,
        allowAutoLive: useLive,
        livePage: opts?.livePage ?? 1,
      };
      setUniversalScope(scopeToUse);
      setActiveTab('all');
      setActiveMode('search');
      setActiveSearchQuery(q);
    },
    [
      universalQuery,
      universalScope,
      activeMode,
      activeSearchQuery,
      executeUniversalSearch,
      resetSearchWaterfallState,
    ]
  );

  const handleExitSearchMode = useCallback(() => {
    searchOriginRef.current = 'universal';
    pendingSearchFetchOptsRef.current = null;
    setActiveMode('feed');
    setActiveSearchQuery(null);
    setActiveSearchMeta(null);
    setMatchedCreators([]);
    setNewShortcodes({});
    setUniversalQuery('');
    setLocalPreview(null);
    setHasMoreSearch(true);
    setSearchEmptyNeedsClick(false);
    hasAutoRetriedEmptyRef.current = false;
    consecutiveEmptyLiveRef.current = 0;
  }, []);

  const handleTabChange = useCallback((nextTab: ReelsFeedTabOption) => {
    searchOriginRef.current = 'universal';
    pendingSearchFetchOptsRef.current = null;
    setActiveTab(nextTab);
    setActiveMode('feed');
    setActiveSearchQuery(null);
    setActiveSearchMeta(null);
    setMatchedCreators([]);
    setNewShortcodes({});
    setHasMoreSearch(true);
    setSearchEmptyNeedsClick(false);
    hasAutoRetriedEmptyRef.current = false;
    consecutiveEmptyLiveRef.current = 0;
  }, []);

  const handleSortChange = useCallback(
    (nextSort: ReelsFeedSortOption) => {
      consecutiveEmptyLiveRef.current = 0;
      setNewShortcodes({});
      if (activeMode === 'search' && activeSearchQuery) {
        resetSearchWaterfallState(activeSearchQuery, universalScope);
      }
      setSortBy(nextSort);
    },
    [activeMode, activeSearchQuery, universalScope, resetSearchWaterfallState]
  );

  const handleMinViewsChange = useCallback(
    (nextMinViews: string) => {
      consecutiveEmptyLiveRef.current = 0;
      setNewShortcodes({});
      if (activeMode === 'search' && activeSearchQuery) {
        resetSearchWaterfallState(activeSearchQuery, universalScope);
      }
      setMinViews(nextMinViews);
    },
    [activeMode, activeSearchQuery, universalScope, resetSearchWaterfallState]
  );

  const handlePreviewCreatorReels = useCallback(
    async (creatorHandle: string) => {
      const cleanHandle = creatorHandle.trim().replace(/^@+/, '').toLowerCase();
      if (!cleanHandle) return;
      const reqId = ++requestIdRef.current;
      abortControllerRef.current?.abort();
      setPreviewingCreatorHandle(cleanHandle);
      searchOriginRef.current = 'creator_preview';
      try {
        const res = await aiFetch('/api/reels/creator-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ handle: cleanHandle, limit: 12 }),
        });
        const data = await res.json().catch(() => ({}));
        if (requestIdRef.current !== reqId) return;
        if (!res.ok) {
          throw new Error(data.error || `Could not preview @${cleanHandle}`);
        }
        const previewReels = Array.isArray(data.reels) ? (data.reels as GlobalReelItem[]) : [];
        reelsRef.current = previewReels;
        setReels(previewReels);
        setActiveMode('search');
        setActiveSearchQuery(`@${cleanHandle}`);
        setTotalMatching(previewReels.length);
        setNextDbOffset(previewReels.length);
        setActiveSearchMeta({
          liveFetched: !data.fromCache,
          source: data.fromCache ? 'local_cache' : 'live_instagram',
          cachedCount: data.fromCache ? previewReels.length : 0,
          totalMatching: previewReels.length,
          creditsUsed: typeof data.creditsUsed === 'number' ? data.creditsUsed : 0,
          newlyAddedCount: !data.fromCache ? previewReels.length : 0,
          livePageShown: 1,
          liveCount: !data.fromCache ? previewReels.length : 0,
          localCount: data.fromCache ? previewReels.length : 0,
          lane: 'creator_snowball',
          intent: 'creator',
        });
        setHasMoreLocal(false);
        setHasMoreSearch(false);
        setCanFetchMoreLive(false);
        showToast(
          data.fromCache
            ? `Loaded ${previewReels.length} cached Reels from @${cleanHandle} (0 credits).`
            : `Loaded ${previewReels.length} Reels from @${cleanHandle}.`
        );
      } catch (err) {
        if (requestIdRef.current !== reqId) return;
        showToast(err instanceof Error ? err.message : 'Creator preview failed.');
      } finally {
        if (requestIdRef.current === reqId) {
          setIsLoadingInitial(false);
        }
        setPreviewingCreatorHandle(null);
      }
    },
    [showToast]
  );

  const handleShuffleFreshMix = useCallback(() => {
    consecutiveEmptyLiveRef.current = 0;
    setNewShortcodes({});
    if (activeMode === 'search' && activeSearchQuery) {
      resetSearchWaterfallState(activeSearchQuery, universalScope);
    }
    setSessionSeed(Math.random().toString(36).slice(2, 10));
    setSortBy('fresh_mix');
    if (activeMode === 'search' && activeSearchQuery) {
      showToast(`Shuffled a fresh mix for "${activeSearchQuery}".`);
    } else {
      showToast('Shuffled a fresh mix from your library (0 credits).');
    }
  }, [activeMode, activeSearchQuery, universalScope, resetSearchWaterfallState, showToast]);

  const handleFreshPullRetry = useCallback(() => {
    consecutiveEmptyLiveRef.current = 0;
    if (activeMode === 'search' && activeSearchQuery) {
      const freshLane = resetSearchWaterfallState(activeSearchQuery, universalScope);
      void executeUniversalSearch(activeSearchQuery, universalScope, {
        live: true,
        allowAutoLive: true,
        livePage: 1,
        laneState: freshLane,
        excludeShortcodes: reelsRef.current.map((r) => r.shortcode),
      });
      return;
    }
    setCanFetchMoreLive(true);
    setLivePage((prev) => (prev > 11 ? 2 : prev));
    void loadMore({ manual: true });
  }, [
    activeMode,
    activeSearchQuery,
    universalScope,
    resetSearchWaterfallState,
    executeUniversalSearch,
    loadMore,
  ]);

  // Handle deep-link from AI Agent Action Receipts (specific Reel or search query)
  useEffect(() => {
    if (!initialSearchQuery) return;
    const q = initialSearchQuery.trim();
    onConsumeInitialSearchQuery?.();
    if (!q) return;
    setUniversalQuery(q);
    submitUniversalSearch(q, 'auto', { live: true });
  }, [initialSearchQuery, onConsumeInitialSearchQuery, submitUniversalSearch]);

  useEffect(() => {
    if (!initialReelShortcode) return;
    const code = initialReelShortcode.trim();
    onConsumeInitialReelShortcode?.();
    if (!code) return;
    const existing = reels.find((r) => r.shortcode === code);
    if (existing) {
      openReelModal(existing);
      return;
    }
    void aiFetch(`/api/reels/feed?tab=all&keyword=${encodeURIComponent(code)}&minViews=0&limit=8`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const list = Array.isArray(data?.reels) ? (data.reels as GlobalReelItem[]) : [];
        const match = list.find((r) => r.shortcode === code) || list[0];
        if (match) {
          openReelModal(match);
        }
      })
      .catch(() => {
        // Non-fatal
      });
  }, [initialReelShortcode, onConsumeInitialReelShortcode, reels, openReelModal]);

  // IntersectionObserver for >= 60% visibility + 1200ms dwell impression tracking
  useEffect(() => {
    if (isLoadingInitial || reels.length === 0 || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const shortcode = el.dataset.shortcode || '';
          if (!shortcode) continue;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            if (viewedSentRef.current.has(shortcode) || dwellTimersRef.current.has(shortcode)) {
              continue;
            }
            const timerId = window.setTimeout(() => {
              dwellTimersRef.current.delete(shortcode);
              if (!viewedSentRef.current.has(shortcode)) {
                viewedSentRef.current.add(shortcode);
                queueImpression(shortcode, 'viewed');
              }
            }, 1200);
            dwellTimersRef.current.set(shortcode, timerId);
          } else {
            const existingTimer = dwellTimersRef.current.get(shortcode);
            if (existingTimer !== undefined) {
              window.clearTimeout(existingTimer);
              dwellTimersRef.current.delete(shortcode);
            }
          }
        }
      },
      { threshold: 0.6 }
    );

    for (const el of cardRefsMap.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
    };
  }, [isLoadingInitial, reels, queueImpression]);

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    if (isLoadingInitial) return;
    const hasMoreForMode =
      activeMode === 'search'
        ? hasMoreSearch && !searchEmptyNeedsClick
        : hasMoreLocal || canFetchMoreLive;
    if (!hasMoreForMode) return;

    isSentinelIntersectingRef.current = false;

    const tryAutoLoadMore = () => {
      if (isLoadingMoreRef.current) return;
      if (
        !canAutoTriggerSearchLoadMore({
          activeMode,
          hasMoreLocal,
          canFetchMoreLive,
          hasMoreSearch,
          pausedAfterEmpty: searchEmptyNeedsClick,
        })
      ) {
        return;
      }
      void loadMore({ manual: false });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = Boolean(entries[0]?.isIntersecting);
        isSentinelIntersectingRef.current = intersecting;
        if (intersecting) {
          tryAutoLoadMore();
        }
      },
      { root: null, rootMargin: '600px 0px', threshold: 0 }
    );
    observer.observe(sentinel);

    return () => {
      observer.disconnect();
    };
  }, [
    loadMore,
    reels.length,
    hasMoreSearch,
    searchEmptyNeedsClick,
    hasMoreLocal,
    canFetchMoreLive,
    isLoadingMore,
    isLoadingInitial,
    activeMode,
    activeSearchQuery,
  ]);

  useEffect(() => {
    void fetchRadarStatus();
  }, [fetchRadarStatus]);

  useEffect(() => {
    if (radarStatus?.radarStatus !== 'seeding') return;
    lastPolledSeededCountRef.current = radarStatus.seededCount || 0;

    let cancelled = false;
    const intervalId = window.setInterval(() => {
      void fetchRadarStatus().then((next) => {
        if (cancelled || !next) return;
        const countGrew = (next.seededCount || 0) > lastPolledSeededCountRef.current;
        if (countGrew) {
          lastPolledSeededCountRef.current = next.seededCount || 0;
        }
        if (next.radarStatus === 'ready') {
          if (activeMode === 'feed') void fetchFeed({ silent: true });
          showToast(
            `VideoRadar library ready for ${next.nicheLabel || defaultNicheLabel || 'your niche'}.`
          );
        } else if (next.radarStatus === 'seeding') {
          if (activeMode === 'feed') void fetchFeed({ silent: true });
        }
      });
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    radarStatus?.radarStatus,
    radarStatus?.seededCount,
    activeMode,
    fetchRadarStatus,
    fetchFeed,
    showToast,
    defaultNicheLabel,
  ]);

  const creatorsByHandle = useMemo(() => {
    const map = new Map<string, GlobalCreatorItem>();
    for (const c of creators) map.set(c.handle.toLowerCase(), c);
    return map;
  }, [creators]);

  const trackedHandlesSet = useMemo(() => {
    const set = new Set<string>(trackedHandles.map((h) => h.toLowerCase()));
    for (const c of creators) {
      if (c.is_tracked) set.add(c.handle.toLowerCase());
    }
    return set;
  }, [trackedHandles, creators]);

  const displayedCreators = useMemo(() => {
    if (activeTab === 'tracked' && trackedHandlesSet.size > 0) {
      return creators.filter((c) => trackedHandlesSet.has(c.handle.toLowerCase()) || c.is_tracked);
    }
    return creators;
  }, [activeTab, creators, trackedHandlesSet]);

  const extraFilterCount = useMemo(() => {
    let count = 0;
    if (selectedChannels.length > 0) count += selectedChannels.length;
    if (minOutlier.trim() || maxOutlier.trim()) count += 1;
    if (maxViews.trim()) count += 1;
    if (minEngagement.trim() || maxEngagement.trim()) count += 1;
    if (postedWithinDays !== '') count += 1;
    if (keywordInput.trim()) count += 1;
    if (sortBy !== 'fresh_mix') count += 1;
    return count;
  }, [
    selectedChannels.length,
    minOutlier,
    maxOutlier,
    maxViews,
    minEngagement,
    maxEngagement,
    postedWithinDays,
    keywordInput,
    sortBy,
  ]);

  const hasActiveFilters = Boolean(activeNicheLabel.trim() || extraFilterCount > 0 || minViews !== '25000');

  const handleResetFilters = () => {
    setActiveNicheLabel('');
    setSelectedChannels([]);
    setMinOutlier('');
    setMaxOutlier('');
    setMinViews('25000');
    setMaxViews('');
    setMinEngagement('');
    setMaxEngagement('');
    setPostedWithinDays('');
    setKeywordInput('');
    setDebouncedKeyword('');
    setSortBy('fresh_mix');
    setActiveMode('feed');
    setActiveSearchQuery(null);
    setActiveSearchMeta(null);
    setMatchedCreators([]);
    setNewShortcodes({});
    consecutiveEmptyLiveRef.current = 0;
  };

  const toggleChannelSelection = (handle: string) => {
    const normalized = handle.toLowerCase();
    setSelectedChannels((prev) =>
      prev.includes(normalized)
        ? prev.filter((item) => item !== normalized)
        : [...prev, normalized]
    );
  };

  const handleTrackChannel = async (handleValue: string, force = false) => {
    const cleaned = handleValue.trim();
    if (!cleaned) {
      setChannelModalError('Enter an Instagram handle (e.g. @kallaway).');
      return;
    }
    setIsSyncingChannel(true);
    setSyncingHandle(cleaned.replace(/^@+/, '').toLowerCase());
    setChannelModalError(null);
    try {
      const res = await aiFetch('/api/reels/track-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: cleaned, force }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not track Instagram channel.');
      }
      setShowTrackChannelModal(false);
      setChannelHandleInput('');
      const handleLabel = data.creator?.handle ? `@${data.creator.handle}` : cleaned;
      const count = Array.isArray(data.reels) ? data.reels.length : 0;
      showToast(
        data.fromCache
          ? `Tracking ${handleLabel} — loaded ${count} cached Reels (synced within 12h).`
          : `Tracking ${handleLabel} — synced ${count} Reels with permanent R2 covers.`
      );
      await fetchFeed();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Channel sync failed.';
      setChannelModalError(msg);
      showToast(msg);
    } finally {
      setIsSyncingChannel(false);
      setSyncingHandle(null);
    }
  };

  const handleUntrackChannel = async (e: React.MouseEvent, handle: string) => {
    e.stopPropagation();
    try {
      const res = await aiFetch(`/api/reels/track-channel/${encodeURIComponent(handle)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not remove tracked channel.');
      }
      setSelectedChannels((prev) => prev.filter((h) => h !== handle.toLowerCase()));
      setTrackedHandles((prev) => prev.filter((h) => h.toLowerCase() !== handle.toLowerCase()));
      setCreators((prev) =>
        prev.map((c) =>
          c.handle.toLowerCase() === handle.toLowerCase() ? { ...c, is_tracked: false } : c
        )
      );
      showToast(`Stopped tracking @${handle}.`);
      await fetchFeed();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not untrack channel.');
    }
  };

  const handleQuickToggleTrackCreator = useCallback(
    async (rawHandle: string, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      const handle = rawHandle.trim().replace(/^@+/, '').toLowerCase();
      if (!handle || handle === 'unknown') return;

      const currentlyTracked = trackedHandlesSet.has(handle);
      const nextTracked = !currentlyTracked;

      if (nextTracked) {
        setTrackedHandles((prev) =>
          prev.some((h) => h.toLowerCase() === handle) ? prev : [...prev, handle]
        );
        setCreators((prev) => {
          const exists = prev.some((c) => c.handle.toLowerCase() === handle);
          if (exists) {
            return prev.map((c) =>
              c.handle.toLowerCase() === handle ? { ...c, is_tracked: true } : c
            );
          }
          return [
            {
              handle,
              display_name: handle,
              full_name: handle,
              avatar_r2_url: null,
              followers_count: 0,
              median_views: 0,
              last_synced_at: new Date().toISOString(),
              is_tracked: true,
            },
            ...prev,
          ];
        });
        showToast(`Tracking @${handle} — syncing channel in background.`);
      } else {
        setTrackedHandles((prev) => prev.filter((h) => h.toLowerCase() !== handle));
        setCreators((prev) =>
          prev.map((c) =>
            c.handle.toLowerCase() === handle ? { ...c, is_tracked: false } : c
          )
        );
        showToast(`Stopped tracking @${handle}.`);
      }

      try {
        if (nextTracked) {
          const res = await aiFetch('/api/reels/track-channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ handle, force: false }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || `Could not track @${handle}.`);
          if (data.creator) {
            const syncedCreator = {
              ...(data.creator as GlobalCreatorItem),
              is_tracked: true,
            };
            setCreators((prev) => {
              const filtered = prev.filter((c) => c.handle.toLowerCase() !== handle);
              return [syncedCreator, ...filtered];
            });
          }
        } else {
          const res = await aiFetch(`/api/reels/track-channel/${encodeURIComponent(handle)}`, {
            method: 'DELETE',
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `Could not untrack @${handle}.`);
          }
        }
      } catch (err) {
        if (nextTracked) {
          setTrackedHandles((prev) => prev.filter((h) => h.toLowerCase() !== handle));
          setCreators((prev) =>
            prev.map((c) =>
              c.handle.toLowerCase() === handle ? { ...c, is_tracked: false } : c
            )
          );
        } else {
          setTrackedHandles((prev) => [...prev, handle]);
          setCreators((prev) =>
            prev.map((c) =>
              c.handle.toLowerCase() === handle ? { ...c, is_tracked: true } : c
            )
          );
        }
        showToast(err instanceof Error ? err.message : 'Creator tracking update failed.');
      }
    },
    [trackedHandlesSet, showToast]
  );

  const handleBatchNewVideos = async () => {
    const effectiveNiche =
      activeNicheLabel.trim() ||
      radarStatus?.nicheLabel ||
      defaultNicheLabel ||
      savedTopics[0]?.label ||
      '';
    if (!normalizeNicheKey(effectiveNiche)) {
      setNicheModalError(null);
      setShowScoutNicheModal(true);
      return;
    }

    setIsBatchingMore(true);
    try {
      const parsedMinViews = minViews.trim() ? Number(minViews.trim()) : 0;
      const effectiveMinViews =
        Number.isFinite(parsedMinViews) && parsedMinViews >= 0 ? parsedMinViews : 25_000;
      const res = await aiFetch('/api/reels/batch-more', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nicheLabel: effectiveNiche,
          nicheKey: normalizeNicheKey(effectiveNiche),
          minViews: effectiveMinViews,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not batch fresh viral Reels.');
      }
      const newReels = Array.isArray(data.reels) ? (data.reels as GlobalReelItem[]) : [];
      const existingTopic = savedTopics.find((t) => t.key === normalizeNicheKey(effectiveNiche));
      const nextBatchCount =
        typeof data.totalBatches === 'number'
          ? data.totalBatches
          : (existingTopic?.batches || 0) + 1;
      upsertSavedTopic(effectiveNiche, {
        batches: nextBatchCount,
        usedQueries: Array.isArray(data.usedQueries)
          ? (data.usedQueries as string[])
          : existingTopic?.usedQueries,
      });

      if (newReels.length > 0) {
        setReels((prev) => {
          const seen = new Set(prev.map((r) => r.shortcode));
          const fresh = newReels.filter((r) => !seen.has(r.shortcode));
          return [...fresh, ...prev];
        });
      }
      await fetchFeed({ silent: true });
      showToast(
        newReels.length > 0
          ? `Batched ${newReels.length} high-view Reels (${formatCompactMetric(effectiveMinViews)}+) for "${effectiveNiche}".`
          : `Checked "${effectiveNiche}" batch — feed is up to date.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Batch discovery failed.');
    } finally {
      setIsBatchingMore(false);
    }
  };

  const handleScoutNiche = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = nicheScoutInput.trim();
    if (!normalizeNicheKey(label)) {
      setNicheModalError('Enter a niche (e.g. "Cinematic Filmmaking").');
      return;
    }
    setIsScoutingNiche(true);
    setNicheModalError(null);
    try {
      const parsedMinViews = minViews.trim() ? Number(minViews.trim()) : 0;
      const effectiveScoutMinViews =
        Number.isFinite(parsedMinViews) && parsedMinViews >= 0 ? parsedMinViews : 25_000;
      const res = await aiFetch('/api/reels/scout-niche', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nicheLabel: label,
          manualFreshBatch: true,
          minViews: effectiveScoutMinViews,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 && typeof data.cooldownRemainingMs === 'number') {
          setRadarStatus((prev) =>
            prev
              ? {
                  ...prev,
                  cooldownRemainingMs: data.cooldownRemainingMs,
                  nextScoutAllowedAt: data.nextScoutAllowedAt ?? prev.nextScoutAllowedAt,
                }
              : prev
          );
        }
        throw new Error(data.error || 'Could not scout a fresh batch.');
      }
      setShowScoutNicheModal(false);
      setActiveTab('all');
      setActiveNicheLabel(label);
      upsertSavedTopic(label, { batches: 1 });
      const discoveredCount = Array.isArray(data.reels) ? data.reels.length : 0;
      showToast(
        data.fromCache
          ? `Loaded ${discoveredCount} cached Reels for "${label}".`
          : `Scouted ${discoveredCount} fresh viral Reels (${formatCompactMetric(effectiveScoutMinViews)}+ views) for "${label}".`
      );
      void fetchRadarStatus();
    } catch (err) {
      setNicheModalError(err instanceof Error ? err.message : 'Fresh batch scout failed.');
    } finally {
      setIsScoutingNiche(false);
    }
  };

  const handleSetPrimaryNiche = async (label: string) => {
    const key = normalizeNicheKey(label);
    if (!key) return;
    setTopicMenuOpen(false);
    setActiveNicheLabel(label);
    setActiveTab('all');
    try {
      await aiFetch('/api/radar/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nicheLabel: label, nicheKey: key }),
      });
      await fetchRadarStatus();
      showToast(`Primary niche set to "${label}".`);
    } catch {
      showToast(`Switched active topic to "${label}".`);
    }
  };

  const handleIngestUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reelUrlInput.trim();
    if (!trimmed) {
      setUrlModalError('Paste a valid Instagram Reel link (including mobile /share/ links).');
      return;
    }
    setIsIngestingUrl(true);
    setUrlModalError(null);
    try {
      const res = await aiFetch('/api/reels/ingest-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed, markVaultSaved: true, savedFrom: 'add_url' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not ingest Instagram Reel URL.');
      }
      setShowAddUrlModal(false);
      setReelUrlInput('');
      if (data.reel) {
        const ingestedReel = data.reel as GlobalReelItem;
        setReels((prev) => {
          const rest = prev.filter((item) => item.shortcode !== ingestedReel.shortcode);
          return [ingestedReel, ...rest];
        });
        setActiveReel(ingestedReel);
        showToast(
          data.fromCache
            ? 'Loaded Reel instantly from permanent Vault cache.'
            : 'Saved Reel to Vault with permanent HD video & cover.'
        );
      }
      void fetchFeed();
    } catch (err) {
      setUrlModalError(err instanceof Error ? err.message : 'Failed to ingest Reel URL.');
    } finally {
      setIsIngestingUrl(false);
    }
  };

  const handleReelUpdated = useCallback((updated: GlobalReelItem) => {
    setReels((prev) => prev.map((item) => (item.shortcode === updated.shortcode ? updated : item)));
    setActiveReel((curr) => (curr && curr.shortcode === updated.shortcode ? updated : curr));
  }, []);

  const missingCoverShortcodes = useMemo(
    () =>
      reels
        .filter((r) => !getSafeR2MediaUrl(r.thumb_r2_url) || failedThumbCodes[r.shortcode])
        .map((r) => r.shortcode),
    [reels, failedThumbCodes]
  );

  const handleRepairMissingCovers = async () => {
    if (isRepairingCovers || missingCoverShortcodes.length === 0) return;
    setIsRepairingCovers(true);
    try {
      const targets = missingCoverShortcodes.slice(0, 24);
      const BATCH_SIZE = 6;
      let totalRepaired = 0;
      let totalUnavailableRemoved = 0;

      for (let i = 0; i < targets.length; i += BATCH_SIZE) {
        const chunk = targets.slice(i, i + BATCH_SIZE);
        const res = await aiFetch('/api/reels/repair-thumbnails', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shortcodes: chunk,
            limit: BATCH_SIZE,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.details || data.error || 'Could not repair missing covers.');
        }

        const repairedReels = Array.isArray(data.reels) ? (data.reels as GlobalReelItem[]) : [];
        const unavailableCodes = Array.isArray(data.unavailableShortcodes)
          ? (data.unavailableShortcodes as string[])
          : [];

        if (repairedReels.length > 0 || unavailableCodes.length > 0) {
          const byCode = new Map(repairedReels.map((r) => [r.shortcode, r]));
          const unavailableSet = new Set(unavailableCodes);
          totalRepaired += repairedReels.length;
          totalUnavailableRemoved += unavailableCodes.length;

          setReels((prev) =>
            prev
              .filter((item) => !unavailableSet.has(item.shortcode))
              .map((item) => byCode.get(item.shortcode) || item)
          );
          if (repairedReels.length > 0) {
            setFailedThumbCodes((prev) => {
              const next = { ...prev };
              for (const r of repairedReels) delete next[r.shortcode];
              return next;
            });
          }
        }
      }

      if (totalRepaired > 0) {
        showToast(
          `Repaired ${totalRepaired} missing ${totalRepaired === 1 ? 'cover' : 'covers'}.`
        );
      } else if (totalUnavailableRemoved > 0) {
        showToast(
          `Removed ${totalUnavailableRemoved} unavailable Instagram ${
            totalUnavailableRemoved === 1 ? 'post' : 'posts'
          }.`
        );
      } else {
        setFailedThumbCodes({});
        showToast('Refreshed cover streams.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cover repair failed.');
    } finally {
      setIsRepairingCovers(false);
    }
  };

  const handleQuickVaultToggle = async (e: React.MouseEvent, reel: GlobalReelItem) => {
    e.stopPropagation();
    const nextSaved = !Boolean(reel.vault_saved);
    handleReelUpdated({ ...reel, vault_saved: nextSaved });
    if (nextSaved) {
      queueImpression(reel.shortcode, 'saved');
      void flushImpressions();
    }
    try {
      const res = nextSaved
        ? await aiFetch('/api/reels/vault', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shortcode: reel.shortcode, savedFrom: 'manual' }),
          })
        : await aiFetch(`/api/reels/vault/${encodeURIComponent(reel.shortcode)}`, {
            method: 'DELETE',
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Vault.');
      if (data.reel) {
        handleReelUpdated(data.reel as GlobalReelItem);
      }
      if (activeTab === 'vault' && !nextSaved) {
        setReels((prev) => prev.filter((item) => item.shortcode !== reel.shortcode));
      }
    } catch (err) {
      handleReelUpdated(reel);
      showToast(err instanceof Error ? err.message : 'Could not update Vault.');
    }
  };

  const handleSkipReel = useCallback(
    async (e: React.MouseEvent, reel: GlobalReelItem) => {
      e.stopPropagation();
      const existingTimer = dwellTimersRef.current.get(reel.shortcode);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        dwellTimersRef.current.delete(reel.shortcode);
      }
      pendingImpressionsRef.current.delete(reel.shortcode);
      setReels((prev) => prev.filter((item) => item.shortcode !== reel.shortcode));
      setActiveReel((curr) => (curr && curr.shortcode === reel.shortcode ? null : curr));
      try {
        await aiFetch('/api/reels/impressions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [{ shortcode: reel.shortcode, interaction: 'skipped' }],
          }),
        });
      } catch {
        // Non-fatal
      }
    },
    []
  );

  const handleQuickAddToBoard = async (e: React.MouseEvent, reel: GlobalReelItem) => {
    e.stopPropagation();
    setAddedToBoardCodes((prev) => ({ ...prev, [reel.shortcode]: true }));
    if (onAddReelToBoard) {
      await onAddReelToBoard(reel);
    } else if (onSendReelToBoardAgent) {
      onSendReelToBoardAgent({
        reel,
        videoUrl:
          getSafeR2MediaUrl(reel.video_r2_url) ||
          `/api/reels/${encodeURIComponent(reel.shortcode)}/stream`,
        transcript: (reel.transcript || '').trim(),
        breakdown: null,
      });
    }
    showToast(`Added "${reel.title.slice(0, 32)}" to Strategy Board.`);
  };

  const activeTopicDisplay =
    activeNicheLabel.trim() || radarStatus?.nicheLabel || defaultNicheLabel || 'All Niches';
  const activeTopicObj = savedTopics.find(
    (t) => t.key === normalizeNicheKey(activeTopicDisplay)
  );
  const isActivelySyncing =
    radarStatus?.radarStatus === 'seeding' || isBatchingMore || isScoutingNiche;

  const activeReelIndex = activeReel
    ? reels.findIndex((r) => r.shortcode === activeReel.shortcode)
    : -1;

  return (
    <div data-testid="videoradar-view" className="min-h-0 flex flex-col bg-[#0B0E11] text-[#F3F5F7]">
      {/* Slim Optional Status Strip (36px height, Deep Petrol Teal, dismissible) */}
      {!statusStripDismissed && (
        <div
          id="radar-status-strip"
          data-testid="videoradar-status-strip"
          className="h-9 shrink-0 bg-[#123138] border-b border-[#1D4D57] px-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            {isActivelySyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89D3C] shrink-0" />
            ) : (
              <span className="w-2 h-2 rounded-full bg-[#38B27A] shrink-0" aria-hidden="true" />
            )}
            <p className="font-body text-[12px] text-[#F3F5F7] truncate">
              {radarStatus?.radarStatus === 'seeding'
                ? `VideoRadar is seeding ${activeTopicDisplay} — new Reels appearing automatically...`
                : isBatchingMore
                  ? `Batching fresh high-view Reels for ${activeTopicDisplay}...`
                  : `VideoRadar library ready · ${activeTopicDisplay} (${
                      activeTopicObj?.batches ?? 1
                    } ${(activeTopicObj?.batches ?? 1) === 1 ? 'batch' : 'batches'} cached · 0 tokens browsing)`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStatusStripDismissed(true)}
            aria-label="Dismiss status strip"
            className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] text-[#8D99A6] hover:text-[#F3F5F7] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col gap-5">
        {/* Clean Two-Part Control Area */}
        <section
          aria-label="VideoRadar filters and actions"
          className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-[#222B35]"
        >
          {/* Left Side: View Switcher Tabs + Active Niche Switcher + New Topic */}
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex items-center gap-5" role="tablist" aria-label="Library view">
              {(
                [
                  { id: 'all', testId: 'videoradar-tab-all', label: 'All Niche Winners' },
                  {
                    id: 'tracked',
                    testId: 'videoradar-tab-tracked',
                    label: `Tracked Channels${trackedHandles.length > 0 ? ` (${trackedHandles.length})` : ''}`,
                  },
                  { id: 'vault', testId: 'videoradar-tab-vault', label: 'My Vault' },
                ] as const
              ).map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={tab.testId}
                    onClick={() => handleTabChange(tab.id)}
                    className={`relative pb-2 font-body text-[13px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer ${
                      isSelected ? 'text-[#F3F5F7]' : 'text-[#8D99A6] hover:text-[#F3F5F7]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {isSelected && (
                      <motion.span
                        layoutId="videoradar-tab-indicator"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#E89D3C]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 relative" ref={topicMenuRef}>
              <button
                type="button"
                data-testid="videoradar-topic-switcher"
                onClick={() => setTopicMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#13181E] border border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-[#8D99A6]" />
                <span className="max-w-[180px] truncate">{activeTopicDisplay}</span>
                {activeTopicObj && (
                  <span className="font-mono text-[11px] text-[#8D99A6]">
                    · {activeTopicObj.batches}b
                  </span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-[#8D99A6]" />
              </button>

              <button
                type="button"
                data-testid="videoradar-new-topic-btn"
                onClick={() => {
                  setNicheModalError(null);
                  setShowScoutNicheModal(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[#8D99A6] hover:text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer"
              >
                + New Topic
              </button>

              {topicMenuOpen && (
                <div className="absolute left-0 top-full mt-2 w-72 bg-[#13181E] border border-[#222B35] rounded-[10px] p-1.5 z-40">
                  <div className="px-2.5 py-1.5 font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                    SAVED TOPICS &amp; SEARCH MEMORY
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNicheLabel('');
                      setTopicMenuOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-[6px] text-[12px] flex items-center justify-between transition-colors cursor-pointer ${
                      !activeNicheLabel.trim()
                        ? 'bg-[#123138] text-[#F3F5F7]'
                        : 'text-[#8D99A6] hover:bg-[#0B0E11] hover:text-[#F3F5F7]'
                    }`}
                  >
                    <span>All Library Niches</span>
                    {!activeNicheLabel.trim() && <Check className="w-3.5 h-3.5 text-[#38B27A]" />}
                  </button>

                  {savedTopics.map((topic) => {
                    const isSelected =
                      normalizeNicheKey(activeNicheLabel) === topic.key ||
                      (!activeNicheLabel &&
                        normalizeNicheKey(radarStatus?.nicheLabel || '') === topic.key);
                    const isPrimary =
                      normalizeNicheKey(radarStatus?.nicheLabel || '') === topic.key;
                    return (
                      <div
                        key={topic.key}
                        className={`mt-0.5 rounded-[6px] px-2.5 py-2 transition-colors ${
                          isSelected ? 'bg-[#123138]/70' : 'hover:bg-[#0B0E11]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveNicheLabel(topic.label);
                              setActiveTab('all');
                              setTopicMenuOpen(false);
                            }}
                            className="flex-1 min-w-0 text-left text-[12px] font-medium text-[#F3F5F7] truncate cursor-pointer"
                          >
                            {topic.label}
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-mono text-[10px] text-[#8D99A6]">
                              {topic.batches}b
                            </span>
                            {!isPrimary && (
                              <button
                                type="button"
                                onClick={() => void handleSetPrimaryNiche(topic.label)}
                                className="px-1.5 py-0.5 rounded-[4px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[10px] text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                              >
                                Primary
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setSavedTopics((prev) => {
                                  const next = prev.filter((t) => t.key !== topic.key);
                                  persistSavedTopics(next);
                                  return next;
                                });
                                if (normalizeNicheKey(activeNicheLabel) === topic.key) {
                                  setActiveNicheLabel('');
                                }
                              }}
                              aria-label={`Remove ${topic.label}`}
                              className="p-0.5 text-[#8D99A6] hover:text-[#E04F4F] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        {topic.usedQueries && topic.usedQueries.length > 0 && (
                          <div className="mt-1 font-mono text-[10px] text-[#8D99A6] truncate">
                            Queries: {topic.usedQueries.slice(-3).join(', ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Side: Segmented View-Floor Pills + Outline Actions + Primary CTA */}
          <div className="flex flex-wrap items-center gap-2.5">
            {((activeTab === 'all' && selectedChannels.length === 0) || activeMode === 'search') && (
              <div
                data-testid="videoradar-quality-pills"
                className="inline-flex items-center p-1 rounded-[6px] bg-[#13181E] border border-[#222B35] gap-1"
                role="group"
                aria-label="Minimum view floor"
              >
                {QUALITY_VIEW_PILL_OPTIONS.map((pill) => {
                  const isSelected = minViews.trim() === pill.value;
                  return (
                    <button
                      key={pill.label}
                      type="button"
                      data-testid={`videoradar-quality-pill-${pill.label}`}
                      aria-pressed={isSelected}
                      onClick={() => handleMinViewsChange(pill.value)}
                      className={`relative px-2 py-1 rounded-[6px] font-mono text-[11px] font-medium tabular-nums transition-colors duration-[120ms] cursor-pointer ${
                        isSelected
                          ? 'text-[#F3F5F7]'
                          : 'text-[#8D99A6] hover:text-[#F3F5F7]'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="videoradar-floor-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-[6px] bg-[#123138] border border-[#1D4D57]"
                        />
                      )}
                      <span className="relative z-10">{pill.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setUrlModalError(null);
                  setShowAddUrlModal(true);
                }}
                className="inline-flex items-center px-3 py-1.5 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer"
              >
                + Add URL
              </button>
              <button
                type="button"
                onClick={() => {
                  setChannelModalError(null);
                  setShowTrackChannelModal(true);
                }}
                className="inline-flex items-center px-3 py-1.5 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer"
              >
                + Track Channel
              </button>

              <button
                type="button"
                onClick={() => setShowFiltersPanel((v) => !v)}
                aria-expanded={showFiltersPanel}
                title="Filters & Sort"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border text-[12px] font-medium transition-colors duration-[120ms] cursor-pointer ${
                  showFiltersPanel || extraFilterCount > 0
                    ? 'bg-[#123138] border-[#1D4D57] text-[#F3F5F7]'
                    : 'bg-[#13181E] border-[#222B35] hover:border-[#1D4D57] text-[#8D99A6] hover:text-[#F3F5F7]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Filters</span>
                {extraFilterCount > 0 && (
                  <span className="font-mono text-[10px] px-1 rounded bg-[#E89D3C] text-[#0B0E11]">
                    {extraFilterCount}
                  </span>
                )}
              </button>

              {missingCoverShortcodes.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRepairMissingCovers()}
                  disabled={isRepairingCovers}
                  title={`Repair ${missingCoverShortcodes.length} missing cover thumbnails`}
                  aria-label="Repair Covers"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#1D4D57] text-[#8D99A6] hover:text-[#F3F5F7] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isRepairingCovers ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89D3C]" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="videoradar-batch-new-videos-btn"
              onClick={() => void handleBatchNewVideos()}
              disabled={isBatchingMore}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] font-body text-[13px] font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity duration-[120ms] whitespace-nowrap cursor-pointer"
            >
              {isBatchingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isBatchingMore ? 'Batching…' : 'Batch New Videos'}</span>
            </button>
          </div>
        </section>

        {/* Credit-Safe Universal Search Bar + Fresh Mix Sort Pills */}
        <section
          aria-label="Universal Search and Fresh Mix Controls"
          className="flex flex-col gap-3 pb-4 border-b border-[#222B35] min-w-0 max-w-full"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
            {/* Universal Search Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitUniversalSearch(universalQuery, universalScope, {
                  live: true,
                });
              }}
              className="flex-1 min-w-0 flex flex-col gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8D99A6]" />
                  <input
                    type="text"
                    data-testid="videoradar-universal-search-input"
                    value={universalQuery}
                    onChange={(e) => setUniversalQuery(e.target.value)}
                    placeholder="Search any topic, brand, @creator, #hashtag, or audio link..."
                    aria-label="Universal Search across topics, creators, hashtags, or audio"
                    className="w-full min-w-0 rounded-[8px] border border-[#222B35] bg-[#13181E] pl-9 pr-8 py-2 text-base sm:text-[13px] text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                  />
                  {universalQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setUniversalQuery('');
                        setLocalPreview(null);
                      }}
                      aria-label="Clear search query"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  data-testid="videoradar-universal-search-submit"
                  disabled={(isLoadingInitial && activeMode === 'search') || !universalQuery.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[#123138] border border-[#1D4D57] hover:border-[#E89D3C] text-[#F3F5F7] font-body text-[12px] font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isLoadingInitial && activeMode === 'search' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89D3C]" />
                  ) : (
                    <Search className="w-3.5 h-3.5 text-[#E89D3C]" />
                  )}
                  <span>Search</span>
                </button>
              </div>

              {/* Scope Pills + 0-Credit Live Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label="Search scope"
                >
                  {UNIVERSAL_SEARCH_SCOPES.map((s) => {
                    const isSelected = universalScope === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        data-testid={`videoradar-scope-pill-${s.id}`}
                        aria-pressed={isSelected}
                        onClick={() => setUniversalScope(s.id)}
                        className={`relative px-2.5 py-1 rounded-[6px] border font-body text-[11px] font-medium transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#123138] border-[#1D4D57] text-[#F3F5F7]'
                            : 'bg-[#13181E] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7]'
                        }`}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>

                {localPreview && localPreview.query === universalQuery.trim() && (
                  <div
                    data-testid="videoradar-local-preview-banner"
                    className="inline-flex flex-wrap items-center gap-2 rounded-[6px] border border-[#222B35] bg-[#13181E] px-2.5 py-1 text-[11px] text-[#8D99A6]"
                  >
                    <span className="font-mono tabular-nums text-[#F3F5F7]">
                      {localPreview.cachedCount} cached{' '}
                      {localPreview.cachedCount === 1 ? 'match' : 'matches'}
                    </span>
                    <button
                      type="button"
                      data-testid="videoradar-search-live-btn"
                      disabled={isLoadingInitial && activeMode === 'search'}
                      onClick={() =>
                        submitUniversalSearch(universalQuery, universalScope, {
                          live: true,
                        })
                      }
                      className="font-semibold text-[#E89D3C] hover:underline cursor-pointer"
                    >
                      Search Live Instagram
                    </button>
                  </div>
                )}
              </div>
            </form>

            {/* Fresh Mix Sort Pills & ↻ Shuffle */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                data-testid="videoradar-sort-pills"
                className="inline-flex flex-wrap items-center p-1 rounded-[8px] bg-[#13181E] border border-[#222B35] gap-1 max-w-full"
                role="group"
                aria-label="Feed sort order"
              >
                {PRIMARY_SORT_PILLS.map((pill) => {
                  const isSelected = sortBy === pill.value;
                  return (
                    <button
                      key={pill.value}
                      type="button"
                      data-testid={`videoradar-sort-pill-${pill.value}`}
                      aria-pressed={isSelected}
                      onClick={() => handleSortChange(pill.value)}
                      className={`relative px-2.5 py-1 rounded-[6px] font-body text-[11px] font-medium transition-colors duration-[120ms] whitespace-nowrap cursor-pointer ${
                        isSelected ? 'text-[#F3F5F7]' : 'text-[#8D99A6] hover:text-[#F3F5F7]'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="videoradar-sort-pill-bg"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-[6px] bg-[#123138] border border-[#1D4D57]"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1">
                        {pill.value === 'fresh_mix' && (
                          <Sparkles className="w-3 h-3 text-[#E89D3C]" />
                        )}
                        {pill.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                data-testid="videoradar-shuffle-btn"
                onClick={handleShuffleFreshMix}
                title="Reshuffle unseen mix from library (0 credits)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#13181E] border border-[#222B35] hover:border-[#E89D3C] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#E89D3C]" />
                <span>Shuffle</span>
              </button>

              {sortBy === 'fresh_mix' &&
                activeMode === 'feed' &&
                typeof unseenRemaining === 'number' && (
                  <span
                    data-testid="videoradar-unseen-badge"
                    className="font-mono text-[11px] text-[#38B27A] tabular-nums"
                  >
                    {unseenRemaining} unseen
                  </span>
                )}
            </div>
          </div>

          {/* Active Search Source Transparency Banner */}
          {activeMode === 'search' && activeSearchQuery && (
            <div
              data-testid="videoradar-active-search-bar"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-[8px] bg-[#123138]/75 border border-[#1D4D57] px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="font-body text-[12px] text-[#F3F5F7] truncate">
                  Search:{' '}
                  <strong className="text-[#E89D3C]">&ldquo;{activeSearchQuery}&rdquo;</strong>
                </span>
                {activeSearchMeta && (
                  <span
                    data-testid={
                      activeSearchMeta.source === 'local_cache'
                        ? 'videoradar-active-local-info'
                        : 'videoradar-active-live-info'
                    }
                    className={`inline-flex items-center gap-2 font-mono text-[11px] px-2.5 py-0.5 rounded-[4px] bg-[#0B0E11] border tabular-nums ${
                      activeSearchMeta.source === 'live_instagram'
                        ? 'border-[#38B27A]/50 text-[#38B27A]'
                        : 'border-[#222B35] text-[#8D99A6]'
                    }`}
                  >
                    {formatSearchSourceBannerText({
                      source: activeSearchMeta.source,
                      shownCount: reels.length,
                      totalMatching: activeSearchMeta.totalMatching,
                      query: activeSearchQuery,
                      newlyAddedCount: activeSearchMeta.newlyAddedCount,
                      livePageShown: activeSearchMeta.livePageShown,
                      liveCount: activeSearchMeta.liveCount,
                      localCount: activeSearchMeta.localCount,
                      lane: activeSearchMeta.lane,
                    })}
                  </span>
                )}
                {searchOriginRef.current === 'universal' && hasMoreSearch && (
                  <button
                    type="button"
                    data-testid="videoradar-pull-fresh-batch-btn"
                    disabled={isLoadingInitial || isLoadingMore}
                    onClick={() => {
                      if (reels.length > 0) {
                        void loadMore({ manual: true });
                      } else {
                        void executeUniversalSearch(activeSearchQuery, universalScope, {
                          live: true,
                          allowAutoLive: true,
                          laneState: laneStateRef.current,
                          excludeShortcodes: [],
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#0B0E11] border border-[#E89D3C]/70 hover:bg-[#E89D3C] text-[#E89D3C] hover:text-[#0B0E11] font-body text-[11px] font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {(isLoadingInitial || isLoadingMore) && (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    )}
                    <span>↻ Pull Fresh Batch</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="videoradar-back-to-fresh-mix-btn"
                  onClick={handleExitSearchMode}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[#F3F5F7] font-body text-[11px] font-medium cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Back to Fresh Mix</span>
                </button>
                <button
                  type="button"
                  data-testid="videoradar-save-search-niche-btn"
                  onClick={() => {
                    upsertSavedTopic(activeSearchQuery);
                    showToast(`Saved "${activeSearchQuery}" as a Niche Tab in your topic menu.`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#38B27A] text-[#38B27A] font-body text-[11px] font-medium cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Save as Niche Tab</span>
                </button>
              </div>
            </div>
          )}

          {/* Matched Creators Strip (Universal Search Creator matches) */}
          {activeSearchQuery && matchedCreators.length > 0 && (
            <div
              data-testid="videoradar-matched-creators-strip"
              className="flex items-center gap-2.5 overflow-x-auto pb-1 max-w-full"
            >
              {matchedCreators.map((c) => {
                const safeAvatar = getSafeR2MediaUrl(c.avatar_url);
                const handleLower = c.handle.toLowerCase();
                const isTracked = trackedHandlesSet.has(handleLower) || Boolean(c.is_tracked);
                const isPreviewing = previewingCreatorHandle === handleLower;
                const initials = c.handle.slice(0, 2).toUpperCase();
                const followerCount =
                  typeof c.followers === 'number' ? c.followers : c.followers_count || 0;
                const hasDistinctFullName =
                  Boolean(c.full_name) &&
                  c.full_name!.trim().toLowerCase() !== c.handle.trim().toLowerCase();
                return (
                  <div
                    key={c.handle}
                    className="shrink-0 flex items-center gap-2.5 rounded-[10px] border border-[#222B35] bg-[#13181E] px-3 py-2"
                  >
                    {safeAvatar ? (
                      <img
                        src={safeAvatar}
                        alt={`@${c.handle}`}
                        className="w-8 h-8 rounded-full object-cover border border-[#222B35] shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-[#123138] border border-[#1D4D57] flex items-center justify-center font-mono text-[11px] font-semibold text-[#F3F5F7] shrink-0">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0 max-w-[165px]">
                      <div className="font-body text-[12px] font-semibold text-[#F3F5F7] truncate">
                        @{c.handle}
                      </div>
                      <div className="font-mono text-[10px] text-[#8D99A6] truncate">
                        {hasDistinctFullName ? `${c.full_name} · ` : ''}
                        {followerCount > 0
                          ? `${formatCompactMetric(followerCount)} followers`
                          : 'Creator'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isPreviewing}
                        onClick={() => void handlePreviewCreatorReels(c.handle)}
                        className="px-2 py-1 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[11px] font-medium text-[#F3F5F7] disabled:opacity-50 cursor-pointer"
                      >
                        {isPreviewing ? 'Loading…' : 'Preview Reels'}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => void handleQuickToggleTrackCreator(c.handle, e)}
                        className={`px-2 py-1 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                          isTracked
                            ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                            : 'bg-[#0B0E11] border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7]'
                        }`}
                      >
                        {isTracked ? '✓ Tracking' : '+ Track'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Collapsible Filters & Sort Popover Drawer (when toggled) */}
        {showFiltersPanel && (
          <section className="bg-[#13181E] border border-[#222B35] rounded-[10px] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
                KEYWORD SEARCH
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8D99A6]" />
                <input
                  type="text"
                  value={keywordInput}
                  onChange={(e) => setKeywordInput(e.target.value)}
                  placeholder="Captions & titles…"
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] pl-8 pr-2.5 py-1.5 text-[12px] text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
                SORT ORDER
              </label>
              <select
                aria-label="Sort videos by"
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as ReelsFeedSortOption)}
                className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2.5 py-1.5 text-[12px] text-[#F3F5F7] focus:border-[#E89D3C] focus:outline-none"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
                OUTLIER RANGE (X)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={minOutlier}
                  onChange={(e) => setMinOutlier(e.target.value)}
                  placeholder="Min (2)"
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2 py-1.5 text-[12px] font-mono text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={maxOutlier}
                  onChange={(e) => setMaxOutlier(e.target.value)}
                  placeholder="Max"
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2 py-1.5 text-[12px] font-mono text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
                POSTED WITHIN
              </label>
              <select
                value={postedWithinDays === '' ? '' : String(postedWithinDays)}
                onChange={(e) => setPostedWithinDays(e.target.value ? Number(e.target.value) : '')}
                className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2.5 py-1.5 text-[12px] text-[#F3F5F7] focus:border-[#E89D3C] focus:outline-none"
              >
                {POSTED_WITHIN_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.days === '' ? '' : String(opt.days)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                  MIN ENGAGEMENT %
                </span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1 text-[11px] text-[#E89D3C] hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={minEngagement}
                  onChange={(e) => setMinEngagement(e.target.value)}
                  placeholder="Min %"
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2 py-1.5 text-[12px] font-mono text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={maxEngagement}
                  onChange={(e) => setMaxEngagement(e.target.value)}
                  placeholder="Max %"
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-2 py-1.5 text-[12px] font-mono text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />
              </div>
            </div>

            {displayedCreators.length > 0 && (
              <div className="sm:col-span-2 lg:col-span-5 pt-2 border-t border-[#222B35] flex flex-wrap items-center gap-1.5">
                <span className="font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] mr-1">
                  CHANNELS ({displayedCreators.length}):
                </span>
                {displayedCreators.slice(0, 18).map((c) => {
                  const handleLower = c.handle.toLowerCase();
                  const selected = selectedChannels.includes(handleLower);
                  return (
                    <span
                      key={c.handle}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                        selected
                          ? 'bg-[#123138] border-[#1D4D57] text-[#F3F5F7]'
                          : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleChannelSelection(c.handle)}
                        className="hover:text-[#F3F5F7] cursor-pointer"
                      >
                        @{c.handle}
                      </button>
                      {c.is_tracked && (
                        <button
                          type="button"
                          onClick={(e) => void handleUntrackChannel(e, c.handle)}
                          aria-label={`Untrack @${c.handle}`}
                          className="text-[#8D99A6] hover:text-[#E04F4F] cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Inline Toast */}
        {toastMessage && (
          <div className="flex items-center justify-between rounded-[10px] border border-[#1D4D57] bg-[#123138] px-4 py-2 text-[12px] text-[#F3F5F7]">
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 4-Column 9:16 Video Grid (20px gap) */}
        {shouldRenderVideoRadarSkeletons(isLoadingInitial, reels.length) ? (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="overflow-hidden rounded-[10px] border border-[#222B35] bg-[#13181E]"
              >
                <div className="aspect-[9/16] w-full shimmer-skeleton" />
                <div className="p-3 space-y-2">
                  <div className="h-3.5 w-4/5 shimmer-skeleton rounded" />
                  <div className="h-3 w-1/2 shimmer-skeleton rounded" />
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#222B35]">
                    <div className="h-6 shimmer-skeleton rounded" />
                    <div className="h-6 shimmer-skeleton rounded" />
                    <div className="h-6 shimmer-skeleton rounded" />
                  </div>
                </div>
              </div>
            ))}
          </section>
        ) : reels.length === 0 && backendUnconfigured ? (
          <div className="rounded-[10px] border border-[#222B35] bg-[#13181E] p-8 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#222B35] bg-[#0B0E11] text-[#E89D3C]">
              <Film className="h-5 w-5" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[#F3F5F7]">
              Connect your Reels Database Secrets
            </h3>
            <p className="mt-2 mx-auto max-w-md text-[13px] leading-relaxed text-[#8D99A6]">
              {feedError ||
                'Add SUPABASE_SECRET_KEY, SCRAPECREATORS_API_KEY, and Cloudflare R2 credentials in Settings to enable instant cross-user Reels discovery.'}
            </p>
            <button
              type="button"
              onClick={() => void fetchFeed()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] hover:border-[#E89D3C] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry connection
            </button>
          </div>
        ) : reels.length === 0 && feedError ? (
          <div className="rounded-[10px] border border-[#E04F4F]/40 bg-[#13181E] p-6 text-center">
            <p className="text-[13px] font-medium text-[#E04F4F]">{feedError}</p>
            <button
              type="button"
              onClick={() => void fetchFeed()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] px-3.5 py-1.5 text-[12px] font-medium text-[#F3F5F7] hover:border-[#E89D3C] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </button>
          </div>
        ) : reels.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[#222B35] bg-[#13181E] p-10 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#222B35] bg-[#0B0E11] text-[#8D99A6]">
              <Film className="h-5 w-5" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[#F3F5F7]">
              {activeSearchQuery && matchedCreators.length > 0
                ? `${matchedCreators.length} creator ${matchedCreators.length === 1 ? 'profile' : 'profiles'} matched above`
                : activeSearchQuery
                  ? `No Reels found for "${activeSearchQuery}"`
                  : activeTab === 'vault'
                    ? 'Your Vault is empty'
                    : activeTab === 'tracked'
                      ? 'No tracked channels yet'
                      : hasActiveFilters
                        ? 'No Reels match those filters'
                        : 'Start building your Reels research feed'}
            </h3>
            <p className="mt-1.5 mx-auto max-w-md text-[13px] text-[#8D99A6]">
              {activeSearchQuery && matchedCreators.length > 0
                ? 'Click Preview Reels on any creator card above to load their Instagram Reels, or run a live topic search.'
                : activeSearchQuery
                  ? 'Try a broader keyword, switch search scope, or return to your Fresh Mix feed.'
                  : activeTab === 'vault'
                    ? 'Save standout Reels from VideoRadar, paste an Instagram Reel link, or sync DMs from @youtumaxapp.'
                    : activeTab === 'tracked'
                      ? 'Track any public Instagram creator to automatically score every Reel against their channel median.'
                      : hasActiveFilters
                        ? 'Try lowering the view floor pill or resetting filters.'
                        : 'Click Batch New Videos, add a new niche topic, or paste a single Reel URL.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {activeMode === 'search' && activeSearchQuery && searchOriginRef.current === 'universal' && (
                <button
                  type="button"
                  onClick={() =>
                    void executeUniversalSearch(activeSearchQuery, universalScope, {
                      live: true,
                      allowAutoLive: true,
                      livePage: 1,
                      laneState: laneStateRef.current,
                      excludeShortcodes: [],
                    })
                  }
                  disabled={isLoadingInitial}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5" />
                  Pull Next Batch from Instagram
                </button>
              )}
              {activeSearchQuery && (
                <button
                  type="button"
                  onClick={handleExitSearchMode}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#123138] border border-[#1D4D57] hover:border-[#E89D3C] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Fresh Mix
                </button>
              )}
              {minViews !== '' && (
                <button
                  type="button"
                  onClick={() => handleMinViewsChange('')}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] cursor-pointer"
                >
                  Show All Views
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset filters
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleBatchNewVideos()}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 cursor-pointer"
              >
                <Compass className="h-3.5 w-3.5" />
                Batch New Videos
              </button>
              <button
                type="button"
                onClick={() => setShowTrackChannelModal(true)}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#1D4D57] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                + Track Channel
              </button>
              <button
                type="button"
                onClick={() => setShowAddUrlModal(true)}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#1D4D57] px-4 py-2 text-[12px] font-medium text-[#F3F5F7] cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                + Add URL
              </button>
            </div>
          </div>
        ) : (
          <>
            <section
              aria-label="Outlier Reels Grid"
              data-testid="videoradar-reels-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5"
            >
              <AnimatePresence mode="popLayout">
                {reels.map((reel, cardIdx) => {
                  const rawSafeThumb =
                    getSafeR2MediaUrl(reel.thumb_r2_url) ||
                    getSafeStreamProxyUrl(reel.thumb_proxy_url) ||
                    `/api/reels/${encodeURIComponent(reel.shortcode)}/thumb`;
                  const safeThumb =
                    rawSafeThumb && !failedThumbCodes[reel.shortcode] ? rawSafeThumb : null;
                  const handleLower = (reel.creator_handle || '').toLowerCase();
                  const creator = creatorsByHandle.get(handleLower);
                  const isTracked =
                    trackedHandlesSet.has(handleLower) || Boolean(creator?.is_tracked);
                  const trendOnly = isTrendOnlyOutlier(reel.outlier_score);
                  const addedBoard = Boolean(addedToBoardCodes[reel.shortcode]);

                  return (
                    <motion.article
                      key={reel.shortcode}
                      layout
                      ref={(node) => {
                        if (node) {
                          cardRefsMap.current.set(reel.shortcode, node);
                        } else {
                          cardRefsMap.current.delete(reel.shortcode);
                        }
                      }}
                      data-shortcode={reel.shortcode}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      transition={{
                        duration: 0.25,
                        delay: Math.min(cardIdx, 11) * 0.028,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      onClick={() => openReelModal(reel)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openReelModal(reel);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      className="group bg-[#13181E]/95 border border-[#222B35] hover:border-[#E89D3C]/70 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_rgba(0,0,0,0.4)] rounded-[10px] overflow-hidden flex flex-col transition-all duration-200 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#E89D3C]"
                    >
                      {/* 9:16 Cover */}
                      <div className="relative aspect-[9/16] bg-[#0B0E11] overflow-hidden">
                        {safeThumb ? (
                          <img
                            src={safeThumb}
                            alt={reel.title}
                            loading="lazy"
                            decoding="async"
                            onError={() =>
                              setFailedThumbCodes((prev) =>
                                prev[reel.shortcode] ? prev : { ...prev, [reel.shortcode]: true }
                              )
                            }
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#161D26] via-[#10151C] to-[#0B0E11] px-4 text-center">
                            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#222B35] bg-[#13181E]/90">
                              <Film className="h-5 w-5 text-[#8D99A6]" />
                            </div>
                            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#5B6773]">
                              @{reel.creator_handle}
                            </span>
                          </div>
                        )}

                        {/* Top-left Outlier Badge + NEW Live Pull Badge */}
                        <div className="absolute top-3 left-3 flex items-center gap-1.5 z-10">
                          <span
                            className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-medium tabular-nums ${
                              trendOnly
                                ? 'bg-[#123138] border border-[#1D4D57] text-[#F3F5F7]'
                                : 'bg-[#E89D3C] text-[#0B0E11]'
                            }`}
                          >
                            {trendOnly
                              ? 'TREND'
                              : `${formatOutlierMultiplier(reel.outlier_score)} OUTLIER`}
                          </span>
                          {newShortcodes[reel.shortcode] && (
                            <span
                              data-testid={`videoradar-new-badge-${reel.shortcode}`}
                              className="px-2 py-0.5 rounded-full bg-[#38B27A] text-[#0B0E11] font-mono text-[10px] font-bold tracking-[0.04em]"
                            >
                              NEW
                            </span>
                          )}
                        </div>

                        {/* Top-right Glass Action Buttons */}
                        <div className="absolute top-3 right-3 flex items-center gap-1 z-10">
                          <button
                            type="button"
                            data-testid={`videoradar-skip-btn-${reel.shortcode}`}
                            onClick={(e) => void handleSkipReel(e, reel)}
                            aria-label={`Hide and skip ${reel.title}`}
                            title="Hide / Skip"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] border bg-[#0B0E11]/85 border-[#222B35] text-[#8D99A6] hover:text-[#E04F4F] hover:border-[#E04F4F]/60 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-all duration-[120ms] cursor-pointer"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => void handleQuickVaultToggle(e, reel)}
                            aria-label={reel.vault_saved ? 'Remove from Vault' : 'Save to Vault'}
                            title={reel.vault_saved ? 'Saved in Vault' : 'Save to Vault'}
                            className={`inline-flex items-center justify-center w-7 h-7 rounded-[6px] border transition-colors duration-[120ms] cursor-pointer ${
                              reel.vault_saved
                                ? 'bg-[#123138] border-[#E89D3C] text-[#E89D3C]'
                                : 'bg-[#0B0E11]/85 border-[#222B35] text-[#F3F5F7] hover:border-[#E89D3C]'
                            }`}
                          >
                            {reel.vault_saved ? (
                              <BookmarkCheck className="w-3.5 h-3.5" />
                            ) : (
                              <Bookmark className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => void handleQuickAddToBoard(e, reel)}
                            className={`inline-flex items-center px-2 h-7 rounded-[6px] border font-mono text-[11px] font-medium transition-colors duration-[120ms] cursor-pointer ${
                              addedBoard
                                ? 'bg-[#123138] border-[#38B27A] text-[#38B27A]'
                                : 'bg-[#0B0E11]/85 border-[#222B35] text-[#F3F5F7] hover:border-[#E89D3C]'
                            }`}
                          >
                            {addedBoard ? '✓ Board' : '+ Board'}
                          </button>
                          <LinkToAgentButton
                            variant="icon"
                            testId={`radar-link-agent-${reel.shortcode}`}
                            asset={{
                              id: reel.shortcode,
                              type: 'reel',
                              title: reel.title || `@${reel.creator_handle}`,
                              subtitle: `@${reel.creator_handle}${reel.views ? ` · ${formatCompactMetric(reel.views)} views` : ''}`,
                              shortcode: reel.shortcode,
                              thumbnail_url: `/api/reels/${encodeURIComponent(reel.shortcode)}/thumb`,
                              payload: {
                                creator_handle: reel.creator_handle,
                                caption: reel.caption,
                                views: reel.views,
                                outlier_score: reel.outlier_score,
                                transcript: reel.transcript,
                                ai_breakdown: reel.ai_breakdown,
                              },
                            }}
                          />
                        </div>

                        {/* Center Dark-Glass Play Button */}
                        <span
                          aria-hidden="true"
                          className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 absolute inset-0 m-auto w-12 h-12 rounded-full bg-[#0B0E11]/85 border border-[#222B35] group-hover:border-[#E89D3C] text-[#F3F5F7] flex items-center justify-center transition-opacity duration-[120ms]"
                        >
                          <Play className="w-4 h-4 fill-[#F3F5F7]" />
                        </span>
                      </div>

                      {/* Clean Dark Footer */}
                      <div className="p-3 flex flex-col gap-2">
                        <h2
                          className="font-body text-[13px] leading-[18px] font-semibold text-[#F3F5F7] truncate"
                          title={reel.title}
                        >
                          {reel.title}
                        </h2>

                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-body text-[12px] text-[#8D99A6] truncate"
                            title={`@${reel.creator_handle}`}
                          >
                            @{reel.creator_handle} · {formatRelativeReelAge(reel.posted_at)}
                          </span>
                          {reel.creator_handle && reel.creator_handle !== 'unknown' && (
                            <button
                              type="button"
                              onClick={(e) =>
                                void handleQuickToggleTrackCreator(reel.creator_handle, e)
                              }
                              data-testid={`card-track-creator-${reel.creator_handle}`}
                              className={`px-2.5 py-0.5 rounded-full border font-body text-[11px] font-medium shrink-0 transition-colors duration-[120ms] cursor-pointer ${
                                isTracked
                                  ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                                  : 'bg-[#0B0E11] border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7]'
                              }`}
                            >
                              {isTracked ? '✓ Tracking' : '+ Track'}
                            </button>
                          )}
                        </div>

                        <div className="pt-2 border-t border-[#222B35] grid grid-cols-3 gap-1 font-mono text-[11px] tabular-nums">
                          <div className="flex flex-col">
                            <span className="text-[#8D99A6]">VIEWS</span>
                            <span className="text-[#F3F5F7]">
                              {formatCompactMetric(reel.views)}
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[#8D99A6]">ENG</span>
                            <span className="text-[#F3F5F7]">
                              {formatEngagementPercent(reel.engagement_rate, reel.views)}
                            </span>
                          </div>
                          <div className="flex flex-col text-right">
                            <span className="text-[#8D99A6]">OUTLIER</span>
                            <span className="text-[#E89D3C]">
                              {formatOutlierMultiplier(reel.outlier_score)}
                            </span>
                          </div>
                        </div>

                        {/* 1-Click Connective Tissue: Save to Vault + Adapt/Build in Studio */}
                        <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            data-testid={`reel-save-vault-btn-${reel.shortcode}`}
                            onClick={(e) => void handleQuickVaultToggle(e, reel)}
                            className={`inline-flex items-center justify-center gap-1 min-h-[38px] px-2 rounded-lg border text-[11px] font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                              reel.vault_saved
                                ? 'bg-amber-500/12 border-amber-500/45 text-amber-300'
                                : 'bg-[#0B0D10] border-white/[0.08] text-[#D4D4D8] hover:border-amber-500/40 hover:text-[#F8FAFC]'
                            }`}
                          >
                            {reel.vault_saved ? (
                              <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Bookmark className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="truncate">
                              {reel.vault_saved ? 'Saved' : 'Save to Vault'}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`reel-adapt-studio-btn-${reel.shortcode}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onAdaptInStudio) {
                                onAdaptInStudio(reel);
                              } else {
                                void handleQuickAddToBoard(e, reel);
                              }
                            }}
                            className="inline-flex items-center justify-center gap-1 min-h-[38px] px-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-[11px] font-semibold whitespace-nowrap truncate transition-colors cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {activeTab === 'vault' ? 'Build in Studio' : 'Adapt in Studio'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </AnimatePresence>
            </section>

            {/* Endless Waterfall / Two-Stage Infinite-Scroll Sentinel & Footer */}
            <footer
              ref={loadMoreSentinelRef}
              data-testid="videoradar-infinite-scroll-sentinel"
              className="h-12 pt-4 pb-4 flex flex-wrap items-center justify-center gap-3 text-center"
            >
              {isLoadingMore ? (
                <div className="inline-flex items-center gap-2 rounded-[6px] border border-[#222B35] bg-[#13181E] px-4 py-2 text-[12px] text-[#F3F5F7]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E89D3C]" />
                  <span>
                    {activeMode === 'search' || loadingMoreStage === 'live'
                      ? 'Pulling next batch from Instagram...'
                      : 'Loading more videos...'}
                  </span>
                </div>
              ) : (activeMode === 'search' ? hasMoreSearch : hasMoreLocal || canFetchMoreLive) ? (
                <>
                  <span className="font-mono text-[11px] text-[#8D99A6] tabular-nums">
                    {activeMode === 'search'
                      ? searchEmptyNeedsClick
                        ? `Showing ${reels.length} videos · No new matches in last filtered pass`
                        : `Showing ${reels.length} videos · Live Instagram waterfall active`
                      : hasMoreLocal
                        ? `Showing ${reels.length} of ${totalMatching || reels.length} videos`
                        : `Showing ${reels.length} videos · Live Instagram ready`}
                  </span>
                  <button
                    type="button"
                    data-testid="videoradar-load-more-btn"
                    onClick={() => void loadMore({ manual: true })}
                    className={`inline-flex items-center gap-1.5 rounded-[6px] border px-3.5 py-1.5 font-body text-[12px] font-medium transition-colors cursor-pointer ${
                      activeMode === 'search' && searchEmptyNeedsClick
                        ? 'border-[#E89D3C] bg-[#123138] text-[#E89D3C] hover:bg-[#E89D3C] hover:text-[#0B0E11]'
                        : 'border-[#222B35] bg-[#13181E] hover:border-[#E89D3C] text-[#E89D3C]'
                    }`}
                  >
                    {activeMode === 'search'
                      ? 'Pull Next Batch from Instagram'
                      : 'Load More Videos'}
                  </button>
                </>
              ) : (
                <div
                  data-testid="videoradar-caught-up-footer"
                  className="inline-flex flex-wrap items-center justify-center gap-3"
                >
                  <span className="font-mono text-[11px] text-[#8D99A6] tabular-nums">
                    Reached end of results · Showing {reels.length} videos
                  </span>
                  {activeTab !== 'vault' && (
                    <button
                      type="button"
                      data-testid="videoradar-try-fresh-pull-btn"
                      onClick={handleFreshPullRetry}
                      className="inline-flex items-center gap-1 rounded-[6px] border border-[#222B35] bg-[#13181E] hover:border-[#E89D3C] px-3 py-1 font-body text-[11px] font-medium text-[#E89D3C] transition-colors cursor-pointer"
                    >
                      ↻ Try Fresh Pull
                    </button>
                  )}
                </div>
              )}
            </footer>
          </>
        )}
      </main>

      {/* Native HTML5 Video Player + Analyzer Modal */}
      <ReelNativePlayerModal
        reel={activeReel}
        creator={activeReel ? creatorsByHandle.get(activeReel.creator_handle.toLowerCase()) || null : null}
        isCreatorTracked={
          activeReel ? trackedHandlesSet.has(activeReel.creator_handle.toLowerCase()) : false
        }
        onToggleTrackCreator={(handle) => void handleQuickToggleTrackCreator(handle)}
        onClose={() => setActiveReel(null)}
        onReelUpdated={handleReelUpdated}
        onDissectIntoScript={onDissectReelIntoScript}
        onSendToVideoAnalyzer={onSendReelToVideoAnalyzer}
        onSendToBoardAgent={onSendReelToBoardAgent}
        onAddReelToBoard={onAddReelToBoard}
        onNavigatePrev={
          activeReelIndex > 0 ? () => openReelModal(reels[activeReelIndex - 1]) : undefined
        }
        onNavigateNext={
          activeReelIndex >= 0 && activeReelIndex < reels.length - 1
            ? () => openReelModal(reels[activeReelIndex + 1])
            : undefined
        }
        userId={userId}
      />

      {/* New Topic / Scout Niche Modal */}
      {showScoutNicheModal && (
        <OverlayPortal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0E11]/80 backdrop-blur-sm p-4"
            onClick={() => !isScoutingNiche && setShowScoutNicheModal(false)}
          >
            <div
              className="w-full max-w-md rounded-[12px] border border-[#222B35] bg-[#13181E] p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-title text-[15px] font-semibold text-[#F3F5F7]">
                  Add Niche Topic &amp; Scout
                </h3>
                <button
                  type="button"
                  onClick={() => !isScoutingNiche && setShowScoutNicheModal(false)}
                  className="rounded-[6px] p-1 text-[#8D99A6] hover:bg-[#0B0E11] hover:text-[#F3F5F7] cursor-pointer"
                  aria-label="Close scout topic modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[12px] text-[#8D99A6]">
                Discover breakout high-view Reels for a topic. Protected by a 12-hour niche cooldown so your library stays fast.
              </p>

              {(() => {
                const inputKey = normalizeNicheKey(nicheScoutInput);
                const matchesProfileCooldown =
                  Boolean(inputKey) &&
                  Boolean(radarStatus?.nicheKey) &&
                  inputKey === radarStatus?.nicheKey &&
                  (radarStatus?.cooldownRemainingMs || 0) > 0;
                const cooldownText = formatCooldownLabel(radarStatus?.cooldownRemainingMs || 0);
                return (
                  <form className="mt-4 space-y-3" onSubmit={handleScoutNiche}>
                    <input
                      type="text"
                      value={nicheScoutInput}
                      onChange={(e) => setNicheScoutInput(e.target.value)}
                      placeholder="e.g. Cinematic Filmmaking, AI Founders, Specialty Coffee"
                      autoFocus
                      className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-[13px] text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                    />

                    {matchesProfileCooldown && (
                      <div className="flex items-center gap-2 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-[12px] text-[#F3F5F7]">
                        <Clock className="h-3.5 w-3.5 shrink-0 text-[#E89D3C]" />
                        <span>
                          Cooldown active for this niche ({cooldownText} left). Existing library videos are ready below.
                        </span>
                      </div>
                    )}

                    {nicheModalError && (
                      <p className="text-[12px] text-[#E04F4F]">{nicheModalError}</p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowScoutNicheModal(false)}
                        disabled={isScoutingNiche}
                        className="rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3.5 py-2 text-[12px] font-medium text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isScoutingNiche || matchesProfileCooldown}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        {isScoutingNiche ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Scouting…</span>
                          </>
                        ) : matchesProfileCooldown ? (
                          <>
                            <Clock className="h-3.5 w-3.5" />
                            <span>Cooldown ({cooldownText})</span>
                          </>
                        ) : (
                          <>
                            <Compass className="h-3.5 w-3.5" />
                            <span>Scout Topic</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                );
              })()}
            </div>
          </div>
        </OverlayPortal>
      )}

      {/* Track Channel Modal */}
      {showTrackChannelModal && (
        <OverlayPortal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0E11]/80 backdrop-blur-sm p-4"
            onClick={() => !isSyncingChannel && setShowTrackChannelModal(false)}
          >
            <div
              className="w-full max-w-md rounded-[12px] border border-[#222B35] bg-[#13181E] p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-title text-[15px] font-semibold text-[#F3F5F7]">
                  Track Instagram Channel
                </h3>
                <button
                  type="button"
                  onClick={() => !isSyncingChannel && setShowTrackChannelModal(false)}
                  className="rounded-[6px] p-1 text-[#8D99A6] hover:bg-[#0B0E11] hover:text-[#F3F5F7] cursor-pointer"
                  aria-label="Close track channel modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[12px] text-[#8D99A6]">
                Enter any public Instagram creator handle or profile link to mirror covers and score outliers against their channel median.
              </p>

              <form
                className="mt-4 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleTrackChannel(channelHandleInput, false);
                }}
              >
                <input
                  type="text"
                  value={channelHandleInput}
                  onChange={(e) => setChannelHandleInput(e.target.value)}
                  placeholder="@kallaway or https://instagram.com/kallaway"
                  autoFocus
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-[13px] text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />

                {channelModalError && (
                  <p className="text-[12px] text-[#E04F4F]">{channelModalError}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowTrackChannelModal(false)}
                    disabled={isSyncingChannel}
                    className="rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3.5 py-2 text-[12px] font-medium text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSyncingChannel}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 disabled:opacity-60 cursor-pointer"
                  >
                    {isSyncingChannel ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Syncing Reels…</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Track &amp; Sync</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </OverlayPortal>
      )}

      {/* Add Video URL Modal */}
      {showAddUrlModal && (
        <OverlayPortal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0E11]/80 backdrop-blur-sm p-4"
            onClick={() => !isIngestingUrl && setShowAddUrlModal(false)}
          >
            <div
              className="w-full max-w-md rounded-[12px] border border-[#222B35] bg-[#13181E] p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-title text-[15px] font-semibold text-[#F3F5F7]">
                  Add Instagram Reel URL
                </h3>
                <button
                  type="button"
                  onClick={() => !isIngestingUrl && setShowAddUrlModal(false)}
                  className="rounded-[6px] p-1 text-[#8D99A6] hover:bg-[#0B0E11] hover:text-[#F3F5F7] cursor-pointer"
                  aria-label="Close add video URL modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[12px] text-[#8D99A6]">
                Paste any Instagram Reel link—including mobile <code className="text-[#F3F5F7]">/share/</code> links. Both HD MP4 and cover are cached to your Vault.
              </p>

              <form className="mt-4 space-y-3" onSubmit={handleIngestUrl}>
                <input
                  type="url"
                  value={reelUrlInput}
                  onChange={(e) => setReelUrlInput(e.target.value)}
                  placeholder="https://www.instagram.com/reel/... or /share/reel/..."
                  autoFocus
                  className="w-full rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-[13px] text-[#F3F5F7] placeholder:text-[#8D99A6] focus:border-[#E89D3C] focus:outline-none"
                />

                {urlModalError && (
                  <p className="text-[12px] text-[#E04F4F]">{urlModalError}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddUrlModal(false)}
                    disabled={isIngestingUrl}
                    className="rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3.5 py-2 text-[12px] font-medium text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isIngestingUrl}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 disabled:opacity-60 cursor-pointer"
                  >
                    {isIngestingUrl ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Mirroring HD Video…</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" />
                        <span>Save &amp; Play</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </OverlayPortal>
      )}
    </div>
  );
};
