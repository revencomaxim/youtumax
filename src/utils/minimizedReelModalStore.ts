import { useSyncExternalStore } from 'react';
import type { GlobalCreatorItem, GlobalReelItem } from '../types/reelsFeed';

export type MinimizedReelModalTab = 'breakdown' | 'beats' | 'transcript';
export type MinimizedReelSourceId = 'videoradar' | 'app-global' | 'channel-pulse' | 'home';

export interface MinimizedReelModalSnapshot {
  reel: GlobalReelItem;
  creator: GlobalCreatorItem | null;
  isCreatorTracked?: boolean;
  activeTab: MinimizedReelModalTab;
  savedScrollTop: number;
  sourceId: MinimizedReelSourceId;
  minimizedAt: number;
}

type StoreListener = () => void;
type RestoreHandler = (snapshot: MinimizedReelModalSnapshot) => void;
type InlineFeedPauseListener = () => void;

let currentMinimizedSnapshot: MinimizedReelModalSnapshot | null = null;
const storeListeners = new Set<StoreListener>();
const restoreHandlers = new Map<MinimizedReelSourceId, RestoreHandler>();
const inlineFeedPauseListeners = new Set<InlineFeedPauseListener>();

function notifyStoreListeners() {
  for (const listener of storeListeners) {
    listener();
  }
}

export function subscribeMinimizedReelModal(listener: StoreListener): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function getMinimizedReelModalSnapshot(): MinimizedReelModalSnapshot | null {
  return currentMinimizedSnapshot;
}

export function useMinimizedReelModalSnapshot(): MinimizedReelModalSnapshot | null {
  return useSyncExternalStore(
    subscribeMinimizedReelModal,
    getMinimizedReelModalSnapshot,
    () => null
  );
}

/**
 * Stores a minimized Video Details snapshot strictly in memory (never localStorage),
 * replacing any previously minimized Reel cleanly so at most one pill exists at a time.
 */
export function minimizeVideoDetails(
  input: Omit<MinimizedReelModalSnapshot, 'minimizedAt'> & { minimizedAt?: number }
): MinimizedReelModalSnapshot {
  const next: MinimizedReelModalSnapshot = {
    reel: input.reel,
    creator: input.creator ?? null,
    isCreatorTracked: input.isCreatorTracked,
    activeTab: input.activeTab,
    savedScrollTop: Number.isFinite(input.savedScrollTop) ? Math.max(0, input.savedScrollTop) : 0,
    sourceId: input.sourceId,
    minimizedAt: input.minimizedAt ?? Date.now(),
  };
  currentMinimizedSnapshot = next;
  notifyStoreListeners();
  return next;
}

export function clearMinimizedVideoDetails(): void {
  if (!currentMinimizedSnapshot) return;
  currentMinimizedSnapshot = null;
  notifyStoreListeners();
}

export function registerVideoDetailsRestoreHandler(
  sourceId: MinimizedReelSourceId,
  handler: RestoreHandler
): () => void {
  restoreHandlers.set(sourceId, handler);
  return () => {
    if (restoreHandlers.get(sourceId) === handler) {
      restoreHandlers.delete(sourceId);
    }
  };
}

export function subscribePauseInlineFeedVideos(listener: InlineFeedPauseListener): () => void {
  inlineFeedPauseListeners.add(listener);
  return () => {
    inlineFeedPauseListeners.delete(listener);
  };
}

export function emitPauseInlineFeedVideos(): void {
  for (const listener of inlineFeedPauseListeners) {
    try {
      listener();
    } catch {
      // ignore listener error
    }
  }
}

/**
 * Restores the currently minimized Video Details modal, pausing any playing inline feed
 * video and routing back to the originating view (with automatic fallback to 'app-global').
 */
export function restoreMinimizedVideoDetails(): MinimizedReelModalSnapshot | null {
  const snapshot = currentMinimizedSnapshot;
  if (!snapshot) return null;

  currentMinimizedSnapshot = null;
  notifyStoreListeners();
  emitPauseInlineFeedVideos();

  const targetHandler =
    restoreHandlers.get(snapshot.sourceId) ?? restoreHandlers.get('app-global') ?? null;
  if (targetHandler) {
    targetHandler(snapshot);
  }
  return snapshot;
}

export function resetMinimizedReelStoreForSignOut(): void {
  currentMinimizedSnapshot = null;
  notifyStoreListeners();
}
