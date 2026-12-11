export type AudioLibrarySortMode = 'for_your_dna' | 'trending' | 'most_used' | 'newest' | 'saved';

export interface CreatorDnaAudioContext {
  niche?: string;
  subNiches?: string[];
  tone?: string;
  pillars?: string[];
  keywords?: string[];
}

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
  trend_score?: number;
  dna_score?: number;
  dna_match?: boolean;
  dna_match_reasons?: string[];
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
  if (val === 'for_your_dna' || val === 'for-your-dna' || val === 'for_dna' || val === 'dna') {
    return 'for_your_dna';
  }
  if (val === 'most_used' || val === 'popular' || val === 'usage') return 'most_used';
  if (val === 'newest' || val === 'recent') return 'newest';
  if (val === 'saved' || val === 'favorites') return 'saved';
  return 'trending';
}

export interface SortAudioTracksOptions {
  savedAtByAudioId?: ReadonlyMap<string, string>;
  dnaContext?: CreatorDnaAudioContext | null;
  extraMetaByAudioId?: ReadonlyMap<string, string>;
  maxViewsByAudioId?: ReadonlyMap<string, number>;
  nowMs?: number;
}

const GENERIC_ORIGINAL_TITLE_RE =
  /^(?:original\s+(?:audio|sound)|untitled\s+(?:audio|track))(?:\b|$)/i;

const DNA_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'your',
  'you',
  'our',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'not',
  'but',
  'all',
  'any',
  'can',
  'will',
  'just',
  'into',
  'over',
  'more',
  'most',
  'very',
  'like',
  'make',
  'making',
  'video',
  'videos',
  'reel',
  'reels',
  'content',
  'creator',
  'creators',
  'short',
  'form',
  'short-form',
  'social',
  'media',
  'instagram',
  'youtube',
  'tiktok',
  'channel',
  'brand',
  'growth',
  'audience',
  'people',
  'online',
  'daily',
  'tips',
  'guide',
  'best',
  'how',
  'who',
  'what',
  'why',
  'when',
  'where',
  'style',
  'voice',
  'audio',
  'sound',
  'track',
  'music',
  'song',
  'original',
  'general',
  'custom',
  'other',
  'default',
  'youtumax',
]);

const DNA_DOMAIN_SYNONYMS: Record<string, readonly string[]> = {
  filmmaking: [
    'cinematic',
    'cinema',
    'film',
    'movie',
    'score',
    'soundtrack',
    'orchestral',
    'zimmer',
    'hans',
    'ambient',
    'piano',
    'epic',
    'storytelling',
    'camera',
    'color',
    'b-roll',
    'broll',
    'dramatic',
    'atmospheric',
    'interstellar',
    'dune',
    'director',
    'editing',
    'filmmaker',
  ],
  cinematic: [
    'cinematic',
    'film',
    'cinema',
    'score',
    'soundtrack',
    'orchestral',
    'ambient',
    'piano',
    'epic',
    'dramatic',
    'atmospheric',
    'synth',
    'strings',
    'moody',
  ],
  videography: [
    'cinematic',
    'camera',
    'film',
    'editing',
    'b-roll',
    'broll',
    'aesthetic',
    'transition',
    'ambient',
    'electronic',
    'synth',
  ],
  fitness: [
    'fitness',
    'gym',
    'workout',
    'phonk',
    'hardstyle',
    'hype',
    'pump',
    'training',
    'running',
    'discipline',
    'motivation',
    'grind',
    'beast',
    'bass',
    'energetic',
    'aggressive',
    'athlete',
    'athletic',
    'lift',
    'strength',
  ],
  gym: [
    'gym',
    'fitness',
    'workout',
    'phonk',
    'hardstyle',
    'hype',
    'pump',
    'bass',
    'motivation',
    'grind',
    'lift',
  ],
  storytelling: [
    'storytelling',
    'story',
    'emotional',
    'piano',
    'acoustic',
    'indie',
    'nostalgic',
    'dreamy',
    'warm',
    'lofi',
    'lo-fi',
    'cinematic',
    'ambient',
    'soft',
    'guitar',
    'vlog',
    'memories',
    'inspirational',
  ],
  marketing: [
    'business',
    'marketing',
    'entrepreneur',
    'luxury',
    'motivation',
    'hustle',
    'focus',
    'house',
    'clean',
    'modern',
    'minimal',
    'startup',
    'podcast',
    'strategy',
    'money',
    'success',
  ],
  business: [
    'business',
    'entrepreneur',
    'luxury',
    'motivation',
    'hustle',
    'focus',
    'house',
    'minimal',
    'modern',
    'startup',
    'wealth',
    'finance',
    'success',
  ],
  saas: [
    'tech',
    'startup',
    'synth',
    'synthwave',
    'minimal',
    'modern',
    'focus',
    'electronic',
    'ambient',
    'clean',
    'lofi',
    'futuristic',
    'pulse',
  ],
  tech: [
    'tech',
    'synth',
    'synthwave',
    'electronic',
    'cyber',
    'futuristic',
    'minimal',
    'ambient',
    'focus',
    'lofi',
    'modern',
    'pulse',
    'digital',
    'coding',
  ],
  education: [
    'study',
    'focus',
    'lofi',
    'lo-fi',
    'chill',
    'calm',
    'instrumental',
    'minimal',
    'ambient',
    'science',
    'explained',
    'tutorial',
    'soft',
    'acoustic',
    'beats',
  ],
  mathematics: [
    'study',
    'focus',
    'lofi',
    'lo-fi',
    'minimal',
    'ambient',
    'instrumental',
    'piano',
    'calm',
    'math',
    'science',
    'logic',
  ],
  biology: [
    'science',
    'nature',
    'ambient',
    'study',
    'focus',
    'calm',
    'minimal',
    'organic',
    'documentary',
    'lofi',
    'explained',
  ],
  fashion: [
    'aesthetic',
    'luxury',
    'fashion',
    'travel',
    'house',
    'chill',
    'groove',
    'rnb',
    'disco',
    'summer',
    'vibe',
    'dreamy',
    'editorial',
    'runway',
    'minimal',
  ],
  lifestyle: [
    'aesthetic',
    'chill',
    'vibe',
    'vlog',
    'lofi',
    'indie',
    'summer',
    'warm',
    'acoustic',
    'dreamy',
    'coffee',
    'morning',
    'travel',
  ],
  travel: [
    'travel',
    'adventure',
    'cinematic',
    'dreamy',
    'indie',
    'summer',
    'sunset',
    'ambient',
    'epic',
    'acoustic',
    'vibe',
    'wander',
  ],
  calm: ['chill', 'calm', 'lofi', 'lo-fi', 'ambient', 'soft', 'acoustic', 'piano', 'minimal', 'dreamy'],
  chill: ['chill', 'calm', 'lofi', 'lo-fi', 'ambient', 'soft', 'groove', 'dreamy', 'vibe'],
  minimal: ['minimal', 'clean', 'ambient', 'modern', 'lofi', 'soft', 'instrumental'],
  bold: ['hype', 'phonk', 'bass', 'energetic', 'intense', 'trap', 'epic', 'electronic', 'hard'],
  energetic: ['hype', 'energetic', 'phonk', 'bass', 'upbeat', 'house', 'electronic', 'fast', 'pump'],
  hype: ['hype', 'phonk', 'bass', 'trap', 'energetic', 'hardstyle', 'intense', 'pump'],
  warm: ['warm', 'acoustic', 'indie', 'guitar', 'piano', 'nostalgic', 'soul', 'lofi', 'soft'],
  dark: ['dark', 'moody', 'cinematic', 'dramatic', 'synth', 'deep', 'slowed', 'reverb', 'ambient'],
  moody: ['moody', 'dark', 'cinematic', 'dramatic', 'synth', 'slowed', 'reverb', 'ambient'],
  dramatic: ['dramatic', 'cinematic', 'epic', 'orchestral', 'score', 'strings', 'intense', 'moody'],
  documentary: ['documentary', 'cinematic', 'ambient', 'storytelling', 'piano', 'score', 'investigative', 'minimal'],
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenizeDnaText(raw: string): string[] {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim();
  if (!cleaned) return [];
  const parts = cleaned.split(/\s+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const token = part.replace(/^-+|-+$/g, '');
    if (token.length < 2) continue;
    if (DNA_STOP_WORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function hasTokenMatch(haystack: string, token: string): boolean {
  if (!haystack || !token) return false;
  const escaped = escapeRegExp(token);
  if (token.length <= 4) {
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
  }
  return new RegExp(`(?:^|[^a-z0-9])${escaped}`, 'i').test(haystack);
}

function formatReasonLabel(token: string): string {
  const clean = token.trim();
  if (!clean) return '';
  if (clean === 'lofi' || clean === 'lo-fi') return 'Lo-Fi';
  if (clean === 'b-roll' || clean === 'broll') return 'B-Roll';
  if (clean === 'rnb') return 'R&B';
  if (clean === 'saas') return 'SaaS';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Returns true when a track is a generic `"Original audio"` / `"Original sound"` upload
 * (or an original sound with an empty/untitled generic label).
 */
export function isGenericOriginalAudio(track: Pick<GlobalAudioTrackRow, 'title' | 'is_original'>): boolean {
  const title = String(track.title || '').trim();
  if (!title) return Boolean(track.is_original);
  const lower = title.toLowerCase();
  if (GENERIC_ORIGINAL_TITLE_RE.test(lower)) return true;
  if (lower.includes('original audio') || lower.includes('original sound')) return true;
  return false;
}

/**
 * Parses track creation timestamp for `Newest` sorting.
 * Strictly prefers `created_at` first, falling back to `last_refreshed_at || updated_at`
 * only when `created_at` is missing or invalid.
 */
export function getAudioTrackCreatedTimestampMs(
  track: Pick<GlobalAudioTrackRow, 'created_at' | 'last_refreshed_at' | 'updated_at'>
): number {
  const primary = Date.parse(track.created_at || '');
  if (Number.isFinite(primary) && primary > 0) return primary;
  const fallback = Date.parse(track.last_refreshed_at || track.updated_at || '');
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

export interface AudioTrendScoreResult {
  trendScore: number;
  qualifies: boolean;
}

/**
 * Computes a real traction-weighted Trending velocity score:
 * - Primary weight on log-scaled `avg_reel_views` (and optional linked `maxReelViews`)
 * - Bounded usage velocity and gentle recency decay (so high usage with low views never beats viral tracks)
 * - Strong penalty on generic `"Original audio"` / `"Original sound"` tracks unless they independently
 *   clear high traction (`avg_reel_views >= 25_000 && usage_count >= 3`, or `maxReelViews >= 75_000 && usage_count >= 2`)
 */
export function computeAudioTrendScore(
  track: GlobalAudioTrackRow,
  opts?: { nowMs?: number; maxReelViews?: number | null }
): AudioTrendScoreResult {
  const nowMs = opts?.nowMs ?? Date.now();
  const usage = Math.max(0, Number(track.usage_count) || 0);
  const avgViews = Math.max(0, Number(track.avg_reel_views) || 0);
  const maxViews = Math.max(avgViews, Number(opts?.maxReelViews) || 0);
  const genericOriginal = isGenericOriginalAudio(track);

  const genericClearedHighBar =
    (avgViews >= 25_000 && usage >= 3) || (maxViews >= 75_000 && usage >= 2);

  const qualifies = genericOriginal
    ? genericClearedHighBar
    : avgViews >= 10_000 || maxViews >= 25_000 || (avgViews >= 5_000 && usage >= 5);

  const effectiveViews = Math.max(avgViews, Math.round(maxViews * 0.65));
  const viewScore = effectiveViews > 0 ? Math.log10(effectiveViews) * 24 : 0;
  const usageScore = Math.log10(1 + usage) * 10;

  const ts = getAudioTrackCreatedTimestampMs(track);
  let recencyBoost = 0;
  if (ts > 0) {
    const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
    const rawRecency = 10 * Math.exp(-ageDays / 21);
    recencyBoost = avgViews >= 5_000 || maxViews >= 15_000 ? rawRecency : rawRecency * 0.25;
  }

  const trendingFlagBonus = track.is_trending && qualifies ? 4 : 0;

  let score = viewScore + usageScore + recencyBoost + trendingFlagBonus;

  if (genericOriginal && !genericClearedHighBar) {
    score *= 0.28;
  } else if (track.is_original && avgViews < 10_000 && maxViews < 25_000) {
    score *= 0.72;
  }

  return {
    trendScore: Math.round(score * 100) / 100,
    qualifies,
  };
}

export function hasCreatorDnaAudioSignals(
  dnaContext: CreatorDnaAudioContext | null | undefined
): boolean {
  if (!dnaContext) return false;
  if (tokenizeDnaText(dnaContext.niche || '').length > 0) return true;
  if ((dnaContext.subNiches || []).some((s) => tokenizeDnaText(s).length > 0)) return true;
  if (tokenizeDnaText(dnaContext.tone || '').length > 0) return true;
  if ((dnaContext.pillars || []).some((s) => tokenizeDnaText(s).length > 0)) return true;
  if ((dnaContext.keywords || []).some((s) => tokenizeDnaText(s).length > 0)) return true;
  return false;
}

/**
 * Extracts normalized Creator DNA signals from a user's `CreatorProfile` and/or `BrandProfile`
 * without relying on full profile imports (keeps utils decoupled and testable).
 */
export function extractCreatorDnaAudioSignals(
  creatorProfile?: {
    niche?: string | null;
    nichePresetId?: string | null;
    niches?: string[] | null;
    customNiches?: string[] | null;
    occupationsSkills?: string[] | null;
    brandVoices?: string[] | null;
    brandVoiceStyle?: { toneAttributes?: string[] | null } | null;
    radarProfile?: { nicheLabel?: string | null; voiceSummary?: string | null; interestTags?: string[] | null } | null;
    viralVideoInsights?: { winningTopics?: string[] | null } | null;
    aiContext?: {
      nicheLabel?: string | null;
      selectedNiches?: string[] | null;
      customNiches?: string[] | null;
      occupationsSkills?: string[] | null;
      brandVoices?: string[] | null;
      voiceDnaSummary?: string | null;
    } | null;
    voiceDna?: { toneAndEnergy?: string | null; pacingAndRhythm?: string | null } | null;
  } | null,
  activeBrand?: {
    niche?: string | null;
    visualStyle?: string | null;
    contentPillars?: string[] | null;
    toneAttributes?: string[] | null;
    voiceSummary?: string | null;
  } | null
): CreatorDnaAudioContext | null {
  const genericDefaults = new Set([
    'creator growth & short-form video',
    'creator & content growth',
    'general',
    'custom',
  ]);
  const cleanLabel = (raw: string | null | undefined): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (genericDefaults.has(trimmed.toLowerCase())) return '';
    return trimmed;
  };

  const niche =
    cleanLabel(creatorProfile?.niche) ||
    cleanLabel(creatorProfile?.aiContext?.nicheLabel) ||
    cleanLabel(creatorProfile?.radarProfile?.nicheLabel) ||
    cleanLabel(activeBrand?.niche) ||
    '';

  const subNichesRaw = [
    ...(creatorProfile?.niches || []),
    ...(creatorProfile?.customNiches || []),
    ...(creatorProfile?.occupationsSkills || []),
    ...(creatorProfile?.aiContext?.selectedNiches || []),
    ...(creatorProfile?.aiContext?.customNiches || []),
    ...(creatorProfile?.aiContext?.occupationsSkills || []),
    creatorProfile?.nichePresetId && creatorProfile.nichePresetId !== 'custom'
      ? creatorProfile.nichePresetId
      : '',
  ];
  const subNiches = Array.from(
    new Set(subNichesRaw.map((s) => cleanLabel(s)).filter(Boolean))
  ).slice(0, 10);

  const toneParts = [
    ...(creatorProfile?.brandVoices || []),
    ...(creatorProfile?.brandVoiceStyle?.toneAttributes || []),
    ...(creatorProfile?.aiContext?.brandVoices || []),
    creatorProfile?.voiceDna?.toneAndEnergy || '',
    creatorProfile?.voiceDna?.pacingAndRhythm || '',
    creatorProfile?.aiContext?.voiceDnaSummary || '',
    creatorProfile?.radarProfile?.voiceSummary || '',
    ...(activeBrand?.toneAttributes || []),
    activeBrand?.voiceSummary || '',
    activeBrand?.visualStyle || '',
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const tone = toneParts.join(' · ').slice(0, 240);

  const pillarsRaw = [
    ...(creatorProfile?.radarProfile?.interestTags || []),
    ...(creatorProfile?.viralVideoInsights?.winningTopics || []),
    ...(activeBrand?.contentPillars || []),
  ];
  const pillars = Array.from(
    new Set(pillarsRaw.map((s) => String(s || '').trim()).filter(Boolean))
  ).slice(0, 12);

  const context: CreatorDnaAudioContext = {
    ...(niche ? { niche } : {}),
    ...(subNiches.length > 0 ? { subNiches } : {}),
    ...(tone ? { tone } : {}),
    ...(pillars.length > 0 ? { pillars } : {}),
  };

  return hasCreatorDnaAudioSignals(context) ? context : null;
}

export interface AudioDnaScoreResult {
  dnaScore: number;
  dnaMatch: boolean;
  reasons: string[];
}

/**
 * Scores a track against the user's Creator DNA (niche, sub-niches, voice/tone, pillars, keywords)
 * using the track title, artist, search_tags, and optional linked Reel metadata text.
 * Requires a meaningful relevance threshold + minimum traction before returning `dnaMatch: true`
 * so non-matching fallback tracks never receive a fake `DNA Match` badge.
 */
export function scoreAudioTrackForDna(
  track: GlobalAudioTrackRow,
  dnaContext: CreatorDnaAudioContext | null | undefined,
  opts?: {
    extraMetadataText?: string;
    maxReelViews?: number | null;
    trendScore?: number;
  }
): AudioDnaScoreResult {
  if (!hasCreatorDnaAudioSignals(dnaContext)) {
    return { dnaScore: 0, dnaMatch: false, reasons: [] };
  }

  const nicheTokens = Array.from(
    new Set([
      ...tokenizeDnaText(dnaContext?.niche || ''),
      ...(dnaContext?.subNiches || []).flatMap(tokenizeDnaText),
    ])
  ).slice(0, 12);

  const pillarKeywordTokens = Array.from(
    new Set([
      ...(dnaContext?.pillars || []).flatMap(tokenizeDnaText),
      ...(dnaContext?.keywords || []).flatMap(tokenizeDnaText),
    ])
  )
    .filter((t) => !nicheTokens.includes(t))
    .slice(0, 16);

  const toneTokens = Array.from(new Set(tokenizeDnaText(dnaContext?.tone || '')))
    .filter((t) => !nicheTokens.includes(t) && !pillarKeywordTokens.includes(t))
    .slice(0, 12);

  const expandedMap = new Map<string, string>(); // expandedToken -> sourceLabel
  const registerDomainExpansions = (tokens: readonly string[]) => {
    for (const tok of tokens) {
      const synonyms = DNA_DOMAIN_SYNONYMS[tok];
      if (!synonyms) continue;
      for (const syn of synonyms) {
        if (
          !nicheTokens.includes(syn) &&
          !pillarKeywordTokens.includes(syn) &&
          !toneTokens.includes(syn) &&
          !expandedMap.has(syn)
        ) {
          expandedMap.set(syn, tok);
        }
      }
    }
  };
  registerDomainExpansions(nicheTokens);
  registerDomainExpansions(pillarKeywordTokens);
  registerDomainExpansions(toneTokens);

  const titleText = String(track.title || '').toLowerCase();
  const artistText = String(track.artist || '').toLowerCase();
  const tagsText = Array.isArray(track.search_tags) ? track.search_tags.join(' ').toLowerCase() : '';
  const extraText = String(opts?.extraMetadataText || '').toLowerCase();

  const fieldWeight = (token: string): number => {
    let best = 0;
    if (hasTokenMatch(titleText, token)) best = Math.max(best, 1.35);
    if (hasTokenMatch(tagsText, token)) best = Math.max(best, 1.25);
    if (hasTokenMatch(artistText, token)) best = Math.max(best, 1.05);
    if (extraText && hasTokenMatch(extraText, token)) best = Math.max(best, 0.7);
    return best;
  };

  let rawRelevance = 0;
  const matchedNicheLabels: string[] = [];
  const matchedMoodLabels: string[] = [];
  const matchedKeywordLabels: string[] = [];

  let nichePoints = 0;
  for (const tok of nicheTokens) {
    const w = fieldWeight(tok);
    if (w > 0) {
      nichePoints += 18 * w;
      matchedNicheLabels.push(formatReasonLabel(tok));
    }
  }
  rawRelevance += Math.min(40, nichePoints);

  let pillarPoints = 0;
  for (const tok of pillarKeywordTokens) {
    const w = fieldWeight(tok);
    if (w > 0) {
      pillarPoints += 12 * w;
      matchedKeywordLabels.push(formatReasonLabel(tok));
    }
  }
  rawRelevance += Math.min(28, pillarPoints);

  let tonePoints = 0;
  for (const tok of toneTokens) {
    const w = fieldWeight(tok);
    if (w > 0) {
      tonePoints += 10 * w;
      matchedMoodLabels.push(formatReasonLabel(tok));
    }
  }
  rawRelevance += Math.min(22, tonePoints);

  let domainPoints = 0;
  const matchedDomainTerms: string[] = [];
  for (const [syn, sourceTok] of expandedMap.entries()) {
    const w = fieldWeight(syn);
    if (w > 0) {
      domainPoints += 10 * w;
      matchedDomainTerms.push(formatReasonLabel(syn));
      if (nicheTokens.includes(sourceTok) && matchedNicheLabels.length === 0) {
        matchedNicheLabels.push(formatReasonLabel(sourceTok));
      }
    }
  }
  rawRelevance += Math.min(30, domainPoints);

  const usage = Math.max(0, Number(track.usage_count) || 0);
  const avgViews = Math.max(0, Number(track.avg_reel_views) || 0);
  const maxViews = Math.max(avgViews, Number(opts?.maxReelViews) || 0);
  const genericOriginal = isGenericOriginalAudio(track);

  const hasBaselineTraction = genericOriginal
    ? avgViews >= 10_000 || maxViews >= 25_000
    : avgViews >= 1_000 || maxViews >= 5_000 || usage >= 2;

  const relevanceFloor = genericOriginal ? 26 : 18;
  const dnaMatch = rawRelevance >= relevanceFloor && hasBaselineTraction;

  const trendScore =
    typeof opts?.trendScore === 'number'
      ? opts.trendScore
      : computeAudioTrendScore(track, { maxReelViews: opts?.maxReelViews }).trendScore;

  const tractionBoost = Math.min(30, trendScore * 0.24);
  const dnaScore = dnaMatch
    ? Math.round((rawRelevance + tractionBoost) * 100) / 100
    : Math.round(rawRelevance * 100) / 100;

  if (!dnaMatch) {
    return { dnaScore, dnaMatch: false, reasons: [] };
  }

  const reasons: string[] = [];
  if (matchedNicheLabels.length > 0) {
    reasons.push(`Niche: ${matchedNicheLabels[0]}`);
  }
  if (matchedMoodLabels.length > 0) {
    reasons.push(`Tone: ${matchedMoodLabels[0]}`);
  } else if (matchedKeywordLabels.length > 0) {
    reasons.push(`Fits: ${matchedKeywordLabels[0]}`);
  } else if (matchedDomainTerms.length > 0) {
    reasons.push(`Vibe: ${matchedDomainTerms[0]}`);
  }

  return {
    dnaScore,
    dnaMatch: true,
    reasons: reasons.slice(0, 2),
  };
}

function isReadonlyMap(val: unknown): val is ReadonlyMap<string, string> {
  return Boolean(val && typeof (val as ReadonlyMap<string, string>).get === 'function');
}

export function sortAudioTracks(
  tracks: readonly GlobalAudioTrackRow[],
  sort: AudioLibrarySortMode,
  savedAtOrOpts?: ReadonlyMap<string, string> | SortAudioTracksOptions
): GlobalAudioTrackRow[] {
  const opts: SortAudioTracksOptions = isReadonlyMap(savedAtOrOpts)
    ? { savedAtByAudioId: savedAtOrOpts }
    : savedAtOrOpts || {};

  const nowMs = opts.nowMs ?? Date.now();
  const hasDna = hasCreatorDnaAudioSignals(opts.dnaContext);

  const enriched = tracks.map((track) => {
    const maxViews = opts.maxViewsByAudioId?.get(track.audio_id) ?? null;
    const trend = computeAudioTrendScore(track, { nowMs, maxReelViews: maxViews });
    const dna = hasDna
      ? scoreAudioTrackForDna(track, opts.dnaContext, {
          extraMetadataText: opts.extraMetaByAudioId?.get(track.audio_id),
          maxReelViews: maxViews,
          trendScore: trend.trendScore,
        })
      : null;

    const annotated: GlobalAudioTrackRow = {
      ...track,
      trend_score: trend.trendScore,
      ...(dna
        ? {
            dna_score: dna.dnaScore,
            dna_match: dna.dnaMatch,
            dna_match_reasons: dna.reasons,
          }
        : {}),
    };

    return {
      track: annotated,
      qualifies: trend.qualifies,
      trendScore: trend.trendScore,
      dnaMatch: dna?.dnaMatch ?? Boolean(track.dna_match),
      dnaScore: dna?.dnaScore ?? Number(track.dna_score || 0),
    };
  });

  if (sort === 'most_used') {
    return enriched
      .sort(
        (a, b) =>
          (b.track.usage_count || 0) - (a.track.usage_count || 0) ||
          (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
          getAudioTrackCreatedTimestampMs(b.track) - getAudioTrackCreatedTimestampMs(a.track)
      )
      .map((entry) => entry.track);
  }

  if (sort === 'newest') {
    return enriched
      .sort(
        (a, b) =>
          getAudioTrackCreatedTimestampMs(b.track) - getAudioTrackCreatedTimestampMs(a.track) ||
          (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
          (b.track.usage_count || 0) - (a.track.usage_count || 0)
      )
      .map((entry) => entry.track);
  }

  if (sort === 'saved') {
    return enriched
      .sort((a, b) => {
        const aSaved = Date.parse(opts.savedAtByAudioId?.get(a.track.audio_id) || '') || 0;
        const bSaved = Date.parse(opts.savedAtByAudioId?.get(b.track.audio_id) || '') || 0;
        return (
          bSaved - aSaved ||
          (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
          (b.track.usage_count || 0) - (a.track.usage_count || 0)
        );
      })
      .map((entry) => entry.track);
  }

  if (sort === 'for_your_dna') {
    return enriched
      .sort((a, b) => {
        const aMatch = a.dnaMatch ? 1 : 0;
        const bMatch = b.dnaMatch ? 1 : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
        if (aMatch === 1 && bMatch === 1) {
          return (
            b.dnaScore - a.dnaScore ||
            b.trendScore - a.trendScore ||
            (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0)
          );
        }
        // Graceful fallback for non-matching tracks: rank by real traction quality
        const aQual = a.qualifies ? 1 : 0;
        const bQual = b.qualifies ? 1 : 0;
        if (aQual !== bQual) return bQual - aQual;
        return (
          b.trendScore - a.trendScore ||
          (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
          (b.track.usage_count || 0) - (a.track.usage_count || 0)
        );
      })
      .map((entry) => entry.track);
  }

  // 'trending': qualifying high-traction tracks ALWAYS ahead of below-threshold fallback tracks
  return enriched
    .sort((a, b) => {
      const aQual = a.qualifies ? 1 : 0;
      const bQual = b.qualifies ? 1 : 0;
      if (aQual !== bQual) return bQual - aQual;
      if (aQual === 1) {
        return (
          b.trendScore - a.trendScore ||
          (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
          (b.track.usage_count || 0) - (a.track.usage_count || 0)
        );
      }
      return (
        (b.track.avg_reel_views || 0) - (a.track.avg_reel_views || 0) ||
        b.trendScore - a.trendScore ||
        (b.track.usage_count || 0) - (a.track.usage_count || 0)
      );
    })
    .map((entry) => entry.track);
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
