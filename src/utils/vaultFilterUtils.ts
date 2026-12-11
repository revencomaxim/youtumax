import type { GlobalAudioTrackRow } from './audioLibraryUtils.ts';
import type { IdeaNoteCategory, NoteCaptureDevice, ProductionFormat } from '../types/script.ts';
import type { VaultHookCategory } from '../data/vaultHookBank.ts';

export type BlueprintSortOption = 'bangers_first' | 'day_asc' | 'shortest' | 'longest';

export type SavedSoundsSortOption = 'saved_order' | 'most_used' | 'highest_views' | 'title_asc';

export type SavedSoundsTrackFilter = 'all' | 'has_preview' | 'music_only';

export type QuickNotesStatusFilter =
  | 'active'
  | 'important'
  | 'low'
  | 'due'
  | 'pinned'
  | 'implemented'
  | 'all';

export function countBlueprintFilters(params: {
  categoryFilter: string;
  sortBy: BlueprintSortOption;
}): number {
  let count = 0;
  if (params.categoryFilter !== 'All') count += 1;
  if (params.sortBy !== 'bangers_first') count += 1;
  return count;
}

export function countHookBankFilters(params: {
  selectedCategory: VaultHookCategory | 'All';
  selectedFormat: ProductionFormat | 'All';
  onlySavedOrCustom: boolean;
}): number {
  let count = 0;
  if (params.selectedCategory !== 'All') count += 1;
  if (params.selectedFormat !== 'All') count += 1;
  if (params.onlySavedOrCustom) count += 1;
  return count;
}

export function countSavedSoundsFilters(params: {
  sortBy: SavedSoundsSortOption;
  trackFilter: SavedSoundsTrackFilter;
}): number {
  let count = 0;
  if (params.sortBy !== 'saved_order') count += 1;
  if (params.trackFilter !== 'all') count += 1;
  return count;
}

export function countQuickNotesFilters(params: {
  statusFilter: QuickNotesStatusFilter;
  categoryFilter: IdeaNoteCategory | 'all';
  deviceFilter: NoteCaptureDevice | 'all';
  activeTagFilter: string | 'all';
}): number {
  let count = 0;
  if (params.statusFilter !== 'active') count += 1;
  if (params.categoryFilter !== 'all') count += 1;
  if (params.deviceFilter !== 'all') count += 1;
  if (params.activeTagFilter !== 'all') count += 1;
  return count;
}

function isLikelyOriginalAudio(track: GlobalAudioTrackRow): boolean {
  if (track.is_original) return true;
  const title = (track.title || '').trim().toLowerCase();
  return (
    title === 'original audio' ||
    title === 'original sound' ||
    title.startsWith('original audio') ||
    title.startsWith('original sound')
  );
}

function hasPlayablePreview(track: GlobalAudioTrackRow): boolean {
  return Boolean((track.r2_audio_url || '').trim() || (track.audio_stream_url || '').trim());
}

/**
 * Pure client-side filter & sort for Vault -> Saved Sounds (strictly scoped to already-fetched saved tracks;
 * never alters Discover -> Sounds Library or /api/audio/* ranking).
 */
export function filterAndSortSavedSounds(
  tracks: ReadonlyArray<GlobalAudioTrackRow>,
  options: {
    sortBy: SavedSoundsSortOption;
    trackFilter: SavedSoundsTrackFilter;
  }
): GlobalAudioTrackRow[] {
  const filtered = tracks.filter((track) => {
    if (options.trackFilter === 'has_preview') {
      return hasPlayablePreview(track);
    }
    if (options.trackFilter === 'music_only') {
      return !isLikelyOriginalAudio(track);
    }
    return true;
  });

  if (options.sortBy === 'saved_order') {
    return [...filtered];
  }

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (options.sortBy === 'most_used') {
      const diff = (b.usage_count || 0) - (a.usage_count || 0);
      if (diff !== 0) return diff;
      return (b.avg_reel_views || 0) - (a.avg_reel_views || 0);
    }
    if (options.sortBy === 'highest_views') {
      const diff = (b.avg_reel_views || 0) - (a.avg_reel_views || 0);
      if (diff !== 0) return diff;
      return (b.usage_count || 0) - (a.usage_count || 0);
    }
    if (options.sortBy === 'title_asc') {
      return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
    }
    return 0;
  });

  return sorted;
}
