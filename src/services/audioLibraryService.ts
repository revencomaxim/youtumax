import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mirrorImagesInBatches,
  mirrorImageToR2,
} from './r2Media.ts';
import {
  buildCanonicalReelPermalink,
  callScrapeCreatorsJson,
  getScrapeCreatorsTelemetrySnapshot,
  mergeUpsertGlobalReels,
  parseScrapeCreatorsPopularSearchPayload,
  parseScrapeCreatorsPostPayload,
  parseScrapeCreatorsUserReelsPayload,
  recordScrapeCreatorsCacheHit,
  rememberEphemeralMediaUrls,
  requireSupabase,
  sanitizePostgrestKeyword,
  type GlobalReelRow,
  type ParsedScrapeCreatorsReel,
  type ReelsServiceDependencies,
} from './reelsDatabaseService.ts';
import {
  extractAudioFromRawReel,
  extractRawItemsFromScrapeCreatorsPayload,
  hasCreatorDnaAudioSignals,
  normalizeAudioSortMode,
  parseInstagramAudioOrReelInput,
  sanitizeAudioId,
  sortAudioTracks,
  type AudioLibrarySortMode,
  type CreatorDnaAudioContext,
  type GlobalAudioTrackRow,
} from '../utils/audioLibraryUtils.ts';
import { extractAndUpsertAudioToSupabase } from './audioExtractorCore.ts';

export const MAX_AUDIO_PULL_CALLS = 2;

export type AudioPullMode = 'search' | 'trending' | 'link';

export interface QueryAudioLibraryParams {
  userId?: string | null;
  q?: string;
  sort?: string;
  limit?: number;
  offset?: number;
  dnaContext?: CreatorDnaAudioContext | null;
}

export interface QueryAudioLibraryResult {
  tracks: GlobalAudioTrackRow[];
  total_cached: number;
  sort: AudioLibrarySortMode;
}

export interface PullAudioLibraryParams {
  userId?: string | null;
  query?: string;
  mode?: string;
  url?: string;
  force?: boolean;
}

export interface PullAudioLibraryResult {
  mode: AudioPullMode;
  tracks: GlobalAudioTrackRow[];
  fromCache: boolean;
  creditsUsed: number;
  cachedCount?: number;
  warning?: string;
  telemetry: ReturnType<typeof getScrapeCreatorsTelemetrySnapshot>;
}

export interface AudioTrackReelsResult {
  track: GlobalAudioTrackRow | null;
  reels: GlobalReelRow[];
  fromCache: boolean;
  creditsUsed: number;
  warning?: string;
  telemetry: ReturnType<typeof getScrapeCreatorsTelemetrySnapshot>;
}

export interface ResolvedAudioStreamSource {
  mode: 'r2' | 'upstream';
  streamUrl: string;
  track: GlobalAudioTrackRow;
  refreshed: boolean;
}

function isScrapeCreators503Error(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return msg.includes('(503)') || msg.includes('http 503') || msg.includes(' 503');
}

function matchesAudioSearchQuery(track: GlobalAudioTrackRow, qLower: string): boolean {
  if (!qLower) return true;
  if (track.title && track.title.toLowerCase().includes(qLower)) return true;
  if (track.artist && track.artist.toLowerCase().includes(qLower)) return true;
  if (track.audio_id && track.audio_id.toLowerCase() === qLower) return true;
  if (Array.isArray(track.search_tags)) {
    for (const tag of track.search_tags) {
      if (typeof tag === 'string' && tag.toLowerCase().includes(qLower)) return true;
    }
  }
  return false;
}

async function fetchSavedAudioMap(
  supabase: SupabaseClient,
  userId?: string | null
): Promise<Map<string, string>> {
  const cleanUid = String(userId || '').trim();
  const map = new Map<string, string>();
  if (!cleanUid) return map;
  try {
    const { data, error } = await supabase
      .from('user_saved_audio')
      .select('audio_id, created_at')
      .eq('user_id', cleanUid);
    if (error) {
      console.warn('[AudioLibrary] user_saved_audio lookup warning:', error.message);
      return map;
    }
    for (const row of (data || []) as Array<{ audio_id?: string; created_at?: string }>) {
      if (row.audio_id) {
        map.set(row.audio_id, row.created_at || '');
      }
    }
  } catch (err) {
    console.warn(
      '[AudioLibrary] Non-fatal user_saved_audio lookup error:',
      err instanceof Error ? err.message : err
    );
  }
  return map;
}

function annotateSavedFlag(
  tracks: readonly GlobalAudioTrackRow[],
  savedMap: ReadonlyMap<string, string>
): GlobalAudioTrackRow[] {
  return tracks.map((track) => ({
    ...track,
    search_tags: Array.isArray(track.search_tags) ? track.search_tags : [],
    is_saved: savedMap.has(track.audio_id),
  }));
}

async function upsertExtractedReelsZeroBna(
  supabase: SupabaseClient,
  parsedReels: readonly ParsedScrapeCreatorsReel[],
  opts: {
    searchTags?: readonly string[];
    overrideAudioId?: string | null;
    nowIso: string;
    nowMs: number;
    deps?: ReelsServiceDependencies;
  }
): Promise<GlobalReelRow[]> {
  const validReels = parsedReels.filter(
    (item) => item && item.shortcode && (item.views === null || item.views >= 0)
  );
  if (validReels.length === 0) return [];

  const mirrorImg = opts.deps?.mirrorImage ?? mirrorImageToR2;
  const thumbByCode = await mirrorImagesInBatches(
    validReels.map((item) => ({
      id: item.shortcode,
      sourceUrl: item.thumbSourceUrl,
      key: `thumbs/${item.shortcode}.jpg`,
      existingUrl: null,
    })),
    { ...opts.deps?.r2Options, batchSize: 6, mirrorFn: mirrorImg }
  );

  for (const item of validReels) {
    rememberEphemeralMediaUrls(
      item.shortcode,
      { videoUrl: item.videoSourceUrl, thumbUrl: item.thumbSourceUrl },
      opts.nowMs
    );
  }

  const normalizedSearchTags = (opts.searchTags || [])
    .map((t) => String(t || '').trim().toLowerCase())
    .filter(Boolean);

  // Zero Brand DNA contamination: pass NO priorityNicheKey and NO niche_tags!
  const saved = await mergeUpsertGlobalReels(
    supabase,
    validReels.map((item) => ({
      shortcode: item.shortcode,
      permalink: buildCanonicalReelPermalink(item.shortcode),
      creator_handle: item.creatorHandle,
      title: item.title,
      caption: item.caption || null,
      thumb_r2_url: thumbByCode.get(item.shortcode) ?? null,
      views: item.views,
      likes: item.likes,
      comments: item.comments,
      outlier_score: null,
      outlier_basis: 'niche',
      source_type: 'niche_trend',
      posted_at: item.postedAt,
      last_stats_refresh_at: opts.nowIso,
      ...(normalizedSearchTags.length > 0 ? { search_tags: normalizedSearchTags } : {}),
      ...(opts.overrideAudioId || item.audioId
        ? { audio_id: opts.overrideAudioId || item.audioId }
        : {}),
      updated_at: opts.nowIso,
    })),
    { nowIso: opts.nowIso }
  );

  return saved.map((row) => ({
    ...row,
    ...(!row.thumb_r2_url
      ? { thumb_proxy_url: `/api/reels/${encodeURIComponent(row.shortcode)}/thumb` }
      : {}),
  }));
}

async function queryGlobalAudioCandidates(
  supabase: SupabaseClient,
  opts: {
    q?: string;
    sort: AudioLibrarySortMode;
    savedIds?: string[];
    limit: number;
  }
): Promise<{ rows: GlobalAudioTrackRow[]; totalCached: number }> {
  const safeQ = sanitizePostgrestKeyword(opts.q || '');
  const qLower = String(opts.q || '').trim().toLowerCase();

  let totalCached = 0;
  try {
    const { count } = await supabase
      .from('global_audio_tracks')
      .select('*', { count: 'exact', head: true });
    if (typeof count === 'number' && Number.isFinite(count)) {
      totalCached = count;
    }
  } catch {
    totalCached = 0;
  }

  const buildBaseQuery = (withPostgrestOr: boolean, fallbackNewestOrder = false) => {
    let query = supabase.from('global_audio_tracks').select('*');

    if (opts.sort === 'saved' && opts.savedIds) {
      if (opts.savedIds.length === 0) {
        return null;
      }
      query = query.in('audio_id', opts.savedIds);
    }

    if (withPostgrestOr && safeQ) {
      const safeTag = safeQ.toLowerCase().replace(/[{}"\\,]/g, '');
      const orClauses = [`title.ilike.%${safeQ}%`, `artist.ilike.%${safeQ}%`];
      if (safeTag) {
        orClauses.push(`search_tags.cs.{${safeTag}}`);
      }
      query = query.or(orClauses.join(','));
    }

    if (opts.sort === 'newest') {
      if (fallbackNewestOrder) {
        query = query
          .order('last_refreshed_at', { ascending: false, nullsFirst: false })
          .order('updated_at', { ascending: false, nullsFirst: false });
      } else {
        query = query
          .order('created_at', { ascending: false, nullsFirst: false })
          .order('avg_reel_views', { ascending: false, nullsFirst: false });
      }
    } else if (opts.sort === 'most_used') {
      query = query
        .order('usage_count', { ascending: false })
        .order('avg_reel_views', { ascending: false, nullsFirst: false });
    } else {
      // For 'trending', 'for_your_dna', and 'saved': fetch highest-view tracks first so viral tracks
      // are never truncated out before velocity & Creator DNA scoring.
      query = query
        .order('avg_reel_views', { ascending: false, nullsFirst: false })
        .order('usage_count', { ascending: false });
    }

    const candidateFloor = opts.sort === 'trending' || opts.sort === 'for_your_dna' ? 250 : 120;
    return query.limit(Math.min(Math.max(opts.limit, candidateFloor), 500));
  };

  let rawRows: GlobalAudioTrackRow[] = [];
  const primaryQuery = buildBaseQuery(true, false);
  if (!primaryQuery) {
    return { rows: [], totalCached };
  }

  const { data, error } = await primaryQuery;
  if (error) {
    // Graceful fallback if PostgREST rejects a complex .or() filter or missing created_at col
    const fallbackQuery = buildBaseQuery(false, opts.sort === 'newest');
    if (!fallbackQuery) return { rows: [], totalCached };
    const fallbackRes = await fallbackQuery;
    if (fallbackRes.error) {
      throw new Error(`Supabase query global_audio_tracks failed: ${fallbackRes.error.message}`);
    }
    rawRows = (fallbackRes.data || []) as GlobalAudioTrackRow[];
  } else {
    rawRows = (data || []) as GlobalAudioTrackRow[];
  }

  const filtered = rawRows.filter((row) => {
    if (qLower && !matchesAudioSearchQuery(row, qLower)) return false;
    return true;
  });

  if (totalCached === 0 && rawRows.length > 0) {
    totalCached = rawRows.length;
  }

  return { rows: filtered, totalCached };
}

async function fetchLinkedReelSignalsForAudio(
  supabase: SupabaseClient,
  audioIds: readonly string[]
): Promise<{
  maxViewsByAudioId: Map<string, number>;
  extraMetaByAudioId: Map<string, string>;
}> {
  const maxViewsByAudioId = new Map<string, number>();
  const extraMetaByAudioId = new Map<string, string>();
  const uniqueIds = Array.from(new Set(audioIds.filter(Boolean))).slice(0, 120);
  if (uniqueIds.length === 0) {
    return { maxViewsByAudioId, extraMetaByAudioId };
  }

  try {
    const { data, error } = await supabase
      .from('global_reels')
      .select('audio_id, title, caption, search_tags, views')
      .in('audio_id', uniqueIds)
      .order('views', { ascending: false, nullsFirst: false })
      .limit(240);

    if (error || !Array.isArray(data)) {
      return { maxViewsByAudioId, extraMetaByAudioId };
    }

    const metaBuckets = new Map<string, string[]>();
    for (const row of data as Array<{
      audio_id?: string | null;
      title?: string | null;
      caption?: string | null;
      search_tags?: string[] | null;
      views?: number | null;
    }>) {
      const aid = typeof row.audio_id === 'string' ? row.audio_id.trim() : '';
      if (!aid) continue;

      const views = typeof row.views === 'number' && Number.isFinite(row.views) ? row.views : 0;
      if (views > (maxViewsByAudioId.get(aid) ?? 0)) {
        maxViewsByAudioId.set(aid, views);
      }

      const bucket = metaBuckets.get(aid) || [];
      if (bucket.length < 6) {
        const snippetParts = [
          typeof row.title === 'string' ? row.title.slice(0, 120) : '',
          typeof row.caption === 'string' ? row.caption.slice(0, 180) : '',
          Array.isArray(row.search_tags) ? row.search_tags.join(' ') : '',
        ].filter(Boolean);
        if (snippetParts.length > 0) {
          bucket.push(snippetParts.join(' '));
          metaBuckets.set(aid, bucket);
        }
      }
    }

    for (const [aid, snippets] of metaBuckets.entries()) {
      extraMetaByAudioId.set(aid, snippets.join(' ').slice(0, 600));
    }
  } catch {
    // Non-fatal: continue gracefully with audio track metadata alone
  }

  return { maxViewsByAudioId, extraMetaByAudioId };
}

/**
 * Reusable passive audio extractor helper: extracts licensed & original sound tracks
 * from raw ScrapeCreators Reel objects and upserts them into `public.global_audio_tracks` (0 extra credits).
 */
export async function extractAndUpsertAudio(
  rawReelItems: unknown,
  extraTags: readonly string[] = [],
  markTrending = false,
  deps?: ReelsServiceDependencies
): Promise<{
  tracks: GlobalAudioTrackRow[];
  audioIdByShortcode: Map<string, string>;
}> {
  const supabase = requireSupabase(deps);
  const nowIso = deps?.nowMs ? new Date(deps.nowMs()).toISOString() : new Date().toISOString();
  return extractAndUpsertAudioToSupabase(supabase, rawReelItems, extraTags, markTrending, {
    nowIso,
  });
}

/**
 * `GET /api/audio/library`
 * Queries `public.global_audio_tracks` joined with the authenticated user's `user_saved_audio`.
 */
export async function queryAudioLibrary(
  params: QueryAudioLibraryParams,
  deps?: ReelsServiceDependencies
): Promise<QueryAudioLibraryResult> {
  const supabase = requireSupabase(deps);
  const sort = normalizeAudioSortMode(params.sort);
  const limit = Math.min(Math.max(Math.round(params.limit ?? 30), 1), 100);
  const offset = Math.max(Math.round(params.offset ?? 0), 0);

  const savedMap = await fetchSavedAudioMap(supabase, params.userId);
  const savedIds = Array.from(savedMap.keys());

  if (sort === 'saved' && savedIds.length === 0) {
    const { totalCached } = await queryGlobalAudioCandidates(supabase, {
      q: undefined,
      sort: 'trending',
      limit: 1,
    });
    return { tracks: [], total_cached: totalCached, sort };
  }

  const { rows, totalCached } = await queryGlobalAudioCandidates(supabase, {
    q: params.q,
    sort,
    savedIds: sort === 'saved' ? savedIds : undefined,
    limit: Math.max(limit + offset + 50, 200),
  });

  const savedFiltered =
    sort === 'saved' ? rows.filter((r) => savedMap.has(r.audio_id)) : rows;
  const annotated = annotateSavedFlag(savedFiltered, savedMap);

  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const needsLinkedSignals =
    annotated.length > 0 &&
    (sort === 'trending' || sort === 'for_your_dna' || hasCreatorDnaAudioSignals(params.dnaContext));

  const { maxViewsByAudioId, extraMetaByAudioId } = needsLinkedSignals
    ? await fetchLinkedReelSignalsForAudio(
        supabase,
        annotated.map((t) => t.audio_id)
      )
    : { maxViewsByAudioId: undefined, extraMetaByAudioId: undefined };

  const sorted = sortAudioTracks(annotated, sort, {
    savedAtByAudioId: savedMap,
    dnaContext: params.dnaContext,
    extraMetaByAudioId,
    maxViewsByAudioId,
    nowMs,
  });

  return {
    tracks: sorted.slice(offset, offset + limit),
    total_cached: totalCached,
    sort,
  };
}

/**
 * `POST /api/audio/pull`
 * Pulls music/audio tracks via trending discovery, Instagram Audio/Reel link, or cache-first search.
 * Hard-capped at MAX 2 ScrapeCreators calls and ALWAYS passes `cache_max_age=7d`.
 */
export async function pullAudioLibrary(
  params: PullAudioLibraryParams,
  deps?: ReelsServiceDependencies
): Promise<PullAudioLibraryResult> {
  const supabase = requireSupabase(deps);
  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const rawMode = String(params.mode || 'search').trim().toLowerCase();
  let mode: AudioPullMode =
    rawMode === 'trending' ? 'trending' : rawMode === 'link' ? 'link' : 'search';

  const rawUrl = String(params.url || '').trim();
  const rawQuery = String(params.query || '').trim();
  const linkInput = rawUrl || rawQuery;

  // Auto-promote Instagram audio/reel URLs pasted into search
  if (mode === 'search' && linkInput) {
    const parsedLink = parseInstagramAudioOrReelInput(linkInput);
    if (parsedLink && (rawUrl || /instagram\.com/i.test(linkInput))) {
      mode = 'link';
    }
  }

  const savedMap = await fetchSavedAudioMap(supabase, params.userId);
  let creditsUsed = 0;

  if (mode === 'trending') {
    let rawItems: Record<string, unknown>[] = [];
    let parsedReels: ParsedScrapeCreatorsReel[] = [];
    let warning: string | undefined;

    try {
      if (creditsUsed < MAX_AUDIO_PULL_CALLS) {
        creditsUsed += 1;
        const payload = await callScrapeCreatorsJson(
          '/v1/instagram/reels/trending?cache_max_age=7d',
          deps
        );
        rawItems = extractRawItemsFromScrapeCreatorsPayload(payload);
        parsedReels = parseScrapeCreatorsUserReelsPayload(payload, '', { strictVideoOnly: true });
      }
    } catch (err) {
      if (isScrapeCreators503Error(err)) {
        creditsUsed = Math.max(0, creditsUsed - 1);
        warning = 'Instagram trending reels feed returned HTTP 503 (0 credits charged). Showing cached tracks.';
      } else {
        throw err;
      }
    }

    const { tracks } = await extractAndUpsertAudioToSupabase(
      supabase,
      rawItems,
      ['trending'],
      true,
      { nowIso }
    );

    if (parsedReels.length > 0) {
      await upsertExtractedReelsZeroBna(supabase, parsedReels, {
        searchTags: ['trending'],
        nowIso,
        nowMs,
        deps,
      }).catch(() => undefined);
    }

    return {
      mode: 'trending',
      tracks: sortAudioTracks(annotateSavedFlag(tracks, savedMap), 'trending', savedMap),
      fromCache: false,
      creditsUsed,
      ...(warning ? { warning } : {}),
      telemetry: getScrapeCreatorsTelemetrySnapshot(),
    };
  }

  if (mode === 'link') {
    const parsedLink = parseInstagramAudioOrReelInput(linkInput);
    if (!parsedLink) {
      throw new Error(
        'Provide a valid Instagram Audio URL (/audio/<id>) or Reel URL (/reel/<shortcode>).'
      );
    }

    let rawItems: Record<string, unknown>[] = [];
    let parsedReels: ParsedScrapeCreatorsReel[] = [];
    let extraTags: string[] = [];
    let overrideAudioId: string | null = null;

    if (parsedLink.kind === 'audio') {
      overrideAudioId = parsedLink.audioId;
      extraTags = [`audio:${parsedLink.audioId}`];
      creditsUsed += 1;
      const payload = await callScrapeCreatorsJson(
        `/v1/instagram/audio/reels?audio_id=${encodeURIComponent(parsedLink.audioId)}&cache_max_age=7d`,
        deps
      );
      rawItems = extractRawItemsFromScrapeCreatorsPayload(payload);
      parsedReels = parseScrapeCreatorsUserReelsPayload(payload, '', { strictVideoOnly: true });
    } else {
      creditsUsed += 1;
      const payload = await callScrapeCreatorsJson(
        `/v1/instagram/post?url=${encodeURIComponent(parsedLink.canonicalUrl)}&cache_max_age=7d`,
        deps
      );
      rawItems = extractRawItemsFromScrapeCreatorsPayload(payload);
      const parsedPost = parseScrapeCreatorsPostPayload(payload, parsedLink.shortcode);
      if (parsedPost) {
        parsedReels = [parsedPost];
      }
    }

    const { tracks } = await extractAndUpsertAudioToSupabase(
      supabase,
      rawItems,
      extraTags,
      false,
      { nowIso }
    );

    if (parsedReels.length > 0) {
      await upsertExtractedReelsZeroBna(supabase, parsedReels, {
        searchTags: extraTags,
        overrideAudioId,
        nowIso,
        nowMs,
        deps,
      }).catch(() => undefined);
    }

    return {
      mode: 'link',
      tracks: annotateSavedFlag(tracks, savedMap),
      fromCache: false,
      creditsUsed,
      telemetry: getScrapeCreatorsTelemetrySnapshot(),
    };
  }

  // mode === 'search'
  const tagKey = rawQuery.toLowerCase();
  if (!tagKey) {
    throw new Error('Provide a song, artist, or topic search query.');
  }

  // Check Supabase cache first (0 credits if >= 6 matching tracks and not forced)
  const { rows: cachedMatches } = await queryGlobalAudioCandidates(supabase, {
    q: tagKey,
    sort: 'most_used',
    limit: 60,
  });

  if (cachedMatches.length >= 6 && !params.force) {
    recordScrapeCreatorsCacheHit(1);
    return {
      mode: 'search',
      tracks: sortAudioTracks(
        annotateSavedFlag(cachedMatches, savedMap),
        'most_used',
        savedMap
      ).slice(0, 30),
      fromCache: true,
      creditsUsed: 0,
      cachedCount: cachedMatches.length,
      telemetry: getScrapeCreatorsTelemetrySnapshot(),
    };
  }

  const rawItems: Record<string, unknown>[] = [];
  const parsedReels: ParsedScrapeCreatorsReel[] = [];
  const seenAudioIds = new Set<string>();
  let warning: string | undefined;

  const harvestRawAudioIds = (items: readonly Record<string, unknown>[]) => {
    for (const raw of items) {
      const candidate = extractAudioFromRawReel(raw);
      if (candidate?.audio_id) seenAudioIds.add(candidate.audio_id);
    }
  };

  // Call 1: /v1/instagram/search/popular
  if (creditsUsed < MAX_AUDIO_PULL_CALLS) {
    try {
      creditsUsed += 1;
      const popularPayload = await callScrapeCreatorsJson(
        `/v1/instagram/search/popular?query=${encodeURIComponent(tagKey)}&cache_max_age=7d`,
        deps
      );
      const popRaw = extractRawItemsFromScrapeCreatorsPayload(popularPayload);
      rawItems.push(...popRaw);
      harvestRawAudioIds(popRaw);
      const pop = parseScrapeCreatorsPopularSearchPayload(popularPayload);
      parsedReels.push(...pop.reels);
    } catch (err) {
      if (isScrapeCreators503Error(err)) {
        creditsUsed = Math.max(0, creditsUsed - 1);
        warning = 'Instagram search temporarily returned HTTP 503; attempting fallback.';
      } else {
        throw err;
      }
    }
  }

  // Call 2 (optional fallback if < 4 extracted tracks and still under MAX_AUDIO_PULL_CALLS)
  if (seenAudioIds.size < 4 && creditsUsed < MAX_AUDIO_PULL_CALLS) {
    try {
      creditsUsed += 1;
      const searchPayload = await callScrapeCreatorsJson(
        `/v2/instagram/reels/search?query=${encodeURIComponent(tagKey)}&page=1&cache_max_age=7d`,
        deps
      );
      const searchRaw = extractRawItemsFromScrapeCreatorsPayload(searchPayload);
      rawItems.push(...searchRaw);
      harvestRawAudioIds(searchRaw);
      parsedReels.push(
        ...parseScrapeCreatorsUserReelsPayload(searchPayload, '', { strictVideoOnly: true })
      );
    } catch (err) {
      if (isScrapeCreators503Error(err)) {
        creditsUsed = Math.max(0, creditsUsed - 1);
      } else if (rawItems.length === 0) {
        throw err;
      }
    }
  }

  const { tracks: upsertedTracks } = await extractAndUpsertAudioToSupabase(
    supabase,
    rawItems,
    [tagKey],
    false,
    { nowIso }
  );

  if (parsedReels.length > 0) {
    await upsertExtractedReelsZeroBna(supabase, parsedReels, {
      searchTags: [tagKey],
      nowIso,
      nowMs,
      deps,
    }).catch(() => undefined);
  }

  // Combine fresh tracks with cached matches deduplicated by audio_id
  const combinedMap = new Map<string, GlobalAudioTrackRow>();
  for (const t of upsertedTracks) combinedMap.set(t.audio_id, t);
  for (const c of cachedMatches) {
    if (!combinedMap.has(c.audio_id)) combinedMap.set(c.audio_id, c);
  }

  const finalTracks = sortAudioTracks(
    annotateSavedFlag(Array.from(combinedMap.values()), savedMap),
    'most_used',
    savedMap
  ).slice(0, 30);

  return {
    mode: 'search',
    tracks: finalTracks,
    fromCache: false,
    creditsUsed,
    cachedCount: cachedMatches.length,
    ...(warning ? { warning } : {}),
    telemetry: getScrapeCreatorsTelemetrySnapshot(),
  };
}

/**
 * `POST /api/audio/:audio_id/save`
 * Toggles bookmark status for `(user_id, audio_id)` inside `public.user_saved_audio`.
 */
export async function toggleUserSavedAudio(
  params: { userId: string; audioId: string },
  deps?: ReelsServiceDependencies
): Promise<{ saved: boolean; audio_id: string }> {
  const supabase = requireSupabase(deps);
  const cleanUid = String(params.userId || '').trim();
  if (!cleanUid) {
    throw new Error('Authentication required to save audio tracks.');
  }
  const cleanAudioId = sanitizeAudioId(params.audioId);
  if (!cleanAudioId) {
    throw new Error('Invalid Instagram audio_id.');
  }

  const { data: existing, error: readErr } = await supabase
    .from('user_saved_audio')
    .select('audio_id')
    .eq('user_id', cleanUid)
    .eq('audio_id', cleanAudioId)
    .maybeSingle();

  if (readErr) {
    throw new Error(`Supabase read user_saved_audio failed: ${readErr.message}`);
  }

  if (existing) {
    const { error: delErr } = await supabase
      .from('user_saved_audio')
      .delete()
      .eq('user_id', cleanUid)
      .eq('audio_id', cleanAudioId);
    if (delErr) {
      throw new Error(`Supabase delete user_saved_audio failed: ${delErr.message}`);
    }
    return { saved: false, audio_id: cleanAudioId };
  }

  const nowIso = deps?.nowMs ? new Date(deps.nowMs()).toISOString() : new Date().toISOString();
  const { error: insErr } = await supabase
    .from('user_saved_audio')
    .upsert(
      { user_id: cleanUid, audio_id: cleanAudioId, created_at: nowIso },
      { onConflict: 'user_id,audio_id' }
    );
  if (insErr) {
    throw new Error(`Supabase save user_saved_audio failed: ${insErr.message}`);
  }
  return { saved: true, audio_id: cleanAudioId };
}

/**
 * `GET /api/audio/:audio_id/reels`
 * Returns Reels using `:audio_id`. Checks Supabase `global_reels` first (`>= 4` -> 0 credits),
 * otherwise calls ScrapeCreators `/v1/instagram/audio/reels?audio_id=...&cache_max_age=7d` once.
 */
export async function getAudioTrackReels(
  params: { userId?: string | null; audioId: string },
  deps?: ReelsServiceDependencies
): Promise<AudioTrackReelsResult> {
  const supabase = requireSupabase(deps);
  const cleanAudioId = sanitizeAudioId(params.audioId);
  if (!cleanAudioId) {
    throw new Error('Invalid Instagram audio_id.');
  }

  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const savedMap = await fetchSavedAudioMap(supabase, params.userId);

  const { data: trackRaw } = await supabase
    .from('global_audio_tracks')
    .select('*')
    .eq('audio_id', cleanAudioId)
    .maybeSingle();
  let track = (trackRaw as GlobalAudioTrackRow | null) ?? null;

  let cachedReels: GlobalReelRow[] = [];
  try {
    const { data: reelsRaw, error: reelsErr } = await supabase
      .from('global_reels')
      .select('*')
      .eq('audio_id', cleanAudioId)
      .order('views', { ascending: false, nullsFirst: false })
      .limit(30);
    if (!reelsErr && Array.isArray(reelsRaw)) {
      cachedReels = (reelsRaw as GlobalReelRow[]).filter((r) => r.media_unavailable !== true);
    }
  } catch {
    cachedReels = [];
  }

  const formatReel = (r: GlobalReelRow): GlobalReelRow => ({
    ...r,
    ...(!r.thumb_r2_url
      ? { thumb_proxy_url: `/api/reels/${encodeURIComponent(r.shortcode)}/thumb` }
      : {}),
  });

  if (cachedReels.length >= 4) {
    recordScrapeCreatorsCacheHit(1);
    return {
      track: track ? annotateSavedFlag([track], savedMap)[0] : null,
      reels: cachedReels.map(formatReel),
      fromCache: true,
      creditsUsed: 0,
      telemetry: getScrapeCreatorsTelemetrySnapshot(),
    };
  }

  let creditsUsed = 0;
  let warning: string | undefined;
  let liveSavedReels: GlobalReelRow[] = [];

  try {
    creditsUsed = 1;
    const payload = await callScrapeCreatorsJson(
      `/v1/instagram/audio/reels?audio_id=${encodeURIComponent(cleanAudioId)}&cache_max_age=7d`,
      deps
    );
    const rawItems = extractRawItemsFromScrapeCreatorsPayload(payload);
    const { tracks: updatedTracks } = await extractAndUpsertAudioToSupabase(
      supabase,
      rawItems,
      [`audio:${cleanAudioId}`],
      false,
      { nowIso }
    );
    const matchingTrack =
      updatedTracks.find((t) => t.audio_id === cleanAudioId) ?? updatedTracks[0] ?? null;
    if (matchingTrack) {
      track = matchingTrack;
    }

    const parsedReels = parseScrapeCreatorsUserReelsPayload(payload, '', {
      strictVideoOnly: true,
    });
    if (parsedReels.length > 0) {
      liveSavedReels = await upsertExtractedReelsZeroBna(supabase, parsedReels, {
        searchTags: [`audio:${cleanAudioId}`],
        overrideAudioId: cleanAudioId,
        nowIso,
        nowMs,
        deps,
      });
    }
  } catch (err) {
    if (isScrapeCreators503Error(err)) {
      creditsUsed = 0;
      warning = 'Instagram audio reels endpoint temporarily returned HTTP 503 (0 credits charged).';
    } else if (cachedReels.length === 0 && !track) {
      throw err;
    } else {
      creditsUsed = 0;
      warning = err instanceof Error ? err.message : 'Unable to refresh live reels for this track.';
    }
  }

  const mergedByCode = new Map<string, GlobalReelRow>();
  for (const r of liveSavedReels) mergedByCode.set(r.shortcode, r);
  for (const r of cachedReels) {
    if (!mergedByCode.has(r.shortcode)) mergedByCode.set(r.shortcode, formatReel(r));
  }

  const sortedReels = Array.from(mergedByCode.values()).sort(
    (a, b) => (b.views || 0) - (a.views || 0)
  );

  return {
    track: track ? annotateSavedFlag([track], savedMap)[0] : null,
    reels: sortedReels.slice(0, 30),
    fromCache: false,
    creditsUsed,
    ...(warning ? { warning } : {}),
    telemetry: getScrapeCreatorsTelemetrySnapshot(),
  };
}

/**
 * Resolves a playable/downloadable audio stream URL for `audio_id` with R2 priority
 * and a 1-time self-healing refresh (`cache_max_age=7d`) when `audio_stream_url` is missing or expired.
 */
export async function resolveAudioStreamSource(
  audioId: string,
  opts?: { forceRefresh?: boolean },
  deps?: ReelsServiceDependencies
): Promise<ResolvedAudioStreamSource | null> {
  const supabase = requireSupabase(deps);
  const cleanAudioId = sanitizeAudioId(audioId);
  if (!cleanAudioId) return null;

  const { data: trackRaw, error } = await supabase
    .from('global_audio_tracks')
    .select('*')
    .eq('audio_id', cleanAudioId)
    .maybeSingle();

  if (error || !trackRaw) {
    return null;
  }

  const track = trackRaw as GlobalAudioTrackRow;

  // 1. Always prefer permanent R2 audio URL when available (0 SC credits)
  if (track.r2_audio_url && track.r2_audio_url.trim()) {
    return {
      mode: 'r2',
      streamUrl: track.r2_audio_url.trim(),
      track,
      refreshed: false,
    };
  }

  // 2. Serve cached audio_stream_url unless caller forces refresh after upstream CDN 403/404/410
  if (track.audio_stream_url && track.audio_stream_url.trim() && !opts?.forceRefresh) {
    return {
      mode: 'upstream',
      streamUrl: track.audio_stream_url.trim(),
      track,
      refreshed: false,
    };
  }

  // 3. Self-heal ONCE via sample_reel_shortcode post OR /v1/instagram/audio/reels (`cache_max_age=7d`)
  const nowIso = deps?.nowMs ? new Date(deps.nowMs()).toISOString() : new Date().toISOString();
  let refreshedPayload: unknown = null;
  try {
    if (track.sample_reel_shortcode) {
      const permalink = buildCanonicalReelPermalink(track.sample_reel_shortcode);
      refreshedPayload = await callScrapeCreatorsJson(
        `/v1/instagram/post?url=${encodeURIComponent(permalink)}&cache_max_age=7d`,
        deps
      );
    } else {
      refreshedPayload = await callScrapeCreatorsJson(
        `/v1/instagram/audio/reels?audio_id=${encodeURIComponent(cleanAudioId)}&cache_max_age=7d`,
        deps
      );
    }
  } catch {
    return null;
  }

  const rawItems = extractRawItemsFromScrapeCreatorsPayload(refreshedPayload);
  let refreshedUrl: string | null = null;
  for (const raw of rawItems) {
    const candidate = extractAudioFromRawReel(raw);
    if (!candidate?.audio_stream_url) continue;
    if (candidate.audio_id === cleanAudioId) {
      refreshedUrl = candidate.audio_stream_url;
      break;
    }
    if (!refreshedUrl) refreshedUrl = candidate.audio_stream_url;
  }

  // Also allow passive extraction to refresh metadata cleanly
  await extractAndUpsertAudioToSupabase(supabase, rawItems, [], false, { nowIso }).catch(
    () => undefined
  );

  if (!refreshedUrl) {
    return null;
  }

  // Ensure the exact requested `cleanAudioId` row stores the fresh `audio_stream_url` + `last_refreshed_at`
  const updatedTrack: GlobalAudioTrackRow = {
    ...track,
    audio_stream_url: refreshedUrl,
    last_refreshed_at: nowIso,
    updated_at: nowIso,
  };
  try {
    await supabase
      .from('global_audio_tracks')
      .update({
        audio_stream_url: refreshedUrl,
        last_refreshed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('audio_id', cleanAudioId);
  } catch {
    // Non-fatal metadata update failure
  }

  return {
    mode: 'upstream',
    streamUrl: refreshedUrl,
    track: updatedTrack,
    refreshed: true,
  };
}
