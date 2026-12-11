import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAudioTrendScore,
  extractCreatorDnaAudioSignals,
  isGenericOriginalAudio,
  normalizeAudioSortMode,
  scoreAudioTrackForDna,
  sortAudioTracks,
  type CreatorDnaAudioContext,
  type GlobalAudioTrackRow,
} from './audioLibraryUtils.ts';

function makeTrack(
  overrides: Partial<GlobalAudioTrackRow> & { audio_id: string }
): GlobalAudioTrackRow {
  return {
    title: 'Sample Track',
    artist: 'Sample Artist',
    is_original: false,
    duration_ms: 20_000,
    cover_url: null,
    audio_stream_url: 'https://scontent.cdninstagram.com/audio.m4a',
    usage_count: 5,
    avg_reel_views: 25_000,
    search_tags: [],
    is_trending: false,
    created_at: '2026-12-08T00:00:00.000Z',
    last_refreshed_at: '2026-12-10T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

const NOW_MS = Date.parse('2026-12-11T12:00:00.000Z');

describe('Sounds Library ranking & sorting (audioLibraryUtils)', () => {
  it('normalizes all 5 sort modes including for_your_dna aliases', () => {
    assert.equal(normalizeAudioSortMode('for_your_dna'), 'for_your_dna');
    assert.equal(normalizeAudioSortMode('for-your-dna'), 'for_your_dna');
    assert.equal(normalizeAudioSortMode('dna'), 'for_your_dna');
    assert.equal(normalizeAudioSortMode('trending'), 'trending');
    assert.equal(normalizeAudioSortMode('most_used'), 'most_used');
    assert.equal(normalizeAudioSortMode('newest'), 'newest');
    assert.equal(normalizeAudioSortMode('saved'), 'saved');
    assert.equal(normalizeAudioSortMode('unknown_mode'), 'trending');
  });

  it('Trending NEVER places low-view / high-use or 20-view tracks above high-performing viral tracks', () => {
    const lowViewManyUses = makeTrack({
      audio_id: 'low_1800',
      title: 'Original audio',
      artist: '@random_uploader',
      is_original: true,
      is_trending: true,
      usage_count: 24,
      avg_reel_views: 1_800,
      created_at: '2026-12-11T00:00:00.000Z',
    });

    const tinyViews = makeTrack({
      audio_id: 'tiny_20',
      title: 'Brand New Snippet',
      artist: 'Unknown',
      is_trending: true,
      usage_count: 3,
      avg_reel_views: 20,
      created_at: '2026-12-11T10:00:00.000Z',
    });

    const viralMid = makeTrack({
      audio_id: 'viral_51k',
      title: 'Midnight Frame',
      artist: 'Koda',
      is_original: false,
      is_trending: false,
      usage_count: 2,
      avg_reel_views: 51_000,
      created_at: '2026-12-09T00:00:00.000Z',
    });

    const viralMega = makeTrack({
      audio_id: 'viral_420k',
      title: 'Pulse Horizon',
      artist: 'Vesper',
      is_original: false,
      is_trending: true,
      usage_count: 14,
      avg_reel_views: 420_000,
      created_at: '2026-12-10T00:00:00.000Z',
    });

    const sorted = sortAudioTracks([tinyViews, lowViewManyUses, viralMid, viralMega], 'trending', {
      nowMs: NOW_MS,
    });

    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['viral_420k', 'viral_51k', 'low_1800', 'tiny_20']
    );
    assert.ok((sorted[0].trend_score ?? 0) > (sorted[1].trend_score ?? 0));
    assert.ok((sorted[1].trend_score ?? 0) > (sorted[2].trend_score ?? 0));
  });

  it('Trending penalizes generic Original audio unless it independently clears high traction', () => {
    const genericLow = makeTrack({
      audio_id: 'gen_low',
      title: 'Original Audio',
      is_original: true,
      usage_count: 10,
      avg_reel_views: 12_000,
    });
    const genericHigh = makeTrack({
      audio_id: 'gen_high',
      title: 'Original sound - viral_coach',
      is_original: true,
      usage_count: 8,
      avg_reel_views: 95_000,
    });
    const licensedMid = makeTrack({
      audio_id: 'lic_mid',
      title: 'Golden Hour Drive',
      is_original: false,
      usage_count: 4,
      avg_reel_views: 30_000,
    });

    assert.equal(isGenericOriginalAudio(genericLow), true);
    assert.equal(isGenericOriginalAudio(genericHigh), true);
    assert.equal(isGenericOriginalAudio(licensedMid), false);

    const lowScore = computeAudioTrendScore(genericLow, { nowMs: NOW_MS });
    const highScore = computeAudioTrendScore(genericHigh, { nowMs: NOW_MS });
    assert.equal(lowScore.qualifies, false);
    assert.equal(highScore.qualifies, true);

    const sorted = sortAudioTracks([genericLow, licensedMid, genericHigh], 'trending', {
      nowMs: NOW_MS,
    });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['gen_high', 'lic_mid', 'gen_low']
    );
  });

  it('Trending never returns empty when all tracks are below the primary view threshold', () => {
    const a = makeTrack({ audio_id: 'sub_a', avg_reel_views: 900, usage_count: 2 });
    const b = makeTrack({ audio_id: 'sub_b', avg_reel_views: 4_200, usage_count: 1 });
    const c = makeTrack({ audio_id: 'sub_c', avg_reel_views: 120, usage_count: 10 });

    const sorted = sortAudioTracks([a, c, b], 'trending', { nowMs: NOW_MS });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['sub_b', 'sub_a', 'sub_c']
    );
  });

  it('Most Used sorts strictly by usage_count DESC, then avg_reel_views DESC, then created_at DESC', () => {
    const t1 = makeTrack({
      audio_id: 'u_high',
      usage_count: 50,
      avg_reel_views: 5_000,
      created_at: '2026-11-01T00:00:00.000Z',
    });
    const t2 = makeTrack({
      audio_id: 'u_tie_more_views',
      usage_count: 12,
      avg_reel_views: 80_000,
      created_at: '2026-12-01T00:00:00.000Z',
    });
    const t3 = makeTrack({
      audio_id: 'u_tie_less_views',
      usage_count: 12,
      avg_reel_views: 20_000,
      created_at: '2026-12-10T00:00:00.000Z',
    });
    const t4 = makeTrack({
      audio_id: 'u_low_huge_views',
      usage_count: 3,
      avg_reel_views: 900_000,
      created_at: '2026-12-11T00:00:00.000Z',
    });

    const sorted = sortAudioTracks([t4, t3, t1, t2], 'most_used', { nowMs: NOW_MS });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['u_high', 'u_tie_more_views', 'u_tie_less_views', 'u_low_huge_views']
    );
  });

  it('Newest sorts strictly by created_at DESC (ignoring newer last_refreshed_at) with fallback only when created_at is absent', () => {
    const oldButRefreshed = makeTrack({
      audio_id: 'old_refreshed',
      created_at: '2026-11-15T00:00:00.000Z',
      last_refreshed_at: '2026-12-11T11:00:00.000Z',
      avg_reel_views: 200_000,
    });
    const newestTrack = makeTrack({
      audio_id: 'newest_real',
      created_at: '2026-12-11T08:00:00.000Z',
      last_refreshed_at: '2026-12-11T08:00:00.000Z',
      avg_reel_views: 15_000,
    });
    const nullCreatedFallback = makeTrack({
      audio_id: 'null_created',
      created_at: null,
      last_refreshed_at: '2026-12-05T00:00:00.000Z',
      avg_reel_views: 30_000,
    });

    const sorted = sortAudioTracks([oldButRefreshed, nullCreatedFallback, newestTrack], 'newest', {
      nowMs: NOW_MS,
    });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['newest_real', 'null_created', 'old_refreshed']
    );
  });

  it('Saved sorts by savedAt DESC with avg_reel_views tie-breaker', () => {
    const a = makeTrack({ audio_id: 's1', avg_reel_views: 10_000 });
    const b = makeTrack({ audio_id: 's2', avg_reel_views: 90_000 });
    const c = makeTrack({ audio_id: 's3', avg_reel_views: 40_000 });
    const savedAt = new Map([
      ['s1', '2026-12-09T00:00:00.000Z'],
      ['s2', '2026-12-11T00:00:00.000Z'],
      ['s3', '2026-12-11T00:00:00.000Z'],
    ]);

    const sorted = sortAudioTracks([a, c, b], 'saved', { savedAtByAudioId: savedAt, nowMs: NOW_MS });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['s2', 's3', 's1']
    );
  });

  it('For Your DNA matches relevant tracks with DNA Match badge and never fakes badges on non-matches or 20-view junk', () => {
    const dna: CreatorDnaAudioContext = {
      niche: 'Filmmaking',
      subNiches: ['Storytelling'],
      tone: 'Cinematic, moody, atmospheric',
      pillars: ['B-Roll', 'Color Grading'],
    };

    const filmTrack = makeTrack({
      audio_id: 'film_hit',
      title: 'Cinematic Piano Score',
      artist: 'Hans Studio',
      search_tags: ['filmmaking', 'storytelling'],
      avg_reel_views: 85_000,
      usage_count: 11,
    });

    const linkedReelMatch = makeTrack({
      audio_id: 'reel_ctx_hit',
      title: 'Velvet Horizon',
      artist: 'Aether',
      search_tags: [],
      avg_reel_views: 64_000,
      usage_count: 6,
    });

    const tinyJunkMatchingWords = makeTrack({
      audio_id: 'tiny_junk',
      title: 'Filmmaking Cinematic Audio',
      artist: 'Test',
      avg_reel_views: 20,
      usage_count: 1,
    });

    const unrelatedViral = makeTrack({
      audio_id: 'unrelated_viral',
      title: 'Tropical Reggaeton Party',
      artist: 'DJ Fiesta',
      search_tags: ['dance', 'party'],
      avg_reel_views: 500_000,
      usage_count: 40,
    });

    const extraMeta = new Map([
      ['reel_ctx_hit', 'Cinematic filmmaking storytelling camera b-roll breakdown'],
    ]);

    const sorted = sortAudioTracks(
      [unrelatedViral, tinyJunkMatchingWords, linkedReelMatch, filmTrack],
      'for_your_dna',
      { dnaContext: dna, extraMetaByAudioId: extraMeta, nowMs: NOW_MS }
    );

    assert.equal(sorted[0].audio_id, 'film_hit');
    assert.equal(sorted[0].dna_match, true);
    assert.ok((sorted[0].dna_match_reasons?.length ?? 0) >= 1);

    assert.equal(sorted[1].audio_id, 'reel_ctx_hit');
    assert.equal(sorted[1].dna_match, true);

    // Non-matching viral track comes after true DNA matches and MUST NOT get a fake DNA Match badge
    assert.equal(sorted[2].audio_id, 'unrelated_viral');
    assert.equal(sorted[2].dna_match, false);
    assert.deepEqual(sorted[2].dna_match_reasons, []);

    // 20-view junk does NOT qualify for dna_match
    assert.equal(sorted[3].audio_id, 'tiny_junk');
    assert.equal(sorted[3].dna_match, false);
  });

  it('For Your DNA falls back gracefully to high-traction tracks when no DNA is configured', () => {
    const low = makeTrack({ audio_id: 'low', avg_reel_views: 1_200, usage_count: 15 });
    const high = makeTrack({ audio_id: 'high', avg_reel_views: 120_000, usage_count: 9 });

    const sorted = sortAudioTracks([low, high], 'for_your_dna', {
      dnaContext: null,
      nowMs: NOW_MS,
    });
    assert.deepEqual(
      sorted.map((t) => t.audio_id),
      ['high', 'low']
    );
    assert.equal(sorted[0].dna_match, undefined);
    assert.equal(scoreAudioTrackForDna(high, null).dnaMatch, false);
  });

  it('extractCreatorDnaAudioSignals extracts niche/tone/pillars and ignores generic placeholders', () => {
    const emptySignals = extractCreatorDnaAudioSignals(
      { niche: 'Creator Growth & Short-Form Video', nichePresetId: 'custom' },
      { niche: 'General' }
    );
    assert.equal(emptySignals, null);

    const richSignals = extractCreatorDnaAudioSignals(
      {
        niche: 'Fitness & Strength',
        niches: ['Gym', 'Hybrid Athlete'],
        brandVoices: ['Bold', 'Direct'],
        radarProfile: { interestTags: ['Workout', 'Discipline'] },
      },
      { contentPillars: ['Training Splits'], visualStyle: 'Dark moody gym' }
    );
    assert.ok(richSignals);
    assert.equal(richSignals.niche, 'Fitness & Strength');
    assert.ok(richSignals.subNiches?.includes('Gym'));
    assert.ok(richSignals.tone?.toLowerCase().includes('bold'));
    assert.ok(richSignals.pillars?.includes('Workout'));
  });
});
