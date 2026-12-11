import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LinkToAgentButton } from './LinkToAgentButton';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Clock,
  Compass,
  EyeOff,
  Film,
  Info,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { aiFetch } from '../utils/aiClientUtils';
import { OverlayPortal } from './OverlayPortal';
import { ReelNativePlayerModal } from './ReelNativePlayerModal';
import {
  registerVideoDetailsRestoreHandler,
  subscribePauseInlineFeedVideos,
  type MinimizedReelModalTab,
} from '../utils/minimizedReelModalStore';
import { VideoRadarInlineMedia } from './videoradar/VideoRadarInlineMedia';
import { VideoRadarFiltersDrawer } from './videoradar/VideoRadarFiltersDrawer';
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
  countActiveVideoRadarFilters,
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
  type VideoRadarFeedMode,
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
  nicheKeywords?: string[];
  isProfileHydrating?: boolean;
  radarProfileRevision?: number;
  userId?: string;
  initialReelShortcode?: string | null;
  onConsumeInitialReelShortcode?: () => void;
  initialSearchQuery?: string | null;
  onConsumeInitialSearchQuery?: () => void;
  pinReelHighlightTick?: number;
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

function getSavedTopicsStorageKey(userId?: string): string {
  const cleanUid = String(userId || '').trim();
  if (!cleanUid || cleanUid === 'local-user') {
    return `${SAVED_TOPICS_STORAGE_KEY}:guest`;
  }
  return `${SAVED_TOPICS_STORAGE_KEY}:${cleanUid}`;
}

function loadSavedTopics(userId?: string): SavedRadarTopic[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getSavedTopicsStorageKey(userId));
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

function persistSavedTopics(topics: SavedRadarTopic[], userId?: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(getSavedTopicsStorageKey(userId), JSON.stringify(topics));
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
  nicheKeywords = [],
  isProfileHydrating = false,
  radarProfileRevision = 0,
  userId = 'local-user',
  initialReelShortcode = null,
  onConsumeInitialReelShortcode,
  initialSearchQuery = null,
  onConsumeInitialSearchQuery,
  pinReelHighlightTick = 0,
  onDissectReelIntoScript,
  onSendReelToVideoAnalyzer,
  onSendReelToBoardAgent,
  onAddReelToBoard,
  onAdaptInStudio,
}) => {
  const [feedMode, setFeedMode] = useState<VideoRadarFeedMode>(
    initialMode === 'tracked' ? 'for_you' : 'discover'
  );
  const [activeTab, setActiveTab] = useState<ReelsFeedTabOption>(
    initialMode === 'vault' ? 'vault' : initialMode === 'tracked' ? 'tracked' : 'all'
  );
  const [activeNicheLabel, setActiveNicheLabel] = useState<string>('');
  const [profileHydrationBypassed, setProfileHydrationBypassed] = useState<boolean>(false);
  const [savedTopics, setSavedTopics] = useState<SavedRadarTopic[]>(() => loadSavedTopics(userId));
  const [highlightFirstAdapt, setHighlightFirstAdapt] = useState<boolean>(false);
  const [showPinReelHint, setShowPinReelHint] = useState<boolean>(false);
  const getWorkspaceScrollRoot = (): HTMLElement | null =>
    typeof document !== 'undefined'
      ? document.querySelector<HTMLElement>('[data-workspace-scroll-container="true"]')
      : null;
  const sessionSeenDiscoverShortcodesRef = useRef<Set<string>>(new Set());
  const lastRadarProfileRevisionRef = useRef<number>(radarProfileRevision);
  const autoSeededNicheKeyRef = useRef<string>('');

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

  // Active player modal, inline single-video feed playback & cover error tracking
  const [activeReel, setActiveReel] = useState<GlobalReelItem | null>(null);
  const [modalRestoreState, setModalRestoreState] = useState<{
    tab: MinimizedReelModalTab;
    scrollTop: number;
  }>({ tab: 'breakdown', scrollTop: 0 });
  const [playingReelId, setPlayingReelId] = useState<string | null>(null);
  const [inlineMuted, setInlineMuted] = useState<boolean>(true);
  const [failedThumbCodes, setFailedThumbCodes] = useState<Record<string, boolean>>({});

  const handleToggleInlinePlay = useCallback((shortcode: string) => {
    setPlayingReelId((prev) => (prev === shortcode ? null : shortcode));
  }, []);

  const handleAutoPauseInline = useCallback((shortcode: string) => {
    setPlayingReelId((prev) => (prev === shortcode ? null : prev));
  }, []);

  const handleToggleInlineMute = useCallback(() => {
    setInlineMuted((prev) => !prev);
  }, []);

  const handleThumbError = useCallback((shortcode: string) => {
    setFailedThumbCodes((prev) => (prev[shortcode] ? prev : { ...prev, [shortcode]: true }));
  }, []);

  // Pause inline playback when switching VideoRadar views or feed modes
  useEffect(() => {
    setPlayingReelId(null);
  }, [activeTab, feedMode]);

  useEffect(() => {
    const unsubPause = subscribePauseInlineFeedVideos(() => {
      setPlayingReelId(null);
    });
    const unsubRestore = registerVideoDetailsRestoreHandler('videoradar', (snapshot) => {
      setPlayingReelId(null);
      setModalRestoreState({
        tab: snapshot.activeTab,
        scrollTop: snapshot.savedScrollTop,
      });
      setActiveReel(snapshot.reel);
    });
    return () => {
      unsubPause();
      unsubRestore();
    };
  }, []);

  // Failsafe timer so waiting for Creator DNA hydration never stalls the feed if cloud is slow
  useEffect(() => {
    if (!isProfileHydrating) {
      setProfileHydrationBypassed(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setProfileHydrationBypassed(true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [isProfileHydrating]);

  const waitingForProfileNiche =
    initialMode === 'feed' && isProfileHydrating && !profileHydrationBypassed;

  const normalizedNicheKeywordsKey = useMemo(
    () => nicheKeywords.map((k) => k.trim()).filter(Boolean).slice(0, 16).join('|'),
    [nicheKeywords]
  );

  // Reset per-session Discover exclusions whenever user or active niche changes
  useEffect(() => {
    sessionSeenDiscoverShortcodesRef.current.clear();
  }, [userId, activeNicheLabel, defaultNicheLabel]);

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
  const filtersToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const viewedSentRef = useRef<Set<string>>(new Set());
  const pendingImpressionsRef = useRef<Map<string, ReelInteractionType>>(new Map());
  const dwellTimersRef = useRef<Map<string, number>>(new Map());
  const cardRefsMap = useRef<Map<string, HTMLElement>>(new Map());

  const prevUserIdRef = useRef<string>(userId);

  useEffect(() => {
    setActiveTab(initialMode === 'vault' ? 'vault' : initialMode === 'tracked' ? 'tracked' : 'all');
  }, [initialMode]);

  // Strict cross-account isolation: VideoRadar stays mounted across auth transitions,
  // so immediately wipe in-memory tracked state & abort stale requests whenever `userId` changes.
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    requestIdRef.current += 1;
    abortControllerRef.current?.abort();
    setTrackedHandles([]);
    setCreators([]);
    setMatchedCreators([]);
    setSelectedChannels([]);
    setActiveReel(null);
    setPlayingReelId(null);
    setRadarStatus(null);
    setReels([]);
    reelsRef.current = [];
    setSavedTopics(loadSavedTopics(userId));
  }, [userId]);

  // Spotlight Card 0's "Adapt in Studio" CTA when triggered from First Video "2. Pin 1 Reel ->"
  useEffect(() => {
    if (!pinReelHighlightTick) return;
    setHighlightFirstAdapt(true);
    setShowPinReelHint(true);

    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const firstCardEl = document.querySelector<HTMLElement>(
          '[data-videoradar-first-card="true"]'
        );
        const prefersReduced =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        firstCardEl?.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        });
      });
    });

    const highlightTimer = window.setTimeout(() => {
      setHighlightFirstAdapt(false);
    }, 2500);

    const hintTimer = window.setTimeout(() => {
      setShowPinReelHint(false);
    }, 5000);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(highlightTimer);
      window.clearTimeout(hintTimer);
    };
  }, [pinReelHighlightTick]);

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
        persistSavedTopics(nextList, userId);
        return nextList;
      });
    },
    [userId]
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
    (
      offsetVal: number,
      limitVal: number = FEED_PAGE_SIZE,
      opts?: { excludeShortcodes?: string[] }
    ) => {
      const qs = new URLSearchParams();
      const effectiveFeedMode: VideoRadarFeedMode =
        initialMode === 'feed' ? feedMode : activeTab === 'tracked' ? 'for_you' : 'discover';
      const effectiveTabForQuery: ReelsFeedTabOption =
        initialMode === 'vault'
          ? 'vault'
          : effectiveFeedMode === 'for_you'
            ? 'tracked'
            : activeTab;
      qs.set('tab', effectiveTabForQuery);
      if (initialMode === 'feed') {
        qs.set('feed_mode', effectiveFeedMode);
      }

      if (effectiveTabForQuery === 'all') {
        const explicitTopic = activeNicheLabel.trim();
        const profileNiche = (radarStatus?.nicheLabel || defaultNicheLabel || '').trim();
        const effectiveNiche = explicitTopic || profileNiche;
        if (effectiveNiche) {
          const canonicalKey = normalizeNicheKey(effectiveNiche);
          if (canonicalKey) qs.set('nicheKey', canonicalKey);
        }
        if (!explicitTopic && normalizedNicheKeywordsKey) {
          qs.set(
            'niche_keywords',
            normalizedNicheKeywordsKey
              .split('|')
              .map((k) => k.trim())
              .filter(Boolean)
              .slice(0, 16)
              .join(',')
          );
          qs.set('profileFallback', '1');
        }
        if (opts?.excludeShortcodes && opts.excludeShortcodes.length > 0) {
          qs.set('exclude_shortcodes', opts.excludeShortcodes.slice(0, 120).join(','));
        }
      }

      if (selectedChannels.length > 0) qs.set('channels', selectedChannels.join(','));
      if (minOutlier.trim()) qs.set('minOutlier', minOutlier.trim());
      if (maxOutlier.trim()) qs.set('maxOutlier', maxOutlier.trim());
      const isDiscoveryView = effectiveTabForQuery === 'all' && selectedChannels.length === 0;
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
      initialMode,
      feedMode,
      activeTab,
      activeNicheLabel,
      defaultNicheLabel,
      radarStatus?.nicheLabel,
      normalizedNicheKeywordsKey,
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
      setPlayingReelId(null);
      setModalRestoreState({ tab: 'breakdown', scrollTop: 0 });
      setActiveReel(reel);
      queueImpression(reel.shortcode, 'played');
      void flushImpressions();
    },
    [queueImpression, flushImpressions]
  );

  const fetchFeed = useCallback(
    async (opts?: { silent?: boolean; excludeSessionSeen?: boolean }) => {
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
      const isForYouMode = initialMode === 'feed' && feedMode === 'for_you';
      setCanFetchMoreLive(activeTab !== 'vault' && !isForYouMode);
      try {
        const excludeList =
          opts?.excludeSessionSeen && initialMode === 'feed' && feedMode === 'discover'
            ? Array.from(sessionSeenDiscoverShortcodesRef.current).slice(-120)
            : undefined;
        const qs = buildFeedQueryParams(0, FEED_PAGE_SIZE, {
          excludeShortcodes: excludeList,
        });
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
        reelsRef.current = loadedReels;
        setReels(loadedReels);
        if (initialMode === 'feed' && feedMode === 'discover') {
          for (const item of loadedReels) {
            if (item.shortcode) sessionSeenDiscoverShortcodesRef.current.add(item.shortcode);
          }
        }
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

        const nextTrackedHandles = Array.isArray(data.trackedHandles)
          ? (data.trackedHandles as string[])
          : [];
        const trackedCount =
          typeof data.tracked_count === 'number' ? data.tracked_count : nextTrackedHandles.length;

        setTotalMatching(totalMatch);
        setNextDbOffset(nextOff);
        setHasMoreLocal(dbHasMore);
        setCanFetchMoreLive(activeTab !== 'vault' && (!isForYouMode || trackedCount > 0));
        setUnseenRemaining(
          typeof data.unseen_remaining === 'number' ? data.unseen_remaining : null
        );

        setCreators(Array.isArray(data.creators) ? (data.creators as GlobalCreatorItem[]) : []);
        setTrackedHandles(nextTrackedHandles);

        // If a new user has a saved Creator DNA niche/custom niche with 0 cached niche matches yet,
        // trigger ONE guarded live niche pull for that exact niche so Discover surfaces real niche Reels fast.
        const nicheMatchedCount =
          typeof data.niche_matched_count === 'number' ? data.niche_matched_count : loadedReels.length;
        const resolvedNicheLabel = (
          activeNicheLabel.trim() ||
          radarStatus?.nicheLabel ||
          defaultNicheLabel ||
          ''
        ).trim();
        const resolvedNicheKey = normalizeNicheKey(resolvedNicheLabel);
        if (
          initialMode === 'feed' &&
          feedMode === 'discover' &&
          !opts?.silent &&
          resolvedNicheKey &&
          nicheMatchedCount === 0 &&
          autoSeededNicheKeyRef.current !== resolvedNicheKey &&
          !debouncedKeyword &&
          selectedChannels.length === 0
        ) {
          autoSeededNicheKeyRef.current = resolvedNicheKey;
          void aiFetch('/api/reels/load-more', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tab: 'all',
              feed_mode: 'discover',
              nicheLabel: resolvedNicheLabel,
              nicheKey: resolvedNicheKey,
              page: 1,
              minViews: parseNumericMinViews(minViews),
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((liveData) => {
              if (controller.signal.aborted || requestIdRef.current !== reqId) return;
              const liveReels = Array.isArray(liveData?.reels)
                ? (liveData.reels as GlobalReelItem[])
                : [];
              if (liveReels.length > 0) {
                setReels((prev) => mergeDeduplicatedReels(liveReels, prev));
              }
            })
            .catch(() => {
              // Non-fatal: keep existing feed results visible
            });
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
    [
      initialMode,
      feedMode,
      activeTab,
      activeNicheLabel,
      radarStatus?.nicheLabel,
      defaultNicheLabel,
      debouncedKeyword,
      selectedChannels.length,
      minViews,
      buildFeedQueryParams,
    ]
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

  // Trigger unified reload whenever auth account, profile hydration, mode, query, or filter/sort controls change.
  // Waits briefly for Creator DNA hydration on signed-in accounts so new users immediately get niche-prioritized Reels.
  useEffect(() => {
    if (waitingForProfileNiche) {
      setIsLoadingInitial(true);
      return;
    }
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
  }, [
    userId,
    waitingForProfileNiche,
    activeMode,
    activeSearchQuery,
    universalScope,
    executeUniversalSearch,
    fetchFeed,
  ]);

  // Immediately invalidate and refresh VideoRadar whenever onboarding finishes or Creator DNA niche updates
  useEffect(() => {
    if (radarProfileRevision <= 0) return;
    if (lastRadarProfileRevisionRef.current === radarProfileRevision) return;
    lastRadarProfileRevisionRef.current = radarProfileRevision;
    sessionSeenDiscoverShortcodesRef.current.clear();
    autoSeededNicheKeyRef.current = '';
    setActiveNicheLabel('');
    void fetchRadarStatus();
    if (activeMode === 'feed' && !waitingForProfileNiche) {
      void fetchFeed();
    }
  }, [radarProfileRevision, activeMode, waitingForProfileNiche, fetchRadarStatus, fetchFeed]);

  const handleSelectFeedMode = useCallback(
    (nextMode: VideoRadarFeedMode) => {
      if (initialMode !== 'feed') return;
      if (nextMode === feedMode && activeMode === 'feed') return;
      setPlayingReelId(null);
      abortControllerRef.current?.abort();
      setActiveMode('feed');
      setActiveSearchQuery(null);
      setActiveSearchMeta(null);
      setMatchedCreators([]);
      setLocalPreview(null);
      setSearchEmptyNeedsClick(false);
      reelsRef.current = [];
      setReels([]);
      setNextDbOffset(0);
      setHasMoreLocal(false);
      setIsLoadingInitial(true);
      setFeedMode(nextMode);
      setActiveTab(nextMode === 'for_you' ? 'tracked' : 'all');
      const workspaceScroller = getWorkspaceScrollRoot();
      if (workspaceScroller) {
        workspaceScroller.scrollTo({ top: 0, behavior: 'auto' });
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [initialMode, feedMode, activeMode]
  );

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
          feed_mode: initialMode === 'feed' ? feedMode : activeTab === 'tracked' ? 'for_you' : 'discover',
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
    const scrollRoot = getWorkspaceScrollRoot();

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
      { root: scrollRoot, threshold: 0.6 }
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
  }, [initialMode, isLoadingInitial, reels, queueImpression]);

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

    const scrollRoot = getWorkspaceScrollRoot();

    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = Boolean(entries[0]?.isIntersecting);
        isSentinelIntersectingRef.current = intersecting;
        if (intersecting) {
          tryAutoLoadMore();
        }
      },
      { root: scrollRoot, rootMargin: '600px 0px', threshold: 0 }
    );
    observer.observe(sentinel);

    return () => {
      observer.disconnect();
    };
  }, [
    initialMode,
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
    const set = new Set<string>();
    for (const raw of trackedHandles) {
      const normalized = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
      if (normalized) set.add(normalized);
    }
    return set;
  }, [trackedHandles]);

  const displayedCreators = useMemo(() => {
    const annotated = creators.map((c) => {
      const normalized = String(c.handle || '').trim().replace(/^@+/, '').toLowerCase();
      return {
        ...c,
        is_tracked: trackedHandlesSet.has(normalized),
      };
    });
    if (activeTab === 'tracked') {
      return annotated.filter((c) => c.is_tracked);
    }
    return annotated;
  }, [activeTab, creators, trackedHandlesSet]);

  const activeFilterCount = useMemo(
    () =>
      countActiveVideoRadarFilters({
        activeNicheLabel,
        minViews,
        universalScope,
        sortBy,
        selectedChannelsCount: selectedChannels.length,
        minOutlier,
        maxOutlier,
        maxViews,
        minEngagement,
        maxEngagement,
        postedWithinDays,
        keywordInput,
      }),
    [
      activeNicheLabel,
      minViews,
      universalScope,
      sortBy,
      selectedChannels.length,
      minOutlier,
      maxOutlier,
      maxViews,
      minEngagement,
      maxEngagement,
      postedWithinDays,
      keywordInput,
    ]
  );

  const hasActiveFilters = activeFilterCount > 0;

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
    setUniversalScope('auto');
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

  const activeReelIndex = activeReel
    ? reels.findIndex((r) => r.shortcode === activeReel.shortcode)
    : -1;

  return (
    <div data-testid="videoradar-view" className="min-h-0 flex flex-col text-[#F3F5F7]">
      <div className="flex-1 w-full flex flex-col gap-2.5 sm:gap-3">
        {/* Top VideoRadar Controls: Integrated 2-Mode Switcher (Discover | For You) + Single Slim Bar */}
        <div className="flex flex-col md:flex-row md:items-center gap-2 min-w-0 max-w-full">
          {initialMode === 'feed' && (
            <div
              role="tablist"
              aria-label="VideoRadar feed mode"
              data-testid="videoradar-feed-mode-switcher"
              className="inline-grid grid-cols-2 md:inline-flex items-center p-1 rounded-xl border border-white/[0.08] bg-[#111419] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={feedMode === 'discover'}
                data-testid="videoradar-mode-discover-btn"
                onClick={() => handleSelectFeedMode('discover')}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  feedMode === 'discover'
                    ? 'bg-[#F59E0B] text-[#0B0D10] shadow-sm'
                    : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                <span>Discover</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedMode === 'for_you'}
                data-testid="videoradar-mode-for-you-btn"
                onClick={() => handleSelectFeedMode('for_you')}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  feedMode === 'for_you'
                    ? 'bg-[#F59E0B] text-[#0B0D10] shadow-sm'
                    : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                <span>For You</span>
                {trackedHandles.length > 0 && (
                  <span
                    data-testid="videoradar-for-you-count"
                    className={`font-mono text-[10px] tabular-nums leading-none px-1.5 py-0.5 rounded ${
                      feedMode === 'for_you'
                        ? 'bg-[#0B0D10]/15 text-[#0B0D10]'
                        : 'bg-[#0B0D10] text-[#A1A1AA] border border-white/[0.08]'
                    }`}
                  >
                    {trackedHandles.length}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Single Slim Dark-Room Control Bar */}
          <section
            aria-label="VideoRadar search and controls"
            data-testid="videoradar-slim-control-bar"
            className="flex-1 flex items-center gap-1.5 sm:gap-2 rounded-xl border border-white/[0.08] bg-[#111419] p-1.5 sm:p-2 min-w-0 max-w-full"
          >
            {/* 1. Search Input + Submit */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitUniversalSearch(universalQuery, universalScope, {
                  live: true,
                });
              }}
              className="flex-1 min-w-0 flex items-center gap-1.5"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#71717A]" />
                <input
                  type="text"
                  data-testid="videoradar-universal-search-input"
                  value={universalQuery}
                  onChange={(e) => setUniversalQuery(e.target.value)}
                  placeholder="Search topics, @creators, #tags…"
                  aria-label="Universal Search across topics, creators, hashtags, or audio"
                  className="w-full min-w-0 min-h-[38px] sm:min-h-[36px] rounded-lg border border-white/[0.08] bg-[#0B0D10] pl-8 pr-7 py-1.5 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
                />
                {universalQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setUniversalQuery('');
                      setLocalPreview(null);
                    }}
                    aria-label="Clear search query"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {universalQuery.trim().length > 0 && (
                <button
                  type="submit"
                  data-testid="videoradar-universal-search-submit"
                  disabled={isLoadingInitial && activeMode === 'search'}
                  aria-label="Search VideoRadar"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B] text-xs font-semibold text-[#F8FAFC] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isLoadingInitial && activeMode === 'search' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F59E0B]" />
                  ) : (
                    <Search className="w-3.5 h-3.5 text-[#F59E0B]" />
                  )}
                  <span className="hidden md:inline">Search</span>
                </button>
              )}
            </form>

            {/* 2. Filters Button with Tungsten Amber Active Count Badge */}
            <button
              ref={filtersToggleBtnRef}
              type="button"
              data-testid="videoradar-filters-btn"
              onClick={() => setShowFiltersPanel((v) => !v)}
              aria-expanded={showFiltersPanel}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showFiltersPanel || activeFilterCount > 0
                  ? 'bg-[#0B0D10] border-[#F59E0B]/45 text-[#F8FAFC]'
                  : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-[#F59E0B]" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span
                  data-testid="videoradar-filters-count-badge"
                  className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums leading-none"
                >
                  {activeFilterCount}
                </span>
              )}
            </button>

            {/* 3. Batch New Button */}
            <button
              type="button"
              data-testid="videoradar-batch-new-videos-btn"
              onClick={() => void handleBatchNewVideos()}
              disabled={isBatchingMore}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-2.5 sm:px-3.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isBatchingMore && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              <span>{isBatchingMore ? 'Batching…' : 'Batch New'}</span>
            </button>
          </section>
        </div>

        {/* On-Demand Collapsible Filters Drawer (Mobile Portal Sheet / Desktop Popover) */}
        <VideoRadarFiltersDrawer
          isOpen={showFiltersPanel}
          onClose={() => setShowFiltersPanel(false)}
          toggleButtonRef={filtersToggleBtnRef}
          activeFilterCount={activeFilterCount}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
          activeNicheLabel={activeNicheLabel}
          primaryNicheLabel={radarStatus?.nicheLabel || defaultNicheLabel}
          savedTopics={savedTopics}
          onSelectNiche={(label) => {
            setActiveNicheLabel(label);
            setFeedMode('discover');
            setActiveTab('all');
          }}
          onSetPrimaryNiche={(label) => void handleSetPrimaryNiche(label)}
          onDeleteTopic={(topicKey) => {
            setSavedTopics((prev) => {
              const next = prev.filter((t) => t.key !== topicKey);
              persistSavedTopics(next);
              return next;
            });
            if (normalizeNicheKey(activeNicheLabel) === topicKey) {
              setActiveNicheLabel('');
            }
          }}
          onOpenNewTopicModal={() => {
            setNicheModalError(null);
            setShowScoutNicheModal(true);
          }}
          activeTab={activeTab}
          activeMode={activeMode}
          minViews={minViews}
          onMinViewsChange={handleMinViewsChange}
          qualityViewOptions={QUALITY_VIEW_PILL_OPTIONS}
          universalScope={universalScope}
          onScopeChange={setUniversalScope}
          scopeOptions={UNIVERSAL_SEARCH_SCOPES}
          sortBy={sortBy}
          onSortChange={handleSortChange}
          sortOptions={SORT_OPTIONS}
          onShuffleFreshMix={handleShuffleFreshMix}
          unseenRemaining={unseenRemaining}
          keywordInput={keywordInput}
          onKeywordInputChange={setKeywordInput}
          minOutlier={minOutlier}
          onMinOutlierChange={setMinOutlier}
          maxOutlier={maxOutlier}
          onMaxOutlierChange={setMaxOutlier}
          postedWithinDays={postedWithinDays}
          onPostedWithinDaysChange={setPostedWithinDays}
          postedWithinOptions={POSTED_WITHIN_OPTIONS}
          minEngagement={minEngagement}
          onMinEngagementChange={setMinEngagement}
          maxEngagement={maxEngagement}
          onMaxEngagementChange={setMaxEngagement}
          displayedCreators={displayedCreators}
          selectedChannels={selectedChannels}
          onToggleChannelSelection={toggleChannelSelection}
          onUntrackChannel={(e, handle) => void handleUntrackChannel(e, handle)}
          onOpenAddUrlModal={() => {
            setUrlModalError(null);
            setShowAddUrlModal(true);
          }}
          onOpenTrackChannelModal={() => {
            setChannelModalError(null);
            setShowTrackChannelModal(true);
          }}
          missingCoverCount={missingCoverShortcodes.length}
          isRepairingCovers={isRepairingCovers}
          onRepairMissingCovers={() => void handleRepairMissingCovers()}
        />

        {/* First Video Guided Pin-1-Reel Helper Hint */}
        {showPinReelHint && (
          <div
            data-testid="pin-reel-helper-hint"
            className="flex items-center justify-between gap-2.5 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#F8FAFC]"
          >
            <span className="truncate">
              Tap <strong className="text-[#F59E0B] font-semibold">Adapt in Studio</strong> on
              any Reel to pin it to your AI Agent.
            </span>
            <button
              type="button"
              onClick={() => {
                setShowPinReelHint(false);
                setHighlightFirstAdapt(false);
              }}
              aria-label="Dismiss helper hint"
              className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Contextual Zero-Credit Local Preview / Active Search / Matched Creators */}
        {localPreview && localPreview.query === universalQuery.trim() && (
          <div
            data-testid="videoradar-local-preview-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#111419] px-3 py-2 text-xs text-[#A1A1AA]"
          >
            <span className="font-mono tabular-nums text-[#F8FAFC]">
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
              className="font-semibold text-[#F59E0B] hover:underline cursor-pointer"
            >
              Search Live Instagram
            </button>
          </div>
        )}

        {activeMode === 'search' && activeSearchQuery && (
          <div
            data-testid="videoradar-active-search-bar"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-[#111419] border border-white/[0.08] px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="font-body text-xs text-[#F8FAFC] truncate">
                Search:{' '}
                <strong className="text-[#F59E0B]">&ldquo;{activeSearchQuery}&rdquo;</strong>
              </span>
              {activeSearchMeta && (
                <span
                  data-testid={
                    activeSearchMeta.source === 'local_cache'
                      ? 'videoradar-active-local-info'
                      : 'videoradar-active-live-info'
                  }
                  className={`inline-flex items-center gap-2 font-mono text-[11px] px-2 py-0.5 rounded bg-[#0B0D10] border tabular-nums ${
                    activeSearchMeta.source === 'live_instagram'
                      ? 'border-[#38B27A]/50 text-[#38B27A]'
                      : 'border-white/[0.08] text-[#A1A1AA]'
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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B0D10] border border-[#F59E0B]/60 hover:bg-[#F59E0B] text-[#F59E0B] hover:text-[#0B0D10] text-[11px] font-semibold disabled:opacity-50 transition-colors cursor-pointer"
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-[#F59E0B] text-[#F8FAFC] text-[11px] font-medium cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back to Fresh Mix</span>
              </button>
              <button
                type="button"
                data-testid="videoradar-save-search-niche-btn"
                onClick={() => {
                  upsertSavedTopic(activeSearchQuery);
                  showToast(`Saved "${activeSearchQuery}" as a Niche Tab in Filters.`);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-[#38B27A] text-[#38B27A] text-[11px] font-medium cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Save as Niche Tab</span>
              </button>
            </div>
          </div>
        )}

        {activeSearchQuery && matchedCreators.length > 0 && (
          <div
            data-testid="videoradar-matched-creators-strip"
            className="flex items-center gap-2.5 overflow-x-auto pb-1 max-w-full [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
          >
            {matchedCreators.map((c) => {
              const safeAvatar = getSafeR2MediaUrl(c.avatar_url);
              const handleLower = c.handle.trim().replace(/^@+/, '').toLowerCase();
              const isTracked = trackedHandlesSet.has(handleLower);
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
                  className="shrink-0 flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#111419] px-3 py-2"
                >
                  {safeAvatar ? (
                    <img
                      src={safeAvatar}
                      alt={`@${c.handle}`}
                      className="w-8 h-8 rounded-full object-cover border border-white/[0.08] shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#0B0D10] border border-white/[0.1] flex items-center justify-center font-mono text-[11px] font-semibold text-[#F8FAFC] shrink-0">
                      {initials}
                    </div>
                  )}
                  <div className="min-w-0 max-w-[165px]">
                    <div className="font-body text-xs font-semibold text-[#F8FAFC] truncate">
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
                      className="px-2 py-1 rounded-md bg-[#0B0D10] border border-white/[0.08] hover:border-[#F59E0B] text-[11px] font-medium text-[#F8FAFC] disabled:opacity-50 cursor-pointer"
                    >
                      {isPreviewing ? 'Loading…' : 'Preview Reels'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleQuickToggleTrackCreator(c.handle, e)}
                      className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                        isTracked
                          ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                          : 'bg-[#0B0D10] border-white/[0.08] hover:border-[#F59E0B]/50 text-[#F8FAFC]'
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

        {/* Unified Vertical Feed Container (scrolls inside WorkspaceShell primary scroller) */}
        <div
          data-testid="videoradar-scroll-container"
          className={
            initialMode === 'feed'
              ? 'w-full space-y-4 pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-8'
              : ''
          }
        >
        {/* 4-Column 9:16 Video Grid (20px gap) */}
        {shouldRenderVideoRadarSkeletons(isLoadingInitial, reels.length) ? (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="overflow-hidden rounded-[10px] border border-[#222B35] bg-[#13181E]"
              >
                <div className="h-[42dvh] max-h-[360px] sm:h-auto sm:max-h-none sm:aspect-[9/16] w-full shimmer-skeleton" />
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
        ) : reels.length === 0 && initialMode === 'feed' && feedMode === 'for_you' && !activeSearchQuery ? (
          <div
            data-testid="videoradar-for-you-empty-state"
            className="rounded-xl border border-white/[0.08] bg-[#111419] p-8 text-center"
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B0D10] text-[#F59E0B]">
              <UserPlus className="h-5 w-5" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[#F8FAFC]">
              {trackedHandles.length === 0
                ? 'Your For You feed is ready for your tracked creators'
                : 'No recent Reels from your tracked creators match these filters'}
            </h3>
            <p className="mt-1.5 mx-auto max-w-md text-[13px] leading-relaxed text-[#A1A1AA]">
              {trackedHandles.length === 0
                ? 'Track creators you want to study and every new Reel they post will appear right here.'
                : 'Try clearing active filters or browse fresh niche Reels in Discover.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                data-testid="videoradar-for-you-browse-discover-btn"
                onClick={() => handleSelectFeedMode('discover')}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-[#F59E0B] hover:bg-amber-400 px-4 py-2 text-xs font-semibold text-[#0B0D10] transition-colors cursor-pointer"
              >
                <Compass className="h-3.5 w-3.5" />
                Browse Discover
              </button>
              <button
                type="button"
                data-testid="videoradar-for-you-track-channel-btn"
                onClick={() => setShowTrackChannelModal(true)}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 px-4 py-2 text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                + Track Channel
              </button>
              {hasActiveFilters && trackedHandles.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 px-4 py-2 text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset filters
                </button>
              )}
            </div>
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
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5"
            >
              <AnimatePresence mode="popLayout">
                {reels.map((reel, cardIdx) => {
                  const rawSafeThumb =
                    getSafeR2MediaUrl(reel.thumb_r2_url) ||
                    getSafeStreamProxyUrl(reel.thumb_proxy_url) ||
                    `/api/reels/${encodeURIComponent(reel.shortcode)}/thumb`;
                  const safeThumb =
                    rawSafeThumb && !failedThumbCodes[reel.shortcode] ? rawSafeThumb : null;
                  const handleLower = (reel.creator_handle || '').trim().replace(/^@+/, '').toLowerCase();
                  const creator = creatorsByHandle.get(handleLower);
                  const isTracked = trackedHandlesSet.has(handleLower);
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
                      data-testid={`reel-card-${reel.shortcode}`}
                      data-videoradar-first-card={cardIdx === 0 ? 'true' : undefined}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      transition={{
                        duration: 0.25,
                        delay: Math.min(cardIdx, 11) * 0.028,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className={`group bg-[#13181E]/95 border border-[#222B35] hover:border-[#E89D3C]/70 hover:shadow-[0_12px_30px_rgba(0,0,0,0.4)] rounded-[12px] overflow-hidden flex flex-col transition-all duration-200 ${
                        initialMode === 'feed'
                          ? 'snap-start scroll-mt-3 md:snap-align-none'
                          : ''
                      }`}
                    >
                      {/* Phone-Fit Inline Video Frame (tapping toggles inline playback; never hijacks into modal) */}
                      <VideoRadarInlineMedia
                        reel={reel}
                        safeThumb={safeThumb}
                        isPlaying={playingReelId === reel.shortcode}
                        isMuted={inlineMuted}
                        onTogglePlay={handleToggleInlinePlay}
                        onToggleMute={handleToggleInlineMute}
                        onAutoPause={handleAutoPauseInline}
                        onOpenDetails={openReelModal}
                        onThumbError={handleThumbError}
                        topLeftOverlay={
                          <>
                            <span
                              className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold tabular-nums shadow-sm ${
                                trendOnly
                                  ? 'bg-[#123138]/95 border border-[#1D4D57] text-[#F3F5F7]'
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
                          </>
                        }
                        topRightOverlay={
                          <>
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
                              onClick={(e) => void handleQuickAddToBoard(e, reel)}
                              className={`hidden sm:inline-flex items-center px-2 h-7 rounded-[6px] border font-mono text-[11px] font-medium transition-colors duration-[120ms] cursor-pointer ${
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
                          </>
                        }
                      />

                      {/* Compact Phone-Fit Card Footer (all stats & 3 actions visible in 1 phone screen) */}
                      <div className="p-2.5 sm:p-3 flex flex-col gap-2">
                        {/* Title + @creator + Track */}
                        <div className="flex flex-col gap-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => openReelModal(reel)}
                            className="text-left font-body text-[13px] leading-[18px] font-semibold text-[#F3F5F7] hover:text-[#E89D3C] truncate cursor-pointer transition-colors"
                            title={reel.title}
                          >
                            {reel.title}
                          </button>

                          <div className="flex items-center justify-between gap-2 min-w-0">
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
                                className={`px-2 py-0.5 rounded-full border font-body text-[11px] font-medium shrink-0 transition-colors duration-[120ms] cursor-pointer ${
                                  isTracked
                                    ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                                    : 'bg-[#0B0E11] border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7]'
                                }`}
                              >
                                {isTracked ? '✓ Tracking' : '+ Track'}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Compact 1-Row Stats Strip */}
                        <div className="pt-1.5 border-t border-white/[0.06] flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="text-[#8D99A6]">Views</span>
                            <span className="text-[#F3F5F7] font-medium">
                              {formatCompactMetric(reel.views)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="text-[#8D99A6]">Likes</span>
                            <span className="text-[#F3F5F7] font-medium">
                              {formatCompactMetric(reel.likes)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[#8D99A6]">Outlier</span>
                            <span className="text-[#E89D3C] font-semibold">
                              {formatOutlierMultiplier(reel.outlier_score)}
                            </span>
                          </div>
                        </div>

                        {/* 1-Row Action Bar: Save · Adapt in Studio · Details */}
                        <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`reel-save-vault-btn-${reel.shortcode}`}
                            onClick={(e) => void handleQuickVaultToggle(e, reel)}
                            aria-label={reel.vault_saved ? 'Saved in Vault' : 'Save to Vault'}
                            className={`inline-flex items-center justify-center gap-1 min-h-[40px] px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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
                            <span>{reel.vault_saved ? 'Saved' : 'Save'}</span>
                          </button>

                          <button
                            type="button"
                            data-testid={`reel-adapt-studio-btn-${reel.shortcode}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPlayingReelId(null);
                              if (onAdaptInStudio) {
                                onAdaptInStudio(reel);
                              } else {
                                void handleQuickAddToBoard(e, reel);
                              }
                            }}
                            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 min-h-[40px] px-2.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-[11px] font-semibold whitespace-nowrap truncate transition-all cursor-pointer ${
                              highlightFirstAdapt && cardIdx === 0
                                ? 'ring-2 ring-[#F59E0B] ring-offset-2 ring-offset-[#111419] animate-pulse shadow-[0_0_20px_rgba(245,158,11,0.45)]'
                                : ''
                            }`}
                          >
                            <Sparkles className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {activeTab === 'vault' ? 'Build in Studio' : 'Adapt in Studio'}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`reel-details-btn-${reel.shortcode}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openReelModal(reel);
                            }}
                            aria-label={`Open Video Details for ${reel.title}`}
                            className="inline-flex items-center justify-center gap-1 min-h-[40px] px-2.5 rounded-lg border border-white/[0.1] bg-[#0B0D10] hover:border-amber-500/45 text-[#E4E4E7] hover:text-[#F8FAFC] text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                          >
                            <Info className="w-3.5 h-3.5 shrink-0 text-[#A1A1AA]" />
                            <span>Details</span>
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
        </div>
      </div>

      {/* Native HTML5 Video Player + Analyzer Modal */}
      <ReelNativePlayerModal
        reel={activeReel}
        creator={activeReel ? creatorsByHandle.get(activeReel.creator_handle.toLowerCase()) || null : null}
        isCreatorTracked={
          activeReel ? trackedHandlesSet.has(activeReel.creator_handle.toLowerCase()) : false
        }
        onToggleTrackCreator={(handle) => void handleQuickToggleTrackCreator(handle)}
        onClose={() => {
          setActiveReel(null);
          setModalRestoreState({ tab: 'breakdown', scrollTop: 0 });
        }}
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
        initialTab={modalRestoreState.tab}
        initialScrollTop={modalRestoreState.scrollTop}
        minimizeSourceId="videoradar"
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
