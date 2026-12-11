import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { aiFetch } from '../utils/aiClientUtils';
import {
  computeAudioTrendScore,
  extractCreatorDnaAudioSignals,
  sortAudioTracks,
  type AudioLibrarySortMode,
  type GlobalAudioTrackRow,
} from '../utils/audioLibraryUtils';
import {
  countSavedSoundsFilters,
  filterAndSortSavedSounds,
  type SavedSoundsSortOption,
  type SavedSoundsTrackFilter,
} from '../utils/vaultFilterUtils';
import { VaultControlBar } from './vault/VaultControlBar';
import type { CreatorProfile } from '../utils/onboardingUtils';
import type { BrandProfile } from '../types/aiBoard';
import { formatCompactMetric, type GlobalReelItem } from '../types/reelsFeed';

interface SoundsLibraryViewProps {
  mode: 'library' | 'saved';
  creatorProfile?: CreatorProfile | null;
  activeBrand?: BrandProfile | null;
  onOpenCreatorDna?: () => void;
  onOpenSoundLab?: () => void;
  onOpenDiscoverSounds?: () => void;
  onSelectReel?: (reel: GlobalReelItem) => void;
  onAdaptSoundInStudio?: (track: GlobalAudioTrackRow) => void;
}

const SORT_OPTIONS: Array<{ id: AudioLibrarySortMode; label: string }> = [
  { id: 'for_your_dna', label: 'For Your DNA' },
  { id: 'trending', label: 'Trending' },
  { id: 'most_used', label: 'Most Used' },
  { id: 'newest', label: 'Newest' },
  { id: 'saved', label: 'Saved' },
];

function formatDurationMs(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const SoundsLibraryView: React.FC<SoundsLibraryViewProps> = ({
  mode,
  creatorProfile,
  activeBrand,
  onOpenCreatorDna,
  onOpenSoundLab,
  onOpenDiscoverSounds,
  onSelectReel,
  onAdaptSoundInStudio,
}) => {
  const [tracks, setTracks] = useState<GlobalAudioTrackRow[]>([]);
  const [totalCached, setTotalCached] = useState<number>(0);
  const [sort, setSort] = useState<AudioLibrarySortMode>(mode === 'saved' ? 'saved' : 'trending');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [pulling, setPulling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Vault Saved Sounds client-side filter & sort state (strictly scoped to mode === 'saved')
  const [savedSortBy, setSavedSortBy] = useState<SavedSoundsSortOption>('saved_order');
  const [savedTrackFilter, setSavedTrackFilter] = useState<SavedSoundsTrackFilter>('all');

  const savedActiveFilterCount = useMemo(
    () => countSavedSoundsFilters({ sortBy: savedSortBy, trackFilter: savedTrackFilter }),
    [savedSortBy, savedTrackFilter]
  );

  const displayedTracks = useMemo(
    () =>
      mode === 'saved'
        ? filterAndSortSavedSounds(tracks, {
            sortBy: savedSortBy,
            trackFilter: savedTrackFilter,
          })
        : tracks,
    [mode, tracks, savedSortBy, savedTrackFilter]
  );

  const handleResetSavedFilters = () => {
    setSavedSortBy('saved_order');
    setSavedTrackFilter('all');
    setSearchQuery('');
  };

  const dnaSignals = useMemo(
    () => extractCreatorDnaAudioSignals(creatorProfile, activeBrand),
    [creatorProfile, activeBrand]
  );
  const dnaSignalsKey = useMemo(() => JSON.stringify(dnaSignals || null), [dnaSignals]);

  // Audio playback
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [audioLoadingId, setAudioLoadingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  // Expanded Reels for a track
  const [expandedAudioId, setExpandedAudioId] = useState<string | null>(null);
  const [loadingReelsId, setLoadingReelsId] = useState<string | null>(null);
  const [reelsByAudioId, setReelsByAudioId] = useState<Record<string, GlobalReelItem[]>>({});

  useEffect(() => {
    setSort(mode === 'saved' ? 'saved' : 'trending');
  }, [mode]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 260);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  const fetchTracks = useCallback(
    async (opts?: { q?: string; sortOverride?: AudioLibrarySortMode }) => {
      const effectiveSort = mode === 'saved' ? 'saved' : opts?.sortOverride ?? sort;
      const effectiveQ = opts?.q !== undefined ? opts.q : debouncedQuery;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          sort: effectiveSort,
          limit: '40',
          offset: '0',
        });
        if (effectiveQ) params.set('q', effectiveQ);
        if (dnaSignals) {
          if (dnaSignals.niche) params.set('dna_niche', dnaSignals.niche);
          if (dnaSignals.subNiches?.length) {
            params.set('dna_sub_niches', dnaSignals.subNiches.join(','));
          }
          if (dnaSignals.tone) params.set('dna_tone', dnaSignals.tone);
          if (dnaSignals.pillars?.length) {
            params.set('dna_pillars', dnaSignals.pillars.join(','));
          }
          if (dnaSignals.keywords?.length) {
            params.set('dna_keywords', dnaSignals.keywords.join(','));
          }
        }

        const res = await aiFetch(`/api/audio/library?${params.toString()}`, {
          method: 'GET',
        });
        const data = (await res.json().catch(() => ({}))) as {
          tracks?: GlobalAudioTrackRow[];
          total_cached?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not load sounds library.');
        }
        const incomingTracks = Array.isArray(data.tracks) ? data.tracks : [];
        // Preserve backend sort order; apply deterministic client scoring fallback only if backend omitted DNA metadata while DNA is configured
        const needsClientDnaFallback =
          Boolean(dnaSignals) &&
          effectiveSort === 'for_your_dna' &&
          incomingTracks.length > 0 &&
          incomingTracks.every((t) => t.dna_match === undefined);

        setTracks(
          needsClientDnaFallback
            ? sortAudioTracks(incomingTracks, effectiveSort, { dnaContext: dnaSignals })
            : incomingTracks
        );
        setTotalCached(typeof data.total_cached === 'number' ? data.total_cached : 0);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load sounds library.');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, sort, debouncedQuery, dnaSignalsKey]
  );

  useEffect(() => {
    void fetchTracks();
  }, [fetchTracks]);

  // Stop playback on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
    };
  }, []);

  const handleTogglePlay = async (track: GlobalAudioTrackRow) => {
    const id = track.audio_id;
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
    }

    setAudioLoadingId(id);
    setError(null);

    try {
      const audio = new Audio(`/api/audio/${encodeURIComponent(id)}/stream`);
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingId((curr) => (curr === id ? null : curr));
      };
      audio.onerror = () => {
        setPlayingId((curr) => (curr === id ? null : curr));
        setAudioLoadingId((curr) => (curr === id ? null : curr));
        setError(`Preview stream unavailable for "${track.title}".`);
      };
      await audio.play();
      setPlayingId(id);
    } catch {
      setError(`Could not play "${track.title}". Tap Play again or download the track.`);
      setPlayingId(null);
    } finally {
      setAudioLoadingId((curr) => (curr === id ? null : curr));
    }
  };

  const handleToggleSave = async (track: GlobalAudioTrackRow) => {
    const id = track.audio_id;
    setSavingId(id);
    setError(null);
    try {
      const res = await aiFetch(`/api/audio/${encodeURIComponent(id)}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = (await res.json().catch(() => ({}))) as {
        saved?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not update saved sound.');
      }
      const nextSaved = Boolean(data.saved);
      setTracks((prev) => {
        if ((mode === 'saved' || sort === 'saved') && !nextSaved) {
          return prev.filter((item) => item.audio_id !== id);
        }
        return prev.map((item) =>
          item.audio_id === id ? { ...item, is_saved: nextSaved } : item
        );
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save track.');
    } finally {
      setSavingId(null);
    }
  };

  const handlePullAudio = async (pullMode: 'trending' | 'search') => {
    const trimmed = searchQuery.trim();
    if (pullMode === 'search' && !trimmed) return;
    setPulling(true);
    setError(null);
    setStatusNotice(null);
    try {
      const isUrl = /instagram\.com/i.test(trimmed);
      const body =
        pullMode === 'trending'
          ? { mode: 'trending' }
          : isUrl
            ? { mode: 'link', url: trimmed }
            : { mode: 'search', query: trimmed };
      const res = await aiFetch('/api/audio/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        tracks?: GlobalAudioTrackRow[];
        warning?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Live audio pull failed.');
      }
      if (Array.isArray(data.tracks) && data.tracks.length > 0) {
        setStatusNotice(
          data.warning || `Synced ${data.tracks.length} audio tracks into Sounds Library.`
        );
        if (pullMode === 'trending' || sort === 'saved' || sort === 'for_your_dna') {
          await fetchTracks();
        } else {
          setTracks(sortAudioTracks(data.tracks, sort, { dnaContext: dnaSignals }));
        }
      } else {
        setStatusNotice(data.warning || 'No new matching audio tracks found.');
        await fetchTracks();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to pull sounds right now.');
    } finally {
      setPulling(false);
    }
  };

  const handleToggleReelsForAudio = async (audioId: string) => {
    if (expandedAudioId === audioId) {
      setExpandedAudioId(null);
      return;
    }
    setExpandedAudioId(audioId);
    if (reelsByAudioId[audioId]) return;

    setLoadingReelsId(audioId);
    try {
      const res = await aiFetch(`/api/audio/${encodeURIComponent(audioId)}/reels`, {
        method: 'GET',
      });
      const data = (await res.json().catch(() => ({}))) as {
        reels?: GlobalReelItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not fetch Reels for this sound.');
      }
      setReelsByAudioId((prev) => ({
        ...prev,
        [audioId]: Array.isArray(data.reels) ? data.reels : [],
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Reels using this sound.');
    } finally {
      setLoadingReelsId(null);
    }
  };

  return (
    <div
      data-testid={mode === 'saved' ? 'vault-saved-sounds-view' : 'discover-sounds-library-view'}
      className={
        mode === 'saved'
          ? 'max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3 pb-[calc(24px+env(safe-area-inset-bottom))] sm:py-5 space-y-4 min-w-0 overflow-x-hidden'
          : 'max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5 min-w-0'
      }
    >
      {mode === 'saved' ? (
        <VaultControlBar
          tabKey="vault-saved-sounds"
          testIdPrefix="vault-saved-sounds"
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchSubmit={() => void fetchTracks({ q: searchQuery.trim() })}
          searchPlaceholder="Search saved sounds by title or artist..."
          searchAriaLabel="Search saved sounds"
          activeFilterCount={savedActiveFilterCount}
          onResetFilters={handleResetSavedFilters}
          filtersTitle="Saved Sounds Filters"
          primaryAction={
            onOpenDiscoverSounds ? (
              <button
                type="button"
                data-testid="vault-saved-sounds-browse-btn"
                onClick={onOpenDiscoverSounds}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-2.5 sm:px-3.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Music className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Browse</span>
              </button>
            ) : undefined
          }
          filtersContent={
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                  Sort Saved Tracks
                </span>
                <div
                  role="group"
                  aria-label="Sort saved sounds"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'saved_order', label: 'Recently Saved' },
                      { id: 'most_used', label: 'Most Used' },
                      { id: 'highest_views', label: 'Highest Views' },
                      { id: 'title_asc', label: 'Title A–Z' },
                    ] as ReadonlyArray<{ id: SavedSoundsSortOption; label: string }>
                  ).map((opt) => {
                    const active = savedSortBy === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSavedSortBy(opt.id)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                            : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                  Track Filter
                </span>
                <div
                  role="group"
                  aria-label="Filter saved sounds"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'all', label: 'All Saved' },
                      { id: 'has_preview', label: 'Has Audio Preview' },
                      { id: 'music_only', label: 'Music Tracks Only' },
                    ] as ReadonlyArray<{ id: SavedSoundsTrackFilter; label: string }>
                  ).map((opt) => {
                    const active = savedTrackFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSavedTrackFilter(opt.id)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                            : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          }
        />
      ) : (
        <>
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F8FAFC]">
                Sounds Library
              </h1>
              <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1">
                {`Rising Instagram audio indexed from breakout Reels · ${totalCached.toLocaleString()} cached tracks.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={pulling}
                onClick={() => void handlePullAudio('trending')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {pulling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Pull Trending</span>
              </button>
              {onOpenSoundLab && (
                <button
                  type="button"
                  onClick={onOpenSoundLab}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-white/[0.08] bg-[#111419] hover:border-amber-500/40 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>AI Sound Lab</span>
                </button>
              )}
            </div>
          </div>

          {/* Search + Sort Controls */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (searchQuery.trim()) {
                  void handlePullAudio('search');
                } else {
                  void fetchTracks({ q: searchQuery.trim() });
                }
              }}
              className="flex items-center gap-2 flex-1 min-w-0"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#71717A]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search song, artist, mood, or paste Instagram audio/reel URL..."
                  className="w-full min-w-0 rounded-lg border border-white/[0.08] bg-[#111419] pl-9 pr-8 py-2.5 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] focus:border-amber-500/60 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear sound search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#71717A] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={pulling || !searchQuery.trim()}
                className="min-h-[42px] px-3.5 py-2 rounded-lg border border-white/[0.1] bg-[#111419] hover:border-amber-500/50 text-xs font-semibold text-[#F8FAFC] disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                {pulling ? 'Pulling...' : 'Pull Live'}
              </button>
            </form>

            <div
              role="group"
              aria-label="Sort audio tracks"
              className="flex items-center gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] rounded-lg border border-white/[0.08] bg-[#111419] p-1 max-w-full shrink-0"
            >
              {SORT_OPTIONS.map((opt) => {
                const active = sort === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`sounds-sort-tab-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => setSort(opt.id)}
                    className={`min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Calm 1-line Creator DNA guidance on For Your DNA when DNA is unconfigured or has no direct matches */}
      {mode === 'library' && sort === 'for_your_dna' && !loading && tracks.length > 0 && (() => {
        const dnaMatchCount = tracks.filter((t) => t.dna_match === true).length;
        if (dnaSignals && dnaMatchCount > 0) return null;
        return (
          <div
            data-testid="sounds-dna-fallback-note"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#111419] px-3.5 py-2 text-xs text-[#A1A1AA]"
          >
            <span className="min-w-0">
              {!dnaSignals
                ? 'Showing top high-traction audio. Add your niche and tone in Creator DNA to unlock personalized DNA Match picks.'
                : `No direct audio matches for ${dnaSignals.niche || 'your Creator DNA'} yet — showing top high-traction tracks.`}
            </span>
            {onOpenCreatorDna && (
              <button
                type="button"
                onClick={onOpenCreatorDna}
                className="shrink-0 font-medium text-[#F59E0B] hover:text-amber-300 cursor-pointer whitespace-nowrap"
              >
                Tune Creator DNA →
              </button>
            )}
          </div>
        );
      })()}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300"
        >
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-emerald-300/80 hover:text-emerald-100 cursor-pointer"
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
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-300/80 hover:text-red-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Track List */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl border border-white/[0.08] bg-[#111419] shimmer-skeleton"
            />
          ))}
        </div>
      ) : displayedTracks.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] px-5 py-10 text-center space-y-3">
          <Volume2 className="w-7 h-7 text-amber-400 mx-auto" />
          <div className="text-sm font-semibold text-[#F8FAFC]">
            {mode === 'saved'
              ? savedActiveFilterCount > 0 || searchQuery.trim()
                ? 'No saved sounds match your filters'
                : 'No saved sounds yet'
              : 'No matching sounds in library yet'}
          </div>
          <p className="text-xs text-[#A1A1AA] max-w-md mx-auto">
            {mode === 'saved'
              ? savedActiveFilterCount > 0 || searchQuery.trim()
                ? 'Clear your search or reset active filters to view all saved audio tracks.'
                : 'Bookmark rising audio tracks from Discover → Sounds Library to build your personal edit crate.'
              : 'Pull trending Instagram audio or paste an Instagram Reel/Audio link above to populate the library.'}
          </p>
          {mode === 'library' ? (
            <button
              type="button"
              disabled={pulling}
              onClick={() => void handlePullAudio('trending')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F59E0B] text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pulling ? 'animate-spin' : ''}`} />
              <span>Pull Trending Sounds</span>
            </button>
          ) : savedActiveFilterCount > 0 || searchQuery.trim() ? (
            <button
              type="button"
              onClick={handleResetSavedFilters}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          ) : (
            onOpenDiscoverSounds && (
              <button
                type="button"
                onClick={onOpenDiscoverSounds}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F59E0B] text-[#0B0D10] text-xs font-semibold cursor-pointer"
              >
                <Music className="w-3.5 h-3.5" />
                <span>Explore Sounds Library</span>
              </button>
            )
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {displayedTracks.map((track) => {
            const isPlaying = playingId === track.audio_id;
            const isLoadingAudio = audioLoadingId === track.audio_id;
            const isExpanded = expandedAudioId === track.audio_id;
            const trackReels = reelsByAudioId[track.audio_id] || [];
            const durationStr = formatDurationMs(track.duration_ms);

            return (
              <article
                key={track.audio_id}
                className="rounded-xl border border-white/[0.08] bg-[#111419] p-3.5 sm:p-4 space-y-3 min-w-0 hover:border-white/[0.15] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {/* Play Button / Cover */}
                  <button
                    type="button"
                    aria-label={isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                    onClick={() => void handleTogglePlay(track)}
                    className={`relative w-12 h-12 rounded-lg border shrink-0 flex items-center justify-center overflow-hidden cursor-pointer transition-colors ${
                      isPlaying
                        ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                        : 'border-white/[0.1] bg-[#0B0D10] text-[#F8FAFC] hover:border-amber-500/50'
                    }`}
                  >
                    {track.cover_url && (
                      <img
                        src={track.cover_url}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 w-full h-full object-cover opacity-45"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                    <span className="relative z-10 flex items-center justify-center w-8 h-8 rounded-full bg-[#0B0D10]/75">
                      {isLoadingAudio ? (
                        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                      ) : isPlaying ? (
                        <Pause className="w-4 h-4 text-amber-400" />
                      ) : (
                        <Play className="w-4 h-4 translate-x-0.5" />
                      )}
                    </span>
                  </button>

                  {/* Track Meta */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="text-sm font-semibold text-[#F8FAFC] truncate">
                        {track.title || 'Untitled Audio'}
                      </div>
                      {track.dna_match === true && (
                        <span
                          data-testid={`sound-dna-match-badge-${track.audio_id}`}
                          title={
                            track.dna_match_reasons?.length
                              ? track.dna_match_reasons.join(' · ')
                              : 'Matches your Creator DNA'
                          }
                          className="inline-flex items-center font-mono uppercase text-[10px] tracking-wider px-2 py-0.5 rounded-full bg-[#F59E0B]/12 text-[#F59E0B] border border-[#F59E0B]/30 whitespace-nowrap shrink-0"
                        >
                          DNA Match
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#A1A1AA] truncate mt-0.5">
                      {track.artist || (track.is_original ? 'Original Audio' : 'Unknown Artist')}
                      {sort === 'for_your_dna' &&
                        track.dna_match === true &&
                        track.dna_match_reasons &&
                        track.dna_match_reasons.length > 0 && (
                          <span className="text-[#F59E0B]/80">
                            {' '}
                            · {track.dna_match_reasons.join(' · ')}
                          </span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#71717A] mt-1.5">
                      <span>{track.usage_count.toLocaleString()} uses</span>
                      {track.avg_reel_views ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatCompactMetric(track.avg_reel_views)} avg views</span>
                        </>
                      ) : null}
                      {durationStr ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{durationStr}</span>
                        </>
                      ) : null}
                      {computeAudioTrendScore(track).qualifies &&
                      (track.is_trending || (track.avg_reel_views ?? 0) >= 50_000) ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-400">Rising</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Primary 1-Click Connective Tissue Row */}
                <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid={`sound-save-vault-btn-${track.audio_id}`}
                      disabled={savingId === track.audio_id}
                      onClick={() => void handleToggleSave(track)}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap truncate cursor-pointer transition-colors ${
                        track.is_saved
                          ? 'border-amber-500/45 bg-amber-500/12 text-amber-300'
                          : 'border-white/[0.08] bg-[#0B0D10] text-[#D4D4D8] hover:border-amber-500/40 hover:text-[#F8FAFC]'
                      }`}
                    >
                      {track.is_saved ? (
                        <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Bookmark className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {track.is_saved ? 'Saved' : 'Save to Vault'}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid={`sound-adapt-studio-btn-${track.audio_id}`}
                      onClick={() => onAdaptSoundInStudio?.(track)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold whitespace-nowrap truncate cursor-pointer transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {mode === 'saved' ? 'Build in Studio' : 'Adapt in Studio'}
                      </span>
                    </button>
                  </div>

                  {/* Secondary Sound Utilities */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleReelsForAudio(track.audio_id)}
                      className={`inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                        isExpanded
                          ? 'border-white/[0.2] bg-white/[0.06] text-[#F8FAFC]'
                          : 'border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <Film className="w-3 h-3" />
                      <span>Reels</span>
                    </button>

                    <a
                      href={`/api/audio/${encodeURIComponent(track.audio_id)}/download`}
                      download
                      className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-md border border-white/[0.08] bg-[#0B0D10] text-[11px] font-medium text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2] transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download .m4a</span>
                    </a>
                  </div>
                </div>

                {/* Expanded Reels Using This Sound */}
                {isExpanded && (
                  <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
                    {loadingReelsId === track.audio_id ? (
                      <div className="flex items-center gap-2 text-xs text-[#A1A1AA] py-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                        <span>Loading Reels using this audio...</span>
                      </div>
                    ) : trackReels.length === 0 ? (
                      <div className="text-xs text-[#71717A] py-1">
                        No linked Reels indexed for this track yet.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                        {trackReels.slice(0, 8).map((reel) => (
                          <button
                            key={reel.shortcode}
                            type="button"
                            onClick={() => onSelectReel?.(reel)}
                            className="w-full flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0B0D10] hover:border-amber-500/40 px-2.5 py-2 text-left cursor-pointer transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[#F8FAFC] truncate">
                                {reel.title || reel.caption || `@${reel.creator_handle}`}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
                                @{reel.creator_handle} · {formatCompactMetric(reel.views)} views
                              </div>
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
