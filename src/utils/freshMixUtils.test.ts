import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFreshMixOrder,
  dedupeImpressionItems,
  hashSeed,
  IMPRESSION_STALE_MS,
  prioritizeInteraction,
  type FreshMixCandidate,
  type ReelImpressionRecord,
} from './freshMixUtils.ts';
import {
  clampScrapeCreatorsPageOrCursor,
  detectUniversalSearchIntent,
  mergeSearchTags,
} from './universalSearchUtils.ts';

test('hashSeed is deterministic for identical inputs and varies with seed', () => {
  const a1 = hashSeed('sessionA:REEL01');
  const a2 = hashSeed('sessionA:REEL01');
  const b1 = hashSeed('sessionB:REEL01');
  assert.equal(a1, a2);
  assert.ok(a1 >= 0 && a1 < 1);
  assert.ok(b1 >= 0 && b1 < 1);
  assert.notEqual(a1, b1);
});

test('prioritizeInteraction never downgrades skipped or saved to viewed or played', () => {
  assert.equal(prioritizeInteraction('skipped', 'viewed'), 'skipped');
  assert.equal(prioritizeInteraction('skipped', 'played'), 'skipped');
  assert.equal(prioritizeInteraction('skipped', 'saved'), 'skipped');
  assert.equal(prioritizeInteraction('saved', 'viewed'), 'saved');
  assert.equal(prioritizeInteraction('saved', 'played'), 'saved');
  assert.equal(prioritizeInteraction('saved', 'skipped'), 'skipped');
  assert.equal(prioritizeInteraction('viewed', 'played'), 'played');
  assert.equal(prioritizeInteraction(undefined, 'viewed'), 'viewed');
});

test('dedupeImpressionItems merges duplicate shortcodes keeping highest priority', () => {
  const deduped = dedupeImpressionItems([
    { shortcode: 'AAA', interaction: 'viewed' },
    { shortcode: 'BBB', interaction: 'skipped' },
    { shortcode: 'AAA', interaction: 'saved' },
    { shortcode: 'BBB', interaction: 'viewed' },
    { shortcode: '', interaction: 'viewed' },
    { shortcode: 'CCC', interaction: 'invalid_val' },
  ]);

  assert.deepEqual(deduped, [
    { shortcode: 'AAA', interaction: 'saved' },
    { shortcode: 'BBB', interaction: 'skipped' },
  ]);
});

test('buildFreshMixOrder excludes skipped, keeps unseen before seen (>14d stale returns to unseen), and re-orders on new seed', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
  const candidates: FreshMixCandidate[] = Array.from({ length: 14 }, (_, idx) => ({
    shortcode: `R_${String(idx + 1).padStart(2, '0')}`,
    views: (20 - idx) * 25_000,
    outlier_score: idx < 8 ? 5 + (8 - idx) : 1.5,
    posted_at: new Date(nowMs - idx * 24 * 60 * 60 * 1000).toISOString(),
  }));

  const impressions = new Map<string, Pick<ReelImpressionRecord, 'interaction' | 'last_seen_at'>>([
    // Skipped -> permanently excluded
    ['R_01', { interaction: 'skipped', last_seen_at: new Date(nowMs - 1000).toISOString() }],
    // Seen within 14d (more recent)
    ['R_02', { interaction: 'viewed', last_seen_at: new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString() }],
    // Seen within 14d (older -> must come BEFORE R_02 in the Seen fallback tail)
    ['R_03', { interaction: 'played', last_seen_at: new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString() }],
    // Seen > 14 days ago -> rotated BACK into Unseen pool
    ['R_04', { interaction: 'viewed', last_seen_at: new Date(nowMs - IMPRESSION_STALE_MS - 3600_000).toISOString() }],
  ]);

  const mixA1 = buildFreshMixOrder({
    reels: candidates,
    impressionsByShortcode: impressions,
    seed: 'seed-alpha',
    nowMs,
  });
  const mixA2 = buildFreshMixOrder({
    reels: candidates,
    impressionsByShortcode: impressions,
    seed: 'seed-alpha',
    nowMs,
  });
  const mixB = buildFreshMixOrder({
    reels: candidates,
    impressionsByShortcode: impressions,
    seed: 'seed-beta',
    nowMs,
  });

  // Deterministic for same seed
  assert.deepEqual(
    mixA1.orderedReels.map((r) => r.shortcode),
    mixA2.orderedReels.map((r) => r.shortcode)
  );

  // Skipped excluded
  assert.equal(mixA1.skippedExcludedCount, 1);
  assert.ok(!mixA1.orderedReels.some((r) => r.shortcode === 'R_01'));

  // 11 unseen (R_04..R_14), 2 seen fallback (R_03 older, then R_02 newer)
  assert.equal(mixA1.unseenRemaining, 11);
  assert.equal(mixA1.seenFallbackCount, 2);
  const tailCodes = mixA1.orderedReels.slice(-2).map((r) => r.shortcode);
  assert.deepEqual(tailCodes, ['R_03', 'R_02']);

  // Stale >14d Reel R_04 is inside unseen head (not tail)
  assert.ok(mixA1.orderedReels.slice(0, 11).some((r) => r.shortcode === 'R_04'));

  // Different seed produces a different order among unseen Reels
  assert.notDeepEqual(
    mixA1.orderedReels.slice(0, 11).map((r) => r.shortcode),
    mixB.orderedReels.slice(0, 11).map((r) => r.shortcode)
  );
});

test('detectUniversalSearchIntent classifies @creators, #hashtags, audio URLs, and topics cleanly', () => {
  const creatorAt = detectUniversalSearchIntent('@Kallaway', 'auto');
  assert.equal(creatorAt.intent, 'creator');
  assert.equal(creatorAt.handle, 'kallaway');

  const creatorUrl = detectUniversalSearchIntent('https://www.instagram.com/revenco.film/', 'auto');
  assert.equal(creatorUrl.intent, 'creator');
  assert.equal(creatorUrl.handle, 'revenco.film');

  const hashtag = detectUniversalSearchIntent('#CinematographyTips', 'auto');
  assert.equal(hashtag.intent, 'hashtag');
  assert.equal(hashtag.hashtag, 'cinematographytips');

  const audioUrl = detectUniversalSearchIntent('https://www.instagram.com/reels/audio/123456789012345/', 'auto');
  assert.equal(audioUrl.intent, 'audio');
  assert.equal(audioUrl.audioId, '123456789012345');

  const topic = detectUniversalSearchIntent('color grading lut', 'auto');
  assert.equal(topic.intent, 'topic');
  assert.equal(topic.normalizedQuery, 'color grading lut');
});

test('clampScrapeCreatorsPageOrCursor enforces page/cursor <= 11 and mergeSearchTags isolates search_tags', () => {
  assert.equal(clampScrapeCreatorsPageOrCursor(15), 11);
  assert.equal(clampScrapeCreatorsPageOrCursor(0), 1);
  assert.equal(clampScrapeCreatorsPageOrCursor('12'), 11);
  assert.equal(clampScrapeCreatorsPageOrCursor(4), 4);

  const merged = mergeSearchTags(['Cinematography'], ' Color Grading ');
  assert.deepEqual(merged, ['cinematography', 'color grading']);
});
