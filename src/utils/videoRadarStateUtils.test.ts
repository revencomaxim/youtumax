import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canAutoTriggerSearchLoadMore,
  computeReelNicheMatchScore,
  countActiveVideoRadarFilters,
  createInitialRadarControllerState,
  extractCreatorNicheKeywords,
  formatSearchSourceBannerText,
  mergeDeduplicatedReels,
  normalizeRadarSortOption,
  normalizeVideoRadarFeedMode,
  reduceExitSearchState,
  reduceFilterChangeState,
  reduceSearchSubmitState,
  reduceTabChangeState,
  shouldRenderVideoRadarSkeletons,
  sortSearchReels,
  toSearchApiSortParam,
  type ActiveVideoRadarFilterState,
} from './videoRadarStateUtils.ts';

describe('videoRadarStateUtils', () => {
  it('preserves active search mode and query when changing sort or minViews filters', () => {
    const initial = createInitialRadarControllerState('all');
    const searched = reduceSearchSubmitState(initial, 'cinematic', 'topic');
    assert.equal(searched.activeMode, 'search');
    assert.equal(searched.activeQuery, 'cinematic');
    assert.equal(searched.searchScope, 'topic');

    // Simulate paginated scroll before filter change
    const scrolled = { ...searched, offset: 32, livePage: 3, consecutiveEmptyLiveCount: 1 };

    // Change Sort -> Top Views ('views')
    const afterSort = reduceFilterChangeState(scrolled, { sortBy: 'views' });
    assert.equal(afterSort.activeMode, 'search');
    assert.equal(afterSort.activeQuery, 'cinematic');
    assert.equal(afterSort.searchScope, 'topic');
    assert.equal(afterSort.sortBy, 'views');
    assert.equal(afterSort.offset, 0);
    assert.equal(afterSort.livePage, 1);
    assert.equal(afterSort.consecutiveEmptyLiveCount, 0);

    // Change View Floor -> 100K+
    const afterMinViews = reduceFilterChangeState(afterSort, { minViews: '100000' });
    assert.equal(afterMinViews.activeMode, 'search');
    assert.equal(afterMinViews.activeQuery, 'cinematic');
    assert.equal(afterMinViews.sortBy, 'views');
    assert.equal(afterMinViews.minViews, '100000');
    assert.equal(afterMinViews.offset, 0);

    // Explicit Back to Fresh Mix exits search cleanly
    const exited = reduceExitSearchState(afterMinViews);
    assert.equal(exited.activeMode, 'feed');
    assert.equal(exited.activeQuery, null);
    assert.equal(exited.sortBy, 'views');
  });

  it('exits search when switching to Tracked Channels or My Vault tabs', () => {
    const searched = reduceSearchSubmitState(
      createInitialRadarControllerState('all'),
      'gimbal',
      'auto'
    );
    const onVault = reduceTabChangeState(searched, 'vault');
    assert.equal(onVault.activeMode, 'feed');
    assert.equal(onVault.activeQuery, null);
    assert.equal(onVault.activeTab, 'vault');
    assert.equal(onVault.canFetchMoreLive, false);
  });

  it('normalizes sort params consistently between UI and API', () => {
    assert.equal(normalizeRadarSortOption('top_views'), 'views');
    assert.equal(normalizeRadarSortOption('highest_outlier'), 'outlier_score');
    assert.equal(normalizeRadarSortOption('newest'), 'posted_at');
    assert.equal(normalizeRadarSortOption('fresh_mix'), 'fresh_mix');

    assert.equal(toSearchApiSortParam('views'), 'top_views');
    assert.equal(toSearchApiSortParam('outlier_score'), 'highest_outlier');
    assert.equal(toSearchApiSortParam('posted_at'), 'newest');
    assert.equal(toSearchApiSortParam('fresh_mix'), 'fresh_mix');
  });

  it('sorts search reels by views, outlier, newest, and fresh_mix with boosted NEW shortcodes', () => {
    const sample = [
      { shortcode: 'A', views: 50_000, outlier_score: 2.1, posted_at: '2026-10-01T00:00:00Z' },
      { shortcode: 'B', views: 320_000, outlier_score: 1.4, posted_at: '2026-11-01T00:00:00Z' },
      { shortcode: 'C', views: 120_000, outlier_score: 6.5, posted_at: '2026-12-01T00:00:00Z' },
    ];

    assert.deepEqual(
      sortSearchReels({ reels: sample, sort: 'top_views' }).map((r) => r.shortcode),
      ['B', 'C', 'A']
    );
    assert.deepEqual(
      sortSearchReels({ reels: sample, sort: 'highest_outlier' }).map((r) => r.shortcode),
      ['C', 'A', 'B']
    );
    assert.deepEqual(
      sortSearchReels({ reels: sample, sort: 'newest' }).map((r) => r.shortcode),
      ['C', 'B', 'A']
    );

    const boostedFresh = sortSearchReels({
      reels: sample,
      sort: 'fresh_mix',
      seed: 'seed-123',
      boostShortcodes: new Set(['A']),
    });
    assert.equal(boostedFresh[0]?.shortcode, 'A');
  });

  it('deduplicates appended reels and formats local/live search banners', () => {
    const merged = mergeDeduplicatedReels(
      [{ shortcode: 'R1' }, { shortcode: 'R2' }],
      [{ shortcode: 'R2' }, { shortcode: 'R3' }, { shortcode: 'R4' }]
    );
    assert.deepEqual(
      merged.map((r) => r.shortcode),
      ['R1', 'R2', 'R3', 'R4']
    );

    assert.equal(
      formatSearchSourceBannerText({
        source: 'local_cache',
        shownCount: 16,
        totalMatching: 42,
        query: 'cinematic',
        newlyAddedCount: 0,
        livePageShown: 1,
      }),
      'LOCAL LIBRARY · Showing 16 of 42 cached for "cinematic"'
    );

    assert.equal(
      formatSearchSourceBannerText({
        source: 'live_instagram',
        shownCount: 20,
        totalMatching: 20,
        query: 'gimbal',
        newlyAddedCount: 18,
        livePageShown: 2,
        liveCount: 18,
        localCount: 2,
        lane: 'popular',
      }),
      'LIVE INSTAGRAM · 18 new live + 2 library cached · Lane: Popular'
    );
  });

  it('never renders skeletons when reels are loaded, even if initial loading flag is true', () => {
    assert.equal(shouldRenderVideoRadarSkeletons(true, 0), true);
    assert.equal(shouldRenderVideoRadarSkeletons(false, 0), false);
    assert.equal(shouldRenderVideoRadarSkeletons(true, 10), false);
    assert.equal(shouldRenderVideoRadarSkeletons(false, 10), false);
  });

  it('allows endless IntersectionObserver live pulls in Search mode unless exhausted or paused after empty batch', () => {
    assert.equal(
      canAutoTriggerSearchLoadMore({
        activeMode: 'search',
        hasMoreLocal: false,
        canFetchMoreLive: true,
        hasMoreSearch: true,
      }),
      true
    );
    assert.equal(
      canAutoTriggerSearchLoadMore({
        activeMode: 'search',
        hasMoreLocal: false,
        canFetchMoreLive: true,
        hasMoreSearch: true,
        pausedAfterEmpty: true,
      }),
      false
    );
    assert.equal(
      canAutoTriggerSearchLoadMore({
        activeMode: 'search',
        hasMoreLocal: false,
        canFetchMoreLive: false,
        hasMoreSearch: false,
      }),
      false
    );
    assert.equal(
      canAutoTriggerSearchLoadMore({
        activeMode: 'feed',
        hasMoreLocal: false,
        canFetchMoreLive: true,
      }),
      true
    );
  });

  it('counts non-default VideoRadar filters accurately and drops to 0 on reset', () => {
    const defaults: ActiveVideoRadarFilterState = {
      activeNicheLabel: '',
      minViews: '25000',
      universalScope: 'auto',
      sortBy: 'fresh_mix',
      selectedChannelsCount: 0,
      minOutlier: '',
      maxOutlier: '',
      maxViews: '',
      minEngagement: '',
      maxEngagement: '',
      postedWithinDays: '',
      keywordInput: '',
    };

    assert.equal(countActiveVideoRadarFilters(defaults), 0);
    assert.equal(
      countActiveVideoRadarFilters({ ...defaults, activeNicheLabel: 'Color Grading' }),
      1
    );
    assert.equal(
      countActiveVideoRadarFilters({ ...defaults, minViews: '100000' }),
      1
    );
    assert.equal(
      countActiveVideoRadarFilters({ ...defaults, minViews: '' }),
      1
    );
    assert.equal(
      countActiveVideoRadarFilters({ ...defaults, universalScope: 'creator' }),
      1
    );
    assert.equal(
      countActiveVideoRadarFilters({ ...defaults, sortBy: 'views' }),
      1
    );
    assert.equal(
      countActiveVideoRadarFilters({
        ...defaults,
        activeNicheLabel: 'Filmmaking',
        minViews: '500000',
        universalScope: 'hashtag',
        sortBy: 'outlier_score',
        selectedChannelsCount: 2,
        minOutlier: '2',
        maxViews: '2000000',
        minEngagement: '3.5',
        postedWithinDays: 30,
        keywordInput: 'lighting',
      }),
      11
    );
  });

  it('normalizes VideoRadar feed mode cleanly between discover and for_you', () => {
    assert.equal(normalizeVideoRadarFeedMode('discover'), 'discover');
    assert.equal(normalizeVideoRadarFeedMode(''), 'discover');
    assert.equal(normalizeVideoRadarFeedMode(undefined), 'discover');
    assert.equal(normalizeVideoRadarFeedMode('for_you'), 'for_you');
    assert.equal(normalizeVideoRadarFeedMode('for-you'), 'for_you');
    assert.equal(normalizeVideoRadarFeedMode('tracked'), 'for_you');
  });

  it('extracts deduplicated Creator DNA niche and custom niche keywords for VideoRadar prioritization', () => {
    const keywords = extractCreatorNicheKeywords({
      niche: 'Fitness & Performance + Filmmaking',
      niches: ['Filmmaking', 'Color Grading'],
      customNiches: ['Hybrid Athlete Cinema'],
      radarProfile: {
        nicheLabel: 'Fitness & Filmmaking',
        nicheKey: 'fitness_filmmaking',
        interestTags: ['hybrid_athlete', 'color_grading'],
      },
    });

    assert.ok(keywords.includes('Hybrid Athlete Cinema'));
    assert.ok(keywords.includes('Filmmaking'));
    assert.ok(keywords.includes('Color Grading'));
    assert.ok(keywords.includes('hybrid athlete'));
    // Deduplicated case-insensitively
    const lowerSet = new Set(keywords.map((k) => k.toLowerCase()));
    assert.equal(lowerSet.size, keywords.length);
  });

  it('scores niche-matching and custom-niche reels strictly above off-niche global reels', () => {
    const criteria = {
      canonicalNicheKey: 'specialty_coffee',
      nicheMatchTags: ['specialty_coffee', 'espresso'],
      nicheKeywords: ['pour over', 'espresso dialing', 'specialty coffee'],
    };

    const exactTagScore = computeReelNicheMatchScore(
      {
        title: 'Dialing in light roast espresso',
        caption: 'Morning cafe workflow',
        niche_tags: ['specialty_coffee'],
      },
      criteria
    );
    const customPhraseScore = computeReelNicheMatchScore(
      {
        title: 'My 3-minute pour over technique',
        caption: 'Clean extraction every morning',
        niche_tags: ['lifestyle'],
      },
      criteria
    );
    const offNicheScore = computeReelNicheMatchScore(
      {
        title: 'Top 5 crypto wallet tips',
        caption: 'DeFi portfolio breakdown',
        niche_tags: ['crypto'],
      },
      criteria
    );

    assert.ok(exactTagScore > customPhraseScore);
    assert.ok(customPhraseScore > 0);
    assert.equal(offNicheScore, 0);
  });
});

