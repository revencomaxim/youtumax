import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  auth,
  db,
  isFirestoreQuotaError,
  isFirestoreQuotaPausedToday,
  pauseFirestoreForToday,
} from './firebase';
import {
  BrainstormSession,
  CalendarPlanItem,
  CarouselPhotoCloudRecord,
  ChatThread,
  FocusSprintRecord,
  GoogleDocExportResult,
  IdeaNote,
  MusicTrackRecord,
  ProductionBoard,
  ProductionSettings,
  ReasoningLevel,
  ResumeActivityRecord,
  SceneLocation,
  ScenePlan,
  ScriptBlueprint,
  ScriptLearningInsight,
  StyleDNA,
  VideoAnalysisResult,
} from '../types/script';
import { sanitizeProductionBoardForSync } from '../utils/storyboardUtils';
import {
  saveBlueprintThumbnailsToDb,
  stripVideoAnalysisThumbnailsForStorage,
} from '../utils/blueprintThumbnailDb';
import {
  sanitizeSceneLocationForSync,
  sanitizeScenePlanForSync,
} from '../utils/sceneDirectorUtils';
import {
  CarouselDeck,
  CarouselReferenceBlueprint,
  sanitizeCarouselSlides,
  sanitizeDeckSnapshots,
} from '../utils/carouselUtils';
import {
  CarouselFavorites,
  sanitizeCarouselFavorites,
} from '../utils/carouselFavoritesUtils';
import {
  CarouselStyleReference,
  applySlideOrder,
  deriveSlideOrder,
  sanitizeSlideDesign,
} from '../utils/carouselPhotoUtils';
import { sanitizeProductionSettings } from '../utils/workflowUtils';
import { AiBoard, BrandProfile, VaultItem } from '../types/aiBoard';
import {
  sanitizeAiBoardForCloud,
  sanitizeBrandProfileForCloud,
  sanitizeVaultItemForCloud,
} from '../utils/aiBoardUtils';
import {
  sanitizeCreatorProfilePayload,
  type CreatorProfile,
} from '../utils/onboardingUtils';
import {
  sanitizeCreatorMemoryStore,
  type CreatorMemoryStore,
} from '../utils/creatorMemoryUtils';

export interface WorkspaceCloudState {
  productionSettings: ProductionSettings;
  activeStyleId: string;
  activeScriptId: string;
  activeCarouselDeckId: string;
  ultraEcoMode: boolean;
  reasoningLevel?: ReasoningLevel;
  browserAlertsEnabled: boolean;
  autoDocSyncEnabled?: boolean;
  autoImageSyncEnabled?: boolean;
  carouselFavorites?: CarouselFavorites;
  creatorMemory?: CreatorMemoryStore;
  lastActivity: ResumeActivityRecord | null;
  exportHistory: GoogleDocExportResult[];
  updatedAt: string;
}

const STUDIO_CLIENT_ID = `studio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const SAFE_ID_RE = /^[a-zA-Z0-9._-]+$/;

function toSafeDocId(raw: string, fallbackPrefix: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .slice(0, 120);
  if (cleaned && SAFE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.slice(0, maxLen) : '';
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
  return Math.max(min, Math.min(max, n));
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

async function getAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required for Cloud SQL sync.');
  }
  return user.getIdToken();
}

async function cloudSqlFetch<T>(
  path: string,
  options?: {
    method?: 'GET' | 'PUT' | 'POST' | 'DELETE';
    body?: unknown;
  }
): Promise<T> {
  const token = await getAuthToken();
  const res = await fetch(path, {
    method: options?.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Studio-Client-Id': STUDIO_CLIENT_ID,
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data?.error || `Cloud SQL sync failed (${res.status}).`);
  }
  return data;
}

async function upsertRecord(
  collectionName: string,
  recordId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await cloudSqlFetch(
    `/api/studio-sync/records/${encodeURIComponent(collectionName)}/${encodeURIComponent(recordId)}`,
    {
      method: 'PUT',
      body: { payload: stripUndefinedDeep(payload) },
    }
  );
}

async function deleteRecord(collectionName: string, recordId: string): Promise<void> {
  await cloudSqlFetch(
    `/api/studio-sync/records/${encodeURIComponent(collectionName)}/${encodeURIComponent(recordId)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function syncUserProfile(_user: User): Promise<void> {
  await cloudSqlFetch('/api/studio-sync/auth-sync', { method: 'POST' });
}

export async function loadCreatorProfileFromCloud(): Promise<CreatorProfile | null> {
  const res = await cloudSqlFetch<{ ok: boolean; profile?: CreatorProfile | null }>(
    '/api/studio-sync/profile',
    {
      method: 'GET',
    }
  );
  return res.profile ? sanitizeCreatorProfilePayload(res.profile) : null;
}

export async function saveCreatorProfileToCloud(
  _uid: string,
  profile: CreatorProfile
): Promise<CreatorProfile> {
  const sanitized = sanitizeCreatorProfilePayload(profile);
  const res = await cloudSqlFetch<{ ok: boolean; profile?: CreatorProfile }>(
    '/api/studio-sync/profile',
    {
      method: 'PUT',
      body: { profile: stripUndefinedDeep(sanitized) },
    }
  );
  return res.profile ? sanitizeCreatorProfilePayload(res.profile) : sanitized;
}

export async function saveScriptToCloud(
  _uid: string,
  script: ScriptBlueprint
): Promise<void> {
  const safeId = toSafeDocId(script.id, 'script');
  await upsertRecord('scripts', safeId, {
    ...script,
    id: safeId,
    updatedAt: script.updatedAt || new Date().toISOString(),
  });
}

export async function deleteScriptFromCloud(_uid: string, scriptId: string): Promise<void> {
  await deleteRecord('scripts', toSafeDocId(scriptId, 'script'));
}

export async function saveStyleToCloud(_uid: string, style: StyleDNA): Promise<void> {
  const safeId = toSafeDocId(style.id, 'style');
  await upsertRecord('styles', safeId, {
    ...style,
    id: safeId,
    updatedAt: new Date().toISOString(),
  });
}

export async function saveBrainstormToCloud(
  _uid: string,
  session: BrainstormSession
): Promise<void> {
  const safeId = toSafeDocId(session.id, 'brainstorm');
  await upsertRecord('brainstorms', safeId, {
    ...session,
    id: safeId,
    updatedAt: session.updatedAt || new Date().toISOString(),
  });
}

export async function saveChatThreadToCloud(
  _uid: string,
  thread: ChatThread
): Promise<void> {
  const safeId = toSafeDocId(thread.id, 'chat');
  await upsertRecord('chats', safeId, {
    ...thread,
    id: safeId,
    updatedAt: thread.updatedAt || thread.createdAt || new Date().toISOString(),
  });
}

export async function deleteChatThreadFromCloud(_uid: string, chatId: string): Promise<void> {
  await deleteRecord('chats', toSafeDocId(chatId, 'chat'));
}

export async function saveMusicTrackToCloud(
  _uid: string,
  track: MusicTrackRecord
): Promise<void> {
  const safeId = toSafeDocId(track.id, 'track');
  await upsertRecord('tracks', safeId, {
    ...track,
    id: safeId,
    updatedAt: track.createdAt || new Date().toISOString(),
  });
}

export async function saveVideoAnalysisToCloud(
  _uid: string,
  analysis: VideoAnalysisResult
): Promise<void> {
  const safeId = toSafeDocId(analysis.id, 'analysis');
  const { stripped, extracted } = stripVideoAnalysisThumbnailsForStorage({
    ...analysis,
    id: safeId,
  });
  if (extracted.length > 0 && typeof indexedDB !== 'undefined') {
    void saveBlueprintThumbnailsToDb(extracted);
  }
  await upsertRecord('analyses', safeId, {
    ...stripped,
    id: safeId,
    updatedAt: analysis.analyzedAt || new Date().toISOString(),
  });
}

export async function deleteVideoAnalysisFromCloud(
  _uid: string,
  analysisId: string
): Promise<void> {
  await deleteRecord('analyses', toSafeDocId(analysisId, 'analysis'));
}

export async function saveNoteToCloud(_uid: string, note: IdeaNote): Promise<void> {
  const safeId = toSafeDocId(note.id, 'note');
  await upsertRecord('notes', safeId, {
    ...note,
    id: safeId,
    updatedAt: note.updatedAt || note.createdAt || new Date().toISOString(),
  });
}

export async function deleteNoteFromCloud(_uid: string, noteId: string): Promise<void> {
  await deleteRecord('notes', toSafeDocId(noteId, 'note'));
}

export async function saveCalendarTaskToCloud(
  _uid: string,
  task: CalendarPlanItem
): Promise<void> {
  const safeId = toSafeDocId(task.id, 'plan');
  await upsertRecord('calendarTasks', safeId, {
    ...task,
    id: safeId,
    updatedAt: task.updatedAt || task.createdAt || new Date().toISOString(),
  });
}

export async function deleteCalendarTaskFromCloud(
  _uid: string,
  taskId: string
): Promise<void> {
  await deleteRecord('calendarTasks', toSafeDocId(taskId, 'plan'));
}

export async function saveCarouselDeckToCloud(
  _uid: string,
  deck: CarouselDeck
): Promise<void> {
  const safeId = toSafeDocId(deck.id, 'cdeck');
  const sanitizedSlides = sanitizeCarouselSlides(deck.slides, deck.slides?.length || 7).map(
    (slide, idx, arr) => {
      const compactDesign = slide.design
        ? (() => {
            const clean = sanitizeSlideDesign(slide.design, slide, idx, arr.length);
            const { aiSnapshot: _omit, ...lean } = clean;
            return lean;
          })()
        : undefined;
      return {
        ...slide,
        id: toSafeDocId(slide.id || `cslide-${idx + 1}`, 'cslide'),
        slideNumber: clampInt(slide.slideNumber, 1, 15, idx + 1),
        ...(compactDesign ? { design: compactDesign } : {}),
      };
    }
  );
  const orderedSlides = applySlideOrder(sanitizedSlides, deck.slideOrder);
  const cleanDeck: CarouselDeck = {
    ...deck,
    id: safeId,
    slides: orderedSlides,
    slideOrder: deriveSlideOrder(orderedSlides),
    snapshots: sanitizeDeckSnapshots(deck.snapshots),
    updatedAt: deck.updatedAt || new Date().toISOString(),
  };
  await upsertRecord('carousels', safeId, cleanDeck as unknown as Record<string, unknown>);
}

export async function deleteCarouselDeckFromCloud(
  _uid: string,
  deckId: string
): Promise<void> {
  await deleteRecord('carousels', toSafeDocId(deckId, 'cdeck'));
}

export async function saveCarouselBlueprintToCloud(
  _uid: string,
  bp: CarouselReferenceBlueprint
): Promise<void> {
  const safeId = toSafeDocId(bp.id, 'cbp');
  await upsertRecord('carouselBlueprints', safeId, {
    ...bp,
    id: safeId,
    updatedAt: bp.createdAt || new Date().toISOString(),
  });
}

export async function saveCarouselStyleRefToCloud(
  _uid: string,
  refItem: CarouselStyleReference
): Promise<void> {
  const safeId = toSafeDocId(refItem.id, 'cref');
  await upsertRecord('carouselStyleRefs', safeId, {
    ...refItem,
    id: safeId,
    updatedAt: refItem.createdAt || new Date().toISOString(),
  });
}

export async function deleteCarouselStyleRefFromCloud(
  _uid: string,
  refId: string
): Promise<void> {
  await deleteRecord('carouselStyleRefs', toSafeDocId(refId, 'cref'));
}

export async function saveCarouselPhotoToCloud(
  _uid: string,
  photo: Omit<CarouselPhotoCloudRecord, 'updatedAt'>
): Promise<void> {
  const safeId = toSafeDocId(photo.photoId, 'cphoto');
  await cloudSqlFetch(`/api/studio-sync/media/${encodeURIComponent(safeId)}`, {
    method: 'PUT',
    body: {
      kind: 'carousel_photo',
      fileName: clampString(photo.fileName || 'slide-photo.webp', 180) || 'slide-photo.webp',
      mimeType: photo.mimeType || 'image/webp',
      width: clampInt(photo.width, 1, 8192, 1080),
      height: clampInt(photo.height, 1, 8192, 1350),
      byteSize: clampInt(photo.byteSize, 1, 10_000_000, photo.dataUrl.length),
      dataUrl: photo.dataUrl,
    },
  });
}

export async function deleteCarouselPhotoFromCloud(
  _uid: string,
  photoId: string
): Promise<void> {
  const safeId = toSafeDocId(photoId, 'cphoto');
  await cloudSqlFetch(`/api/studio-sync/media/${encodeURIComponent(safeId)}`, {
    method: 'DELETE',
  });
}

export async function saveFocusSprintToCloud(
  _uid: string,
  sprint: FocusSprintRecord
): Promise<void> {
  const safeId = toSafeDocId(sprint.id, 'sprint');
  await upsertRecord('sprints', safeId, {
    ...sprint,
    id: safeId,
    updatedAt: sprint.completedAt || new Date().toISOString(),
  });
}

export async function saveWorkspaceSettingsToCloud(
  _uid: string,
  settings: Partial<WorkspaceCloudState>
): Promise<void> {
  await cloudSqlFetch('/api/studio-sync/settings', {
    method: 'PUT',
    body: {
      payload: stripUndefinedDeep({
        ...settings,
        updatedAt: settings.updatedAt || new Date().toISOString(),
      }),
    },
  });
}

export async function saveScriptLearningToCloud(
  _uid: string,
  learning: ScriptLearningInsight
): Promise<void> {
  const safeId = toSafeDocId(learning.id, 'slearn');
  await upsertRecord('scriptLearnings', safeId, {
    ...learning,
    id: safeId,
    updatedAt: learning.updatedAt || new Date().toISOString(),
  });
}

export async function deleteScriptLearningFromCloud(
  _uid: string,
  learningId: string
): Promise<void> {
  await deleteRecord('scriptLearnings', toSafeDocId(learningId, 'slearn'));
}

export async function saveProductionBoardToCloud(
  _uid: string,
  board: ProductionBoard
): Promise<void> {
  const safeId = toSafeDocId(board.id, 'board');
  const sanitized = sanitizeProductionBoardForSync({ ...board, id: safeId });
  await upsertRecord('productionBoards', safeId, {
    ...sanitized,
    id: safeId,
    updatedAt: sanitized.updatedAt || new Date().toISOString(),
  });
}

export async function deleteProductionBoardFromCloud(
  _uid: string,
  boardId: string
): Promise<void> {
  await deleteRecord('productionBoards', toSafeDocId(boardId, 'board'));
}

export async function saveSceneLocationToCloud(
  _uid: string,
  location: SceneLocation
): Promise<void> {
  const safeId = toSafeDocId(location.id, 'sloc');
  const sanitized = sanitizeSceneLocationForSync({ ...location, id: safeId });
  await upsertRecord('sceneLocations', safeId, {
    ...sanitized,
    id: safeId,
    updatedAt: sanitized.updatedAt || new Date().toISOString(),
  });
}

export async function deleteSceneLocationFromCloud(
  _uid: string,
  locationId: string
): Promise<void> {
  await deleteRecord('sceneLocations', toSafeDocId(locationId, 'sloc'));
}

export async function saveScenePlanToCloud(_uid: string, plan: ScenePlan): Promise<void> {
  const safeId = toSafeDocId(plan.id, 'splan');
  const sanitized = sanitizeScenePlanForSync({ ...plan, id: safeId });
  await upsertRecord('scenePlans', safeId, {
    ...sanitized,
    id: safeId,
    updatedAt: sanitized.updatedAt || new Date().toISOString(),
  });
}

export async function deleteScenePlanFromCloud(_uid: string, planId: string): Promise<void> {
  await deleteRecord('scenePlans', toSafeDocId(planId, 'splan'));
}

export async function saveBrandProfileToCloud(
  _uid: string,
  brand: BrandProfile
): Promise<void> {
  const safeId = toSafeDocId(brand.id, 'brand');
  const sanitized = sanitizeBrandProfileForCloud({ ...brand, id: safeId });
  await upsertRecord('brandProfiles', safeId, sanitized as unknown as Record<string, unknown>);
}

export async function deleteBrandProfileFromCloud(
  _uid: string,
  brandId: string
): Promise<void> {
  await deleteRecord('brandProfiles', toSafeDocId(brandId, 'brand'));
}

export async function saveAiBoardToCloud(_uid: string, board: AiBoard): Promise<void> {
  const safeId = toSafeDocId(board.id, 'aiboard');
  const sanitized = sanitizeAiBoardForCloud({ ...board, id: safeId });
  await upsertRecord('aiBoards', safeId, sanitized as unknown as Record<string, unknown>);
}

export async function deleteAiBoardFromCloud(_uid: string, boardId: string): Promise<void> {
  await deleteRecord('aiBoards', toSafeDocId(boardId, 'aiboard'));
}

export async function saveVaultItemToCloud(_uid: string, item: VaultItem): Promise<void> {
  const safeId = toSafeDocId(item.id, 'vault');
  const sanitized = sanitizeVaultItemForCloud({ ...item, id: safeId });
  await upsertRecord('vaultItems', safeId, sanitized as unknown as Record<string, unknown>);
}

export async function deleteVaultItemFromCloud(_uid: string, itemId: string): Promise<void> {
  await deleteRecord('vaultItems', toSafeDocId(itemId, 'vault'));
}

export interface StudioCloudCallbacks {
  onScripts: (scripts: ScriptBlueprint[]) => void;
  onStyles: (styles: StyleDNA[]) => void;
  onBrainstorms: (sessions: BrainstormSession[]) => void;
  onChats: (threads: ChatThread[]) => void;
  onTracks: (tracks: MusicTrackRecord[]) => void;
  onAnalyses: (analyses: VideoAnalysisResult[]) => void;
  onNotes: (notes: IdeaNote[]) => void;
  onCalendarTasks: (tasks: CalendarPlanItem[]) => void;
  onCarousels: (decks: CarouselDeck[]) => void;
  onCarouselBlueprints: (blueprints: CarouselReferenceBlueprint[]) => void;
  onCarouselStyleRefs?: (refs: CarouselStyleReference[]) => void;
  onCarouselPhotos?: (photos: CarouselPhotoCloudRecord[]) => void;
  onSprints: (sprints: FocusSprintRecord[]) => void;
  onScriptLearnings: (learnings: ScriptLearningInsight[]) => void;
  onProductionBoards: (boards: ProductionBoard[]) => void;
  onSceneLocations: (locations: SceneLocation[]) => void;
  onScenePlans: (plans: ScenePlan[]) => void;
  onBrandProfiles?: (brands: BrandProfile[]) => void;
  onAiBoards?: (boards: AiBoard[]) => void;
  onVaultItems?: (items: VaultItem[]) => void;
  onCreatorProfile?: (profile: CreatorProfile | null) => void;
  onWorkspaceSettings: (settings: WorkspaceCloudState | null) => void;
  onError: (err: Error) => void;
}

interface BootstrapSnapshotResponse {
  ok: boolean;
  collections: Record<string, Array<Record<string, unknown>>>;
  settings: Record<string, unknown> | null;
  userProfile?: CreatorProfile | null;
  carouselPhotos: CarouselPhotoCloudRecord[];
  totalRecords: number;
}

function firestoreValueToPlain(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => firestoreValueToPlain(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = firestoreValueToPlain(v);
    }
    return out;
  }
  return value;
}

const LEGACY_COLLECTIONS_TO_PRESERVE = [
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
] as const;

/**
 * Preserves any legacy Firestore records (from IndexedDB cache even if Firestore quota is paused,
 * or from Firestore server when available) into Cloud SQL without deleting or overwriting newer SQL rows.
 */
async function backfillLegacyFirestoreToCloudSql(
  uid: string,
  existingBootstrap: BootstrapSnapshotResponse
): Promise<boolean> {
  const migrationKey = `mr_cloudsql_firestore_migrated_v1_${uid}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage.getItem(migrationKey) === '1') {
      return false;
    }
  } catch {
    // ignore storage read errors
  }

  const existingIdsByCollection = new Map<string, Set<string>>();
  for (const col of LEGACY_COLLECTIONS_TO_PRESERVE) {
    const list = existingBootstrap.collections?.[col] || [];
    existingIdsByCollection.set(
      col,
      new Set(list.map((item) => String(item.id || '')).filter(Boolean))
    );
  }
  const existingMediaIds = new Set(
    (existingBootstrap.carouselPhotos || []).map((p) => p.photoId).filter(Boolean)
  );

  const recordsToUpload: Array<{
    collection: string;
    recordId: string;
    payload: Record<string, unknown>;
  }> = [];
  const mediaToUpload: Array<Omit<CarouselPhotoCloudRecord, 'updatedAt'>> = [];
  let settingsToUpload: Record<string, unknown> | null = null;

  const canReadServer = !isFirestoreQuotaPausedToday();
  let hitQuota = false;

  for (const col of LEGACY_COLLECTIONS_TO_PRESERVE) {
    const colQuery = query(collection(db, 'users', uid, col), where('ownerId', '==', uid));
    let docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
    try {
      const cachedSnap = await getDocsFromCache(colQuery);
      docs = cachedSnap.docs;
    } catch {
      // ignore cache miss
    }
    if (docs.length === 0 && canReadServer && !hitQuota) {
      try {
        const serverSnap = await getDocs(colQuery);
        docs = serverSnap.docs;
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          hitQuota = true;
          pauseFirestoreForToday();
        }
      }
    }

    const existingIds = existingIdsByCollection.get(col) || new Set<string>();
    for (const d of docs) {
      if (existingIds.has(d.id)) continue;
      const plain = firestoreValueToPlain(d.data()) as Record<string, unknown>;
      if (col === 'scripts') {
        plain.studioSetup = {
          framingAndLighting: String(plain.framingAndLighting || ''),
          bRollNeeded: String(plain.bRollNeeded || ''),
        };
      } else if (col === 'productionBoards') {
        if (plain.frameGroupsJson && typeof plain.frameGroupsJson === 'string') {
          try {
            plain.frameGroups = JSON.parse(plain.frameGroupsJson);
          } catch {
            // ignore
          }
        }
        if (plain.framesJson && typeof plain.framesJson === 'string') {
          try {
            plain.frames = JSON.parse(plain.framesJson);
          } catch {
            // ignore
          }
        }
      } else if (col === 'scenePlans') {
        if (plain.shotsJson && typeof plain.shotsJson === 'string') {
          try {
            plain.shots = JSON.parse(plain.shotsJson);
          } catch {
            // ignore
          }
        }
      } else if (col === 'carousels' && Array.isArray(plain.slides)) {
        const slideOrder = Array.isArray(plain.slideOrder) ? (plain.slideOrder as string[]) : undefined;
        plain.slides = applySlideOrder(plain.slides as CarouselDeck['slides'], slideOrder);
      }
      recordsToUpload.push({
        collection: col,
        recordId: d.id,
        payload: { ...plain, id: d.id },
      });
    }
  }

  // Legacy carousel photos
  const photosQuery = query(collection(db, 'users', uid, 'carouselPhotos'), where('ownerId', '==', uid));
  let photoDocs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
  try {
    const cachedPhotos = await getDocsFromCache(photosQuery);
    photoDocs = cachedPhotos.docs;
  } catch {
    // ignore
  }
  if (photoDocs.length === 0 && canReadServer && !hitQuota) {
    try {
      const serverPhotos = await getDocs(photosQuery);
      photoDocs = serverPhotos.docs;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        hitQuota = true;
        pauseFirestoreForToday();
      }
    }
  }
  for (const d of photoDocs) {
    const data = firestoreValueToPlain(d.data()) as Record<string, unknown>;
    const photoId = String(data.photoId || d.id);
    if (existingMediaIds.has(photoId)) continue;
    const dataUrl = String(data.dataUrl || '');
    if (!dataUrl.startsWith('data:image/')) continue;
    mediaToUpload.push({
      photoId,
      fileName: String(data.fileName || 'slide-photo.webp'),
      mimeType:
        data.mimeType === 'image/jpeg' || data.mimeType === 'image/png'
          ? data.mimeType
          : 'image/webp',
      width: Number(data.width) || 1080,
      height: Number(data.height) || 1350,
      byteSize: Number(data.byteSize) || dataUrl.length,
      dataUrl,
    });
  }

  // Legacy workspace settings
  if (!existingBootstrap.settings) {
    const settingsRef = doc(db, 'users', uid, 'settings', 'workspace');
    let rawSettings: Record<string, unknown> | null = null;
    try {
      const cached = await getDocFromCache(settingsRef);
      if (cached.exists()) {
        rawSettings = firestoreValueToPlain(cached.data()) as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
    if (!rawSettings && canReadServer && !hitQuota) {
      try {
        const snap = await getDoc(settingsRef);
        if (snap.exists()) {
          rawSettings = firestoreValueToPlain(snap.data()) as Record<string, unknown>;
        }
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          hitQuota = true;
          pauseFirestoreForToday();
        }
      }
    }
    if (rawSettings) {
      settingsToUpload = {
        productionSettings: sanitizeProductionSettings({
          videosDone: Number(rawSettings.videosDone ?? 0),
          videoGoalTarget: Number(rawSettings.videoGoalTarget ?? 30),
          seriesModeEnabled: Boolean(rawSettings.seriesModeEnabled),
          seriesTotal: Number(rawSettings.seriesTotal ?? 30),
        }),
        activeStyleId: String(rawSettings.activeStyleId || ''),
        activeScriptId: String(rawSettings.activeScriptId || ''),
        activeCarouselDeckId: String(rawSettings.activeCarouselDeckId || ''),
        ultraEcoMode:
          typeof rawSettings.ultraEcoMode === 'boolean' ? rawSettings.ultraEcoMode : true,
        ...(rawSettings.reasoningLevel ? { reasoningLevel: rawSettings.reasoningLevel } : {}),
        browserAlertsEnabled: Boolean(rawSettings.browserAlertsEnabled),
        autoDocSyncEnabled: Boolean(rawSettings.autoDocSyncEnabled),
        autoImageSyncEnabled: rawSettings.autoImageSyncEnabled !== false,
        carouselFavorites: sanitizeCarouselFavorites({
          fonts: rawSettings.favoriteFonts,
          colorCombos: rawSettings.favoriteColorCombos,
          stylePresets: rawSettings.favoriteStylePresets,
        }),
        lastActivity: (rawSettings.lastActivity as ResumeActivityRecord | null) ?? null,
        exportHistory: Array.isArray(rawSettings.exportHistory) ? rawSettings.exportHistory : [],
        updatedAt: String(rawSettings.updatedAt || new Date().toISOString()),
      };
    }
  }

  let uploadedAny = false;
  if (recordsToUpload.length > 0 || mediaToUpload.length > 0 || settingsToUpload) {
    // Upload in bounded chunks so big workspaces migrate reliably
    for (let i = 0; i < recordsToUpload.length; i += 200) {
      await cloudSqlFetch('/api/studio-sync/batch-upsert', {
        method: 'POST',
        body: {
          records: recordsToUpload.slice(i, i + 200),
        },
      });
      uploadedAny = true;
    }
    for (let i = 0; i < mediaToUpload.length; i += 15) {
      await cloudSqlFetch('/api/studio-sync/batch-upsert', {
        method: 'POST',
        body: {
          media: mediaToUpload.slice(i, i + 15),
        },
      });
      uploadedAny = true;
    }
    if (settingsToUpload) {
      await cloudSqlFetch('/api/studio-sync/batch-upsert', {
        method: 'POST',
        body: {
          settings: settingsToUpload,
        },
      });
      uploadedAny = true;
    }
  }

  if (!hitQuota) {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(migrationKey, '1');
      }
    } catch {
      // ignore
    }
  }

  return uploadedAny;
}

function normalizeWorkspaceSettings(
  data: Record<string, unknown> | null
): WorkspaceCloudState | null {
  if (!data || typeof data !== 'object') return null;
  if (data.productionSettings && typeof data.productionSettings === 'object') {
    const ps = data.productionSettings as Record<string, unknown>;
    return {
      productionSettings: sanitizeProductionSettings({
        videosDone: Number(ps.videosDone ?? 0),
        videoGoalTarget: Number(ps.videoGoalTarget ?? 30),
        seriesModeEnabled: Boolean(ps.seriesModeEnabled),
        seriesTotal: Number(ps.seriesTotal ?? 30),
        ...(typeof ps.cameraGear === 'string' ? { cameraGear: ps.cameraGear } : {}),
        ...(typeof ps.gravityMasterPrompt === 'string'
          ? { gravityMasterPrompt: ps.gravityMasterPrompt }
          : {}),
      }),
      activeStyleId: String(data.activeStyleId || ''),
      activeScriptId: String(data.activeScriptId || ''),
      activeCarouselDeckId: String(data.activeCarouselDeckId || ''),
      ultraEcoMode: typeof data.ultraEcoMode === 'boolean' ? data.ultraEcoMode : true,
      ...(data.reasoningLevel === 'LOW' ||
      data.reasoningLevel === 'MEDIUM' ||
      data.reasoningLevel === 'HIGH'
        ? { reasoningLevel: data.reasoningLevel as ReasoningLevel }
        : {}),
      browserAlertsEnabled: Boolean(data.browserAlertsEnabled),
      autoDocSyncEnabled: Boolean(data.autoDocSyncEnabled),
      autoImageSyncEnabled: data.autoImageSyncEnabled !== false,
      carouselFavorites: sanitizeCarouselFavorites(
        data.carouselFavorites as Partial<CarouselFavorites> | undefined
      ),
      ...(data.creatorMemory
        ? { creatorMemory: sanitizeCreatorMemoryStore(data.creatorMemory) }
        : {}),
      lastActivity: (data.lastActivity as ResumeActivityRecord | null) ?? null,
      exportHistory: Array.isArray(data.exportHistory)
        ? (data.exportHistory as GoogleDocExportResult[])
        : [],
      updatedAt: String(data.updatedAt || new Date().toISOString()),
    };
  }
  return {
    productionSettings: sanitizeProductionSettings({
      videosDone: Number(data.videosDone ?? 0),
      videoGoalTarget: Number(data.videoGoalTarget ?? 30),
      seriesModeEnabled: Boolean(data.seriesModeEnabled),
      seriesTotal: Number(data.seriesTotal ?? 30),
      ...(typeof data.cameraGear === 'string' ? { cameraGear: data.cameraGear } : {}),
      ...(typeof data.gravityMasterPrompt === 'string'
        ? { gravityMasterPrompt: data.gravityMasterPrompt }
        : {}),
    }),
    activeStyleId: String(data.activeStyleId || ''),
    activeScriptId: String(data.activeScriptId || ''),
    activeCarouselDeckId: String(data.activeCarouselDeckId || ''),
    ultraEcoMode: typeof data.ultraEcoMode === 'boolean' ? data.ultraEcoMode : true,
    ...(data.reasoningLevel === 'LOW' ||
    data.reasoningLevel === 'MEDIUM' ||
    data.reasoningLevel === 'HIGH'
      ? { reasoningLevel: data.reasoningLevel as ReasoningLevel }
      : {}),
    browserAlertsEnabled: Boolean(data.browserAlertsEnabled),
    autoDocSyncEnabled: Boolean(data.autoDocSyncEnabled),
    autoImageSyncEnabled: data.autoImageSyncEnabled !== false,
    carouselFavorites: sanitizeCarouselFavorites({
      fonts: data.favoriteFonts as string[] | undefined,
      colorCombos: data.favoriteColorCombos as string[] | undefined,
      stylePresets: data.favoriteStylePresets as string[] | undefined,
    }),
    ...(data.creatorMemory
      ? { creatorMemory: sanitizeCreatorMemoryStore(data.creatorMemory) }
      : {}),
    lastActivity: (data.lastActivity as ResumeActivityRecord | null) ?? null,
    exportHistory: Array.isArray(data.exportHistory)
      ? (data.exportHistory as GoogleDocExportResult[])
      : [],
    updatedAt: String(data.updatedAt || new Date().toISOString()),
  };
}

export function subscribeToUserCloudData(
  uid: string,
  callbacks: StudioCloudCallbacks
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let reconnectAttempt = 0;

  let currentSnapshot: BootstrapSnapshotResponse = {
    ok: true,
    collections: {
      scripts: [],
      styles: [],
      brainstorms: [],
      chats: [],
      tracks: [],
      analyses: [],
      notes: [],
      calendarTasks: [],
      carousels: [],
      carouselBlueprints: [],
      carouselStyleRefs: [],
      sprints: [],
      scriptLearnings: [],
      productionBoards: [],
      sceneLocations: [],
      scenePlans: [],
      brandProfiles: [],
      aiBoards: [],
      vaultItems: [],
    },
    settings: null,
    carouselPhotos: [],
    totalRecords: 0,
  };

  const emitCollection = (col: string) => {
    const rawList = currentSnapshot.collections[col] || [];
    switch (col) {
      case 'scripts':
        callbacks.onScripts(rawList as unknown as ScriptBlueprint[]);
        break;
      case 'styles':
        callbacks.onStyles(rawList as unknown as StyleDNA[]);
        break;
      case 'brainstorms':
        callbacks.onBrainstorms(rawList as unknown as BrainstormSession[]);
        break;
      case 'chats':
        callbacks.onChats(rawList as unknown as ChatThread[]);
        break;
      case 'tracks':
        callbacks.onTracks(rawList as unknown as MusicTrackRecord[]);
        break;
      case 'analyses':
        callbacks.onAnalyses(rawList as unknown as VideoAnalysisResult[]);
        break;
      case 'notes':
        callbacks.onNotes(rawList as unknown as IdeaNote[]);
        break;
      case 'calendarTasks':
        callbacks.onCalendarTasks(rawList as unknown as CalendarPlanItem[]);
        break;
      case 'carousels':
        callbacks.onCarousels(rawList as unknown as CarouselDeck[]);
        break;
      case 'carouselBlueprints':
        callbacks.onCarouselBlueprints(rawList as unknown as CarouselReferenceBlueprint[]);
        break;
      case 'carouselStyleRefs':
        callbacks.onCarouselStyleRefs?.(rawList as unknown as CarouselStyleReference[]);
        break;
      case 'sprints':
        callbacks.onSprints(rawList as unknown as FocusSprintRecord[]);
        break;
      case 'scriptLearnings':
        callbacks.onScriptLearnings(rawList as unknown as ScriptLearningInsight[]);
        break;
      case 'productionBoards':
        callbacks.onProductionBoards(rawList as unknown as ProductionBoard[]);
        break;
      case 'sceneLocations':
        callbacks.onSceneLocations(rawList as unknown as SceneLocation[]);
        break;
      case 'scenePlans':
        callbacks.onScenePlans(rawList as unknown as ScenePlan[]);
        break;
      case 'brandProfiles':
        callbacks.onBrandProfiles?.(
          rawList.map((b) => sanitizeBrandProfileForCloud(b as unknown as BrandProfile))
        );
        break;
      case 'aiBoards':
        callbacks.onAiBoards?.(
          rawList.map((b) => sanitizeAiBoardForCloud(b as unknown as AiBoard))
        );
        break;
      case 'vaultItems':
        callbacks.onVaultItems?.(
          rawList.map((v) => sanitizeVaultItemForCloud(v as unknown as VaultItem))
        );
        break;
    }
  };

  const emitAll = (snap: BootstrapSnapshotResponse) => {
    currentSnapshot = snap;
    for (const col of LEGACY_COLLECTIONS_TO_PRESERVE) {
      emitCollection(col);
    }
    callbacks.onWorkspaceSettings(normalizeWorkspaceSettings(snap.settings));
    callbacks.onCreatorProfile?.(
      snap.userProfile ? sanitizeCreatorProfilePayload(snap.userProfile) : null
    );
    callbacks.onCarouselPhotos?.(snap.carouselPhotos || []);
  };

  const fetchBootstrap = async (runLegacyMigration: boolean) => {
    if (closed) return;
    let snap = await cloudSqlFetch<BootstrapSnapshotResponse>('/api/studio-sync/bootstrap');
    if (closed) return;
    if (runLegacyMigration) {
      const migrated = await backfillLegacyFirestoreToCloudSql(uid, snap).catch(() => false);
      if (migrated && !closed) {
        snap = await cloudSqlFetch<BootstrapSnapshotResponse>('/api/studio-sync/bootstrap');
      }
    }
    if (!closed) {
      emitAll(snap);
    }
  };

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const connectWebSocket = async () => {
    if (closed) return;
    try {
      const token = await getAuthToken();
      if (closed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/ws/studio-sync?clientId=${encodeURIComponent(
          STUDIO_CLIENT_ID
        )}`
      );
      ws = socket;

      socket.onopen = () => {
        reconnectAttempt = 0;
        socket.send(JSON.stringify({ type: 'auth', token }));
        if (pingTimer !== null) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      socket.onmessage = (event) => {
        if (closed) return;
        try {
          const msg = JSON.parse(String(event.data || '{}')) as {
            type?: string;
            collection?: string;
            recordId?: string;
            payload?: Record<string, unknown>;
            profile?: CreatorProfile;
            media?: CarouselPhotoCloudRecord;
            mediaId?: string;
          };
          if (msg.type === 'sync:refresh') {
            void fetchBootstrap(false).catch(() => {});
            return;
          }
          if (msg.type === 'profile:upsert' && msg.profile) {
            const sanitized = sanitizeCreatorProfilePayload(msg.profile);
            currentSnapshot.userProfile = sanitized;
            callbacks.onCreatorProfile?.(sanitized);
            return;
          }
          if (msg.type === 'record:upsert' && msg.collection && msg.recordId && msg.payload) {
            const list = currentSnapshot.collections[msg.collection] || [];
            const idx = list.findIndex((item) => String(item.id || '') === msg.recordId);
            const nextList =
              idx >= 0
                ? list.map((item, i) => (i === idx ? msg.payload! : item))
                : [msg.payload, ...list];
            currentSnapshot.collections[msg.collection] = nextList;
            emitCollection(msg.collection);
            return;
          }
          if (msg.type === 'record:delete' && msg.collection && msg.recordId) {
            const list = currentSnapshot.collections[msg.collection] || [];
            currentSnapshot.collections[msg.collection] = list.filter(
              (item) => String(item.id || '') !== msg.recordId
            );
            emitCollection(msg.collection);
            return;
          }
          if (msg.type === 'settings:upsert' && msg.payload) {
            currentSnapshot.settings = msg.payload;
            callbacks.onWorkspaceSettings(normalizeWorkspaceSettings(msg.payload));
            return;
          }
          if (msg.type === 'media:upsert' && msg.media) {
            const idx = currentSnapshot.carouselPhotos.findIndex(
              (p) => p.photoId === msg.media!.photoId
            );
            currentSnapshot.carouselPhotos =
              idx >= 0
                ? currentSnapshot.carouselPhotos.map((p, i) => (i === idx ? msg.media! : p))
                : [msg.media, ...currentSnapshot.carouselPhotos];
            callbacks.onCarouselPhotos?.(currentSnapshot.carouselPhotos);
            return;
          }
          if (msg.type === 'media:delete' && msg.mediaId) {
            currentSnapshot.carouselPhotos = currentSnapshot.carouselPhotos.filter(
              (p) => p.photoId !== msg.mediaId
            );
            callbacks.onCarouselPhotos?.(currentSnapshot.carouselPhotos);
          }
        } catch {
          // ignore malformed sync message
        }
      };

      socket.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (closed) return;
        const delayMs = Math.min(15_000, 1200 * Math.pow(1.6, reconnectAttempt++));
        reconnectTimer = window.setTimeout(() => {
          if (closed) return;
          void fetchBootstrap(false).catch(() => {});
          void connectWebSocket();
        }, delayMs);
      };

      socket.onerror = () => {
        // handled via onclose reconnect
      };
    } catch {
      if (!closed) {
        const delayMs = Math.min(15_000, 2000 * Math.pow(1.5, reconnectAttempt++));
        reconnectTimer = window.setTimeout(() => {
          void connectWebSocket();
        }, delayMs);
      }
    }
  };

  void fetchBootstrap(true)
    .then(() => connectWebSocket())
    .catch((err) => {
      if (!closed) {
        callbacks.onError(
          err instanceof Error ? err : new Error('Failed to connect to Cloud SQL sync.')
        );
      }
    });

  return () => {
    closed = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore close error
      }
      ws = null;
    }
  };
}
