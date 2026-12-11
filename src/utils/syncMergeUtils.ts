export const SYNC_COLLECTION_KEYS = [
  'scripts',
  'styles',
  'brainstorms',
  'chats',
  'tracks',
  'analyses',
  'notes',
  'calendarTasks',
  'carousels',
  'carouselBlueprints',
  'carouselStyleRefs',
  'sprints',
  'scriptLearnings',
  'productionBoards',
  'sceneLocations',
  'scenePlans',
  'brandProfiles',
  'aiBoards',
  'vaultItems',
  'instagramReels',
] as const;

export type SyncCollectionName = (typeof SYNC_COLLECTION_KEYS)[number];

export interface CloudSnapshot {
  ok: boolean;
  collections: Record<string, Array<Record<string, unknown>>>;
  settings: Record<string, unknown> | null;
  userProfile?: Record<string, unknown> | null;
  carouselPhotos: Array<Record<string, unknown>>;
  totalRecords: number;
  [key: string]: unknown;
}

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function createEmptySnapshotCollections(): Record<string, Array<Record<string, unknown>>> {
  const collections: Record<string, Array<Record<string, unknown>>> = {};
  for (const key of SYNC_COLLECTION_KEYS) {
    collections[key] = [];
  }
  return collections;
}

function sanitizeSnapshotCollectionArray(rawList: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rawList)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const item of rawList) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      out.push(item as Record<string, unknown>);
    }
  }
  return out;
}

/**
 * Canonical sanitizer for every cloud sync snapshot entering or leaving memory,
 * localStorage, WebSocket deltas, or Supabase/Cloud SQL API responses.
 * Always guarantees a valid object with every expected collection initialized to an array.
 */
export function normalizeSyncSnapshot(raw: unknown): CloudSnapshot {
  const collections = createEmptySnapshotCollections();

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: true,
      collections,
      settings: null,
      userProfile: null,
      carouselPhotos: [],
      totalRecords: 0,
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawCollections =
    obj.collections && typeof obj.collections === 'object' && !Array.isArray(obj.collections)
      ? (obj.collections as Record<string, unknown>)
      : {};

  for (const key of SYNC_COLLECTION_KEYS) {
    collections[key] = sanitizeSnapshotCollectionArray(rawCollections[key]);
  }

  for (const [key, val] of Object.entries(rawCollections)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key) || key in collections) continue;
    collections[key] = sanitizeSnapshotCollectionArray(val);
  }

  const settings =
    obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
      ? (obj.settings as Record<string, unknown>)
      : null;

  const userProfile =
    obj.userProfile && typeof obj.userProfile === 'object' && !Array.isArray(obj.userProfile)
      ? (obj.userProfile as Record<string, unknown>)
      : null;

  const carouselPhotos = Array.isArray(obj.carouselPhotos)
    ? obj.carouselPhotos.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object' && !Array.isArray(item))
      )
    : [];

  const totalRecords =
    typeof obj.totalRecords === 'number' && Number.isFinite(obj.totalRecords)
      ? Math.max(0, Math.round(obj.totalRecords))
      : 0;

  return {
    ...obj,
    ok: typeof obj.ok === 'boolean' ? obj.ok : true,
    collections,
    settings,
    userProfile,
    carouselPhotos,
    totalRecords,
  };
}

/**
 * Safe defensive accessor for a collection inside any sync snapshot.
 */
export function safeGetSnapshotCollection(
  snapshot: unknown,
  col: string
): Array<Record<string, unknown>> {
  if (!col || PROTOTYPE_POLLUTION_KEYS.has(col)) return [];
  const safe = normalizeSyncSnapshot(snapshot);
  const list = safe.collections?.[col];
  return Array.isArray(list) ? list : [];
}

export interface SyncableItem {
  id: string;
  updatedAt?: string;
  createdAt?: string;
}

export interface InitialMergeResult<T extends SyncableItem> {
  merged: T[];
  toUpload: T[];
}

function getItemSortKey(item: SyncableItem): string {
  return item.updatedAt || item.createdAt || '';
}

function parseComparableMs(isoOrEmpty: string): number {
  if (!isoOrEmpty) return Number.NaN;
  const ms = Date.parse(isoOrEmpty);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * Returns positive if `a` is strictly newer than `b`, negative if older, 0 if equal.
 * Adds a small 1.5s tolerance when comparing different timestamps if specified, so
 * serverTimestamp() write skew doesn't ping-pong identical docs back to cloud.
 */
export function compareSyncTimestamps(aKey: string, bKey: string, skewToleranceMs = 0): number {
  const aMs = parseComparableMs(aKey);
  const bMs = parseComparableMs(bKey);
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
    const diff = aMs - bMs;
    if (Math.abs(diff) <= skewToleranceMs) return 0;
    return diff > 0 ? 1 : -1;
  }
  return aKey.localeCompare(bKey);
}

function filterValidSyncableItems<T extends SyncableItem>(items: T[] | null | undefined): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is T =>
      Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.id.length > 0)
  );
}

/**
 * Merges local-only items and newer offline-edited items with cloud items on the first
 * snapshot after sign-in or after a daily quota pause resets.
 * - Preserves every cloud item unless local has a strictly newer edit or an unsynced dirty flag.
 * - Keeps local-only items that pass `shouldUploadLocal` and marks them for backfill upload.
 * - Never overwrites newer local edits with older cloud snapshots.
 */
export function mergeInitialSyncCollection<T extends SyncableItem>(
  localItems: T[] | null | undefined,
  cloudItems: T[] | null | undefined,
  options?: {
    shouldUploadLocal?: (item: T) => boolean;
    preserveOrder?: boolean;
    unsyncedLocalIds?: ReadonlySet<string>;
  }
): InitialMergeResult<T> {
  const shouldUpload = options?.shouldUploadLocal ?? (() => true);
  const unsyncedIds = options?.unsyncedLocalIds;
  const safeLocal = filterValidSyncableItems(localItems);
  const safeCloud = filterValidSyncableItems(cloudItems);
  const cloudById = new Map<string, T>();
  for (const item of safeCloud) {
    cloudById.set(item.id, item);
  }

  const toUpload: T[] = [];
  const mergedMap = new Map<string, T>(cloudById);

  for (const local of safeLocal) {
    const cloudMatch = cloudById.get(local.id);
    if (!cloudMatch) {
      if (shouldUpload(local)) {
        toUpload.push(local);
        mergedMap.set(local.id, local);
      }
      continue;
    }

    const localKey = getItemSortKey(local);
    const cloudKey = getItemSortKey(cloudMatch);
    const isDirty = unsyncedIds ? unsyncedIds.has(local.id) : false;
    // Allow 2s tolerance against serverTimestamp skew unless explicitly marked dirty offline
    const cmp = compareSyncTimestamps(localKey, cloudKey, isDirty ? 0 : 2000);
    if ((isDirty && cmp >= 0) || (cmp > 0 && shouldUpload(local))) {
      toUpload.push(local);
      mergedMap.set(local.id, local);
    }
  }

  const merged = Array.from(mergedMap.values());
  if (!options?.preserveOrder) {
    merged.sort((a, b) => getItemSortKey(b).localeCompare(getItemSortKey(a)));
  }

  return { merged, toUpload };
}

/**
 * Applies a live cloud snapshot after initial backfill while preserving any items
 * whose uploads are still in flight OR failed to sync (prevents flicker or premature
 * disappearance during concurrent creates, offline edits, or transient cloud errors
 * while still honoring remote deletes of synced items).
 */
export function reconcileLiveCloudSnapshot<T extends SyncableItem>(
  localItems: T[] | null | undefined,
  cloudItems: T[] | null | undefined,
  pendingUploadIds: ReadonlySet<string> | null | undefined,
  options?: {
    preserveOrder?: boolean;
    unsyncedLocalIds?: ReadonlySet<string>;
  }
): T[] {
  const unsyncedIds = options?.unsyncedLocalIds;
  const safePending = pendingUploadIds ?? new Set<string>();
  const safeLocal = filterValidSyncableItems(localItems);
  const safeCloud = filterValidSyncableItems(cloudItems);
  const mergedById = new Map<string, T>();
  for (const item of safeCloud) {
    mergedById.set(item.id, item);
  }

  for (const local of safeLocal) {
    const isPending = safePending.has(local.id);
    const isUnsynced = unsyncedIds ? unsyncedIds.has(local.id) : false;
    if (!isPending && !isUnsynced) continue;

    const cloudMatch = mergedById.get(local.id);
    if (!cloudMatch) {
      mergedById.set(local.id, local);
    } else if (isUnsynced && compareSyncTimestamps(getItemSortKey(local), getItemSortKey(cloudMatch)) > 0) {
      mergedById.set(local.id, local);
    }
  }

  const merged = Array.from(mergedById.values());

  if (!options?.preserveOrder) {
    merged.sort((a, b) => getItemSortKey(b).localeCompare(getItemSortKey(a)));
  }

  return merged;
}

export const PENDING_SYNC_QUEUE_STORAGE_KEY = 'mr_pending_cloud_sync_queue_v1';

export type SyncableCollectionMap = Record<string, string[]>;

export function loadPersistedPendingSyncIds(
  storage: Pick<Storage, 'getItem'> | undefined,
  collectionKeys: readonly string[]
): Record<string, Set<string>> {
  const result: Record<string, Set<string>> = {};
  for (const key of collectionKeys) {
    result[key] = new Set<string>();
  }
  if (!storage) return result;
  try {
    const raw = storage.getItem(PENDING_SYNC_QUEUE_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return result;
    for (const key of collectionKeys) {
      const list = (parsed as Record<string, unknown>)[key];
      if (Array.isArray(list)) {
        for (const id of list) {
          if (typeof id === 'string' && id.trim()) {
            result[key].add(id);
          }
        }
      }
    }
  } catch {
    // ignore malformed persisted queue
  }
  return result;
}

export function savePersistedPendingSyncIds(
  storage: Pick<Storage, 'setItem'> | undefined,
  setsByCollection: Record<string, ReadonlySet<string>>
): number {
  let totalPending = 0;
  const serialized: SyncableCollectionMap = {};
  for (const [key, set] of Object.entries(setsByCollection)) {
    const arr = Array.from(set).filter((id) => typeof id === 'string' && id.trim().length > 0);
    if (arr.length > 0) {
      serialized[key] = arr.slice(0, 250);
      totalPending += serialized[key].length;
    }
  }
  if (storage) {
    try {
      storage.setItem(PENDING_SYNC_QUEUE_STORAGE_KEY, JSON.stringify(serialized));
    } catch {
      // ignore storage quota errors
    }
  }
  return totalPending;
}

export function countPendingSyncIds(setsByCollection: Record<string, ReadonlySet<string>>): number {
  let total = 0;
  for (const set of Object.values(setsByCollection)) {
    total += set.size;
  }
  return total;
}
