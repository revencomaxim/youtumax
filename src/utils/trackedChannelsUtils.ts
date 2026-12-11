import {
  getSafeR2MediaUrl,
  getSafeStreamProxyUrl,
  type GlobalCreatorItem,
  type GlobalReelItem,
} from '../types/reelsFeed.ts';

export interface TrackedCreatorGroup {
  handle: string;
  creator: GlobalCreatorItem;
  reels: GlobalReelItem[];
}

export function normalizeCreatorHandle(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^@+/, '')
    .toLowerCase();
}

export function getReelThumbnailUrl(reel: Pick<GlobalReelItem, 'shortcode' | 'thumb_r2_url' | 'thumb_proxy_url'>): string | null {
  const safeR2 = getSafeR2MediaUrl(reel.thumb_r2_url);
  if (safeR2) return safeR2;
  const safeProxy = getSafeStreamProxyUrl(reel.thumb_proxy_url);
  if (safeProxy) return safeProxy;
  const code = String(reel.shortcode || '').trim();
  if (!code) return null;
  return `/api/reels/${encodeURIComponent(code)}/thumb`;
}

export function getReelPlayableVideoUrl(
  reel: Pick<GlobalReelItem, 'shortcode' | 'video_r2_url' | 'video_cached' | 'media_unavailable'>,
  freshRetryNonce?: number | null
): string | null {
  if (reel.media_unavailable === true) return null;
  const code = String(reel.shortcode || '').trim();
  if (freshRetryNonce && code) {
    return `/api/reels/${encodeURIComponent(code)}/stream?fresh=1&t=${freshRetryNonce}`;
  }
  const safeR2 = reel.video_cached ? getSafeR2MediaUrl(reel.video_r2_url) : null;
  if (safeR2) return safeR2;
  if (code) {
    return `/api/reels/${encodeURIComponent(code)}/stream`;
  }
  return null;
}

export function getCreatorInitials(handle: string, fullName?: string | null): string {
  const source = (fullName || handle || '').replace(/^@+/, '').trim();
  if (!source) return 'IG';
  const words = source.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getReelRecencyMs(reel: GlobalReelItem): number {
  const posted = Date.parse(reel.posted_at || '');
  if (Number.isFinite(posted) && posted > 0) return posted;
  const refreshed = Date.parse(reel.last_stats_refresh_at || reel.updated_at || '');
  return Number.isFinite(refreshed) && refreshed > 0 ? refreshed : 0;
}

/**
 * Groups tracked creators with their recent Reels sorted newest-first.
 * Ensures every tracked handle appears even if it currently has 0 synced Reels.
 */
export function groupTrackedCreatorRows(
  trackedHandles: readonly string[],
  creators: readonly GlobalCreatorItem[],
  reels: readonly GlobalReelItem[]
): TrackedCreatorGroup[] {
  const creatorByHandle = new Map<string, GlobalCreatorItem>();
  for (const creator of creators) {
    const h = normalizeCreatorHandle(creator.handle);
    if (!h) continue;
    creatorByHandle.set(h, creator);
  }

  const orderedHandles: string[] = [];
  const seen = new Set<string>();
  const registerHandle = (raw: string) => {
    const h = normalizeCreatorHandle(raw);
    if (!h || seen.has(h)) return;
    seen.add(h);
    orderedHandles.push(h);
  };

  for (const h of trackedHandles) registerHandle(h);

  const reelsByHandle = new Map<string, GlobalReelItem[]>();
  const seenShortcodeByHandle = new Map<string, Set<string>>();
  for (const reel of reels) {
    if (!reel || !reel.shortcode) continue;
    const h = normalizeCreatorHandle(reel.creator_handle);
    if (!h || !seen.has(h)) continue;
    let codeSet = seenShortcodeByHandle.get(h);
    if (!codeSet) {
      codeSet = new Set<string>();
      seenShortcodeByHandle.set(h, codeSet);
    }
    if (codeSet.has(reel.shortcode)) continue;
    codeSet.add(reel.shortcode);

    const list = reelsByHandle.get(h) || [];
    list.push(reel);
    reelsByHandle.set(h, list);
  }

  const groups: TrackedCreatorGroup[] = orderedHandles.map((handle) => {
    const creator = creatorByHandle.get(handle) || {
      handle,
      display_name: handle,
      full_name: null,
      avatar_r2_url: null,
      followers_count: 0,
      median_views: 0,
      last_synced_at: null,
      is_tracked: true,
    };

    const creatorReels = [...(reelsByHandle.get(handle) || [])].sort(
      (a, b) => getReelRecencyMs(b) - getReelRecencyMs(a) || (b.views || 0) - (a.views || 0)
    );

    return {
      handle,
      creator,
      reels: creatorReels,
    };
  });

  // Sort creators with synced Reels first, ordered by most recent Reel / sync time
  return groups.sort((a, b) => {
    const aHas = a.reels.length > 0 ? 1 : 0;
    const bHas = b.reels.length > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const aLatest = a.reels[0] ? getReelRecencyMs(a.reels[0]) : Date.parse(a.creator.last_synced_at || '') || 0;
    const bLatest = b.reels[0] ? getReelRecencyMs(b.reels[0]) : Date.parse(b.creator.last_synced_at || '') || 0;
    return bLatest - aLatest || a.handle.localeCompare(b.handle);
  });
}
