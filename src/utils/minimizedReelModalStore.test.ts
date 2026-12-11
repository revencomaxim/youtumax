import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMinimizedVideoDetails,
  getMinimizedReelModalSnapshot,
  minimizeVideoDetails,
  registerVideoDetailsRestoreHandler,
  resetMinimizedReelStoreForSignOut,
  restoreMinimizedVideoDetails,
  subscribePauseInlineFeedVideos,
  type MinimizedReelModalSnapshot,
} from './minimizedReelModalStore';
import {
  computeSwipeBackdropOpacity,
  shouldCompleteSwipeMinimize,
  shouldEngageSwipeMinimize,
} from './reelModalGestureUtils';
import type { GlobalReelItem } from '../types/reelsFeed';

const makeReel = (shortcode: string): GlobalReelItem =>
  ({
    shortcode,
    creator_handle: `creator_${shortcode}`,
    title: `Title for ${shortcode}`,
    views: 50000,
    likes: 4000,
    comments: 120,
    outlier_score: 4.5,
    engagement_rate: 0.08,
    posted_at: '2026-12-10T10:00:00Z',
    permalink: `https://www.instagram.com/reel/${shortcode}/`,
    caption: 'Test caption',
  }) as GlobalReelItem;

describe('minimizedReelModalStore & reelModalGestureUtils', () => {
  beforeEach(() => {
    resetMinimizedReelStoreForSignOut();
  });

  it('stores minimized reel in memory and replaces previous minimized reel cleanly', () => {
    minimizeVideoDetails({
      reel: makeReel('ABC1'),
      creator: null,
      activeTab: 'beats',
      savedScrollTop: 240,
      sourceId: 'videoradar',
    });

    assert.equal(getMinimizedReelModalSnapshot()?.reel.shortcode, 'ABC1');
    assert.equal(getMinimizedReelModalSnapshot()?.activeTab, 'beats');
    assert.equal(getMinimizedReelModalSnapshot()?.savedScrollTop, 240);

    minimizeVideoDetails({
      reel: makeReel('XYZ2'),
      creator: null,
      activeTab: 'transcript',
      savedScrollTop: 180,
      sourceId: 'videoradar',
    });

    assert.equal(getMinimizedReelModalSnapshot()?.reel.shortcode, 'XYZ2');
    assert.equal(getMinimizedReelModalSnapshot()?.activeTab, 'transcript');
    assert.equal(getMinimizedReelModalSnapshot()?.savedScrollTop, 180);
  });

  it('restores minimized reel to originating source handler, pauses inline videos, and falls back to app-global when unmounted', () => {
    let inlinePaused = 0;
    const unsubPause = subscribePauseInlineFeedVideos(() => {
      inlinePaused += 1;
    });

    const restoredFromVideoRadar: MinimizedReelModalSnapshot[] = [];
    const unsubVideoRadar = registerVideoDetailsRestoreHandler('videoradar', (snap) => {
      restoredFromVideoRadar.push(snap);
    });

    const restoredFromGlobal: MinimizedReelModalSnapshot[] = [];
    const unsubGlobal = registerVideoDetailsRestoreHandler('app-global', (snap) => {
      restoredFromGlobal.push(snap);
    });

    minimizeVideoDetails({
      reel: makeReel('VR99'),
      creator: null,
      activeTab: 'beats',
      savedScrollTop: 315,
      sourceId: 'videoradar',
    });

    const restored = restoreMinimizedVideoDetails();
    assert.equal(restored?.reel.shortcode, 'VR99');
    assert.equal(getMinimizedReelModalSnapshot(), null);
    assert.equal(inlinePaused, 1);
    assert.equal(restoredFromVideoRadar.length, 1);
    assert.equal(restoredFromGlobal.length, 0);

    // Simulate minimized from Home view that unmounted before restore -> falls back to app-global
    minimizeVideoDetails({
      reel: makeReel('HOME1'),
      creator: null,
      activeTab: 'breakdown',
      savedScrollTop: 95,
      sourceId: 'home',
    });

    restoreMinimizedVideoDetails();
    assert.equal(inlinePaused, 2);
    assert.equal(restoredFromGlobal.length, 1);
    assert.equal(restoredFromGlobal[0].reel.shortcode, 'HOME1');
    assert.equal(restoredFromGlobal[0].savedScrollTop, 95);

    unsubPause();
    unsubVideoRadar();
    unsubGlobal();
  });

  it('clears minimized state on dismiss and sign-out', () => {
    minimizeVideoDetails({
      reel: makeReel('SIGN1'),
      creator: null,
      activeTab: 'breakdown',
      savedScrollTop: 50,
      sourceId: 'videoradar',
    });
    assert.ok(getMinimizedReelModalSnapshot());
    clearMinimizedVideoDetails();
    assert.equal(getMinimizedReelModalSnapshot(), null);

    minimizeVideoDetails({
      reel: makeReel('SIGN2'),
      creator: null,
      activeTab: 'beats',
      savedScrollTop: 120,
      sourceId: 'videoradar',
    });
    resetMinimizedReelStoreForSignOut();
    assert.equal(getMinimizedReelModalSnapshot(), null);
  });

  it('only engages swipe-down minimize when at scrollTop <= 0 or dragging handle vertically', () => {
    assert.equal(
      shouldEngageSwipeMinimize({
        fromHandleOrHeader: false,
        bodyScrollTop: 120,
        deltaX: 0,
        deltaY: 40,
      }),
      false
    );
    assert.equal(
      shouldEngageSwipeMinimize({
        fromHandleOrHeader: false,
        bodyScrollTop: 0,
        deltaX: 30,
        deltaY: 20,
      }),
      false
    );
    assert.equal(
      shouldEngageSwipeMinimize({
        fromHandleOrHeader: false,
        bodyScrollTop: 0,
        deltaX: 4,
        deltaY: 18,
      }),
      true
    );
    assert.equal(
      shouldEngageSwipeMinimize({
        fromHandleOrHeader: true,
        bodyScrollTop: 200,
        deltaX: 2,
        deltaY: 12,
      }),
      true
    );
  });

  it('interpolates backdrop dim and completes minimize on distance > 110px or fast flick', () => {
    assert.equal(computeSwipeBackdropOpacity(0), 1);
    assert.ok(computeSwipeBackdropOpacity(160) < 0.7);
    assert.equal(computeSwipeBackdropOpacity(600), 0.25);

    assert.equal(shouldCompleteSwipeMinimize(80, 400), false);
    assert.equal(shouldCompleteSwipeMinimize(115, 500), true);
    assert.equal(shouldCompleteSwipeMinimize(60, 80), true); // velocity 0.75 > 0.55
  });
});
