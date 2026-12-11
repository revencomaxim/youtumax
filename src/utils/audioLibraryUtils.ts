export type AudioLibrarySortMode = 'trending' | 'most_used' | 'newest' | 'saved';

export interface GlobalAudioTrackRow {
  audio_id: string;
  title: string;
  artist: string;
  is_original: boolean;
  duration_ms: number | null;
  cover_url: string | null;
  audio_stream_url: string | null;
  r2_audio_url?: string | null;
  sample_reel_shortcode?: string | null;
  usage_count: number;
  avg_reel_views: number | null;
  search_tags: string[];
  is_trending?: boolean;
  last_refreshed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  is_saved?: boolean;
}

export interface ExtractedAudioCandidate {
  audio_id: string;
  title: string;
  artist: string;
  is_original: boolean;
  duration_ms: number | null;
  cover_url: string | null;
  audio_stream_url: string | null;
  sample_reel_shortcode: string | null;
  reel_views: number | null;
}

function pickString(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed) return trimmed;
    } else if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return String(candidate);
    }
  }
  return '';
}

function cleanHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function positiveIntOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

export function sanitizeAudioId(raw: unknown): string | null {
  const str = pickString(raw).replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 128);
  return str.length >= 2 ? str : null;
}

function cleanShortcode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fromUrl = trimmed.match(/instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p)\/([A-Za-z0-9_-]{4,40})/i);
  if (fromUrl?.[1]) return fromUrl[1];
  if (/^[A-Za-z0-9_-]{4,40}$/.test(trimmed)) return trimmed;
  return null;
}

function unwrapRawMediaNode(rawObj: Record<string, unknown>): {
  media: Record<string, unknown>;
  rawData: Record<string, unknown>;
} {
  const rawData = (
    rawObj.data && typeof rawObj.data === 'object' && !Array.isArray(rawObj.data)
      ? rawObj.data
      : {}
  ) as Record<string, unknown>;

  const media = (
    (rawData.xdt_shortcode_media && typeof rawData.xdt_shortcode_media === 'object'
      ? rawData.xdt_shortcode_media
      : null) ||
    (rawObj.xdt_shortcode_media && typeof rawObj.xdt_shortcode_media === 'object'
      ? rawObj.xdt_shortcode_media
      : null) ||
    (rawData.shortcode_media && typeof rawData.shortcode_media === 'object'
      ? rawData.shortcode_media
      : null) ||
    (rawObj.shortcode_media && typeof rawObj.shortcode_media === 'object'
      ? rawObj.shortcode_media
      : null) ||
    (rawObj.media && typeof rawObj.media === 'object' ? rawObj.media : null) ||
    (rawObj.item && typeof rawObj.item === 'object' ? rawObj.item : null) ||
    (rawData.media && typeof rawData.media === 'object' ? rawData.media : null) ||
    (rawData.item && typeof rawData.item === 'object' ? rawData.item : null) ||
    rawObj
  ) as Record<string, unknown>;

  return { media, rawData };
}

/**
 * Unpacks an array of raw ScrapeCreators Reel items from any Instagram endpoint payload
 * (`/v1/instagram/user/reels`, `/v1/instagram/search/popular`, `/v2/instagram/reels/search`,
 * `/v1/instagram/reels/trending`, `/v1/instagram/audio/reels`, `/v1/instagram/post`).
 */
export function extractRawItemsFromScrapeCreatorsPayload(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (!payload || typeof payload !== 'object') return [];

  const root = payload as Record<string, unknown>;
  const data = (
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? root.data
      : root
  ) as Record<string, unknown>;

  const candidateArrays: unknown[] = [
    root.items,
    data.items,
    root.reels,
    data.reels,
    root.posts,
    data.posts,
    root.medias,
    data.medias,
    Array.isArray(root.data) ? root.data : null,
  ];

  const collected: Record<string, unknown>[] = [];
  for (const arr of candidateArrays) {
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        collected.push(entry as Record<string, unknown>);
      }
    }
    if (collected.length > 0) break;
  }

  // Fallback for single-post payloads (`/v1/instagram/post`) or top-level audio metadata
  if (collected.length === 0) {
    collected.push(root);
  } else if (root.metadata && typeof root.metadata === 'object' && !Array.isArray(root.metadata)) {
    // Also inspect top-level audio metadata returned on `/v1/instagram/audio/reels`
    const meta = root.metadata as Record<string, unknown>;
    if (meta.music_info || meta.original_sound_info) {
      collected.unshift({ clips_metadata: meta });
    }
  }

  return collected;
}

/**
 * Extracts a licensed track (`clips_metadata.music_info.music_asset_info`) or
 * original sound (`clips_metadata.original_sound_info`) from a raw ScrapeCreators Reel object.
 * Returns null safely whenever `clips_metadata` is absent or lacks a valid `audio_id`.
 */
export function extractAudioFromRawReel(rawObj: unknown): ExtractedAudioCandidate | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return null;
  const obj = rawObj as Record<string, unknown>;
  const { media, rawData } = unwrapRawMediaNode(obj);

  const clipsMeta = (
    (media.clips_metadata && typeof media.clips_metadata === 'object' ? media.clips_metadata : null) ||
    (obj.clips_metadata && typeof obj.clips_metadata === 'object' ? obj.clips_metadata : null) ||
    (rawData.clips_metadata && typeof rawData.clips_metadata === 'object'
      ? rawData.clips_metadata
      : null)
  ) as Record<string, unknown> | null;

  const musicMeta = (
    media.music_metadata && typeof media.music_metadata === 'object' ? media.music_metadata : null
  ) as Record<string, unknown> | null;

  const sampleShortcode =
    cleanShortcode(media.shortcode) ||
    cleanShortcode(media.code) ||
    cleanShortcode(obj.shortcode) ||
    cleanShortcode(obj.code) ||
    cleanShortcode(media.permalink) ||
    cleanShortcode(obj.permalink) ||
    null;

  const reelViews = positiveIntOrNull(
    media.play_count ??
      media.video_play_count ??
      media.ig_play_count ??
      media.video_view_count ??
      media.view_count ??
      obj.play_count ??
      obj.video_play_count ??
      obj.ig_play_count ??
      obj.view_count ??
      rawData.play_count ??
      rawData.video_play_count ??
      rawData.ig_play_count
  );

  // 1. Licensed music track (`clips_metadata.music_info.music_asset_info`)
  const musicInfo = (
    (clipsMeta?.music_info && typeof clipsMeta.music_info === 'object'
      ? clipsMeta.music_info
      : null) ||
    (musicMeta?.music_info && typeof musicMeta.music_info === 'object'
      ? musicMeta.music_info
      : null)
  ) as Record<string, unknown> | null;

  const musicAsset = (
    musicInfo?.music_asset_info && typeof musicInfo.music_asset_info === 'object'
      ? musicInfo.music_asset_info
      : null
  ) as Record<string, unknown> | null;

  if (musicAsset) {
    const audioId = sanitizeAudioId(
      musicAsset.audio_asset_id ?? musicAsset.audio_cluster_id ?? musicAsset.id
    );
    if (audioId) {
      const title = pickString(musicAsset.title) || 'Untitled Track';
      const artist = pickString(musicAsset.display_artist) || 'Unknown Artist';
      const coverUrl = cleanHttpUrl(
        musicAsset.cover_artwork_thumbnail_uri ?? musicAsset.cover_artwork_uri
      );
      const streamUrl = cleanHttpUrl(
        musicAsset.fast_start_progressive_download_url ?? musicAsset.progressive_download_url
      );
      return {
        audio_id: audioId,
        title,
        artist,
        is_original: false,
        duration_ms: positiveIntOrNull(musicAsset.duration_in_ms),
        cover_url: coverUrl,
        audio_stream_url: streamUrl,
        sample_reel_shortcode: sampleShortcode,
        reel_views: reelViews,
      };
    }
  }

  // 2. Original sound (`clips_metadata.original_sound_info`)
  const origInfo = (
    (clipsMeta?.original_sound_info && typeof clipsMeta.original_sound_info === 'object'
      ? clipsMeta.original_sound_info
      : null) ||
    (musicMeta?.original_sound_info && typeof musicMeta.original_sound_info === 'object'
      ? musicMeta.original_sound_info
      : null) ||
    (media.original_sound_info && typeof media.original_sound_info === 'object'
      ? media.original_sound_info
      : null)
  ) as Record<string, unknown> | null;

  if (origInfo) {
    const audioId = sanitizeAudioId(origInfo.audio_asset_id ?? origInfo.audio_id);
    if (audioId) {
      const igArtist = (
        origInfo.ig_artist && typeof origInfo.ig_artist === 'object' ? origInfo.ig_artist : null
      ) as Record<string, unknown> | null;
      const rawUsername = pickString(igArtist?.username).replace(/^@+/, '').trim();
      const artist = rawUsername ? `@${rawUsername}` : 'Original Creator';
      const title = pickString(origInfo.original_audio_title) || 'Original Audio';
      const coverUrl = cleanHttpUrl(igArtist?.profile_pic_url ?? igArtist?.profile_pic_url_hd);
      const streamUrl = cleanHttpUrl(origInfo.progressive_download_url);
      return {
        audio_id: audioId,
        title,
        artist,
        is_original: true,
        duration_ms: positiveIntOrNull(origInfo.duration_in_ms),
        cover_url: coverUrl,
        audio_stream_url: streamUrl,
        sample_reel_shortcode: sampleShortcode,
        reel_views: reelViews,
      };
    }
  }

  return null;
}

export function normalizeAudioSearchTags(
  existingTags: readonly string[] | null | undefined,
  extraTags: readonly string[] | null | undefined
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const addTag = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const cleaned = raw.trim().toLowerCase().slice(0, 80);
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
  };
  if (Array.isArray(existingTags)) {
    for (const t of existingTags) addTag(t);
  }
  if (Array.isArray(extraTags)) {
    for (const t of extraTags) addTag(t);
  }
  return out.slice(0, 48);
}

/**
 * Pure merge helper for `public.global_audio_tracks`:
 * - Increments `usage_count`
 * - Recalculates rolling `avg_reel_views` (ignoring null / <= 0 views)
 * - Merges deduplicated lowercase `extraTags` into `search_tags`
 * - Updates `audio_stream_url` + `last_refreshed_at` whenever a fresh non-null URL arrives
 * - Preserves existing `r2_audio_url`
 * - Sets `sample_reel_shortcode` if missing
 */
export function mergeAudioTrackRow(
  existing: Partial<GlobalAudioTrackRow> | null | undefined,
  incoming: ExtractedAudioCandidate,
  opts?: {
    extraTags?: readonly string[];
    markTrending?: boolean;
    nowIso?: string;
    incrementUsageBy?: number;
    viewSamples?: Array<number | null | undefined>;
  }
): GlobalAudioTrackRow {
  const nowIso = opts?.nowIso || new Date().toISOString();
  const prevCount =
    typeof existing?.usage_count === 'number' && Number.isFinite(existing.usage_count) && existing.usage_count >= 0
      ? Math.round(existing.usage_count)
      : 0;
  const incBy =
    typeof opts?.incrementUsageBy === 'number' && Number.isFinite(opts.incrementUsageBy) && opts.incrementUsageBy >= 0
      ? Math.round(opts.incrementUsageBy)
      : 1;
  const nextCount = prevCount + incBy;

  const validSamples = (opts?.viewSamples ?? [incoming.reel_views]).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const existingAvg =
    typeof existing?.avg_reel_views === 'number' &&
    Number.isFinite(existing.avg_reel_views) &&
    existing.avg_reel_views > 0
      ? existing.avg_reel_views
      : null;

  let nextAvgViews: number | null = existingAvg;
  if (validSamples.length > 0) {
    const newSum = validSamples.reduce((acc, v) => acc + v, 0);
    if (existingAvg !== null && prevCount > 0) {
      nextAvgViews = Math.round((existingAvg * prevCount + newSum) / (prevCount + validSamples.length));
    } else {
      nextAvgViews = Math.round(newSum / validSamples.length);
    }
  }

  const incomingTitle = pickString(incoming.title);
  const existingTitle = pickString(existing?.title);
  const title =
    incomingTitle && incomingTitle !== 'Untitled Track' && incomingTitle !== 'Original Audio'
      ? incomingTitle
      : existingTitle || incomingTitle || (incoming.is_original ? 'Original Audio' : 'Untitled Track');

  const incomingArtist = pickString(incoming.artist);
  const existingArtist = pickString(existing?.artist);
  const artist =
    incomingArtist && incomingArtist !== 'Unknown Artist' && incomingArtist !== 'Original Creator'
      ? incomingArtist
      : existingArtist || incomingArtist || (incoming.is_original ? 'Original Creator' : 'Unknown Artist');

  const freshStreamUrl = cleanHttpUrl(incoming.audio_stream_url);
  const audioStreamUrl = freshStreamUrl ?? cleanHttpUrl(existing?.audio_stream_url) ?? null;
  const lastRefreshedAt = freshStreamUrl ? nowIso : existing?.last_refreshed_at ?? null;

  return {
    audio_id: incoming.audio_id,
    title,
    artist,
    is_original: existing?.is_original ?? incoming.is_original,
    duration_ms: incoming.duration_ms ?? existing?.duration_ms ?? null,
    cover_url: cleanHttpUrl(incoming.cover_url) ?? cleanHttpUrl(existing?.cover_url) ?? null,
    audio_stream_url: audioStreamUrl,
    r2_audio_url: existing?.r2_audio_url ?? null,
    sample_reel_shortcode: existing?.sample_reel_shortcode || incoming.sample_reel_shortcode || null,
    usage_count: nextCount > 0 ? nextCount : 1,
    avg_reel_views: nextAvgViews,
    search_tags: normalizeAudioSearchTags(existing?.search_tags, opts?.extraTags),
    is_trending: Boolean(existing?.is_trending || opts?.markTrending),
    last_refreshed_at: lastRefreshedAt,
    updated_at: nowIso,
  };
}

export type ParsedAudioPullLink =
  | { kind: 'audio'; audioId: string }
  | { kind: 'reel'; shortcode: string; canonicalUrl: string };

/**
 * Parses an Instagram Audio URL (`/audio/<id>`), numeric `audio_id`,
 * or Reel/Post URL (`/reel/<shortcode>`, `/reels/<shortcode>`, `/p/<shortcode>`).
 */
export function parseInstagramAudioOrReelInput(rawInput: string): ParsedAudioPullLink | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  const audioUrlMatch = trimmed.match(/instagram\.com\/(?:reels\/)?audio\/(\d{4,32})/i);
  if (audioUrlMatch?.[1]) {
    return { kind: 'audio', audioId: audioUrlMatch[1] };
  }
  if (/^\d{4,32}$/.test(trimmed)) {
    return { kind: 'audio', audioId: trimmed };
  }

  const reelMatch = trimmed.match(
    /instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p)\/([A-Za-z0-9_-]{4,40})/i
  );
  if (reelMatch?.[1]) {
    const shortcode = reelMatch[1];
    return {
      kind: 'reel',
      shortcode,
      canonicalUrl: `https://www.instagram.com/reel/${shortcode}/`,
    };
  }

  return null;
}

export function normalizeAudioSortMode(raw: unknown): AudioLibrarySortMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'most_used' || val === 'popular' || val === 'usage') return 'most_used';
  if (val === 'newest' || val === 'recent') return 'newest';
  if (val === 'saved' || val === 'favorites') return 'saved';
  return 'trending';
}

export function sortAudioTracks(
  tracks: readonly GlobalAudioTrackRow[],
  sort: AudioLibrarySortMode,
  savedAtByAudioId?: ReadonlyMap<string, string>
): GlobalAudioTrackRow[] {
  const list = [...tracks];
  if (sort === 'most_used') {
    return list.sort(
      (a, b) =>
        (b.usage_count || 0) - (a.usage_count || 0) ||
        (b.avg_reel_views || 0) - (a.avg_reel_views || 0)
    );
  }
  if (sort === 'newest') {
    return list.sort((a, b) => {
      const aTime = Date.parse(a.last_refreshed_at || a.updated_at || a.created_at || '') || 0;
      const bTime = Date.parse(b.last_refreshed_at || b.updated_at || b.created_at || '') || 0;
      return bTime - aTime || (b.usage_count || 0) - (a.usage_count || 0);
    });
  }
  if (sort === 'saved') {
    return list.sort((a, b) => {
      const aSaved = Date.parse(savedAtByAudioId?.get(a.audio_id) || '') || 0;
      const bSaved = Date.parse(savedAtByAudioId?.get(b.audio_id) || '') || 0;
      return bSaved - aSaved || (b.usage_count || 0) - (a.usage_count || 0);
    });
  }
  // 'trending'
  return list.sort((a, b) => {
    const aTrend = a.is_trending ? 1 : 0;
    const bTrend = b.is_trending ? 1 : 0;
    if (aTrend !== bTrend) return bTrend - aTrend;
    return (
      (b.usage_count || 0) - (a.usage_count || 0) ||
      (b.avg_reel_views || 0) - (a.avg_reel_views || 0)
    );
  });
}

function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t\0]/g, ' ')
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
}

/**
 * Produces a safe `.m4a` download filename (`"<safe_artist> - <safe_title>.m4a"`)
 * for Content-Disposition headers without header injection or path traversal risk.
 */
export function sanitizeAudioDownloadFilename(artist: string, title: string): {
  asciiFilename: string;
  utf8Filename: string;
} {
  const safeArtist = sanitizeFilenameSegment(artist, 'Instagram Creator');
  const safeTitle = sanitizeFilenameSegment(title, 'Audio Track');
  const utf8Filename = `${safeArtist} - ${safeTitle}.m4a`;
  const asciiSegment = (s: string, fb: string) => {
    const ascii = s
      .normalize('NFKD')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/["\\]/g, '')
      .trim();
    return ascii || fb;
  };
  const asciiFilename = `${asciiSegment(safeArtist, 'Creator')} - ${asciiSegment(safeTitle, 'Audio Track')}.m4a`;
  return { asciiFilename, utf8Filename };
}
