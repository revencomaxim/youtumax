import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCreatorInitials,
  getReelPlayableVideoUrl,
  getReelThumbnailUrl,
  groupTrackedCreatorRows,
  normalizeCreatorHandle,
} from './trackedChannelsUtils.ts';
import type { GlobalCreatorItem, GlobalReelItem } from '../types/reelsFeed.ts';

function makeReel(overrides: Partial<GlobalReelItem> & { shortcode: string; creator_handle: string }): GlobalReelItem {
  return {
    permalink: `https://www.instagram.com/reel/${overrides.shortcode}/`,
    title: 'Sample Reel',
    caption: 'Sample caption',
    thumb_r2_url: null,
    video_r2_url: null,
    video_cached: false,
    views: 15_000,
    likes: 800,
    comments: 42,
    outlier_score: 2.1,
    engagement_rate: 5.6,
    posted_at: '2026-12-10T00:00:00.000Z',
    last_stats_refresh_at: '2026-12-10T12:00:00.000Z',
    ...overrides,
  };
}

describe('trackedChannelsUtils', () => {
  it('normalizes Instagram handles and URLs cleanly', () => {
    assert.equal(normalizeCreatorHandle('@Kallaway'), 'kallaway');
    assert.equal(normalizeCreatorHandle('https://www.instagram.com/revenco.film/reels/'), 'revenco.film');
    assert.equal(getCreatorInitials('revenco.film'), 'RF');
    assert.equal(getCreatorInitials('kallaway', 'Kan Kallaway'), 'KK');
  });

  it('groups tracked creators with newest Reels first and preserves 0-reel tracked channels', () => {
    const creators: GlobalCreatorItem[] = [
      {
        handle: 'alpha',
        full_name: 'Alpha Studio',
        avatar_r2_url: null,
        followers_count: 50_000,
        median_views: 20_000,
        last_synced_at: '2026-12-10T00:00:00.000Z',
        is_tracked: true,
      },
      {
        handle: 'empty_creator',
        full_name: 'Empty Creator',
        avatar_r2_url: null,
        followers_count: 10_000,
        median_views: 4_000,
        last_synced_at: '2026-12-11T00:00:00.000Z',
        is_tracked: true,
      },
    ];
    const reels: GlobalReelItem[] = [
      makeReel({ shortcode: 'A1', creator_handle: 'alpha', posted_at: '2026-12-08T00:00:00.000Z' }),
      makeReel({ shortcode: 'A2', creator_handle: 'alpha', posted_at: '2026-12-11T00:00:00.000Z' }),
      makeReel({ shortcode: 'UNTRACKED_1', creator_handle: 'someone_else', posted_at: '2026-12-11T10:00:00.000Z' }),
    ];

    const groups = groupTrackedCreatorRows(['alpha', 'empty_creator'], creators, reels);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].handle, 'alpha');
    assert.deepEqual(
      groups[0].reels.map((r) => r.shortcode),
      ['A2', 'A1']
    );
    assert.equal(groups[1].handle, 'empty_creator');
    assert.equal(groups[1].reels.length, 0);
  });

  it('ignores untracked creators even if a stale creator.is_tracked flag is true', () => {
    const creators: GlobalCreatorItem[] = [
      {
        handle: 'leaked_from_other_account',
        full_name: 'Other Account Creator',
        avatar_r2_url: null,
        followers_count: 100_000,
        median_views: 50_000,
        last_synced_at: '2026-12-10T00:00:00.000Z',
        is_tracked: true,
      },
    ];
    const reels: GlobalReelItem[] = [
      makeReel({ shortcode: 'LEAK1', creator_handle: 'leaked_from_other_account' }),
    ];

    const groups = groupTrackedCreatorRows([], creators, reels);
    assert.equal(groups.length, 0);
  });

  it('resolves safe R2 and proxy URLs and respects media_unavailable', () => {
    const r2Reel = makeReel({
      shortcode: 'R2CODE',
      creator_handle: 'alpha',
      thumb_r2_url: 'https://pub-123.r2.dev/thumbs/R2CODE.jpg',
      video_r2_url: 'https://pub-123.r2.dev/videos/R2CODE.mp4',
      video_cached: true,
    });
    assert.equal(getReelThumbnailUrl(r2Reel), 'https://pub-123.r2.dev/thumbs/R2CODE.jpg');
    assert.equal(getReelPlayableVideoUrl(r2Reel), 'https://pub-123.r2.dev/videos/R2CODE.mp4');

    const unavailReel = makeReel({
      shortcode: 'DEAD1',
      creator_handle: 'alpha',
      media_unavailable: true,
    });
    assert.equal(getReelPlayableVideoUrl(unavailReel), null);
    assert.equal(getReelThumbnailUrl(unavailReel), '/api/reels/DEAD1/thumb');
  });
});
