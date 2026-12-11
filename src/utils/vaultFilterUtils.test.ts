import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countBlueprintFilters,
  countHookBankFilters,
  countQuickNotesFilters,
  countSavedSoundsFilters,
  filterAndSortSavedSounds,
} from './vaultFilterUtils';
import type { GlobalAudioTrackRow } from './audioLibraryUtils';

function makeTrack(overrides: Partial<GlobalAudioTrackRow>): GlobalAudioTrackRow {
  return {
    audio_id: 'a-1',
    title: 'Sample Track',
    artist: 'Artist',
    is_original: false,
    cover_url: null,
    audio_stream_url: null,
    r2_audio_url: null,
    duration_ms: 30000,
    usage_count: 100,
    avg_reel_views: 50000,
    trend_score: 80,
    search_tags: [],
    last_refreshed_at: '2026-12-10T00:00:00Z',
    is_saved: true,
    ...overrides,
  };
}

test('vaultFilterUtils counts non-default filters accurately across all Vault tabs', () => {
  assert.equal(countBlueprintFilters({ categoryFilter: 'All', sortBy: 'bangers_first' }), 0);
  assert.equal(countBlueprintFilters({ categoryFilter: 'Banger Winners', sortBy: 'bangers_first' }), 1);
  assert.equal(countBlueprintFilters({ categoryFilter: 'Mindset', sortBy: 'shortest' }), 2);

  assert.equal(
    countHookBankFilters({
      selectedCategory: 'All',
      selectedFormat: 'All',
      onlySavedOrCustom: false,
    }),
    0
  );
  assert.equal(
    countHookBankFilters({
      selectedCategory: 'Speed-Teach & Compressed Value',
      selectedFormat: 'cinematic_visual',
      onlySavedOrCustom: true,
    }),
    3
  );

  assert.equal(countSavedSoundsFilters({ sortBy: 'saved_order', trackFilter: 'all' }), 0);
  assert.equal(countSavedSoundsFilters({ sortBy: 'highest_views', trackFilter: 'has_preview' }), 2);

  assert.equal(
    countQuickNotesFilters({
      statusFilter: 'active',
      categoryFilter: 'all',
      deviceFilter: 'all',
      activeTagFilter: 'all',
    }),
    0
  );
  assert.equal(
    countQuickNotesFilters({
      statusFilter: 'important',
      categoryFilter: 'hook',
      deviceFilter: 'iphone',
      activeTagFilter: '#lighting',
    }),
    4
  );
});

test('filterAndSortSavedSounds filters previews/music and sorts deterministically', () => {
  const tracks: GlobalAudioTrackRow[] = [
    makeTrack({
      audio_id: 't1',
      title: 'Original audio',
      is_original: true,
      usage_count: 500,
      avg_reel_views: 10000,
      audio_stream_url: null,
      r2_audio_url: null,
    }),
    makeTrack({
      audio_id: 't2',
      title: 'Midnight Synth',
      is_original: false,
      usage_count: 120,
      avg_reel_views: 250000,
      r2_audio_url: 'https://cdn.example.com/2.mp3',
    }),
    makeTrack({
      audio_id: 't3',
      title: 'Ambient Pulse',
      is_original: false,
      usage_count: 900,
      avg_reel_views: 90000,
      audio_stream_url: 'https://cdn.example.com/3.mp3',
    }),
  ];

  // Preserves order when defaults selected
  assert.deepEqual(
    filterAndSortSavedSounds(tracks, { sortBy: 'saved_order', trackFilter: 'all' }).map(
      (t) => t.audio_id
    ),
    ['t1', 't2', 't3']
  );

  // Filters previews + sorts by highest views
  assert.deepEqual(
    filterAndSortSavedSounds(tracks, { sortBy: 'highest_views', trackFilter: 'has_preview' }).map(
      (t) => t.audio_id
    ),
    ['t2', 't3']
  );

  // Filters music_only (excludes Original audio) + sorts alphabetically
  assert.deepEqual(
    filterAndSortSavedSounds(tracks, { sortBy: 'title_asc', trackFilter: 'music_only' }).map(
      (t) => t.audio_id
    ),
    ['t3', 't2']
  );

  // Sorts by most_used
  assert.deepEqual(
    filterAndSortSavedSounds(tracks, { sortBy: 'most_used', trackFilter: 'all' }).map(
      (t) => t.audio_id
    ),
    ['t3', 't1', 't2']
  );
});
