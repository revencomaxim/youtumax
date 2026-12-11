import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { LinkToAgentButton } from './LinkToAgentButton';
import { updateLiveWorkspaceState } from '../utils/ecosystemBus';
import {
  clearMinimizedVideoDetails,
  minimizeVideoDetails,
  type MinimizedReelModalTab,
  type MinimizedReelSourceId,
} from '../utils/minimizedReelModalStore';
import {
  computeSwipeBackdropOpacity,
  shouldCompleteSwipeMinimize,
  shouldEngageSwipeMinimize,
} from '../utils/reelModalGestureUtils';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { OverlayPortal } from './OverlayPortal';
import { aiFetch } from '../utils/aiClientUtils';
import {
  loadCustomVaultHooks,
  loadSavedVaultHookIds,
  saveCustomVaultHooks,
  saveSavedVaultHookIds,
  type VaultHookItem,
} from '../data/vaultHookBank';
import {
  formatCompactMetric,
  formatEngagementPercent,
  formatOutlierMultiplier,
  formatRelativeReelAge,
  getSafeInstagramPermalink,
  getSafeR2MediaUrl,
  getSafeStreamProxyUrl,
  isTrendOnlyOutlier,
  normalizeReelAiBreakdown,
  type DissectReelPayload,
  type GlobalCreatorItem,
  type GlobalReelItem,
  type ReelAiBreakdown,
  type ReelWorkspaceTransferPayload,
} from '../types/reelsFeed';

interface ReelNativePlayerModalProps {
  reel: GlobalReelItem | null;
  creator?: GlobalCreatorItem | null;
  isCreatorTracked?: boolean;
  onToggleTrackCreator?: (handle: string) => void;
  onClose: () => void;
  onReelUpdated?: (updated: GlobalReelItem) => void;
  onDissectIntoScript?: (payload: DissectReelPayload) => void;
  onSendToVideoAnalyzer?: (payload: ReelWorkspaceTransferPayload) => void;
  onSendToBoardAgent?: (payload: ReelWorkspaceTransferPayload) => void;
  onAddReelToBoard?: (reel: GlobalReelItem) => Promise<void> | void;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
  userId?: string;
  initialTab?: MinimizedReelModalTab;
  initialScrollTop?: number;
  minimizeSourceId?: MinimizedReelSourceId;
}

type ModalRightTab = MinimizedReelModalTab;

function renderBracketTokenFormula(formula: string): React.ReactNode {
  const parts = formula.split(/(\[[^\]]+\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith('[') && part.endsWith(']') && part.length > 2) {
      return (
        <span
          key={idx}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded-[6px] bg-[#123138] border border-[#1D4D57] font-mono text-[11px] text-[#F3F5F7]"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function splitBeatTimecode(beat: string, index: number): { timecode: string; text: string } {
  const match = beat.trim().match(/^(\d{1,2}:\d{2}(?:\s*[–-]\s*\d{1,2}:\d{2})?)\s*[:–-]?\s*(.+)$/);
  if (match) {
    return { timecode: match[1].replace(/\s+/g, ''), text: match[2].trim() };
  }
  return { timecode: `BEAT ${index + 1}`, text: beat.trim() };
}

function splitBullets(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const lines = cleaned
    .split(/\n+/)
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
  if (lines.length > 1) return lines;
  const sentences = cleaned
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.length > 0 ? sentences : [cleaned];
}

export const ReelNativePlayerModal: React.FC<ReelNativePlayerModalProps> = ({
  reel,
  creator,
  isCreatorTracked,
  onToggleTrackCreator,
  onClose,
  onReelUpdated,
  onDissectIntoScript,
  onSendToVideoAnalyzer,
  onSendToBoardAgent,
  onAddReelToBoard,
  onNavigatePrev,
  onNavigateNext,
  userId = 'local-user',
  initialTab = 'breakdown',
  initialScrollTop = 0,
  minimizeSourceId = 'app-global',
}) => {
  const [activeReel, setActiveReel] = useState<GlobalReelItem | null>(reel);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [videoReady, setVideoReady] = useState<boolean>(false);
  const [thumbError, setThumbError] = useState<boolean>(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoRetryNonce, setVideoRetryNonce] = useState(0);
  const [fallbackStreamUrl, setFallbackStreamUrl] = useState<string | null>(null);
  const [hasAttemptedFallback, setHasAttemptedFallback] = useState(false);
  const [isSavingVault, setIsSavingVault] = useState(false);
  const [isRefreshingStats, setIsRefreshingStats] = useState(false);
  const [isPreparingDissect, setIsPreparingDissect] = useState(false);
  const [isAnalyzingVideo, setIsAnalyzingVideo] = useState(false);
  const [isSendingToBoard, setIsSendingToBoard] = useState(false);
  const [isSendingToAnalyzer, setIsSendingToAnalyzer] = useState(false);
  const [isFetchingTranscript, setIsFetchingTranscript] = useState(false);
  const [localTrackedOverride, setLocalTrackedOverride] = useState<boolean | null>(null);
  const [isTogglingTrack, setIsTogglingTrack] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [hookSavedToBank, setHookSavedToBank] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [activeRightTab, setActiveRightTab] = useState<ModalRightTab>(initialTab);
  const [dragOffsetY, setDragOffsetY] = useState<number>(0);
  const [isDraggingSwipe, setIsDraggingSwipe] = useState<boolean>(false);
  const [isAnimatingMinimize, setIsAnimatingMinimize] = useState<boolean>(false);
  const modalVideoRef = useRef<HTMLVideoElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const desktopScrollRef = useRef<HTMLDivElement | null>(null);
  const minimizeTimerRef = useRef<number | null>(null);
  const swipeGestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    fromHandleOrHeader: boolean;
    startedAtTop: boolean;
    engaged: boolean;
    lastDragY: number;
  } | null>(null);

  useEffect(() => {
    const vid = modalVideoRef.current;
    if (!vid) return;
    vid.setAttribute('playsinline', 'true');
    vid.setAttribute('webkit-playsinline', 'true');
  }, [activeReel, fallbackStreamUrl, videoRetryNonce]);

  useEffect(() => {
    if (minimizeTimerRef.current !== null) {
      window.clearTimeout(minimizeTimerRef.current);
      minimizeTimerRef.current = null;
    }
    setActiveReel(reel);
    setVideoError(null);
    setFallbackStreamUrl(null);
    setHasAttemptedFallback(false);
    setVideoReady(false);
    setThumbError(false);
    setIsBuffering(Boolean(reel));
    setLocalTrackedOverride(null);
    setActionNotice(null);
    setHookSavedToBank(false);
    setCopiedPrompt(false);
    setActiveRightTab(initialTab || 'breakdown');
    setDragOffsetY(0);
    setIsDraggingSwipe(false);
    setIsAnimatingMinimize(false);
    swipeGestureRef.current = null;
    updateLiveWorkspaceState({
      activeReelShortcode: reel?.shortcode || null,
    });
    return () => {
      if (minimizeTimerRef.current !== null) {
        window.clearTimeout(minimizeTimerRef.current);
        minimizeTimerRef.current = null;
      }
      updateLiveWorkspaceState({ activeReelShortcode: null });
    };
  }, [reel, initialTab]);

  // Restore saved scroll position cleanly when reopening from a minimized state
  useEffect(() => {
    if (!reel || !initialScrollTop || initialScrollTop <= 0) return;
    const raf = window.requestAnimationFrame(() => {
      const target =
        window.innerWidth >= 1024 ? desktopScrollRef.current : scrollBodyRef.current;
      if (target) {
        target.scrollTop = initialScrollTop;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [reel, initialScrollTop]);

  // True iOS Safari + Desktop Background Scroll Lock (zero rubber-band bleed to VideoRadar behind modal)
  useLayoutEffect(() => {
    if (!activeReel || typeof document === 'undefined' || typeof window === 'undefined') return;

    const savedWindowScrollY = window.scrollY || window.pageYOffset || 0;
    const docEl = document.documentElement;
    const body = document.body;

    const prevDocOverflow = docEl.style.overflow;
    const prevDocOverscroll = docEl.style.overscrollBehavior;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;

    const scrollContainers = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-scroll-container="true"], [data-workspace-scroll-container="true"]'
      )
    );
    const savedContainers = scrollContainers.map((el) => ({
      el,
      scrollTop: el.scrollTop,
      overflowY: el.style.overflowY,
      overscrollBehavior: el.style.overscrollBehavior,
      touchAction: el.style.touchAction,
    }));

    docEl.style.overflow = 'hidden';
    docEl.style.overscrollBehavior = 'none';
    body.style.position = 'fixed';
    body.style.top = `-${savedWindowScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    for (const entry of savedContainers) {
      entry.el.style.overflowY = 'hidden';
      entry.el.style.overscrollBehavior = 'none';
      entry.el.style.touchAction = 'none';
    }

    const handleDocumentTouchMove = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const inMobileScroll = Boolean(
        scrollBodyRef.current && scrollBodyRef.current.contains(target)
      );
      const inDesktopScroll = Boolean(
        desktopScrollRef.current && desktopScrollRef.current.contains(target)
      );
      if (!inMobileScroll && !inDesktopScroll) {
        if (e.cancelable) e.preventDefault();
      }
    };

    document.addEventListener('touchmove', handleDocumentTouchMove, { passive: false });

    return () => {
      document.removeEventListener('touchmove', handleDocumentTouchMove);

      docEl.style.overflow = prevDocOverflow;
      docEl.style.overscrollBehavior = prevDocOverscroll;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.width = prevBodyWidth;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;

      window.scrollTo(0, savedWindowScrollY);

      for (const entry of savedContainers) {
        entry.el.style.overflowY = entry.overflowY;
        entry.el.style.overscrollBehavior = entry.overscrollBehavior;
        entry.el.style.touchAction = entry.touchAction;
        entry.el.scrollTop = entry.scrollTop;
      }
    };
  }, [activeReel]);

  const savedBreakdown: ReelAiBreakdown | null = useMemo(
    () => (activeReel ? normalizeReelAiBreakdown(activeReel.ai_breakdown) : null),
    [activeReel]
  );

  useEffect(() => {
    setLocalTrackedOverride(null);
  }, [userId]);

  const effectiveCreatorTracked = useMemo(() => {
    if (!activeReel) return false;
    if (localTrackedOverride !== null) return localTrackedOverride;
    if (typeof isCreatorTracked === 'boolean') return isCreatorTracked;
    return Boolean(creator?.is_tracked);
  }, [activeReel, localTrackedOverride, isCreatorTracked, creator?.is_tracked]);

  const cachedR2VideoUrl = activeReel?.video_cached
    ? getSafeR2MediaUrl(activeReel.video_r2_url)
    : null;
  const streamVideoSrc = activeReel
    ? fallbackStreamUrl ||
      cachedR2VideoUrl ||
      `/api/reels/${encodeURIComponent(activeReel.shortcode)}/stream`
    : '';

  const safeThumbUrl = activeReel
    ? getSafeR2MediaUrl(activeReel.thumb_r2_url) ||
      getSafeStreamProxyUrl(activeReel.thumb_proxy_url) ||
      `/api/reels/${encodeURIComponent(activeReel.shortcode)}/thumb`
    : null;
  const safePermalink = activeReel
    ? getSafeInstagramPermalink(activeReel.permalink, activeReel.shortcode)
    : 'https://www.instagram.com/';

  const handleVideoElementError = async () => {
    if (!activeReel) return;
    setIsBuffering(false);
    if (!hasAttemptedFallback) {
      setHasAttemptedFallback(true);
      const freshStreamUrl = `/api/reels/${encodeURIComponent(activeReel.shortcode)}/stream?fresh=1&r=${
        videoRetryNonce + 1
      }_${Date.now()}`;
      setFallbackStreamUrl(freshStreamUrl);
      setVideoError(null);
      setIsBuffering(true);
      aiFetch(`/api/reels/${encodeURIComponent(activeReel.shortcode)}/ensure-video`, {
        method: 'POST',
      })
        .then((res) => res.json().catch(() => ({})))
        .then((data) => {
          if (data?.reel) {
            const updated = data.reel as GlobalReelItem;
            setActiveReel(updated);
            onReelUpdated?.(updated);
          }
        })
        .catch(() => {
          // Never block or surface R2 caching errors in the player modal
        });
      return;
    }

    setVideoError('Video stream could not be played in browser.');
  };

  const handleToggleTrackCreatorClick = useCallback(async () => {
    if (!activeReel) return;
    const handle = (activeReel.creator_handle || '').trim().toLowerCase();
    if (!handle || handle === 'unknown' || isTogglingTrack) return;

    if (onToggleTrackCreator) {
      setLocalTrackedOverride(!effectiveCreatorTracked);
      onToggleTrackCreator(handle);
      setActionNotice(
        !effectiveCreatorTracked
          ? `Tracking @${handle} — syncing channel in background.`
          : `Untracked @${handle}.`
      );
      return;
    }

    const nextTracked = !effectiveCreatorTracked;
    setLocalTrackedOverride(nextTracked);
    setIsTogglingTrack(true);
    setActionNotice(null);
    try {
      const res = nextTracked
        ? await aiFetch('/api/reels/track-channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ handle, force: false }),
          })
        : await aiFetch(`/api/reels/track-channel/${encodeURIComponent(handle)}`, {
            method: 'DELETE',
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update tracked creator.');
      setActionNotice(nextTracked ? `Now tracking @${handle}.` : `Untracked @${handle}.`);
    } catch (err) {
      setLocalTrackedOverride(!nextTracked);
      setActionNotice(err instanceof Error ? err.message : 'Failed to update creator tracking.');
    } finally {
      setIsTogglingTrack(false);
    }
  }, [activeReel, effectiveCreatorTracked, isTogglingTrack, onToggleTrackCreator]);

  const handleToggleVault = useCallback(async () => {
    if (!activeReel || isSavingVault) return;
    setIsSavingVault(true);
    setActionNotice(null);
    try {
      const nextSaved = !Boolean(activeReel.vault_saved);
      const res = nextSaved
        ? await aiFetch('/api/reels/vault', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shortcode: activeReel.shortcode, savedFrom: 'manual' }),
          })
        : await aiFetch(`/api/reels/vault/${encodeURIComponent(activeReel.shortcode)}`, {
            method: 'DELETE',
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update Vault status.');
      const updatedReel: GlobalReelItem = data.reel
        ? (data.reel as GlobalReelItem)
        : { ...activeReel, vault_saved: nextSaved };
      setActiveReel(updatedReel);
      onReelUpdated?.(updatedReel);
      setActionNotice(nextSaved ? 'Saved to Vault.' : 'Removed from Vault.');
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Could not update Vault.');
    } finally {
      setIsSavingVault(false);
    }
  }, [activeReel, isSavingVault, onReelUpdated]);

  const handleRefreshStats = useCallback(async () => {
    if (!activeReel || isRefreshingStats) return;
    setIsRefreshingStats(true);
    setActionNotice(null);
    try {
      const res = await aiFetch(
        `/api/reels/${encodeURIComponent(activeReel.shortcode)}/refresh-stats`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ live: true }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to refresh stats.');
      if (data.reel) {
        const updated = data.reel as GlobalReelItem;
        setActiveReel(updated);
        onReelUpdated?.(updated);
        setActionNotice('Live stats refreshed from Instagram.');
      }
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Could not refresh stats.');
    } finally {
      setIsRefreshingStats(false);
    }
  }, [activeReel, isRefreshingStats, onReelUpdated]);

  const runVideoAnalysis = useCallback(
    async (
      force = false
    ): Promise<{
      breakdown: ReelAiBreakdown | null;
      reel: GlobalReelItem;
    } | null> => {
      if (!activeReel) return null;
      if (!force && savedBreakdown) {
        return { breakdown: savedBreakdown, reel: activeReel };
      }
      setIsAnalyzingVideo(true);
      setActionNotice(null);
      try {
        const res = await aiFetch(
          `/api/reels/${encodeURIComponent(activeReel.shortcode)}/analyze`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ force }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Failed to analyze Reel.');
        }
        const normalized = normalizeReelAiBreakdown(data.breakdown ?? data.reel?.ai_breakdown);
        const updatedReel: GlobalReelItem = data.reel
          ? (data.reel as GlobalReelItem)
          : {
              ...activeReel,
              ...(normalized ? { ai_breakdown: normalized } : {}),
            };
        setActiveReel(updatedReel);
        onReelUpdated?.(updatedReel);
        setActionNotice(
          data.cached
            ? 'Loaded saved AI breakdown from database (0 tokens).'
            : 'AI breakdown generated and saved to library.'
        );
        return { breakdown: normalized, reel: updatedReel };
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Could not analyze video.');
        return { breakdown: savedBreakdown, reel: activeReel };
      } finally {
        setIsAnalyzingVideo(false);
      }
    },
    [activeReel, savedBreakdown, onReelUpdated]
  );

  const handleAnalyzeVideoClick = useCallback(async () => {
    if (isAnalyzingVideo) return;
    await runVideoAnalysis(Boolean(savedBreakdown));
  }, [isAnalyzingVideo, runVideoAnalysis, savedBreakdown]);

  const handleSaveHookToVault = useCallback(() => {
    if (!activeReel) return;
    const hookText = (savedBreakdown?.hookMechanics || activeReel.title || '').trim();
    if (!hookText) return;
    const existing = loadCustomVaultHooks(userId);
    const savedIds = loadSavedVaultHookIds(userId);
    const newId = `reel-hook-${activeReel.shortcode}`;
    const alreadyExists = existing.find(
      (item) => item.id === newId || item.template.toLowerCase() === hookText.toLowerCase()
    );
    if (alreadyExists) {
      if (!savedIds.includes(alreadyExists.id)) {
        saveSavedVaultHookIds(userId, [alreadyExists.id, ...savedIds]);
      }
      setHookSavedToBank(true);
      setActionNotice('Hook saved to your Hook Vault.');
      return;
    }

    const created: VaultHookItem = {
      id: newId,
      category: 'Contrarian & Myth-Breaking',
      template: hookText,
      formats: ['talking_head', 'voiceover_broll', 'cinematic_visual'],
      psychologyTag: `@${activeReel.creator_handle} · ${formatOutlierMultiplier(activeReel.outlier_score)}`,
      isCustom: true,
      createdAt: new Date().toISOString(),
    };
    saveCustomVaultHooks(userId, [created, ...existing]);
    saveSavedVaultHookIds(userId, [newId, ...savedIds]);
    setHookSavedToBank(true);
    setActionNotice('Saved hook formula to Hook Vault.');
  }, [activeReel, savedBreakdown, userId]);

  const handleCopyPromptSummary = useCallback(async () => {
    if (!activeReel) return;
    const lines = [
      `Reel: ${activeReel.title} (@${activeReel.creator_handle})`,
      `Metrics: ${formatCompactMetric(activeReel.views)} views · ${formatEngagementPercent(activeReel.engagement_rate, activeReel.views)} eng · ${formatOutlierMultiplier(activeReel.outlier_score)}`,
      savedBreakdown?.hookMechanics ? `Hook Formula: ${savedBreakdown.hookMechanics}` : '',
      savedBreakdown?.whyItOutperformed ? `Why It Outperformed: ${savedBreakdown.whyItOutperformed}` : '',
      savedBreakdown?.reusableTakeaway ? `Reusable Takeaway: ${savedBreakdown.reusableTakeaway}` : '',
      `Link: ${safePermalink}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard?.writeText(lines);
      setCopiedPrompt(true);
      setActionNotice('Copied Reel breakdown prompt to clipboard.');
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setActionNotice('Clipboard unavailable in this browser.');
    }
  }, [activeReel, savedBreakdown, safePermalink]);

  const handleFetchTranscript = useCallback(async () => {
    if (!activeReel || isFetchingTranscript) return;
    setIsFetchingTranscript(true);
    setActionNotice(null);
    try {
      const res = await aiFetch(
        `/api/reels/${encodeURIComponent(activeReel.shortcode)}/transcript`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not extract transcript.');
      const updated: GlobalReelItem = data.reel
        ? (data.reel as GlobalReelItem)
        : {
            ...activeReel,
            transcript: typeof data.transcript === 'string' ? data.transcript : activeReel.transcript,
          };
      setActiveReel(updated);
      onReelUpdated?.(updated);
      setActionNotice('Spoken transcript loaded.');
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to extract transcript.');
    } finally {
      setIsFetchingTranscript(false);
    }
  }, [activeReel, isFetchingTranscript, onReelUpdated]);

  const handleSendToVideoAnalyzerClick = useCallback(async () => {
    if (!activeReel || !onSendToVideoAnalyzer || isSendingToAnalyzer) return;
    setIsSendingToAnalyzer(true);
    setActionNotice(null);
    try {
      let workingReel = activeReel;
      let workingBreakdown = savedBreakdown;
      if (!workingBreakdown) {
        const analyzed = await runVideoAnalysis(false);
        if (analyzed) {
          workingReel = analyzed.reel;
          workingBreakdown = analyzed.breakdown;
        }
      }
      const permanentVideoUrl = getSafeR2MediaUrl(workingReel.video_r2_url) || streamVideoSrc;
      onSendToVideoAnalyzer({
        reel: workingReel,
        videoUrl: permanentVideoUrl,
        transcript: (workingReel.transcript || '').trim(),
        breakdown: workingBreakdown,
      });
      onClose();
    } finally {
      setIsSendingToAnalyzer(false);
    }
  }, [
    activeReel,
    onSendToVideoAnalyzer,
    isSendingToAnalyzer,
    savedBreakdown,
    runVideoAnalysis,
    streamVideoSrc,
    onClose,
  ]);

  const handleSendToBoardAgentClick = useCallback(async () => {
    if (!activeReel || !onSendToBoardAgent || isSendingToBoard) return;
    setIsSendingToBoard(true);
    setActionNotice(null);
    try {
      let workingReel = activeReel;
      let workingBreakdown = savedBreakdown;
      if (!workingBreakdown) {
        const analyzed = await runVideoAnalysis(false);
        if (analyzed) {
          workingReel = analyzed.reel;
          workingBreakdown = analyzed.breakdown;
        }
      }
      const permanentVideoUrl = getSafeR2MediaUrl(workingReel.video_r2_url) || streamVideoSrc;
      onSendToBoardAgent({
        reel: workingReel,
        videoUrl: permanentVideoUrl,
        transcript: (workingReel.transcript || '').trim(),
        breakdown: workingBreakdown,
      });
      onClose();
    } finally {
      setIsSendingToBoard(false);
    }
  }, [
    activeReel,
    onSendToBoardAgent,
    isSendingToBoard,
    savedBreakdown,
    runVideoAnalysis,
    streamVideoSrc,
    onClose,
  ]);

  const handleDissectClick = useCallback(async () => {
    if (!activeReel || !onDissectIntoScript || isPreparingDissect) return;
    setIsPreparingDissect(true);
    setActionNotice(null);
    try {
      let transcript = (activeReel.transcript || '').trim();
      let workingReel = activeReel;

      if (!transcript) {
        const res = await aiFetch(
          `/api/reels/${encodeURIComponent(activeReel.shortcode)}/transcript`,
          { method: 'POST' }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          transcript = typeof data.transcript === 'string' ? data.transcript.trim() : '';
          if (data.reel) {
            workingReel = data.reel as GlobalReelItem;
            setActiveReel(workingReel);
            onReelUpdated?.(workingReel);
          }
        }
      }

      onDissectIntoScript({
        reel: workingReel,
        videoUrl: getSafeR2MediaUrl(workingReel.video_r2_url) || streamVideoSrc,
        transcript,
        breakdown: normalizeReelAiBreakdown(workingReel.ai_breakdown) || savedBreakdown,
      });
      onClose();
    } catch {
      onDissectIntoScript({
        reel: activeReel,
        videoUrl: getSafeR2MediaUrl(activeReel.video_r2_url) || streamVideoSrc,
        transcript: (activeReel.transcript || '').trim(),
        breakdown: savedBreakdown,
      });
      onClose();
    } finally {
      setIsPreparingDissect(false);
    }
  }, [
    activeReel,
    onDissectIntoScript,
    isPreparingDissect,
    onReelUpdated,
    streamVideoSrc,
    savedBreakdown,
    onClose,
  ]);

  const handleExplicitClose = useCallback(() => {
    clearMinimizedVideoDetails();
    onClose();
  }, [onClose]);

  const commitMinimizeNow = useCallback(() => {
    if (!activeReel) return;
    try {
      modalVideoRef.current?.pause();
    } catch {
      // ignore video pause error
    }
    const activeScrollEl =
      typeof window !== 'undefined' && window.innerWidth >= 1024
        ? desktopScrollRef.current
        : scrollBodyRef.current;
    const currentScrollTop = activeScrollEl ? activeScrollEl.scrollTop : 0;

    minimizeVideoDetails({
      reel: activeReel,
      creator: creator ?? null,
      isCreatorTracked: effectiveCreatorTracked,
      activeTab: activeRightTab,
      savedScrollTop: currentScrollTop,
      sourceId: minimizeSourceId,
    });
    onClose();
  }, [
    activeReel,
    creator,
    effectiveCreatorTracked,
    activeRightTab,
    minimizeSourceId,
    onClose,
  ]);

  const triggerAnimatedMinimize = useCallback(() => {
    if (!activeReel || isAnimatingMinimize) return;
    try {
      modalVideoRef.current?.pause();
    } catch {
      // ignore
    }
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      commitMinimizeNow();
      return;
    }
    setIsDraggingSwipe(false);
    setIsAnimatingMinimize(true);
    const slideTarget = typeof window !== 'undefined' ? Math.max(window.innerHeight, 560) : 640;
    setDragOffsetY(slideTarget);
    if (minimizeTimerRef.current !== null) {
      window.clearTimeout(minimizeTimerRef.current);
    }
    minimizeTimerRef.current = window.setTimeout(() => {
      minimizeTimerRef.current = null;
      commitMinimizeNow();
    }, 190);
  }, [activeReel, isAnimatingMinimize, commitMinimizeNow]);

  const startSwipeTrack = useCallback(
    (touch: React.Touch, fromHandleOrHeader: boolean) => {
      if (isAnimatingMinimize) return;
      const bodyScrollTop = scrollBodyRef.current ? scrollBodyRef.current.scrollTop : 0;
      swipeGestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        fromHandleOrHeader,
        startedAtTop: bodyScrollTop <= 0,
        engaged: false,
        lastDragY: 0,
      };
    },
    [isAnimatingMinimize]
  );

  const moveSwipeTrack = useCallback(
    (e: React.TouchEvent, touch: React.Touch) => {
      const gesture = swipeGestureRef.current;
      if (!gesture || isAnimatingMinimize) return;
      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      const bodyScrollTop = scrollBodyRef.current ? scrollBodyRef.current.scrollTop : 0;

      if (!gesture.engaged) {
        const shouldStart = shouldEngageSwipeMinimize({
          fromHandleOrHeader: gesture.fromHandleOrHeader,
          bodyScrollTop: gesture.startedAtTop ? bodyScrollTop : Math.max(1, bodyScrollTop),
          deltaX,
          deltaY,
        });
        if (!shouldStart) return;
        gesture.engaged = true;
        gesture.startY = touch.clientY;
        gesture.startTime = performance.now();
        setIsDraggingSwipe(true);
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      const nextDragY = Math.max(0, touch.clientY - gesture.startY);
      gesture.lastDragY = nextDragY;
      setDragOffsetY(nextDragY);
    },
    [isAnimatingMinimize]
  );

  const endSwipeTrack = useCallback(() => {
    const gesture = swipeGestureRef.current;
    swipeGestureRef.current = null;
    if (!gesture || !gesture.engaged || isAnimatingMinimize) {
      setIsDraggingSwipe(false);
      return;
    }
    const elapsedMs = performance.now() - gesture.startTime;
    const finalDragY = gesture.lastDragY;
    if (shouldCompleteSwipeMinimize(finalDragY, elapsedMs)) {
      triggerAnimatedMinimize();
    } else {
      setIsDraggingSwipe(false);
      setDragOffsetY(0);
    }
  }, [isAnimatingMinimize, triggerAnimatedMinimize]);

  // Keyboard shortcuts when modal is open
  useEffect(() => {
    if (!activeReel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape') handleExplicitClose();
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        handleExplicitClose();
      } else if (e.key === 'ArrowLeft' && onNavigatePrev) {
        e.preventDefault();
        onNavigatePrev();
      } else if (e.key === 'ArrowRight' && onNavigateNext) {
        e.preventDefault();
        onNavigateNext();
      } else if ((e.key === 'a' || e.key === 'A') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleAnalyzeVideoClick();
      } else if ((e.key === 'b' || e.key === 'B') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        if (onAddReelToBoard) {
          void onAddReelToBoard(activeReel);
          setActionNotice('Dropped Reel card onto Strategy Board.');
        } else {
          void handleSendToBoardAgentClick();
        }
      } else if ((e.key === 'h' || e.key === 'H') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleSaveHookToVault();
      } else if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleToggleTrackCreatorClick();
      } else if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleCopyPromptSummary();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeReel,
    handleExplicitClose,
    onNavigatePrev,
    onNavigateNext,
    handleAnalyzeVideoClick,
    onAddReelToBoard,
    handleSendToBoardAgentClick,
    handleSaveHookToVault,
    handleToggleTrackCreatorClick,
    handleCopyPromptSummary,
  ]);

  if (!activeReel) return null;

  const trendOnly = isTrendOnlyOutlier(activeReel.outlier_score);
  const outlierBadgeText = trendOnly
    ? 'TREND SIGNAL'
    : `${formatOutlierMultiplier(activeReel.outlier_score)} OUTLIER`;
  const swipeBackdropOpacity = computeSwipeBackdropOpacity(dragOffsetY);

  return (
    <OverlayPortal>
      <motion.div
        ref={backdropRef}
        initial={{ opacity: 0 }}
        animate={{ opacity: swipeBackdropOpacity }}
        transition={{ duration: isDraggingSwipe ? 0 : 0.18 }}
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="analyzer-modal-title"
        onClick={handleExplicitClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.98, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 34 }}
          data-testid="reel-native-player-modal"
          className="w-full sm:max-w-2xl lg:max-w-[1140px] max-h-[92dvh] lg:h-[86dvh] lg:max-h-[860px] bg-[#111419] border border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          style={{
            transform: dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined,
            transition: isDraggingSwipe
              ? 'none'
              : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: isDraggingSwipe || isAnimatingMinimize ? 'transform' : undefined,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Swipe-Down Grab Handle */}
          <div
            data-testid="reel-modal-drag-handle"
            onTouchStart={(e) => {
              if (e.touches[0]) startSwipeTrack(e.touches[0], true);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) moveSwipeTrack(e, e.touches[0]);
            }}
            onTouchEnd={endSwipeTrack}
            onTouchCancel={endSwipeTrack}
            className="pt-2.5 pb-1 shrink-0 touch-none cursor-grab active:cursor-grabbing flex justify-center bg-[#111419]"
          >
            <div className="w-10 h-1 rounded-full bg-white/20 mx-auto" />
          </div>
          {/* Sticky Top Header (always visible above scroll body; also supports swipe-down minimize) */}
          <header
            onTouchStart={(e) => {
              if (e.touches[0]) startSwipeTrack(e.touches[0], true);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) moveSwipeTrack(e, e.touches[0]);
            }}
            onTouchEnd={endSwipeTrack}
            onTouchCancel={endSwipeTrack}
            className="shrink-0 px-4 sm:px-5 pt-1.5 pb-3 bg-[#111419] border-b border-white/10 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-[#E89D3C] text-[#0B0E11] font-mono text-[11px] font-semibold tabular-nums shrink-0">
                {outlierBadgeText}
              </span>
              <span className="font-body text-[12px] font-medium text-[#F3F5F7] truncate max-w-[140px] sm:max-w-[200px]">
                @{activeReel.creator_handle}
              </span>
              <span className="hidden sm:inline text-[#222B35]">·</span>
              <span className="hidden sm:inline text-[11px] text-[#8D99A6] shrink-0">
                {formatRelativeReelAge(activeReel.posted_at)}
              </span>
              {activeReel.creator_handle && activeReel.creator_handle !== 'unknown' && (
                <button
                  type="button"
                  onClick={() => void handleToggleTrackCreatorClick()}
                  disabled={isTogglingTrack}
                  data-testid="modal-track-creator-button"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors duration-[120ms] shrink-0 cursor-pointer ${
                    effectiveCreatorTracked
                      ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                      : 'bg-[#0B0E11] border-white/10 hover:border-[#1D4D57] text-[#F3F5F7]'
                  }`}
                >
                  {effectiveCreatorTracked ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Tracking</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3 h-3" />
                      <span>+ Track</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={safePermalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border border-white/10 bg-[#0B0E11] hover:border-[#E89D3C]/60 font-body text-[12px] text-[#D4D4D8] hover:text-[#F8FAFC] transition-colors duration-[120ms] shrink-0"
              >
                <span>Instagram</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                id="minimize-analyzer-modal"
                type="button"
                data-testid="minimize-analyzer-modal-btn"
                onClick={triggerAnimatedMinimize}
                aria-label="Minimize video details"
                title="Minimize to bottom pill"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/10 bg-[#0B0E11] text-[#A1A1AA] hover:text-[#F59E0B] hover:border-[#F59E0B]/40 transition-colors cursor-pointer shrink-0"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
              <button
                id="close-analyzer-modal"
                type="button"
                onClick={handleExplicitClose}
                aria-label="Close Video Details"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/10 bg-[#0B0E11] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/25 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Single Smooth Scrollable Body on Mobile (splits into 2-pane desktop workspace at lg:) */}
          <div
            ref={scrollBodyRef}
            data-testid="reel-modal-scroll-body"
            onTouchStart={(e) => {
              if (e.touches[0]) startSwipeTrack(e.touches[0], false);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) moveSwipeTrack(e, e.touches[0]);
            }}
            onTouchEnd={endSwipeTrack}
            onTouchCancel={endSwipeTrack}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y lg:overflow-hidden lg:grid lg:grid-cols-12"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {/* Left / Top Pane: Properly Proportioned Cinema Video Player + Stats Strip */}
            <section
              aria-label="Reel video player"
              className="lg:col-span-5 bg-[#07090C] border-b lg:border-b-0 lg:border-r border-white/10 flex flex-col lg:min-h-0 lg:overflow-hidden"
            >
              {/* Full-Width Framed Video Container (renders crisp thumbnail poster cleanly behind video until ready) */}
              <div className="relative w-full h-[38dvh] max-h-[340px] sm:h-[420px] lg:h-auto lg:max-h-none lg:flex-1 lg:min-h-0 bg-[#07090C] flex items-center justify-center overflow-hidden">
                {!videoError && streamVideoSrc ? (
                  <>
                    {safeThumbUrl && !thumbError && !videoReady && (
                      <img
                        src={safeThumbUrl}
                        alt={activeReel.title}
                        referrerPolicy="no-referrer"
                        onError={() => setThumbError(true)}
                        className="absolute inset-0 w-full h-full object-contain bg-[#07090C]"
                      />
                    )}
                    {(!safeThumbUrl || thumbError) && !videoReady && (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#07090C]">
                        <Film className="h-10 w-10 text-[#8D99A6]/50" />
                      </div>
                    )}
                    <video
                      ref={modalVideoRef}
                      key={streamVideoSrc}
                      controls
                      autoPlay
                      playsInline
                      preload="auto"
                      src={streamVideoSrc}
                      onLoadStart={() => {
                        setVideoReady(false);
                        setIsBuffering(true);
                      }}
                      onWaiting={() => setIsBuffering(true)}
                      onLoadedData={() => {
                        setVideoReady(true);
                        setIsBuffering(false);
                      }}
                      onCanPlay={() => {
                        setVideoReady(true);
                        setIsBuffering(false);
                      }}
                      onPlaying={() => {
                        setVideoReady(true);
                        setIsBuffering(false);
                      }}
                      onError={() => void handleVideoElementError()}
                      className={`relative z-10 w-full h-full object-contain bg-transparent transition-opacity duration-150 ${
                        videoReady ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                    {isBuffering && (
                      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/35">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111419]/90 border border-white/15 shadow-lg">
                          <Loader2 className="h-5 w-5 animate-spin text-[#E89D3C]" />
                        </div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#A1A1AA]">
                          Loading stream
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {safeThumbUrl ? (
                      <img
                        src={safeThumbUrl}
                        alt={activeReel.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain opacity-45"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-black">
                        <Film className="h-10 w-10 text-[#8D99A6]" />
                      </div>
                    )}

                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 p-4 text-center">
                      <p className="text-[12px] font-medium leading-relaxed text-[#E04F4F] max-w-[260px]">
                        {videoError}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setVideoError(null);
                            setFallbackStreamUrl(null);
                            setHasAttemptedFallback(false);
                            setIsBuffering(true);
                            setVideoRetryNonce((n) => n + 1);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/15 bg-[#111419] px-3 py-1.5 text-[12px] font-medium text-[#F3F5F7] hover:border-[#E89D3C] transition-colors cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry stream
                        </button>
                        <a
                          href={safePermalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-3 py-1.5 text-[12px] font-medium text-[#0B0E11] hover:opacity-90 transition-opacity"
                        >
                          Instagram
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* 4-Column Metric Bar */}
              <div className="px-4 py-3 border-t border-white/10 bg-[#0B0E11] grid grid-cols-4 gap-2 font-mono text-[11px] tabular-nums shrink-0">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[#8D99A6] flex items-center gap-1">
                    <span>VIEWS</span>
                    <button
                      type="button"
                      onClick={() => void handleRefreshStats()}
                      disabled={isRefreshingStats}
                      data-testid="reel-player-refresh-stats-btn"
                      aria-label="Refresh live stats"
                      title="Refresh live views, likes, comments & outlier score from Instagram"
                      className="text-[#8D99A6] hover:text-[#E89D3C] inline-flex items-center disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshingStats ? 'animate-spin text-[#E89D3C]' : ''}`} />
                    </button>
                  </span>
                  <span data-testid="reel-player-views-value" className="text-[#F3F5F7] font-medium">
                    {formatCompactMetric(activeReel.views)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[#8D99A6]">LIKES</span>
                  <span className="text-[#F3F5F7] font-medium">
                    {formatCompactMetric(activeReel.likes)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[#8D99A6]">COMMENTS</span>
                  <span className="text-[#F3F5F7] font-medium">
                    {formatCompactMetric(activeReel.comments)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5 text-right">
                  <span className="text-[#8D99A6]">ENG</span>
                  <span className="text-[#E89D3C] font-medium">
                    {formatEngagementPercent(activeReel.engagement_rate, activeReel.views)}
                  </span>
                </div>
              </div>
            </section>

            {/* Right / Bottom Pane: Title, Link, Prev/Next, Tabs, Analysis & Transfer Actions */}
            <section
              aria-label="In-popup Reel intelligence"
              className="lg:col-span-7 bg-[#111419] flex flex-col lg:min-h-0 lg:overflow-hidden"
            >
              {/* Title + Link + Prev/Next + Desktop Keyboard Shortcuts */}
              <div className="px-4 sm:px-6 pt-4 pb-3 shrink-0 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <h2
                    id="analyzer-modal-title"
                    className="font-title text-[16px] sm:text-[18px] leading-[22px] sm:leading-[24px] font-semibold text-[#F3F5F7] line-clamp-2"
                  >
                    {activeReel.title}
                  </h2>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <LinkToAgentButton
                      variant="compact"
                      testId="modal-link-agent-btn"
                      asset={{
                        id: activeReel.shortcode,
                        type: 'reel',
                        title: activeReel.title || `@${activeReel.creator_handle}`,
                        subtitle: `@${activeReel.creator_handle}${activeReel.views ? ` · ${formatCompactMetric(activeReel.views)} views` : ''}`,
                        shortcode: activeReel.shortcode,
                        thumbnail_url: `/api/reels/${encodeURIComponent(activeReel.shortcode)}/thumb`,
                        payload: {
                          creator_handle: activeReel.creator_handle,
                          caption: activeReel.caption,
                          views: activeReel.views,
                          outlier_score: activeReel.outlier_score,
                          transcript: activeReel.transcript,
                          ai_breakdown: activeReel.ai_breakdown || savedBreakdown,
                        },
                      }}
                    />
                    {onNavigatePrev && (
                      <button
                        type="button"
                        onClick={onNavigatePrev}
                        aria-label="Previous Reel"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#8D99A6] hover:text-[#F3F5F7] hover:bg-[#0B0E11] transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                    )}
                    {onNavigateNext && (
                      <button
                        type="button"
                        onClick={onNavigateNext}
                        aria-label="Next Reel"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#8D99A6] hover:text-[#F3F5F7] hover:bg-[#0B0E11] transition-colors cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="hidden md:flex font-mono text-[11px] text-[#8D99A6]">
                  ←/→ Prev/Next · A Analyze · B Board · H Save Hook · T Track · E Copy Prompt
                </p>
              </div>

              {/* Tabs + Save to Vault / Analyze Video Controls */}
              <div className="px-4 sm:px-6 border-b border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                <div
                  className="flex items-center gap-4 sm:gap-5 overflow-x-auto scrollbar-none max-w-full"
                  role="tablist"
                  aria-label="Reel intelligence tabs"
                >
                  {(
                    [
                      { id: 'breakdown', label: 'Breakdown' },
                      { id: 'beats', label: 'Visual Beat Sheet' },
                      { id: 'transcript', label: 'Transcript & Caption' },
                    ] as const
                  ).map((tab) => {
                    const isSelected = activeRightTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setActiveRightTab(tab.id)}
                        className={`relative pb-2.5 font-body text-[13px] font-medium transition-colors duration-[120ms] cursor-pointer whitespace-nowrap shrink-0 ${
                          isSelected ? 'text-[#F3F5F7]' : 'text-[#8D99A6] hover:text-[#F3F5F7]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        {isSelected && (
                          <motion.span
                            layoutId="reel-modal-right-tab"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#E89D3C]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 pb-2.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleVault()}
                    disabled={isSavingVault}
                    className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-[6px] border text-[11px] font-medium transition-colors cursor-pointer ${
                      activeReel.vault_saved
                        ? 'bg-[#123138] border-[#1D4D57] text-[#F3F5F7]'
                        : 'bg-[#0B0E11] border-white/10 text-[#A1A1AA] hover:text-[#F3F5F7] hover:border-[#1D4D57]'
                    }`}
                  >
                    {isSavingVault ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : activeReel.vault_saved ? (
                      <BookmarkCheck className="w-3 h-3 text-[#E89D3C]" />
                    ) : (
                      <Bookmark className="w-3 h-3" />
                    )}
                    <span>{activeReel.vault_saved ? 'Saved in Vault' : 'Save to Vault'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleAnalyzeVideoClick()}
                    disabled={isAnalyzingVideo}
                    data-testid="analyze-video-button"
                    className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-[6px] text-[11px] font-semibold transition-opacity cursor-pointer disabled:opacity-50 ${
                      savedBreakdown
                        ? 'bg-[#0B0E11] border border-white/10 hover:border-[#E89D3C] text-[#F3F5F7]'
                        : 'bg-[#E89D3C] text-[#0B0E11] hover:opacity-90'
                    }`}
                  >
                    {isAnalyzingVideo ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Wand2 className="w-3 h-3" />
                    )}
                    <span>
                      {isAnalyzingVideo
                        ? 'Analyzing…'
                        : savedBreakdown
                          ? 'Refresh AI'
                          : 'Analyze Video'}
                    </span>
                  </button>
                </div>
              </div>

              {actionNotice && (
                <div className="px-4 sm:px-6 py-2 bg-[#123138] border-b border-[#1D4D57] text-[12px] text-[#F3F5F7] flex items-center justify-between gap-2 shrink-0">
                  <span>{actionNotice}</span>
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    className="text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer"
                    aria-label="Dismiss notice"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Analysis Content Body (flows inside single mobile scroll; independently scrollable on desktop lg:) */}
              <div
                ref={desktopScrollRef}
                data-testid="reel-modal-desktop-scroll"
                className="p-4 sm:p-6 lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain"
              >
              {activeRightTab === 'breakdown' && (
                <div className="flex flex-col gap-3" data-testid="reel-ai-breakdown-panel">
                  {savedBreakdown ? (
                    <>
                      {/* Block 1: HOOK FORMULA */}
                      <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-3.5 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                            HOOK FORMULA
                          </span>
                          <button
                            type="button"
                            onClick={handleSaveHookToVault}
                            data-testid="save-hook-vault-button"
                            className={`px-2.5 py-1 rounded-[6px] border font-body text-[12px] font-medium transition-colors cursor-pointer ${
                              hookSavedToBank
                                ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                                : 'bg-[#13181E] border-[#222B35] hover:border-[#E89D3C] text-[#F3F5F7]'
                            }`}
                          >
                            {hookSavedToBank ? '✓ Saved to Hook Vault' : 'Save to Hook Vault'}
                          </button>
                        </div>
                        <p className="font-body text-[14px] leading-[21px] text-[#F3F5F7]">
                          {renderBracketTokenFormula(savedBreakdown.hookMechanics || activeReel.title)}
                        </p>
                      </div>

                      {/* Block 2: CONTRAST MECHANISM / VISUAL SYSTEM */}
                      <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-3.5 flex flex-col gap-2">
                        <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                          CONTRAST MECHANISM
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline pt-2 border-t border-[#222B35]">
                          <span className="sm:col-span-4 font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                            STORY &amp; FRAMING
                          </span>
                          <span className="sm:col-span-8 font-body text-[13px] leading-[19px] text-[#8D99A6]">
                            {savedBreakdown.storyStructure || 'Contrast-led opening arc.'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline pt-2 border-t border-[#222B35]">
                          <span className="sm:col-span-4 font-label text-[11px] font-bold uppercase tracking-[0.08em] text-[#E89D3C]">
                            VISUAL &amp; EDITING EDGE
                          </span>
                          <span className="sm:col-span-8 font-body text-[13px] leading-[19px] text-[#F3F5F7]">
                            {savedBreakdown.visualLightingEditingStyle ||
                              'Immediate visual pattern interrupt in frame one.'}
                          </span>
                        </div>
                      </div>

                      {/* Block 3: WHY IT OUTPERFORMED */}
                      <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-3.5 flex flex-col gap-2">
                        <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                          WHY IT OUTPERFORMED
                        </span>
                        <ul className="flex flex-col gap-1.5 font-body text-[13px] leading-[19px] text-[#F3F5F7] list-disc pl-4">
                          {splitBullets(savedBreakdown.whyItOutperformed).map((bullet, idx) => (
                            <li key={idx}>{bullet}</li>
                          ))}
                        </ul>
                      </div>

                      {/* Block 4: REUSABLE TAKEAWAY */}
                      <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-3.5 flex flex-col gap-1.5">
                        <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                          REUSABLE TAKEAWAY
                        </span>
                        <p className="font-body text-[13px] leading-[19px] text-[#F3F5F7]">
                          {savedBreakdown.reusableTakeaway}
                        </p>
                      </div>
                    </>
                  ) : isAnalyzingVideo ? (
                    <div className="space-y-3" aria-busy="true" aria-label="Analyzing Reel">
                      {[1, 2, 3].map((block) => (
                        <div
                          key={block}
                          className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-4 space-y-2.5"
                        >
                          <div className="h-3 w-28 shimmer-skeleton rounded" />
                          <div className="h-4 w-11/12 shimmer-skeleton rounded" />
                          <div className="h-3.5 w-3/4 shimmer-skeleton rounded" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-[#0B0E11] border border-dashed border-[#222B35] rounded-[10px] p-6 text-center flex flex-col items-center justify-center">
                      <Wand2 className="h-7 w-7 text-[#E89D3C] mb-2.5" />
                      <p className="text-[14px] font-semibold text-[#F3F5F7]">
                        Ready to Dissect This Reel
                      </p>
                      <p className="mt-1 text-[13px] text-[#8D99A6] max-w-sm">
                        Generate and cache the structured hook formula, contrast mechanism, beat sheet, and reusable takeaway.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleAnalyzeVideoClick()}
                        disabled={isAnalyzingVideo}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-4 py-2 text-[12px] font-semibold text-[#0B0E11] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Analyze Video Now</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeRightTab === 'beats' && (
                <div className="flex flex-col gap-2.5" data-testid="reel-visual-beats-panel">
                  {savedBreakdown && savedBreakdown.pacingAndRetentionBeats.length > 0 ? (
                    savedBreakdown.pacingAndRetentionBeats.map((beat, idx) => {
                      const parsed = splitBeatTimecode(beat, idx);
                      return (
                        <div
                          key={idx}
                          className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-3.5 flex items-start justify-between gap-3"
                        >
                          <span className="font-mono text-[11px] font-medium text-[#E89D3C] tabular-nums shrink-0 pt-0.5">
                            {parsed.timecode}
                          </span>
                          <span className="font-body text-[13px] leading-[19px] text-[#F3F5F7] flex-1">
                            {parsed.text}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <div className="bg-[#0B0E11] border border-dashed border-[#222B35] rounded-[10px] p-6 text-center flex flex-col items-center">
                      <p className="text-[13px] text-[#8D99A6]">
                        No visual beat sheet extracted yet for this Reel.
                      </p>
                      <button
                        type="button"
                        onClick={() => void runVideoAnalysis(true)}
                        disabled={isAnalyzingVideo}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-[6px] bg-[#E89D3C] px-3.5 py-1.5 text-[12px] font-semibold text-[#0B0E11] cursor-pointer disabled:opacity-50"
                      >
                        {isAnalyzingVideo ? 'Analyzing…' : 'Generate Visual Beat Sheet'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeRightTab === 'transcript' && (
                <div className="flex flex-col gap-3" data-testid="reel-transcript-caption-panel">
                  <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                        SPOKEN TRANSCRIPT
                      </span>
                      <div className="flex items-center gap-1.5">
                        {!activeReel.transcript?.trim() && (
                          <button
                            type="button"
                            onClick={() => void handleFetchTranscript()}
                            disabled={isFetchingTranscript}
                            className="px-2.5 py-1 rounded-[6px] bg-[#123138] border border-[#1D4D57] text-[11px] font-medium text-[#F3F5F7] hover:border-[#E89D3C] cursor-pointer disabled:opacity-50"
                          >
                            {isFetchingTranscript ? 'Transcribing…' : 'Extract Transcript'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyPromptSummary()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#E89D3C] text-[11px] font-medium text-[#F3F5F7] cursor-pointer"
                        >
                          {copiedPrompt ? (
                            <Check className="w-3 h-3 text-[#38B27A]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedPrompt ? 'Copied' : 'Copy Prompt'}</span>
                        </button>
                      </div>
                    </div>
                    <p className="font-body text-[13px] leading-[20px] text-[#F3F5F7] whitespace-pre-wrap">
                      {activeReel.transcript?.trim() ||
                        'Transcript not extracted yet. Click "Extract Transcript" or "Dissect into New Script →" to extract automatically.'}
                    </p>
                  </div>

                  <div className="bg-[#0B0E11] border border-[#222B35] rounded-[10px] p-4 space-y-2">
                    <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6]">
                      INSTAGRAM CAPTION
                    </span>
                    <p className="font-body text-[13px] leading-[20px] text-[#8D99A6] whitespace-pre-wrap">
                      {activeReel.caption?.trim() || 'No caption provided on this Reel.'}
                    </p>
                  </div>
                </div>
              )}
            </div>

              {/* Transfer Action Footer (scrolls naturally on mobile with generous safe-area clearance; pinned on lg desktop) */}
              <footer className="px-4 sm:px-6 pt-3.5 pb-[calc(32px+env(safe-area-inset-bottom))] lg:pb-3.5 border-t border-white/10 bg-[#111419] shrink-0 flex flex-wrap items-center justify-between gap-2">
                {onSendToVideoAnalyzer ? (
                  <button
                    type="button"
                    onClick={() => void handleSendToVideoAnalyzerClick()}
                    disabled={isSendingToAnalyzer}
                    data-testid="send-to-video-analyzer-button"
                    className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[#0B0E11] border border-white/10 hover:border-[#1D4D57] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] disabled:opacity-50 cursor-pointer"
                  >
                    {isSendingToAnalyzer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Send to Video Analyzer</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
                  {onSendToBoardAgent && (
                    <button
                      type="button"
                      onClick={() => void handleSendToBoardAgentClick()}
                      disabled={isSendingToBoard}
                      data-testid="send-to-board-agent-button"
                      className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[#123138] border border-[#1D4D57] hover:border-[#E89D3C] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] disabled:opacity-50 cursor-pointer"
                    >
                      {isSendingToBoard && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Send to AI Agent Board</span>
                    </button>
                  )}

                  {onDissectIntoScript && (
                    <button
                      type="button"
                      onClick={() => void handleDissectClick()}
                      disabled={isPreparingDissect}
                      data-testid="dissect-into-script-button"
                      className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#E89D3C] text-[#0B0E11] font-body text-[12px] font-semibold hover:opacity-90 transition-opacity duration-[120ms] disabled:opacity-50 cursor-pointer"
                    >
                      {isPreparingDissect && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>
                        {isPreparingDissect ? 'Preparing Script…' : 'Dissect into New Script →'}
                      </span>
                    </button>
                  )}
                </div>
              </footer>
            </section>
          </div>
        </motion.div>
      </motion.div>
    </OverlayPortal>
  );
};
