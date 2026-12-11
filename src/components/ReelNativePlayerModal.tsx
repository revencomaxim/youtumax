import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { LinkToAgentButton } from './LinkToAgentButton';
import { updateLiveWorkspaceState } from '../utils/ecosystemBus';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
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
}

type ModalRightTab = 'breakdown' | 'beats' | 'transcript';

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
}) => {
  const [activeReel, setActiveReel] = useState<GlobalReelItem | null>(reel);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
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
  const [activeRightTab, setActiveRightTab] = useState<ModalRightTab>('breakdown');

  useEffect(() => {
    setActiveReel(reel);
    setVideoError(null);
    setFallbackStreamUrl(null);
    setHasAttemptedFallback(false);
    setIsBuffering(Boolean(reel));
    setLocalTrackedOverride(null);
    setActionNotice(null);
    setHookSavedToBank(false);
    setCopiedPrompt(false);
    setActiveRightTab('breakdown');
    updateLiveWorkspaceState({
      activeReelShortcode: reel?.shortcode || null,
    });
    return () => {
      updateLiveWorkspaceState({ activeReelShortcode: null });
    };
  }, [reel]);

  const savedBreakdown: ReelAiBreakdown | null = useMemo(
    () => (activeReel ? normalizeReelAiBreakdown(activeReel.ai_breakdown) : null),
    [activeReel]
  );

  const effectiveCreatorTracked = useMemo(() => {
    if (!activeReel) return false;
    return localTrackedOverride !== null
      ? localTrackedOverride
      : Boolean(isCreatorTracked ?? creator?.is_tracked);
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
        if (e.key === 'Escape') onClose();
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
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
    onClose,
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

  return (
    <OverlayPortal>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.18 }}
        className="fixed inset-0 z-50 bg-[#0B0E11]/80 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="analyzer-modal-title"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
          data-testid="reel-native-player-modal"
          className="w-full max-w-[1160px] h-[88vh] lg:h-[86vh] max-h-[860px] bg-[#13181E]/95 backdrop-blur-md border border-[#222B35] rounded-[12px] shadow-2xl flex flex-col lg:grid lg:grid-cols-12 overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Left Column (~42% width): Dark Cinema Screening Pane */}
          <section
            aria-label="Reel video player"
            className="lg:col-span-5 bg-[#0B0E11] border-b lg:border-b-0 lg:border-r border-[#222B35] p-4 flex flex-col justify-between gap-3 min-h-[260px] lg:min-h-0 overflow-hidden"
          >
            {/* Top Bar Above Player */}
            <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-full bg-[#E89D3C] text-[#0B0E11] font-mono text-[11px] font-medium tabular-nums shrink-0">
                  {outlierBadgeText}
                </span>
                <span className="font-body text-[12px] font-medium text-[#F3F5F7] truncate">
                  @{activeReel.creator_handle}
                </span>
                <span className="text-[#222B35]">·</span>
                <span className="text-[11px] text-[#8D99A6] shrink-0">
                  {formatRelativeReelAge(activeReel.posted_at)}
                </span>
                {activeReel.creator_handle && activeReel.creator_handle !== 'unknown' && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTrackCreatorClick()}
                    disabled={isTogglingTrack}
                    data-testid="modal-track-creator-button"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium transition-colors duration-[120ms] shrink-0 cursor-pointer ${
                      effectiveCreatorTracked
                        ? 'bg-[#123138] border-[#38B27A]/60 text-[#38B27A]'
                        : 'bg-[#13181E] border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7]'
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
              <a
                href={safePermalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-body text-[12px] text-[#8D99A6] hover:text-[#F3F5F7] transition-colors duration-[120ms] shrink-0"
              >
                <span>Instagram</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* 9:16 Vertical Video Player Frame */}
            <div className="relative flex-1 min-h-0 flex items-center justify-center">
              <div className="relative aspect-[9/16] h-full max-h-[34vh] lg:max-h-full w-auto max-w-[320px] rounded-[10px] overflow-hidden border border-[#222B35] bg-[#0B0E11] flex items-center justify-center">
                {!videoError ? (
                  <>
                    <video
                      key={streamVideoSrc}
                      controls
                      autoPlay
                      playsInline
                      preload="auto"
                      poster={safeThumbUrl || undefined}
                      src={streamVideoSrc}
                      onLoadStart={() => setIsBuffering(true)}
                      onWaiting={() => setIsBuffering(true)}
                      onLoadedData={() => setIsBuffering(false)}
                      onCanPlay={() => setIsBuffering(false)}
                      onPlaying={() => setIsBuffering(false)}
                      onError={() => void handleVideoElementError()}
                      className="h-full w-full object-contain bg-[#0B0E11]"
                    />
                    {isBuffering && (
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0E11]/45">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#13181E]/90 border border-[#222B35] shadow-lg">
                          <Loader2 className="h-5 w-5 animate-spin text-[#E89D3C]" />
                        </div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#8D99A6]">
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
                        className="h-full w-full object-cover opacity-40"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#0B0E11]">
                        <Film className="h-10 w-10 text-[#8D99A6]" />
                      </div>
                    )}

                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B0E11]/75 p-4 text-center">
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
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#222B35] bg-[#13181E] px-3 py-1.5 text-[12px] font-medium text-[#F3F5F7] hover:border-[#E89D3C] transition-colors cursor-pointer"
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
            </div>

            {/* Bottom 4-Column Metric Bar */}
            <div className="pt-2.5 border-t border-[#222B35] grid grid-cols-4 gap-2 font-mono text-[11px] tabular-nums shrink-0">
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

          {/* Right Column (~58% width): Structured Intelligence & Transfer Workspace */}
          <section
            aria-label="In-popup Reel intelligence"
            className="lg:col-span-7 bg-[#13181E] flex flex-col flex-1 min-h-0 overflow-hidden"
          >
            {/* Pinned Modal Header */}
            <div className="px-5 sm:px-6 pt-4 sm:pt-5 pb-3 shrink-0 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                <h2
                  id="analyzer-modal-title"
                  className="font-title text-[17px] sm:text-[18px] leading-[24px] font-semibold text-[#F3F5F7] line-clamp-2"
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
                  <button
                    id="close-analyzer-modal"
                    type="button"
                    onClick={onClose}
                    aria-label="Close Reel analyzer"
                    className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#8D99A6] hover:text-[#F3F5F7] hover:bg-[#0B0E11] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <p className="font-mono text-[11px] text-[#8D99A6]">
                ←/→ Prev/Next · A Analyze · B Board · H Save Hook · T Track · E Copy Prompt
              </p>
            </div>

            {/* Pinned Clean Horizontal Tabs + Save/Analyze Controls */}
            <div className="px-5 sm:px-6 border-b border-[#222B35] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-5" role="tablist" aria-label="Reel intelligence tabs">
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
                      className={`relative pb-2.5 font-body text-[13px] font-medium transition-colors duration-[120ms] cursor-pointer whitespace-nowrap ${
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

              <div className="flex items-center gap-1.5 pb-2">
                <button
                  type="button"
                  onClick={() => void handleToggleVault()}
                  disabled={isSavingVault}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-[11px] font-medium transition-colors cursor-pointer ${
                    activeReel.vault_saved
                      ? 'bg-[#123138] border-[#1D4D57] text-[#F3F5F7]'
                      : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7] hover:border-[#1D4D57]'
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
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-[11px] font-semibold transition-opacity cursor-pointer disabled:opacity-50 ${
                    savedBreakdown
                      ? 'bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[#F3F5F7]'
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
              <div className="px-5 sm:px-6 py-2 bg-[#123138] border-b border-[#1D4D57] text-[12px] text-[#F3F5F7] flex items-center justify-between gap-2 shrink-0">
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

            {/* Single Scrollable Content Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6">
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

            {/* Pinned Transfer Action Footer (3 clean buttons in one row) */}
            <footer className="px-5 sm:px-6 py-3.5 border-t border-[#222B35] bg-[#13181E] shrink-0 flex flex-wrap items-center justify-between gap-2">
              {onSendToVideoAnalyzer ? (
                <button
                  type="button"
                  onClick={() => void handleSendToVideoAnalyzerClick()}
                  disabled={isSendingToAnalyzer}
                  data-testid="send-to-video-analyzer-button"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#1D4D57] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] disabled:opacity-50 cursor-pointer"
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
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#123138] border border-[#1D4D57] hover:border-[#E89D3C] text-[#F3F5F7] font-body text-[12px] font-medium transition-colors duration-[120ms] disabled:opacity-50 cursor-pointer"
                  >
                    {isSendingToBoard && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Send to Board Agent</span>
                  </button>
                )}

                {onDissectIntoScript && (
                  <button
                    type="button"
                    onClick={() => void handleDissectClick()}
                    disabled={isPreparingDissect}
                    data-testid="dissect-into-script-button"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] font-body text-[12px] font-semibold hover:opacity-90 transition-opacity duration-[120ms] disabled:opacity-50 cursor-pointer"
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
        </motion.div>
      </motion.div>
    </OverlayPortal>
  );
};
