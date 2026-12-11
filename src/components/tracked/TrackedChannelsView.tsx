import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkCheck,
  Film,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { aiFetch } from '../../utils/aiClientUtils';
import {
  formatCompactMetric,
  formatOutlierMultiplier,
  formatRelativeReelAge,
  getSafeR2MediaUrl,
  isTrendOnlyOutlier,
  type GlobalCreatorItem,
  type GlobalReelItem,
} from '../../types/reelsFeed';
import {
  getCreatorInitials,
  getReelThumbnailUrl,
  groupTrackedCreatorRows,
  normalizeCreatorHandle,
} from '../../utils/trackedChannelsUtils';
import { TrackedCreatorVideoDrawer } from './TrackedCreatorVideoDrawer';

export interface TrackedChannelsViewProps {
  userId?: string | null;
  onOpenMyChannelPulse: () => void;
  onAdaptInStudio?: (reel: GlobalReelItem) => void;
}

const DEFAULT_REELS_PER_CREATOR = 10;

export const TrackedChannelsView: React.FC<TrackedChannelsViewProps> = ({
  userId = null,
  onOpenMyChannelPulse,
  onAdaptInStudio,
}) => {
  const [trackedHandles, setTrackedHandles] = useState<string[]>([]);
  const [creators, setCreators] = useState<GlobalCreatorItem[]>([]);
  const [reels, setReels] = useState<GlobalReelItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // + Track Channel inline form
  const [showAddForm, setShowAddForm] = useState(false);
  const [handleInput, setHandleInput] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  // Per-creator transient states
  const [syncingHandle, setSyncingHandle] = useState<string | null>(null);
  const [removingHandle, setRemovingHandle] = useState<string | null>(null);
  const [expandedCreators, setExpandedCreators] = useState<Record<string, boolean>>({});
  const [failedThumbCodes, setFailedThumbCodes] = useState<Record<string, boolean>>({});
  const [failedAvatarHandles, setFailedAvatarHandles] = useState<Record<string, boolean>>({});

  // Slide-over drawer state
  const [drawerSelection, setDrawerSelection] = useState<{
    handle: string;
    shortcode: string;
  } | null>(null);
  const [savingVaultCode, setSavingVaultCode] = useState<string | null>(null);

  const addInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchTrackedData = useCallback(async (opts?: { silent?: boolean }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!opts?.silent) setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({
        tab: 'tracked',
        sort: 'posted_at',
        sortBy: 'posted_at',
        minViews: '0',
        limit: '180',
        offset: '0',
      });
      const res = await aiFetch(`/api/reels/feed?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        reels?: GlobalReelItem[];
        items?: GlobalReelItem[];
        creators?: GlobalCreatorItem[];
        trackedHandles?: string[];
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok) {
        throw new Error(data.error || 'Could not load tracked channels.');
      }

      const loadedReels = Array.isArray(data.reels)
        ? data.reels
        : Array.isArray(data.items)
          ? data.items
          : [];
      setReels(loadedReels);
      setCreators(Array.isArray(data.creators) ? data.creators : []);
      setTrackedHandles(Array.isArray(data.trackedHandles) ? data.trackedHandles : []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setReels([]);
      setCreators([]);
      setTrackedHandles([]);
      setError(err instanceof Error ? err.message : 'Unable to load tracked channels.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    // Immediately clear any previously signed-in account's tracked state before refetching
    abortRef.current?.abort();
    setTrackedHandles([]);
    setCreators([]);
    setReels([]);
    setDrawerSelection(null);
    setExpandedCreators({});
    setError(null);
    setNotice(null);
    void fetchTrackedData();
    return () => abortRef.current?.abort();
  }, [userId, fetchTrackedData]);

  useEffect(() => {
    if (showAddForm) {
      window.setTimeout(() => addInputRef.current?.focus(), 40);
    }
  }, [showAddForm]);

  const creatorGroups = useMemo(
    () => groupTrackedCreatorRows(trackedHandles, creators, reels),
    [trackedHandles, creators, reels]
  );

  const activeDrawerGroup = useMemo(() => {
    if (!drawerSelection) return null;
    return (
      creatorGroups.find((g) => g.handle === drawerSelection.handle) || null
    );
  }, [creatorGroups, drawerSelection]);

  const activeDrawerReel = useMemo(() => {
    if (!drawerSelection || !activeDrawerGroup) return null;
    return (
      activeDrawerGroup.reels.find((r) => r.shortcode === drawerSelection.shortcode) ||
      activeDrawerGroup.reels[0] ||
      null
    );
  }, [activeDrawerGroup, drawerSelection]);

  const handleTrackChannel = async (rawHandle: string, force = false) => {
    const cleaned = normalizeCreatorHandle(rawHandle);
    if (!cleaned) {
      setAddError('Enter an Instagram handle (e.g. @kallaway).');
      return;
    }

    if (force) {
      setSyncingHandle(cleaned);
    } else {
      setIsAdding(true);
      setAddError(null);
    }
    setError(null);
    setNotice(null);

    try {
      const res = await aiFetch('/api/reels/track-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: cleaned, force }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        creator?: GlobalCreatorItem;
        reels?: GlobalReelItem[];
        fromCache?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Could not track @${cleaned}.`);
      }

      const handleLabel = data.creator?.handle ? `@${data.creator.handle}` : `@${cleaned}`;
      const syncedCount = Array.isArray(data.reels) ? data.reels.length : 0;
      setNotice(
        data.fromCache
          ? `Tracking ${handleLabel} — loaded ${syncedCount} cached Reels.`
          : `Synced ${handleLabel} — ${syncedCount} Reels ready.`
      );
      if (!force) {
        setHandleInput('');
        setShowAddForm(false);
      }
      await fetchTrackedData({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Channel sync failed.';
      if (!force) {
        setAddError(msg);
      } else {
        setError(msg);
      }
    } finally {
      setIsAdding(false);
      setSyncingHandle(null);
    }
  };

  const handleUntrackChannel = async (handle: string) => {
    setRemovingHandle(handle);
    setError(null);
    setNotice(null);
    try {
      const res = await aiFetch(`/api/reels/track-channel/${encodeURIComponent(handle)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Could not remove @${handle}.`);
      }
      setTrackedHandles((prev) => prev.filter((h) => normalizeCreatorHandle(h) !== handle));
      setCreators((prev) =>
        prev.map((c) =>
          normalizeCreatorHandle(c.handle) === handle ? { ...c, is_tracked: false } : c
        )
      );
      setDrawerSelection((curr) => (curr && curr.handle === handle ? null : curr));
      setNotice(`Stopped tracking @${handle}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not untrack channel.');
    } finally {
      setRemovingHandle(null);
    }
  };

  const handleToggleSaveVault = async (targetReel: GlobalReelItem) => {
    const nextSaved = !Boolean(targetReel.vault_saved);
    setSavingVaultCode(targetReel.shortcode);
    setReels((prev) =>
      prev.map((item) =>
        item.shortcode === targetReel.shortcode ? { ...item, vault_saved: nextSaved } : item
      )
    );
    try {
      const res = nextSaved
        ? await aiFetch('/api/reels/vault', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shortcode: targetReel.shortcode, savedFrom: 'manual' }),
          })
        : await aiFetch(`/api/reels/vault/${encodeURIComponent(targetReel.shortcode)}`, {
            method: 'DELETE',
          });
      const data = (await res.json().catch(() => ({}))) as {
        reel?: GlobalReelItem;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not update Vault.');
      }
      if (data.reel) {
        setReels((prev) =>
          prev.map((item) =>
            item.shortcode === targetReel.shortcode ? { ...item, ...data.reel } : item
          )
        );
      }
    } catch (err) {
      // Revert optimistic toggle
      setReels((prev) =>
        prev.map((item) =>
          item.shortcode === targetReel.shortcode ? { ...item, vault_saved: !nextSaved } : item
        )
      );
      setError(err instanceof Error ? err.message : 'Could not update Vault.');
    } finally {
      setSavingVaultCode(null);
    }
  };

  return (
    <div
      data-testid="discover-tracked-channels-view"
      className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-4 min-w-0"
    >
      {/* Single Clean Dark-Room Header */}
      <header
        data-testid="tracked-channels-header"
        className="rounded-xl border border-white/[0.08] bg-[#111419] p-3 sm:p-4 space-y-3 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F8FAFC] truncate">
              Tracked Channels
            </h1>
            <span
              data-testid="tracked-channels-count"
              className="font-mono text-xs tabular-nums text-[#A1A1AA] px-2 py-0.5 rounded-md bg-[#0B0D10] border border-white/[0.08] shrink-0"
            >
              {creatorGroups.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="tracked-add-channel-toggle-btn"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setAddError(null);
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Track Channel</span>
            </button>

            <button
              type="button"
              data-testid="tracked-my-channel-pulse-toggle-btn"
              onClick={onOpenMyChannelPulse}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-[#F59E0B]/45 text-xs font-medium text-[#D4D4D8] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap transition-colors"
            >
              <Activity className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
              <span>My Channel Pulse</span>
            </button>
          </div>
        </div>

        {/* Inline + Track Channel Form (iOS Safari 16px safe) */}
        {showAddForm && (
          <form
            data-testid="tracked-add-channel-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleTrackChannel(handleInput, false);
            }}
            className="pt-3 border-t border-white/[0.08] space-y-2"
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
              <input
                ref={addInputRef}
                type="text"
                value={handleInput}
                onChange={(e) => {
                  setHandleInput(e.target.value);
                  if (addError) setAddError(null);
                }}
                placeholder="Enter Instagram @handle or profile URL..."
                aria-label="Instagram creator handle"
                className="flex-1 min-w-0 rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 py-2.5 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B]/60 focus:outline-none"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={isAdding || !handleInput.trim()}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isAdding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>{isAdding ? 'Syncing...' : 'Track & Sync'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    setAddError(null);
                  }}
                  className="inline-flex items-center justify-center min-h-[42px] px-3 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
            {addError && (
              <p role="alert" className="text-xs text-red-400">
                {addError}
              </p>
            )}
          </form>
        )}
      </header>

      {/* Status & Error Notices */}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300"
        >
          <span className="min-w-0">{notice}</span>
          <button
            type="button"
            aria-label="Dismiss status notice"
            onClick={() => setNotice(null)}
            className="text-emerald-300/80 hover:text-emerald-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
        >
          <span className="min-w-0">{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="text-red-300/80 hover:text-red-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Creator Rows + Neat Multi-Column Thumbnail Grids */}
      {loading ? (
        <div className="space-y-4">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="rounded-xl border border-white/[0.08] bg-[#111419] p-3 sm:p-4 space-y-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-white/[0.06] shimmer-skeleton shrink-0" />
                <div className="space-y-1.5 flex-1 max-w-[220px]">
                  <div className="h-3.5 rounded bg-white/[0.06] shimmer-skeleton w-32" />
                  <div className="h-2.5 rounded bg-white/[0.04] shimmer-skeleton w-44" />
                </div>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {Array.from({ length: 5 }).map((_, tileIdx) => (
                  <div
                    key={tileIdx}
                    className="aspect-[9/16] rounded-lg bg-[#07090C] border border-white/[0.06] shimmer-skeleton"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : creatorGroups.length === 0 ? (
        <div
          data-testid="tracked-channels-empty"
          className="rounded-xl border border-white/[0.08] bg-[#111419] px-5 py-12 text-center space-y-3"
        >
          <Users className="w-7 h-7 text-[#F59E0B] mx-auto" />
          <div className="text-sm font-semibold text-[#F8FAFC]">No tracked channels yet</div>
          <p className="text-xs text-[#A1A1AA] max-w-md mx-auto">
            Track your favorite Instagram creators to monitor their latest Reels in a clean grid and
            adapt breakout hits in Studio.
          </p>
          <button
            type="button"
            onClick={() => setShowAddForm(true)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Track Channel</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {creatorGroups.map(({ handle, creator, reels: creatorReels }) => {
            const safeAvatarUrl = !failedAvatarHandles[handle]
              ? getSafeR2MediaUrl(creator.avatar_r2_url)
              : null;
            const isSyncing = syncingHandle === handle;
            const isRemoving = removingHandle === handle;
            const isExpanded = Boolean(expandedCreators[handle]);
            const visibleReels = isExpanded
              ? creatorReels
              : creatorReels.slice(0, DEFAULT_REELS_PER_CREATOR);
            const hiddenCount = Math.max(0, creatorReels.length - visibleReels.length);

            const metaParts: string[] = [];
            if (creator.followers_count > 0) {
              metaParts.push(`${formatCompactMetric(creator.followers_count)} followers`);
            }
            metaParts.push(`${creatorReels.length} ${creatorReels.length === 1 ? 'Reel' : 'Reels'}`);
            if (creator.last_synced_at) {
              metaParts.push(`Synced ${formatRelativeReelAge(creator.last_synced_at)}`);
            }

            return (
              <article
                key={handle}
                data-testid={`tracked-creator-card-${handle}`}
                className="rounded-xl border border-white/[0.08] bg-[#111419] p-3 sm:p-4 space-y-3 min-w-0"
              >
                {/* Compact Creator Header Row */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-full border border-white/[0.1] bg-[#0B0D10] overflow-hidden shrink-0 flex items-center justify-center text-xs font-mono font-semibold text-[#F8FAFC]">
                      {safeAvatarUrl ? (
                        <img
                          src={safeAvatarUrl}
                          alt={`@${handle}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                          onError={() =>
                            setFailedAvatarHandles((prev) => ({ ...prev, [handle]: true }))
                          }
                        />
                      ) : (
                        <span>{getCreatorInitials(handle, creator.full_name)}</span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-semibold text-[#F8FAFC] truncate">
                          @{handle}
                        </span>
                        {creator.full_name &&
                          creator.full_name.trim().toLowerCase() !== handle.toLowerCase() && (
                            <span className="hidden sm:inline text-xs text-[#71717A] truncate">
                              · {creator.full_name.trim()}
                            </span>
                          )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#71717A] truncate mt-0.5">
                        {metaParts.join(' · ')}
                      </div>
                    </div>
                  </div>

                  {/* Refresh & Untrack Icon Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={isSyncing || isRemoving}
                      aria-label={`Refresh reels for @${handle}`}
                      title={`Refresh @${handle}`}
                      onClick={() => void handleTrackChannel(handle, true)}
                      className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-[#F59E0B]/40 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-[#F59E0B]' : ''}`} />
                    </button>
                    <button
                      type="button"
                      disabled={isRemoving || isSyncing}
                      aria-label={`Stop tracking @${handle}`}
                      title={`Untrack @${handle}`}
                      onClick={() => void handleUntrackChannel(handle)}
                      className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-red-400 hover:border-red-500/40 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      {isRemoving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Tight 9:16 Thumbnail Grid */}
                {creatorReels.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0B0D10] px-3 py-2.5 text-xs text-[#A1A1AA]">
                    <span>No synced Reels indexed for @{handle} yet.</span>
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => void handleTrackChannel(handle, true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F59E0B] hover:text-amber-300 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{isSyncing ? 'Syncing...' : 'Sync Reels'}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      data-testid={`tracked-creator-grid-${handle}`}
                      className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2"
                    >
                      {visibleReels.map((reel) => {
                        const thumbUrl = getReelThumbnailUrl(reel);
                        const thumbFailed = Boolean(failedThumbCodes[reel.shortcode]);
                        const hasOutlier = !isTrendOnlyOutlier(reel.outlier_score);
                        const isStrongOutlier = hasOutlier && (reel.outlier_score ?? 0) >= 2;

                        return (
                          <button
                            key={reel.shortcode}
                            type="button"
                            data-testid={`tracked-reel-tile-${reel.shortcode}`}
                            aria-label={`Preview Reel by @${handle}: ${reel.title || reel.shortcode}`}
                            onClick={() =>
                              setDrawerSelection({ handle, shortcode: reel.shortcode })
                            }
                            className="aspect-[9/16] relative rounded-lg overflow-hidden bg-[#07090C] border border-white/[0.08] hover:border-[#F59E0B]/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] group cursor-pointer text-left transition-colors"
                          >
                            {thumbUrl && !thumbFailed ? (
                              <img
                                src={thumbUrl}
                                alt={reel.title || `@${handle} Reel`}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                onError={() =>
                                  setFailedThumbCodes((prev) => ({
                                    ...prev,
                                    [reel.shortcode]: true,
                                  }))
                                }
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200 motion-reduce:transition-none"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-[#07090C] text-[#52525B]">
                                <Film className="w-5 h-5" />
                              </div>
                            )}

                            {/* Subtle Play Indicator */}
                            <span
                              aria-hidden="true"
                              className="absolute inset-0 flex items-center justify-center pointer-events-none"
                            >
                              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/55 border border-white/15 flex items-center justify-center text-white/90 group-hover:bg-[#F59E0B] group-hover:text-[#0B0D10] group-hover:border-[#F59E0B] transition-colors">
                                <Play className="w-3.5 h-3.5 translate-x-0.5 fill-current" />
                              </span>
                            </span>

                            {/* Saved indicator */}
                            {reel.vault_saved && (
                              <span
                                aria-label="Saved in Vault"
                                className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/70 border border-[#F59E0B]/50 flex items-center justify-center text-[#F59E0B]"
                              >
                                <BookmarkCheck className="w-3 h-3" />
                              </span>
                            )}

                            {/* Compact Bottom Overlay (Views + Outlier) */}
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-1.5 pb-1.5 pt-6 flex items-end justify-between gap-1">
                              <span className="font-mono text-[10px] tabular-nums font-medium text-[#F8FAFC] truncate">
                                {formatCompactMetric(reel.views)}
                              </span>
                              {hasOutlier && (
                                <span
                                  className={`font-mono text-[10px] tabular-nums font-semibold shrink-0 ${
                                    isStrongOutlier ? 'text-[#F59E0B]' : 'text-[#D4D4D8]'
                                  }`}
                                >
                                  {formatOutlierMultiplier(reel.outlier_score)}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {hiddenCount > 0 && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCreators((prev) => ({ ...prev, [handle]: true }))
                          }
                          className="text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
                        >
                          Show {hiddenCount} more {hiddenCount === 1 ? 'Reel' : 'Reels'} from @
                          {handle}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Smooth Right-Side Video Slide-Over Drawer */}
      <TrackedCreatorVideoDrawer
        open={Boolean(drawerSelection && activeDrawerReel)}
        reel={activeDrawerReel}
        creator={activeDrawerGroup?.creator ?? null}
        creatorReels={activeDrawerGroup?.reels ?? []}
        onSelectReel={(nextReel) =>
          setDrawerSelection((curr) =>
            curr ? { handle: curr.handle, shortcode: nextReel.shortcode } : null
          )
        }
        onClose={() => setDrawerSelection(null)}
        onToggleSaveVault={handleToggleSaveVault}
        isSavingVault={Boolean(activeDrawerReel && savingVaultCode === activeDrawerReel.shortcode)}
        onAdaptInStudio={onAdaptInStudio}
      />
    </div>
  );
};
