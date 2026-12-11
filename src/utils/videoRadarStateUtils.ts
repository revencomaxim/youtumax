import type {
  GlobalReelItem,
  ReelsFeedSortOption,
  ReelsFeedTabOption,
  VideoRadarFeedMode,
} from '../types/reelsFeed.ts';
import { buildFreshMixOrder, type ReelImpressionRecord } from './freshMixUtils.ts';
import {
  formatLaneDisplayLabel,
  type UniversalSearchLane,
  type UniversalSearchScope,
} from './universalSearchUtils.ts';

export type VideoRadarMode = 'feed' | 'search';
export type VideoRadarSearchSortParam = 'fresh_mix' | 'top_views' | 'highest_outlier' | 'newest';

export function normalizeVideoRadarFeedMode(raw: unknown): VideoRadarFeedMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'for_you' || val === 'foryou' || val === 'for-you' || val === 'tracked') {
    return 'for_you';
  }
  return 'discover';
}

const GENERIC_NICHE_STOP_WORDS = new Set([
  'and',
  'the',
  'for',
  'with',
  'from',
  'into',
  'your',
  'that',
  'this',
  'tips',
  'content',
  'creator',
  'creators',
  'videos',
  'video',
  'reels',
  'reel',
  'short',
  'form',
  'social',
  'media',
  'general',
  'other',
  'misc',
]);

/**
 * Extracts normalized, deduplicated niche & custom-niche keywords from a user's Creator DNA
 * profile so VideoRadar Discover can prioritize their exact niche right after onboarding.
 */
export function extractCreatorNicheKeywords(
  profile:
    | {
        niche?: string | null;
        niches?: string[] | null;
        secondaryNiches?: string[] | null;
        customNiches?: string[] | null;
        contentFormats?: string[] | null;
        occupationsSkills?: string[] | null;
        aiContext?: { nicheLabel?: string | null } | null;
        radarProfile?: {
          nicheLabel?: string | null;
          nicheKey?: string | null;
          interestTags?: string[] | null;
        } | null;
      }
    | null
    | undefined,
  maxKeywords = 20
): string[] {
  if (!profile) return [];
  const rawParts: string[] = [];
  const pushText = (value: unknown) => {
    if (typeof value !== 'string') return;
    const cleaned = value.trim();
    if (!cleaned) return;
    // Split compound labels like "Fitness & Performance + Filmmaking" into clean phrases too
    rawParts.push(cleaned);
    const subParts = cleaned
      .split(/[+,/|•·]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const part of subParts) {
      rawParts.push(part);
    }
  };

  if (Array.isArray(profile.customNiches)) {
    for (const item of profile.customNiches) pushText(item);
  }
  if (Array.isArray(profile.niches)) {
    for (const item of profile.niches) pushText(item);
  }
  if (Array.isArray(profile.secondaryNiches)) {
    for (const item of profile.secondaryNiches) pushText(item);
  }
  if (profile.radarProfile) {
    pushText(profile.radarProfile.nicheLabel);
    if (Array.isArray(profile.radarProfile.interestTags)) {
      for (const tag of profile.radarProfile.interestTags) {
        pushText(typeof tag === 'string' ? tag.replace(/_/g, ' ') : tag);
      }
    }
  }
  if (profile.aiContext?.nicheLabel) {
    pushText(profile.aiContext.nicheLabel);
  }
  pushText(profile.niche);
  if (Array.isArray(profile.occupationsSkills)) {
    for (const skill of profile.occupationsSkills.slice(0, 4)) pushText(skill);
  }
  if (Array.isArray(profile.contentFormats)) {
    for (const fmt of profile.contentFormats.slice(0, 4)) pushText(fmt);
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawParts) {
    const normalized = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (normalized.length < 2) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
    if (result.length >= maxKeywords) break;
  }
  return result;
}

/**
 * Computes a deterministic niche relevance score (`0` = off-niche, `> 0` = niche match)
 * across a Reel's `niche_tags`, `trend_keywords`, `search_tags`, `title`, and `caption`.
 */
export function computeReelNicheMatchScore(
  reel: {
    title?: string | null;
    caption?: string | null;
    niche_tags?: string[] | null;
    trend_keywords?: string[] | null;
    search_tags?: string[] | null;
  },
  criteria: {
    canonicalNicheKey?: string;
    nicheMatchTags?: readonly string[];
    nicheKeywords?: readonly string[];
  }
): number {
  const canonicalKey = (criteria.canonicalNicheKey || '').trim().toLowerCase();
  const tagSet = new Set(
    (criteria.nicheMatchTags || [])
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (canonicalKey) tagSet.add(canonicalKey);

  const keywords = (criteria.nicheKeywords || [])
    .map((k) => String(k || '').trim().toLowerCase())
    .filter((k) => k.length >= 2);

  const labelWords = canonicalKey
    .split('_')
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 3 && !GENERIC_NICHE_STOP_WORDS.has(w));

  const keywordWords = Array.from(
    new Set(
      keywords
        .flatMap((kw) => kw.split(/[^a-z0-9]+/))
        .filter((w) => w.length >= 3 && !GENERIC_NICHE_STOP_WORDS.has(w))
    )
  );

  if (tagSet.size === 0 && keywords.length === 0 && labelWords.length === 0) {
    return 0;
  }

  let score = 0;

  // 1. Exact canonical / expanded niche tag hits (strongest signal)
  const reelTags = Array.isArray(reel.niche_tags)
    ? reel.niche_tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
    : [];
  let tagHits = 0;
  for (const tag of reelTags) {
    if (tagSet.has(tag)) {
      tagHits += 1;
      score += tag === canonicalKey ? 60 : tagHits === 1 ? 48 : 12;
    } else if (
      canonicalKey &&
      (tag.includes(canonicalKey) || (tag.length >= 4 && canonicalKey.includes(tag)))
    ) {
      tagHits += 1;
      score += 36;
    }
  }

  // 2. Trend & search keyword overlap
  const reelMetaKeywords = [
    ...(Array.isArray(reel.trend_keywords) ? reel.trend_keywords : []),
    ...(Array.isArray(reel.search_tags) ? reel.search_tags : []),
  ]
    .map((k) => String(k || '').trim().toLowerCase())
    .filter(Boolean);

  if (reelMetaKeywords.length > 0 && (keywords.length > 0 || labelWords.length > 0)) {
    let kwHits = 0;
    for (const kw of keywords) {
      if (reelMetaKeywords.some((rk) => rk === kw || rk.includes(kw) || (rk.length >= 4 && kw.includes(rk)))) {
        kwHits += 1;
        score += kwHits === 1 ? 35 : 8;
        if (kwHits >= 4) break;
      }
    }
    if (kwHits === 0 && labelWords.length > 0) {
      const matchedLabelWords = labelWords.filter((w) =>
        reelMetaKeywords.some((rk) => rk.includes(w))
      );
      if (matchedLabelWords.length > 0) {
        score += matchedLabelWords.length === labelWords.length ? 26 : 12;
      }
    }
  }

  // 3. Title & caption phrase + meaningful token match
  const haystack = `${reel.title || ''} ${reel.caption || ''}`.toLowerCase();
  if (haystack.trim().length > 0) {
    let phraseHits = 0;
    for (const kw of keywords) {
      if (kw.length >= 3 && haystack.includes(kw)) {
        phraseHits += 1;
        score += phraseHits === 1 ? 26 : 6;
        if (phraseHits >= 3) break;
      }
    }
    if (labelWords.length > 0) {
      const matchedWords = labelWords.filter((w) => haystack.includes(w));
      if (matchedWords.length === labelWords.length) {
        score += 20;
      } else if (matchedWords.length > 0 && score === 0) {
        score += 10;
      }
    }
    if (phraseHits === 0 && keywordWords.length > 0) {
      const matchedKwWords = keywordWords.filter((w) => haystack.includes(w));
      if (matchedKwWords.length >= 2) {
        score += 18;
      } else if (matchedKwWords.length === 1 && score === 0) {
        score += 8;
      }
    }
  }

  return score;
}

export function normalizeRadarSortOption(raw: unknown): ReelsFeedSortOption {
  const val = String(raw || '').trim().toLowerCase();
  if (!val || val === 'fresh_mix') return 'fresh_mix';
  if (val === 'views' || val === 'top_views') return 'views';
  if (val === 'outlier_score' || val === 'highest_outlier') return 'outlier_score';
  if (val === 'posted_at' || val === 'newest') return 'posted_at';
  if (val === 'engagement_rate' || val === 'engagement') return 'engagement_rate';
  return 'fresh_mix';
}

export function toSearchApiSortParam(sort: ReelsFeedSortOption): VideoRadarSearchSortParam {
  if (sort === 'views') return 'top_views';
  if (sort === 'outlier_score' || sort === 'engagement_rate') return 'highest_outlier';
  if (sort === 'posted_at') return 'newest';
  return 'fresh_mix';
}

export function parseNumericMinViews(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 0;
  }
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 0;
}

function getReelTimestampMs(reel: { posted_at?: string | null; updated_at?: string | null }): number {
  const posted = reel.posted_at ? Date.parse(reel.posted_at) : Number.NaN;
  if (Number.isFinite(posted)) return posted;
  const updated = reel.updated_at ? Date.parse(reel.updated_at) : Number.NaN;
  return Number.isFinite(updated) ? updated : 0;
}

/**
 * Deterministic sorting used by Universal Search across all 4 sort modes.
 * On `fresh_mix`, uses `buildFreshMixOrder(seed)` and boosts `boostShortcodes`
 * (e.g. newly discovered live Instagram reels on page 1) to the front without duplicates.
 */
export function sortSearchReels<
  T extends {
    shortcode: string;
    views?: number | null;
    outlier_score?: number | null;
    engagement_rate?: number | null;
    posted_at?: string | null;
    updated_at?: string | null;
  },
>(params: {
  reels: readonly T[];
  sort: unknown;
  seed?: string;
  impressionsByShortcode?: ReadonlyMap<string, Pick<ReelImpressionRecord, 'interaction' | 'last_seen_at'>>;
  nowMs?: number;
  boostShortcodes?: ReadonlySet<string>;
}): T[] {
  const sortMode = normalizeRadarSortOption(params.sort);
  const input = [...params.reels];

  if (sortMode === 'views') {
    return input.sort((a, b) => {
      const av = typeof a.views === 'number' && Number.isFinite(a.views) ? a.views : -1;
      const bv = typeof b.views === 'number' && Number.isFinite(b.views) ? b.views : -1;
      if (bv !== av) return bv - av;
      return a.shortcode.localeCompare(b.shortcode);
    });
  }

  if (sortMode === 'outlier_score') {
    return input.sort((a, b) => {
      const ao =
        typeof a.outlier_score === 'number' && Number.isFinite(a.outlier_score) ? a.outlier_score : -1;
      const bo =
        typeof b.outlier_score === 'number' && Number.isFinite(b.outlier_score) ? b.outlier_score : -1;
      if (bo !== ao) return bo - ao;
      const av = typeof a.views === 'number' && Number.isFinite(a.views) ? a.views : -1;
      const bv = typeof b.views === 'number' && Number.isFinite(b.views) ? b.views : -1;
      if (bv !== av) return bv - av;
      return a.shortcode.localeCompare(b.shortcode);
    });
  }

  if (sortMode === 'posted_at') {
    return input.sort((a, b) => {
      const diff = getReelTimestampMs(b) - getReelTimestampMs(a);
      if (diff !== 0) return diff;
      const av = typeof a.views === 'number' && Number.isFinite(a.views) ? a.views : -1;
      const bv = typeof b.views === 'number' && Number.isFinite(b.views) ? b.views : -1;
      return bv - av;
    });
  }

  if (sortMode === 'engagement_rate') {
    return input.sort((a, b) => {
      const ae =
        typeof a.engagement_rate === 'number' && Number.isFinite(a.engagement_rate)
          ? a.engagement_rate
          : -1;
      const be =
        typeof b.engagement_rate === 'number' && Number.isFinite(b.engagement_rate)
          ? b.engagement_rate
          : -1;
      if (be !== ae) return be - ae;
      return (b.views || 0) - (a.views || 0);
    });
  }

  // fresh_mix
  const impressions =
    params.impressionsByShortcode ?? new Map<string, Pick<ReelImpressionRecord, 'interaction' | 'last_seen_at'>>();
  const mixed = buildFreshMixOrder({
    reels: input,
    impressionsByShortcode: impressions,
    seed: params.seed || 'default-session',
    nowMs: params.nowMs,
  }).orderedReels;

  if (!params.boostShortcodes || params.boostShortcodes.size === 0) {
    return mixed;
  }

  const boosted: T[] = [];
  const rest: T[] = [];
  for (const r of mixed) {
    if (params.boostShortcodes.has(r.shortcode)) {
      boosted.push(r);
    } else {
      rest.push(r);
    }
  }
  return [...boosted, ...rest];
}

/**
 * Deduplicates incoming reels against `existing` by `shortcode`, preserving `existing` order.
 */
export function mergeDeduplicatedReels<T extends Pick<GlobalReelItem, 'shortcode'>>(
  existing: readonly T[],
  incoming: readonly T[]
): T[] {
  const seen = new Set(existing.map((r) => r.shortcode));
  const additions: T[] = [];
  for (const item of incoming) {
    if (!item?.shortcode || seen.has(item.shortcode)) continue;
    seen.add(item.shortcode);
    additions.push(item);
  }
  return additions.length > 0 ? [...existing, ...additions] : [...existing];
}

export interface VideoRadarControllerSnapshot {
  activeMode: VideoRadarMode;
  activeTab: ReelsFeedTabOption;
  activeQuery: string | null;
  searchScope: UniversalSearchScope;
  sortBy: ReelsFeedSortOption;
  minViews: string;
  offset: number;
  livePage: number;
  consecutiveEmptyLiveCount: number;
  hasMoreLocal: boolean;
  canFetchMoreLive: boolean;
}

export function createInitialRadarControllerState(
  initialTab: ReelsFeedTabOption = 'all'
): VideoRadarControllerSnapshot {
  return {
    activeMode: 'feed',
    activeTab: initialTab,
    activeQuery: null,
    searchScope: 'auto',
    sortBy: 'fresh_mix',
    minViews: '25000',
    offset: 0,
    livePage: 1,
    consecutiveEmptyLiveCount: 0,
    hasMoreLocal: false,
    canFetchMoreLive: initialTab !== 'vault',
  };
}

/**
 * Entering a search switches `activeMode` to `'search'`, resets pagination offsets cleanly,
 * and preserves the user's current `sortBy` and `minViews` filter selections!
 */
export function reduceSearchSubmitState(
  prev: VideoRadarControllerSnapshot,
  query: string,
  scope: UniversalSearchScope
): VideoRadarControllerSnapshot {
  const cleaned = query.trim();
  if (!cleaned) return prev;
  return {
    ...prev,
    activeMode: 'search',
    activeTab: 'all',
    activeQuery: cleaned,
    searchScope: scope,
    offset: 0,
    livePage: 1,
    consecutiveEmptyLiveCount: 0,
    hasMoreLocal: false,
    canFetchMoreLive: true,
  };
}

/**
 * CRITICAL BUGFIX (#1): Changing Sort or View Floor (`minViews`) NEVER clears `activeMode` or `activeQuery`.
 * It resets pagination offset to 0 so results re-query/re-sort cleanly for the current mode.
 */
export function reduceFilterChangeState(
  prev: VideoRadarControllerSnapshot,
  updates: { sortBy?: ReelsFeedSortOption; minViews?: string }
): VideoRadarControllerSnapshot {
  return {
    ...prev,
    ...(updates.sortBy !== undefined ? { sortBy: updates.sortBy } : {}),
    ...(updates.minViews !== undefined ? { minViews: updates.minViews } : {}),
    offset: 0,
    livePage: prev.activeMode === 'search' ? 1 : 2,
    consecutiveEmptyLiveCount: 0,
  };
}

export function reduceExitSearchState(
  prev: VideoRadarControllerSnapshot
): VideoRadarControllerSnapshot {
  return {
    ...prev,
    activeMode: 'feed',
    activeQuery: null,
    offset: 0,
    livePage: 2,
    consecutiveEmptyLiveCount: 0,
    hasMoreLocal: false,
    canFetchMoreLive: prev.activeTab !== 'vault',
  };
}

export function reduceTabChangeState(
  prev: VideoRadarControllerSnapshot,
  nextTab: ReelsFeedTabOption
): VideoRadarControllerSnapshot {
  return {
    ...prev,
    activeTab: nextTab,
    activeMode: 'feed',
    activeQuery: null,
    offset: 0,
    livePage: 2,
    consecutiveEmptyLiveCount: 0,
    hasMoreLocal: false,
    canFetchMoreLive: nextTab !== 'vault',
  };
}

export function formatSearchSourceBannerText(params: {
  source: 'local_cache' | 'live_instagram';
  shownCount: number;
  totalMatching: number;
  query: string;
  newlyAddedCount: number;
  livePageShown: number;
  liveCount?: number;
  localCount?: number;
  lane?: UniversalSearchLane | string | null;
}): string {
  const laneLabel = params.lane ? ` · Lane: ${formatLaneDisplayLabel(params.lane)}` : '';
  if (params.source === 'live_instagram') {
    const liveN =
      typeof params.liveCount === 'number'
        ? Math.max(0, params.liveCount)
        : Math.max(0, params.newlyAddedCount);
    const localN = typeof params.localCount === 'number' ? Math.max(0, params.localCount) : 0;
    const localSuffix = localN > 0 ? ` + ${localN} library cached` : '';
    return `LIVE INSTAGRAM · ${liveN} new live${localSuffix}${laneLabel || ` (Page ${Math.max(1, params.livePageShown)})`}`;
  }
  return `LOCAL LIBRARY · Showing ${params.shownCount} of ${params.totalMatching} cached for "${params.query}"${laneLabel}`;
}

/**
 * Skeleton cards must ONLY render while the initial load is in-flight AND zero reels are loaded.
 * Whenever `reelsCount > 0`, loaded video cards must remain visible.
 */
export function shouldRenderVideoRadarSkeletons(
  isLoadingInitial: boolean,
  reelsCount: number
): boolean {
  return Boolean(isLoadingInitial) && reelsCount === 0;
}

/**
 * Allows endless IntersectionObserver live pagination in Search mode whenever `hasMore` is true
 * and auto-trigger isn't paused due to consecutive empty filtered batches.
 */
export function canAutoTriggerSearchLoadMore(params: {
  activeMode: VideoRadarMode;
  hasMoreLocal: boolean;
  canFetchMoreLive: boolean;
  hasMoreSearch?: boolean;
  pausedAfterEmpty?: boolean;
}): boolean {
  if (params.activeMode === 'search') {
    if (params.pausedAfterEmpty) return false;
    return params.hasMoreSearch ?? (params.hasMoreLocal || params.canFetchMoreLive);
  }
  return Boolean(params.hasMoreLocal || params.canFetchMoreLive);
}

export interface ActiveVideoRadarFilterState {
  activeNicheLabel: string;
  minViews: string;
  universalScope: UniversalSearchScope;
  sortBy: ReelsFeedSortOption;
  selectedChannelsCount: number;
  minOutlier: string;
  maxOutlier: string;
  maxViews: string;
  minEngagement: string;
  maxEngagement: string;
  postedWithinDays: number | '';
  keywordInput: string;
}

/**
 * Computes the number of non-default filters currently active in VideoRadar
 * for display on the Tungsten Amber Filters badge.
 */
export function countActiveVideoRadarFilters(state: ActiveVideoRadarFilterState): number {
  let count = 0;
  if (state.activeNicheLabel.trim()) count += 1;
  if (state.minViews.trim() !== '25000') count += 1;
  if (state.universalScope !== 'auto') count += 1;
  if (state.sortBy !== 'fresh_mix') count += 1;
  if (state.selectedChannelsCount > 0) count += state.selectedChannelsCount;
  if (state.minOutlier.trim() || state.maxOutlier.trim()) count += 1;
  if (state.maxViews.trim()) count += 1;
  if (state.minEngagement.trim() || state.maxEngagement.trim()) count += 1;
  if (state.postedWithinDays !== '') count += 1;
  if (state.keywordInput.trim()) count += 1;
  return count;
}

