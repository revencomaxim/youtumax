export type UniversalSearchScope = 'auto' | 'topic' | 'creator' | 'hashtag' | 'audio';
export type DetectedSearchIntent = 'topic' | 'creator' | 'hashtag' | 'audio';

export interface ParsedUniversalSearchIntent {
  intent: DetectedSearchIntent;
  scopeUsed: UniversalSearchScope;
  rawQuery: string;
  normalizedQuery: string;
  handle?: string;
  hashtag?: string;
  audioId?: string;
}

export interface UniversalSearchCreatorMatch {
  handle: string;
  full_name: string | null;
  user_id?: string | null;
  avatar_url: string | null;
  followers_count: number;
  followers?: number;
  median_views?: number;
  is_verified?: boolean;
  is_tracked?: boolean;
}

export function normalizeUniversalSearchScope(raw: unknown): UniversalSearchScope {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'topic' || val === 'topics' || val === 'brand' || val === 'brands') return 'topic';
  if (val === 'creator' || val === 'creators' || val === 'profile' || val === 'profiles') return 'creator';
  if (val === 'hashtag' || val === 'hashtags') return 'hashtag';
  if (val === 'audio' || val === 'sound') return 'audio';
  return 'auto';
}

export function clampScrapeCreatorsPageOrCursor(
  val: number | string | null | undefined,
  fallback = 1
): number {
  const parsed = typeof val === 'number' ? val : Number.parseInt(String(val || ''), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return Math.min(11, Math.max(1, fallback));
  return Math.min(11, Math.max(1, Math.trunc(parsed)));
}

const RESERVED_IG_PROFILE_SEGMENTS = new Set([
  'p',
  'reel',
  'reels',
  'share',
  'stories',
  'explore',
  'audio',
  'accounts',
  'direct',
  'tv',
]);

export function extractInstagramAudioId(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^\d{8,25}$/.test(trimmed)) return trimmed;
  const pathMatch = trimmed.match(/instagram\.com\/(?:reels\/)?audio\/(\d{6,25})/i);
  if (pathMatch?.[1]) return pathMatch[1];
  const genericAudioMatch = trimmed.match(/\baudio\/(\d{6,25})/i);
  if (genericAudioMatch?.[1]) return genericAudioMatch[1];
  return null;
}

function extractCreatorHandleFromQuery(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('instagram.com/')) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(normalizedUrl);
      const parts = parsed.pathname
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0 && !RESERVED_IG_PROFILE_SEGMENTS.has(parts[0].toLowerCase())) {
        return parts[0].replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 60);
      }
    } catch {
      // Fallback below
    }
  }
  return trimmed
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '')
    .slice(0, 60);
}

export function normalizeHashtagTerm(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase()
    .slice(0, 64);
}

/**
 * Classifies Universal Search queries without altering Brand DNA.
 * Supports explicit scopes (`topic`, `creator`, `hashtag`, `audio`) or `auto` detection:
 * - Audio link (`/audio/<id>`) or 8-25 digit audio ID -> `audio`
 * - `#hashtag` -> `hashtag`
 * - `@creator` or instagram.com/<handle> profile URL -> `creator`
 * - Free-text topic/brand/niche -> `topic`
 */
export function detectUniversalSearchIntent(
  rawQuery: string,
  scope: UniversalSearchScope = 'auto'
): ParsedUniversalSearchIntent {
  const trimmed = String(rawQuery || '').trim().slice(0, 240);
  const scopeUsed = normalizeUniversalSearchScope(scope);

  if (scopeUsed === 'audio') {
    const audioId = extractInstagramAudioId(trimmed) || '';
    return {
      intent: 'audio',
      scopeUsed,
      rawQuery: trimmed,
      normalizedQuery: audioId || trimmed,
      ...(audioId ? { audioId } : {}),
    };
  }

  if (scopeUsed === 'hashtag') {
    const hashtag = normalizeHashtagTerm(trimmed);
    return {
      intent: 'hashtag',
      scopeUsed,
      rawQuery: trimmed,
      normalizedQuery: hashtag || trimmed.replace(/^#+/, '').toLowerCase(),
      ...(hashtag ? { hashtag } : {}),
    };
  }

  if (scopeUsed === 'creator') {
    const handle = extractCreatorHandleFromQuery(trimmed);
    return {
      intent: 'creator',
      scopeUsed,
      rawQuery: trimmed,
      normalizedQuery: handle || trimmed.replace(/^@+/, '').toLowerCase(),
      ...(handle ? { handle } : {}),
    };
  }

  if (scopeUsed === 'topic') {
    return {
      intent: 'topic',
      scopeUsed,
      rawQuery: trimmed,
      normalizedQuery: trimmed,
    };
  }

  // scope === 'auto'
  const detectedAudioId = extractInstagramAudioId(trimmed);
  if (detectedAudioId) {
    return {
      intent: 'audio',
      scopeUsed,
      rawQuery: trimmed,
      normalizedQuery: detectedAudioId,
      audioId: detectedAudioId,
    };
  }

  if (trimmed.startsWith('#')) {
    const hashtag = normalizeHashtagTerm(trimmed);
    if (hashtag) {
      return {
        intent: 'hashtag',
        scopeUsed,
        rawQuery: trimmed,
        normalizedQuery: hashtag,
        hashtag,
      };
    }
  }

  if (trimmed.startsWith('@') || /instagram\.com\/[a-zA-Z0-9._]+/i.test(trimmed)) {
    const handle = extractCreatorHandleFromQuery(trimmed);
    if (handle) {
      return {
        intent: 'creator',
        scopeUsed,
        rawQuery: trimmed,
        normalizedQuery: handle,
        handle,
      };
    }
  }

  return {
    intent: 'topic',
    scopeUsed,
    rawQuery: trimmed,
    normalizedQuery: trimmed,
  };
}

/**
 * Safely merges a search query label into `search_tags` WITHOUT ever touching `niche_key` or `niche_tags`.
 */
export function mergeSearchTags(
  existing: ReadonlyArray<string> | null | undefined,
  incomingTag: string
): string[] {
  const cleanIncoming = String(incomingTag || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 64);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const clean = String(val || '').trim().toLowerCase().slice(0, 64);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  if (Array.isArray(existing)) {
    for (const item of existing) add(item);
  }
  if (cleanIncoming) add(cleanIncoming);
  return out.slice(0, 30);
}
