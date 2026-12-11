import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { GlobalCreatorItem, ReelsFeedSortOption, ReelsFeedTabOption } from '../../types/reelsFeed';
import { normalizeNicheKey } from '../../types/reelsFeed';
import type { UniversalSearchScope } from '../../utils/universalSearchUtils';
import type { VideoRadarMode } from '../../utils/videoRadarStateUtils';

export interface SavedRadarTopicItem {
  label: string;
  key: string;
  batches: number;
  usedQueries?: string[];
}

export interface VideoRadarFiltersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  toggleButtonRef?: React.RefObject<HTMLButtonElement | null>;
  activeFilterCount: number;
  hasActiveFilters: boolean;
  onResetFilters: () => void;

  // Topic & niche
  activeNicheLabel: string;
  primaryNicheLabel?: string | null;
  savedTopics: SavedRadarTopicItem[];
  onSelectNiche: (label: string) => void;
  onSetPrimaryNiche: (label: string) => void;
  onDeleteTopic: (topicKey: string) => void;
  onOpenNewTopicModal: () => void;

  // View floor
  activeTab: ReelsFeedTabOption;
  activeMode: VideoRadarMode;
  minViews: string;
  onMinViewsChange: (value: string) => void;
  qualityViewOptions: ReadonlyArray<{ label: string; value: string }>;

  // Search scope
  universalScope: UniversalSearchScope;
  onScopeChange: (scope: UniversalSearchScope) => void;
  scopeOptions: ReadonlyArray<{ id: UniversalSearchScope; label: string }>;

  // Sort & shuffle
  sortBy: ReelsFeedSortOption;
  onSortChange: (sort: ReelsFeedSortOption) => void;
  sortOptions: ReadonlyArray<{ value: ReelsFeedSortOption; label: string }>;
  onShuffleFreshMix: () => void;
  unseenRemaining: number | null;

  // Fine-tune inputs
  keywordInput: string;
  onKeywordInputChange: (val: string) => void;
  minOutlier: string;
  onMinOutlierChange: (val: string) => void;
  maxOutlier: string;
  onMaxOutlierChange: (val: string) => void;
  postedWithinDays: number | '';
  onPostedWithinDaysChange: (days: number | '') => void;
  postedWithinOptions: ReadonlyArray<{ label: string; days: number | '' }>;
  minEngagement: string;
  onMinEngagementChange: (val: string) => void;
  maxEngagement: string;
  onMaxEngagementChange: (val: string) => void;

  // Channels
  displayedCreators: GlobalCreatorItem[];
  selectedChannels: string[];
  onToggleChannelSelection: (handle: string) => void;
  onUntrackChannel: (e: React.MouseEvent, handle: string) => void;

  // Tools
  onOpenAddUrlModal: () => void;
  onOpenTrackChannelModal: () => void;
  missingCoverCount: number;
  isRepairingCovers: boolean;
  onRepairMissingCovers: () => void;
}

export const VideoRadarFiltersDrawer: React.FC<VideoRadarFiltersDrawerProps> = ({
  isOpen,
  onClose,
  toggleButtonRef,
  activeFilterCount,
  hasActiveFilters,
  onResetFilters,
  activeNicheLabel,
  primaryNicheLabel,
  savedTopics,
  onSelectNiche,
  onSetPrimaryNiche,
  onDeleteTopic,
  onOpenNewTopicModal,
  activeTab,
  activeMode,
  minViews,
  onMinViewsChange,
  qualityViewOptions,
  universalScope,
  onScopeChange,
  scopeOptions,
  sortBy,
  onSortChange,
  sortOptions,
  onShuffleFreshMix,
  unseenRemaining,
  keywordInput,
  onKeywordInputChange,
  minOutlier,
  onMinOutlierChange,
  maxOutlier,
  onMaxOutlierChange,
  postedWithinDays,
  onPostedWithinDaysChange,
  postedWithinOptions,
  minEngagement,
  onMinEngagementChange,
  maxEngagement,
  onMaxEngagementChange,
  displayedCreators,
  selectedChannels,
  onToggleChannelSelection,
  onUntrackChannel,
  onOpenAddUrlModal,
  onOpenTrackChannelModal,
  missingCoverCount,
  isRepairingCovers,
  onRepairMissingCovers,
}) => {
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 767px)').matches;
  });

  const desktopPanelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobileViewport(mql.matches);
    sync();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', sync);
      return () => mql.removeEventListener('change', sync);
    }
    mql.addListener(sync);
    return () => mql.removeListener(sync);
  }, []);

  // Lock body scroll strictly while open on mobile (< 768px)
  useEffect(() => {
    if (!isOpen || !isMobileViewport || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, isMobileViewport]);

  // Escape key closes both mobile drawer and desktop popover
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Outside click dismisses desktop popover (excluding the toggle button itself)
  useEffect(() => {
    if (!isOpen || isMobileViewport || typeof document === 'undefined') return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (desktopPanelRef.current?.contains(target)) return;
      if (toggleButtonRef?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [isOpen, isMobileViewport, onClose, toggleButtonRef]);

  if (!isOpen) return null;

  const showViewFloorSection =
    (activeTab === 'all' && selectedChannels.length === 0) || activeMode === 'search';

  const filterSectionsBody = (
    <div className="space-y-5">
      {/* 1. Topic / Niche */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
            Topic &amp; Niche
          </span>
          <button
            type="button"
            data-testid="videoradar-new-topic-btn"
            onClick={() => {
              onClose();
              onOpenNewTopicModal();
            }}
            className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B] text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
          >
            + New Topic
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="videoradar-topic-all"
            onClick={() => onSelectNiche('')}
            className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              !activeNicheLabel.trim()
                ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
            }`}
          >
            {!activeNicheLabel.trim() && <Check className="w-3 h-3 shrink-0" />}
            <span>All Library Niches</span>
          </button>

          {savedTopics.map((topic) => {
            const isSelected =
              normalizeNicheKey(activeNicheLabel) === topic.key ||
              (!activeNicheLabel &&
                normalizeNicheKey(primaryNicheLabel || '') === topic.key);
            const isPrimary = normalizeNicheKey(primaryNicheLabel || '') === topic.key;
            return (
              <div
                key={topic.key}
                className={`inline-flex items-center gap-1 min-h-[34px] rounded-lg border px-2.5 py-1 transition-colors ${
                  isSelected
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F8FAFC]'
                    : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectNiche(topic.label)}
                  className="text-xs font-medium hover:text-[#F8FAFC] cursor-pointer truncate max-w-[160px]"
                >
                  {topic.label}
                </button>
                <span className="font-mono text-[10px] text-[#71717A] tabular-nums">
                  {topic.batches}b
                </span>
                {!isPrimary && (
                  <button
                    type="button"
                    onClick={() => onSetPrimaryNiche(topic.label)}
                    className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-[#F59E0B]/20 text-[10px] font-mono text-[#A1A1AA] hover:text-[#F59E0B] cursor-pointer"
                  >
                    Primary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteTopic(topic.key)}
                  aria-label={`Remove ${topic.label}`}
                  className="p-0.5 text-[#71717A] hover:text-[#EF4444] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. View Floor + 3. Search Scope */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {showViewFloorSection && (
          <div className="space-y-2">
            <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
              View Floor
            </span>
            <div
              data-testid="videoradar-quality-pills"
              role="group"
              aria-label="Minimum view floor"
              className="flex flex-wrap items-center gap-1.5"
            >
              {qualityViewOptions.map((pill) => {
                const isSelected = minViews.trim() === pill.value;
                return (
                  <button
                    key={pill.label}
                    type="button"
                    data-testid={`videoradar-quality-pill-${pill.label}`}
                    aria-pressed={isSelected}
                    onClick={() => onMinViewsChange(pill.value)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg border font-mono text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                        : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
            Search Scope
          </span>
          <div
            role="group"
            aria-label="Search scope"
            className="flex flex-wrap items-center gap-1.5"
          >
            {scopeOptions.map((s) => {
              const isSelected = universalScope === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`videoradar-scope-pill-${s.id}`}
                  aria-pressed={isSelected}
                  onClick={() => onScopeChange(s.id)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                      : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Sort & Shuffle */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
            Sort Order
          </span>
          <div className="flex items-center gap-2">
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
            <button
              type="button"
              data-testid="videoradar-shuffle-btn"
              onClick={onShuffleFreshMix}
              title="Reshuffle unseen mix from library (0 credits)"
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B] text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Shuffle</span>
            </button>
          </div>
        </div>

        <div
          data-testid="videoradar-sort-pills"
          role="group"
          aria-label="Feed sort order"
          className="flex flex-wrap items-center gap-1.5"
        >
          {sortOptions.map((opt) => {
            const isSelected = sortBy === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                data-testid={`videoradar-sort-pill-${opt.value}`}
                aria-pressed={isSelected}
                onClick={() => onSortChange(opt.value)}
                className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                    : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                {opt.value === 'fresh_mix' && <Sparkles className="w-3 h-3 shrink-0" />}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5. Fine-Tune Controls */}
      <div className="pt-3 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label
            htmlFor="videoradar-filter-keyword"
            className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5"
          >
            Caption Keyword
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8D99A6]" />
            <input
              id="videoradar-filter-keyword"
              type="text"
              value={keywordInput}
              onChange={(e) => onKeywordInputChange(e.target.value)}
              placeholder="Captions & titles…"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] pl-8 pr-2.5 py-2 text-base sm:text-xs text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
            Outlier Range (x)
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="number"
              min="0"
              step="0.5"
              aria-label="Minimum outlier score"
              value={minOutlier}
              onChange={(e) => onMinOutlierChange(e.target.value)}
              placeholder="Min (2)"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] px-2.5 py-2 text-base sm:text-xs font-mono text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
            />
            <input
              type="number"
              min="0"
              step="0.5"
              aria-label="Maximum outlier score"
              value={maxOutlier}
              onChange={(e) => onMaxOutlierChange(e.target.value)}
              placeholder="Max"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] px-2.5 py-2 text-base sm:text-xs font-mono text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="videoradar-filter-posted-within"
            className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5"
          >
            Posted Within
          </label>
          <select
            id="videoradar-filter-posted-within"
            value={postedWithinDays === '' ? '' : String(postedWithinDays)}
            onChange={(e) =>
              onPostedWithinDaysChange(e.target.value ? Number(e.target.value) : '')
            }
            className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] px-2.5 py-2 text-base sm:text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
          >
            {postedWithinOptions.map((opt) => (
              <option key={opt.label} value={opt.days === '' ? '' : String(opt.days)}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6] mb-1.5">
            Engagement %
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              aria-label="Minimum engagement percent"
              value={minEngagement}
              onChange={(e) => onMinEngagementChange(e.target.value)}
              placeholder="Min %"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] px-2.5 py-2 text-base sm:text-xs font-mono text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
            />
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              aria-label="Maximum engagement percent"
              value={maxEngagement}
              onChange={(e) => onMaxEngagementChange(e.target.value)}
              placeholder="Max %"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D10] px-2.5 py-2 text-base sm:text-xs font-mono text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Channels filter pills */}
      {displayedCreators.length > 0 && (
        <div className="pt-3 border-t border-white/[0.08] space-y-2">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
            Channels ({displayedCreators.length})
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {displayedCreators.slice(0, 18).map((c) => {
              const handleLower = c.handle.toLowerCase();
              const selected = selectedChannels.includes(handleLower);
              return (
                <span
                  key={c.handle}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs ${
                    selected
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                      : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleChannelSelection(c.handle)}
                    className="hover:text-[#F8FAFC] cursor-pointer"
                  >
                    @{c.handle}
                  </button>
                  {c.is_tracked && (
                    <button
                      type="button"
                      onClick={(e) => onUntrackChannel(e, c.handle)}
                      aria-label={`Untrack @${c.handle}`}
                      className="text-[#71717A] hover:text-[#EF4444] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 6. Quick Tools (+ Add URL, + Track Channel, Repair Covers) */}
      <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="videoradar-add-url-btn"
            onClick={() => {
              onClose();
              onOpenAddUrlModal();
            }}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>+ Add URL</span>
          </button>

          <button
            type="button"
            data-testid="videoradar-track-channel-btn"
            onClick={() => {
              onClose();
              onOpenTrackChannelModal();
            }}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>+ Track Channel</span>
          </button>

          {missingCoverCount > 0 && (
            <button
              type="button"
              onClick={onRepairMissingCovers}
              disabled={isRepairingCovers}
              title={`Repair ${missingCoverCount} missing cover thumbnails`}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-[#F59E0B]/50 text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isRepairingCovers ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F59E0B]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Repair Covers ({missingCoverCount})</span>
            </button>
          )}
        </div>

        {!isMobileViewport && hasActiveFilters && (
          <button
            type="button"
            data-testid="videoradar-filters-reset-btn"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F59E0B] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        )}
      </div>
    </div>
  );

  // Mobile (< 768px): Bottom Sheet via Portal with sticky header, scrollable body, and safe-area footer
  if (isMobileViewport && typeof document !== 'undefined') {
    return createPortal(
      <div
        data-testid="videoradar-filters-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="videoradar-filters-title"
          data-testid="videoradar-filters-drawer"
          className="w-full max-h-[85dvh] bg-[#111419] border-t border-white/10 rounded-t-2xl flex flex-col overflow-hidden text-[#F8FAFC] shadow-[0_-20px_60px_rgba(0,0,0,0.85)]"
        >
          {/* Sticky Header */}
          <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2">
              <h2
                id="videoradar-filters-title"
                className="text-sm font-semibold tracking-tight text-[#F8FAFC]"
              >
                Filters
              </h2>
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums">
                  {activeFilterCount} active
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="videoradar-filters-close-btn"
              onClick={onClose}
              aria-label="Close filters"
              className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {filterSectionsBody}
          </div>

          {/* Safe-Area Sticky Footer */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#111419] px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5">
            <button
              type="button"
              data-testid="videoradar-filters-reset-btn"
              onClick={onResetFilters}
              disabled={!hasActiveFilters}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl border border-white/[0.1] bg-[#0B0D10] text-xs font-medium text-[#E4E4E7] disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              data-testid="videoradar-filters-done-btn"
              onClick={onClose}
              className="flex-1 min-h-[44px] px-5 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // Desktop (>= 768px): Collapsible Dark-Room Panel anchored neatly below the slim bar
  return (
    <section
      ref={desktopPanelRef}
      aria-label="VideoRadar Filters"
      data-testid="videoradar-filters-popover"
      className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
    >
      <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#F8FAFC]">Filters &amp; Tools</span>
          {activeFilterCount > 0 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums">
              {activeFilterCount} active
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="videoradar-filters-close-btn"
          onClick={onClose}
          aria-label="Close filters panel"
          className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {filterSectionsBody}
    </section>
  );
};
