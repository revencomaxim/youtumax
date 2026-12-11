import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  Timestamp,
  type DocumentReference,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  db,
  handleFirestoreError,
  isFirestoreQuotaError,
  isFirestoreQuotaPausedToday,
  OperationType,
  pauseFirestoreForToday,
} from './firebase';
import type {
  InstagramReelContextRecord,
  InstagramReelContextSource,
} from '../utils/instagramPulseUtils';
import {
  BrainstormSession,
  CalendarPlanItem,
  CarouselPhotoCloudRecord,
  ChatModelId,
  ChatThread,
  DirectorRolePreset,
  FocusSprintRecord,
  GoogleDocExportResult,
  IdeaNote,
  IdeaNoteCategory,
  IdeaNoteStatus,
  MusicModelId,
  MusicTrackRecord,
  NoteCaptureDevice,
  ProductionBoard,
  ProductionSettings,
  ProductionStage,
  ReasoningLevel,
  ResumeActivityRecord,
  SceneLocation,
  ScenePlan,
  ScriptBlueprint,
  ScriptLearningInsight,
  ScriptPerformanceLog,
  StyleDNA,
  TextHookOption,
  VideoAnalysisResult,
} from '../types/script';
import {
  BOARD_PAYLOAD_SAFE_MAX_BYTES,
  estimateBoardPayloadBytes,
  sanitizeProductionBoardForSync,
} from '../utils/storyboardUtils';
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
  CarouselAspectRatio,
  CarouselSlideTransition,
  CarouselStyleReference,
  applySlideOrder,
  deriveSlideOrder,
  isValidCarouselTransition,
  sanitizeSlideDesign,
} from '../utils/carouselPhotoUtils';
import { normalizeCaptureDevice } from '../utils/deviceUtils';
import { normalizeNotePriority, sanitizeNoteHashtags } from '../utils/notesUtils';
import {
  isValidDateKey,
  normalizeCalendarCategory,
  toLocalDateKey,
} from '../utils/plannerUtils';
import {
  isValidProductionStage,
  normalizePerformanceOutcome,
  sanitizeProductionSettings,
} from '../utils/workflowUtils';
import { AiBoard, BrandProfile, VaultItem } from '../types/aiBoard';
import {
  sanitizeAiBoardForCloud,
  sanitizeBrandProfileForCloud,
  sanitizeVaultItemForCloud,
} from '../utils/aiBoardUtils';

const SAFE_ID_RE = /^[a-zA-Z0-9_\-]+$/;

function toSafeDocId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 120);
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

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return new Date().toISOString();
}

function stripUndefinedForFirestore<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedForFirestore(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    // Preserve Firestore FieldValue / Timestamp / Date instances untouched
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedForFirestore(v);
      }
    }
    return out as T;
  }
  return value;
}

const knownExistingDocPaths = new Set<string>();
const syncedProfileSignatureByUid = new Map<string, string>();

function markSnapshotDocsKnown(collectionPath: string, docIds: string[]): void {
  for (const id of docIds) {
    knownExistingDocPaths.add(`${collectionPath}/${id}`);
  }
}

async function upsertOwnerDoc(
  ref: DocumentReference,
  path: string,
  uid: string,
  baseFields: Record<string, unknown>,
  options?: { omitOwnerIdOnCreate?: boolean }
): Promise<void> {
  const safeFields = stripUndefinedForFirestore(baseFields);

  const tryUpdate = async (): Promise<boolean> => {
    try {
      await updateDoc(ref, safeFields);
      knownExistingDocPaths.add(path);
      return true;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code).toLowerCase()
          : '';
      if (code.includes('not-found')) {
        knownExistingDocPaths.delete(path);
        return false;
      }
      throw err;
    }
  };

  if (knownExistingDocPaths.has(path)) {
    if (await tryUpdate()) return;
  }

  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists()) {
      knownExistingDocPaths.add(path);
      if (await tryUpdate()) return;
    }
  } catch {
    // Cache miss is expected on fresh documents — fall through safely
  }

  const snap = await getDoc(ref);
  if (snap.exists()) {
    knownExistingDocPaths.add(path);
    await updateDoc(ref, safeFields);
  } else {
    const createPayload = options?.omitOwnerIdOnCreate
      ? { ...safeFields, createdAt: serverTimestamp() }
      : { ownerId: uid, ...safeFields, createdAt: serverTimestamp() };
    await setDoc(ref, createPayload);
    knownExistingDocPaths.add(path);
  }
}

async function deleteOwnerDoc(ref: DocumentReference): Promise<void> {
  knownExistingDocPaths.delete(ref.path);
  await deleteDoc(ref);
}

export async function syncUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = clampString(user.displayName || 'Creator', 120);
  const photoURL = clampString(user.photoURL || '', 500);
  const signature = `${user.uid}|${displayName}|${photoURL}`;
  if (syncedProfileSignatureByUid.get(user.uid) === signature) {
    return;
  }

  try {
    // Check IndexedDB cache first to avoid wasting a server read/write when profile didn't change
    try {
      const cached = await getDocFromCache(ref);
      if (cached.exists()) {
        knownExistingDocPaths.add(path);
        const data = cached.data();
        if (data.displayName === displayName && data.photoURL === photoURL) {
          syncedProfileSignatureByUid.set(user.uid, signature);
          return;
        }
        await updateDoc(ref, {
          displayName,
          photoURL,
          updatedAt: serverTimestamp(),
        });
        syncedProfileSignatureByUid.set(user.uid, signature);
        return;
      }
    } catch {
      // Cache miss — fall back to single getDoc
    }

    const snap = await getDoc(ref);
    if (snap.exists()) {
      knownExistingDocPaths.add(path);
      const data = snap.data();
      if (data.displayName !== displayName || data.photoURL !== photoURL) {
        await updateDoc(ref, {
          displayName,
          photoURL,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownExistingDocPaths.add(path);
    }
    syncedProfileSignatureByUid.set(user.uid, signature);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveScriptToCloud(uid: string, script: ScriptBlueprint): Promise<void> {
  const safeId = toSafeDocId(script.id, 'script');
  const path = `users/${uid}/scripts/${safeId}`;
  const ref = doc(db, 'users', uid, 'scripts', safeId);

  const validSource =
    script.source === 'reference' || script.source === 'generated' || script.source === 'custom'
      ? script.source
      : 'custom';

  const baseFields = {
    dayNumber: clampInt(script.dayNumber, 1, 999, 31),
    seriesTotal: clampInt(script.seriesTotal, 1, 999, 30),
    title: clampString(script.title, 200),
    subtitle: clampString(script.subtitle, 240),
    category: clampString(script.category || 'Custom Production', 100),
    targetLength: clampString(script.targetLength || '~36 seconds', 60),
    goal: clampString(script.goal, 1000),
    framingAndLighting: clampString(script.studioSetup?.framingAndLighting, 2000),
    bRollNeeded: clampString(script.studioSetup?.bRollNeeded, 3000),
    timeline: (script.timeline || []).slice(0, 20).map((b, idx) => ({
      id: toSafeDocId(b.id || `b-${idx}`, 'beat'),
      timeSegment: clampString(b.timeSegment, 40),
      section: clampString(b.section, 80),
      visualCue: clampString(b.visualCue, 1000),
      onScreenText: clampString(b.onScreenText, 120),
      spokenScript: clampString(b.spokenScript, 1500),
    })),
    textHooks: (script.textHooks || []).slice(0, 12).map((h, idx) => ({
      id: toSafeDocId(h.id || `hook-${idx}`, 'hook'),
      style: clampString(h.style || 'simple', 24),
      label: clampString(h.label || 'Hook', 40),
      text: clampString(h.text, 140),
    })),
    caption: clampString(script.caption, 4000),
    source: validSource,
    ...(isValidProductionStage(script.productionStage)
      ? { productionStage: script.productionStage }
      : {}),
    ...(script.performanceLog
      ? {
          performanceLog: {
            ...(typeof script.performanceLog.views === 'number' &&
            Number.isFinite(script.performanceLog.views) &&
            script.performanceLog.views >= 0
              ? { views: clampInt(script.performanceLog.views, 0, 1_000_000_000, 0) }
              : {}),
            ...(typeof script.performanceLog.saves === 'number' &&
            Number.isFinite(script.performanceLog.saves) &&
            script.performanceLog.saves >= 0
              ? { saves: clampInt(script.performanceLog.saves, 0, 1_000_000_000, 0) }
              : {}),
            ...(typeof script.performanceLog.followersGained === 'number' &&
            Number.isFinite(script.performanceLog.followersGained) &&
            script.performanceLog.followersGained >= 0
              ? {
                  followersGained: clampInt(
                    script.performanceLog.followersGained,
                    0,
                    100_000_000,
                    0
                  ),
                }
              : {}),
            outcome: normalizePerformanceOutcome(script.performanceLog.outcome),
            lesson: clampString(script.performanceLog.lesson, 400),
            loggedAt: clampString(
              script.performanceLog.loggedAt || new Date().toISOString(),
              40
            ),
          },
        }
      : {}),
    ...(script.googleDocId ? { googleDocId: clampString(script.googleDocId, 180) } : {}),
    ...(script.googleDocUrl ? { googleDocUrl: clampString(script.googleDocUrl, 500) } : {}),
    ...(script.googleDocSyncMode === 'dedicated' || script.googleDocSyncMode === 'appended'
      ? { googleDocSyncMode: script.googleDocSyncMode }
      : {}),
    ...(script.googleDocSyncedAt
      ? { googleDocSyncedAt: clampString(script.googleDocSyncedAt, 60) }
      : {}),
    ...(typeof script.autoDocSync === 'boolean' ? { autoDocSync: script.autoDocSync } : {}),
    archived: Boolean(script.archived),
    archivedAt: script.archived
      ? clampString(script.archivedAt || new Date().toISOString(), 60)
      : '',
    isFavorite: Boolean(script.isFavorite),
    favoritedAt: script.isFavorite
      ? clampString(script.favoritedAt || new Date().toISOString(), 60)
      : '',
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteScriptFromCloud(uid: string, scriptId: string): Promise<void> {
  const safeId = toSafeDocId(scriptId, 'script');
  const path = `users/${uid}/scripts/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'scripts', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveStyleToCloud(uid: string, style: StyleDNA): Promise<void> {
  const safeId = toSafeDocId(style.id, 'style');
  const path = `users/${uid}/styles/${safeId}`;
  const ref = doc(db, 'users', uid, 'styles', safeId);

  const baseFields = {
    name: clampString(style.name || 'Custom Style', 160) || 'Custom Style',
    sourceLabel: clampString(style.sourceLabel, 160),
    voiceTone: clampString(style.voiceTone, 1200),
    pacingFormula: clampString(style.pacingFormula, 1200),
    hookPattern: clampString(style.hookPattern, 1200),
    visualSignature: clampString(style.visualSignature, 1200),
    captionFormula: clampString(style.captionFormula, 1200),
    defaultFraming: clampString(style.defaultFraming, 1000),
    targetDurationSeconds: clampInt(style.targetDurationSeconds, 5, 600, 36),
    targetWordRange: [
      clampInt(style.targetWordRange?.[0], 10, 2000, 90),
      clampInt(style.targetWordRange?.[1], 10, 2000, 120),
    ],
    beatStructure: (style.beatStructure || []).slice(0, 12).map((b) => ({
      timeSegment: clampString(b.timeSegment, 40),
      section: clampString(b.section, 80),
      purpose: clampString(b.purpose, 400),
    })),
    signaturePhrases: (style.signaturePhrases || [])
      .slice(0, 12)
      .map((p) => clampString(p, 160))
      .filter(Boolean),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBrainstormToCloud(
  uid: string,
  session: BrainstormSession
): Promise<void> {
  const safeId = toSafeDocId(session.id, 'session');
  const path = `users/${uid}/brainstorms/${safeId}`;
  const ref = doc(db, 'users', uid, 'brainstorms', safeId);

  const baseFields = {
    rawThought: clampString(session.rawThought, 4000),
    niche: clampString(session.niche, 200),
    targetDurationSeconds: clampInt(session.targetDurationSeconds, 10, 300, 40),
    ...(typeof session.seriesDay === 'number' && Number.isFinite(session.seriesDay)
      ? { seriesDay: clampInt(session.seriesDay, 1, 999, 1) }
      : {}),
    ...(typeof session.seriesTotal === 'number' && Number.isFinite(session.seriesTotal)
      ? { seriesTotal: clampInt(session.seriesTotal, 1, 999, 30) }
      : {}),
    questions: (session.questions || []).slice(0, 16).map((q, idx) => ({
      id: toSafeDocId(q.id || `q-${idx}`, 'q'),
      category: clampString(q.category, 80),
      question: clampString(q.question, 400),
      whyItMatters: clampString(q.whyItMatters, 400),
      placeholder: clampString(q.placeholder, 400),
      answer: clampString(q.answer, 1500),
    })),
    ideas: (session.ideas || []).slice(0, 8).map((idea, idx) => ({
      id: toSafeDocId(idea.id || `idea-${idx}`, 'idea'),
      ...(typeof idea.dayNumber === 'number' && Number.isFinite(idea.dayNumber)
        ? { dayNumber: clampInt(idea.dayNumber, 1, 999, 1) }
        : {}),
      title: clampString(idea.title, 200),
      subtitle: clampString(idea.subtitle, 240),
      contrarianAngle: clampString(idea.contrarianAngle, 800),
      visualHookConcept: clampString(idea.visualHookConcept, 800),
      secretSauceTwist: clampString(idea.secretSauceTwist, 800),
      whyOriginal: clampString(idea.whyOriginal, 800),
      nextDayBridge: clampString(idea.nextDayBridge, 500),
      targetLength: clampString(idea.targetLength, 60),
    })),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveChatThreadToCloud(uid: string, thread: ChatThread): Promise<void> {
  const safeId = toSafeDocId(thread.id, 'chat');
  const path = `users/${uid}/chats/${safeId}`;
  const ref = doc(db, 'users', uid, 'chats', safeId);

  const validModel: ChatModelId = 'gemini-4-hydrogen';

  const baseFields = {
    title: clampString(thread.title || 'Director Chat', 160) || 'Director Chat',
    model: validModel,
    rolePreset: clampString(thread.rolePreset || 'script-director', 60) || 'script-director',
    messages: (thread.messages || []).slice(-60).map((m, idx) => ({
      id: toSafeDocId(m.id || `m-${idx}`, 'm'),
      role: m.role === 'model' ? 'model' : 'user',
      text: clampString(m.text, 6000),
      model: validModel,
      createdAt: clampString(m.createdAt || new Date().toISOString(), 60),
    })),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteChatThreadFromCloud(uid: string, chatId: string): Promise<void> {
  const safeId = toSafeDocId(chatId, 'chat');
  const path = `users/${uid}/chats/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'chats', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveMusicTrackToCloud(
  uid: string,
  track: MusicTrackRecord
): Promise<void> {
  const safeId = toSafeDocId(track.id, 'track');
  const path = `users/${uid}/tracks/${safeId}`;
  const ref = doc(db, 'users', uid, 'tracks', safeId);

  const validModel: MusicModelId = 'gemini-4-hydrogen';

  const sanitizedBlueprint = track.blueprint
    ? {
        bpm: clampInt(track.blueprint.bpm, 30, 260, 110),
        musicalKey: clampString(track.blueprint.musicalKey, 60),
        genreStyle: clampString(track.blueprint.genreStyle, 120),
        durationSeconds: clampInt(track.blueprint.durationSeconds, 5, 600, 40),
        instrumentLayers: (track.blueprint.instrumentLayers || [])
          .slice(0, 16)
          .map((item) => clampString(item, 120))
          .filter(Boolean),
        mixGuide: clampString(track.blueprint.mixGuide, 1200),
        royaltyFreeSearchTerms: (track.blueprint.royaltyFreeSearchTerms || [])
          .slice(0, 12)
          .map((item) => clampString(item, 120))
          .filter(Boolean),
        beatCues: (track.blueprint.beatCues || []).slice(0, 24).map((cue) => ({
          timestamp: clampString(cue.timestamp, 40),
          section: clampString(cue.section, 80),
          energyLevel: clampString(cue.energyLevel, 60),
          sfxLayer: clampString(cue.sfxLayer, 200),
          editCue: clampString(cue.editCue, 240),
        })),
        // Firestore forbids nested arrays (number[][]); encode chords as array of maps
        ...(Array.isArray(track.blueprint.synthChordMidi) && track.blueprint.synthChordMidi.length > 0
          ? {
              synthChordSets: track.blueprint.synthChordMidi.slice(0, 16).map((chord) => ({
                notes: Array.isArray(chord)
                  ? chord
                      .slice(0, 8)
                      .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
                      .map((n) => clampInt(n, 0, 127, 60))
                  : [],
              })),
            }
          : {}),
      }
    : undefined;

  const baseFields = {
    title: clampString(track.title || 'Untitled Track', 160) || 'Untitled Track',
    prompt: clampString(track.prompt || 'Cinematic instrumental', 2000) || 'Cinematic instrumental',
    model: validModel,
    mood: clampString(track.mood, 80),
    lyrics: clampString(track.lyrics, 4000),
    ...(sanitizedBlueprint ? { blueprint: sanitizedBlueprint } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveVideoAnalysisToCloud(
  uid: string,
  analysis: VideoAnalysisResult
): Promise<void> {
  const safeId = toSafeDocId(analysis.id, 'analysis');
  const path = `users/${uid}/analyses/${safeId}`;
  const ref = doc(db, 'users', uid, 'analyses', safeId);

  const baseFields = {
    fileName: clampString(analysis.fileName || 'reference-video.mp4', 200) || 'reference-video.mp4',
    analyzedAt: clampString(analysis.analyzedAt || new Date().toISOString(), 60),
    summary: clampString(analysis.summary, 3000),
    estimatedDuration: clampString(analysis.estimatedDuration, 60),
    overallScoreWhyItWorked: clampString(analysis.overallScoreWhyItWorked, 3000),
    hookDeconstruction: {
      visualHook: clampString(analysis.hookDeconstruction?.visualHook, 1200),
      spokenHook: clampString(analysis.hookDeconstruction?.spokenHook, 1200),
      onScreenTextStyle: clampString(analysis.hookDeconstruction?.onScreenTextStyle, 1200),
      audioAndSfxHook: clampString(analysis.hookDeconstruction?.audioAndSfxHook, 1200),
    },
    pacingAndEditing: {
      averageCutCadence: clampString(analysis.pacingAndEditing?.averageCutCadence, 1200),
      bRollRatio: clampString(analysis.pacingAndEditing?.bRollRatio, 1200),
      cameraAndLighting: clampString(analysis.pacingAndEditing?.cameraAndLighting, 1200),
      soundDesignAndMusic: clampString(analysis.pacingAndEditing?.soundDesignAndMusic, 1200),
      retentionTriggers: (analysis.pacingAndEditing?.retentionTriggers || [])
        .slice(0, 16)
        .map((t) => clampString(t, 400))
        .filter(Boolean),
    },
    shotByShot: (analysis.shotByShot || []).slice(0, 40).map((s) => ({
      timestamp: clampString(s.timestamp, 40),
      shotType: clampString(s.shotType, 80),
      visualDetail: clampString(s.visualDetail, 600),
      audioAndText: clampString(s.audioAndText, 600),
      retentionPurpose: clampString(s.retentionPurpose, 600),
    })),
    brandAdaptationChecklist: (analysis.brandAdaptationChecklist || []).slice(0, 20).map((c) => ({
      elementFromVideo: clampString(c.elementFromVideo, 600),
      howToApplyToRevencoFilm: clampString(c.howToApplyToRevencoFilm, 800),
    })),
    adaptedIdeas: (analysis.adaptedIdeas || []).slice(0, 8).map((idea, idx) => ({
      id: toSafeDocId(idea.id || `adapted-${idx}`, 'idea'),
      title: clampString(idea.title, 200),
      subtitle: clampString(idea.subtitle, 240),
      contrarianAngle: clampString(idea.contrarianAngle, 800),
      visualHookConcept: clampString(idea.visualHookConcept, 800),
      secretSauceTwist: clampString(idea.secretSauceTwist, 800),
      whyOriginal: clampString(idea.whyOriginal, 800),
      nextDayBridge: clampString(idea.nextDayBridge, 500),
      targetLength: clampString(idea.targetLength, 60),
    })),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteVideoAnalysisFromCloud(uid: string, analysisId: string): Promise<void> {
  const safeId = toSafeDocId(analysisId, 'analysis');
  const path = `users/${uid}/analyses/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'analyses', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const VALID_NOTE_CATEGORIES: IdeaNoteCategory[] = [
  'film-idea',
  'hook',
  'b-roll',
  'gear-edit',
  'spark',
];
const VALID_NOTE_STATUSES: IdeaNoteStatus[] = ['inbox', 'in_progress', 'implemented'];

export async function saveNoteToCloud(uid: string, note: IdeaNote): Promise<void> {
  const safeId = toSafeDocId(note.id, 'note');
  const path = `users/${uid}/notes/${safeId}`;
  const ref = doc(db, 'users', uid, 'notes', safeId);

  const validCategory: IdeaNoteCategory = VALID_NOTE_CATEGORIES.includes(note.category)
    ? note.category
    : 'film-idea';
  const validStatus: IdeaNoteStatus = VALID_NOTE_STATUSES.includes(note.status)
    ? note.status
    : 'inbox';

  const validDevice: NoteCaptureDevice = normalizeCaptureDevice(note.createdDevice) || 'unknown';

  const cleanHashtags = sanitizeNoteHashtags(note.hashtags);

  const baseFields = {
    title: clampString(note.title || 'Untitled Idea', 180) || 'Untitled Idea',
    content: clampString(note.content, 4000),
    category: validCategory,
    status: validStatus,
    priority: normalizeNotePriority(note.priority),
    ...(cleanHashtags.length > 0 ? { hashtags: cleanHashtags } : { hashtags: [] }),
    pinned: Boolean(note.pinned),
    remindAt: clampString(note.remindAt || '', 40),
    snoozeCount: clampInt(note.snoozeCount, 0, 999, 0),
    createdDevice: validDevice,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteNoteFromCloud(uid: string, noteId: string): Promise<void> {
  const safeId = toSafeDocId(noteId, 'note');
  const path = `users/${uid}/notes/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'notes', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCalendarTaskToCloud(
  uid: string,
  task: CalendarPlanItem
): Promise<void> {
  const safeId = toSafeDocId(task.id, 'plan');
  const path = `users/${uid}/calendarTasks/${safeId}`;
  const ref = doc(db, 'users', uid, 'calendarTasks', safeId);

  const safeDateKey = isValidDateKey(task.dateKey) ? task.dateKey : toLocalDateKey();

  const baseFields = {
    dateKey: safeDateKey,
    title: clampString(task.title || 'Planned Task', 180) || 'Planned Task',
    notes: clampString(task.notes || '', 1000),
    category: normalizeCalendarCategory(task.category),
    priority: normalizeNotePriority(task.priority),
    completed: Boolean(task.completed),
    ...(task.linkedScriptId ? { linkedScriptId: clampString(task.linkedScriptId, 128) } : {}),
    ...(task.linkedNoteId ? { linkedNoteId: clampString(task.linkedNoteId, 128) } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCalendarTaskFromCloud(
  uid: string,
  taskId: string
): Promise<void> {
  const safeId = toSafeDocId(taskId, 'plan');
  const path = `users/${uid}/calendarTasks/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'calendarTasks', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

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
  autoTagNotesEnabled?: boolean;
  carouselFavorites?: CarouselFavorites;
  lastActivity: ResumeActivityRecord | null;
  exportHistory: GoogleDocExportResult[];
  updatedAt: string;
}

export async function saveCarouselDeckToCloud(
  uid: string,
  deck: CarouselDeck
): Promise<void> {
  const safeId = toSafeDocId(deck.id, 'cdeck');
  const path = `users/${uid}/carousels/${safeId}`;
  const ref = doc(db, 'users', uid, 'carousels', safeId);

  const sanitizedSlides = sanitizeCarouselSlides(deck.slides, deck.slides?.length || 7).map(
    (slide, idx, arr) => {
      const compactDesign = slide.design
        ? (() => {
            const clean = sanitizeSlideDesign(slide.design, slide, idx, arr.length);
            // Omit duplicated aiSnapshot in cloud payload to stay tiny & well below 1MB
            const { aiSnapshot: _omit, ...lean } = clean;
            return lean;
          })()
        : undefined;
      return {
        id: toSafeDocId(slide.id || `cslide-${idx + 1}`, 'cslide'),
        slideNumber: clampInt(slide.slideNumber, 1, 15, idx + 1),
        role: clampString(slide.role || `Slide ${idx + 1}`, 80),
        headline: clampString(slide.headline, 200),
        bodyCopy: clampString(slide.bodyCopy, 1000),
        visualDirection: clampString(slide.visualDirection, 800),
        layoutCue: clampString(slide.layoutCue, 240),
        ...(isValidCarouselTransition(slide.transition) ? { transition: slide.transition } : {}),
        ...(compactDesign ? { design: compactDesign } : {}),
      };
    }
  );

  const validAspectRatio: CarouselAspectRatio | undefined =
    deck.aspectRatio === '4:5' || deck.aspectRatio === '3:4' || deck.aspectRatio === '16:9'
      ? deck.aspectRatio
      : undefined;
  const validSlideTransition: CarouselSlideTransition | undefined = isValidCarouselTransition(
    deck.slideTransition
  )
    ? deck.slideTransition
    : undefined;

  const cleanSnapshots = sanitizeDeckSnapshots(deck.snapshots);
  let trimmedSnapshots = cleanSnapshots;
  const buildDeckFields = (snaps: typeof cleanSnapshots) => ({
    title: clampString(deck.title || 'Untitled Carousel Deck', 200),
    subtitle: clampString(deck.subtitle, 240),
    formatLabel: clampString(deck.formatLabel || 'Life → Filmmaking Lesson', 120),
    slides: sanitizedSlides,
    slideOrder: deriveSlideOrder(sanitizedSlides),
    caption: clampString(deck.caption, 4000),
    isFavorite: Boolean(deck.isFavorite),
    favoritedAt: deck.isFavorite
      ? clampString(deck.favoritedAt || new Date().toISOString(), 60)
      : '',
    snapshots: snaps,
    ...(validAspectRatio ? { aspectRatio: validAspectRatio } : {}),
    ...(validSlideTransition ? { slideTransition: validSlideTransition } : {}),
    ...(isValidProductionStage(deck.productionStage)
      ? { productionStage: deck.productionStage }
      : {}),
  });

  // Guard against Firestore 1MB document limit by trimming oldest snapshots first if needed
  let deckPayloadNoTs = stripUndefinedForFirestore(buildDeckFields(trimmedSnapshots));
  while (trimmedSnapshots.length > 0 && JSON.stringify(deckPayloadNoTs).length > 820_000) {
    trimmedSnapshots = trimmedSnapshots.slice(0, trimmedSnapshots.length - 1);
    deckPayloadNoTs = stripUndefinedForFirestore(buildDeckFields(trimmedSnapshots));
  }

  const safeBaseFields = {
    ...deckPayloadNoTs,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, safeBaseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCarouselDeckFromCloud(uid: string, deckId: string): Promise<void> {
  const safeId = toSafeDocId(deckId, 'cdeck');
  const path = `users/${uid}/carousels/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'carousels', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCarouselBlueprintToCloud(
  uid: string,
  bp: CarouselReferenceBlueprint
): Promise<void> {
  const safeId = toSafeDocId(bp.id, 'cblue');
  const path = `users/${uid}/carouselBlueprints/${safeId}`;
  const ref = doc(db, 'users', uid, 'carouselBlueprints', safeId);

  const baseFields = {
    name: clampString(bp.name || 'Reference Blueprint', 180) || 'Reference Blueprint',
    creatorHandle: clampString(bp.creatorHandle, 80),
    hookFormula: clampString(bp.hookFormula, 1200),
    slidePacing: clampString(bp.slidePacing, 1200),
    lifeTeachingBalance: clampString(bp.lifeTeachingBalance, 1200),
    visualRules: clampString(bp.visualRules, 1200),
    ctaPattern: clampString(bp.ctaPattern, 1200),
    slideTemplate: (bp.slideTemplate || []).slice(0, 16).map((item) => ({
      role: clampString(item.role, 120),
      purpose: clampString(item.purpose, 500),
    })),
    starterIdeas: (bp.starterIdeas || [])
      .slice(0, 10)
      .map((s) => clampString(s, 300))
      .filter(Boolean),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCarouselStyleRefToCloud(
  uid: string,
  refItem: CarouselStyleReference
): Promise<void> {
  const safeId = toSafeDocId(refItem.id, 'csref');
  const path = `users/${uid}/carouselStyleRefs/${safeId}`;
  const ref = doc(db, 'users', uid, 'carouselStyleRefs', safeId);

  const validRole =
    refItem.role === 'font' || refItem.role === 'visual' || refItem.role === 'both'
      ? refItem.role
      : 'both';
  const validTransform =
    refItem.headlineTransform === 'uppercase' ||
    refItem.headlineTransform === 'lowercase' ||
    refItem.headlineTransform === 'none'
      ? refItem.headlineTransform
      : 'none';
  const validScrimType =
    refItem.defaultScrimType === 'none' ||
    refItem.defaultScrimType === 'bottom' ||
    refItem.defaultScrimType === 'top' ||
    refItem.defaultScrimType === 'vignette' ||
    refItem.defaultScrimType === 'full'
      ? refItem.defaultScrimType
      : 'bottom';
  const validAlign =
    refItem.defaultAlign === 'left' ||
    refItem.defaultAlign === 'center' ||
    refItem.defaultAlign === 'right'
      ? refItem.defaultAlign
      : 'center';

  const safeColor = (val: unknown, fallback: string) => {
    const s = typeof val === 'string' && val.trim().startsWith('#') ? val.trim().slice(0, 16) : fallback;
    return s.length >= 4 ? s : fallback;
  };

  const baseFields = {
    name: clampString(refItem.name || 'Custom Style Reference', 140) || 'Custom Style Reference',
    role: validRole,
    ...(refItem.creatorHandle ? { creatorHandle: clampString(refItem.creatorHandle, 80) } : {}),
    ...(refItem.sourceUrl ? { sourceUrl: clampString(refItem.sourceUrl, 320) } : {}),
    tagline: clampString(refItem.tagline, 240),
    headlineFont: clampString(refItem.headlineFont || 'Montserrat', 60) || 'Montserrat',
    accentFont: clampString(refItem.accentFont || 'Caveat', 60) || 'Caveat',
    bodyFont: clampString(refItem.bodyFont || 'DM Sans', 60) || 'DM Sans',
    headlineWeight: clampInt(refItem.headlineWeight, 400, 800, 700),
    headlineTransform: validTransform,
    headlineLetterSpacing: Math.max(
      -0.1,
      Math.min(
        0.3,
        typeof refItem.headlineLetterSpacing === 'number' && Number.isFinite(refItem.headlineLetterSpacing)
          ? refItem.headlineLetterSpacing
          : 0
      )
    ),
    headlineSizeRatio: clampInt(refItem.headlineSizeRatio, 24, 148, 72),
    bodySizeRatio: clampInt(refItem.bodySizeRatio, 18, 96, 34),
    primaryColor: safeColor(refItem.primaryColor, '#FFFFFF'),
    accentColor: safeColor(refItem.accentColor, '#F4A261'),
    secondaryColor: safeColor(refItem.secondaryColor, '#E2E8F0'),
    defaultScrimType: validScrimType,
    defaultScrimOpacity: Math.max(
      0,
      Math.min(
        0.9,
        typeof refItem.defaultScrimOpacity === 'number' && Number.isFinite(refItem.defaultScrimOpacity)
          ? refItem.defaultScrimOpacity
          : 0.48
      )
    ),
    defaultScrimColor: safeColor(refItem.defaultScrimColor, '#070B0E'),
    defaultShadowStrength: Math.max(
      0,
      Math.min(
        1,
        typeof refItem.defaultShadowStrength === 'number' && Number.isFinite(refItem.defaultShadowStrength)
          ? refItem.defaultShadowStrength
          : 0.62
      )
    ),
    defaultAlign: validAlign,
    placementBias: clampString(refItem.placementBias, 400),
    visualRules: clampString(refItem.visualRules, 1000),
    typographyNotes: clampString(refItem.typographyNotes, 1000),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCarouselStyleRefFromCloud(uid: string, refId: string): Promise<void> {
  const safeId = toSafeDocId(refId, 'csref');
  const path = `users/${uid}/carouselStyleRefs/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'carouselStyleRefs', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCarouselPhotoToCloud(
  uid: string,
  photo: Omit<CarouselPhotoCloudRecord, 'updatedAt'>
): Promise<void> {
  const safeId = toSafeDocId(photo.photoId, 'cphoto');
  const path = `users/${uid}/carouselPhotos/${safeId}`;
  const ref = doc(db, 'users', uid, 'carouselPhotos', safeId);

  const validMime =
    photo.mimeType === 'image/jpeg' || photo.mimeType === 'image/png'
      ? photo.mimeType
      : 'image/webp';
  const safeDataUrl = clampString(photo.dataUrl, 360_000);
  if (!safeDataUrl.startsWith('data:image/')) {
    throw new Error('Carousel photo payload must be an image data URL.');
  }

  const baseFields = {
    photoId: safeId,
    fileName: clampString(photo.fileName || 'slide-photo.webp', 180) || 'slide-photo.webp',
    mimeType: validMime,
    width: clampInt(photo.width, 1, 4096, 1080),
    height: clampInt(photo.height, 1, 4096, 1350),
    byteSize: clampInt(photo.byteSize, 1, 360_000, Math.min(360_000, Math.max(1, safeDataUrl.length))),
    dataUrl: safeDataUrl,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCarouselPhotoFromCloud(uid: string, photoId: string): Promise<void> {
  const safeId = toSafeDocId(photoId, 'cphoto');
  const path = `users/${uid}/carouselPhotos/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'carouselPhotos', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveFocusSprintToCloud(
  uid: string,
  sprint: FocusSprintRecord
): Promise<void> {
  const safeId = toSafeDocId(sprint.id, 'sprint');
  const path = `users/${uid}/sprints/${safeId}`;
  const ref = doc(db, 'users', uid, 'sprints', safeId);

  const baseFields = {
    goalLabel: clampString(sprint.goalLabel || 'Focus Sprint', 180),
    durationMinutes: clampInt(sprint.durationMinutes, 1, 240, 25),
    completedAt: clampString(sprint.completedAt || new Date().toISOString(), 60),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

const VALID_RESUME_TABS = new Set<ResumeActivityRecord['tab']>([
  'home',
  'brainstorm',
  'notes',
  'studio',
  'storyboard',
  'aiboard',
  'scenes',
  'carousels',
  'analyzer',
  'director',
  'sound',
  'library',
]);

export async function saveWorkspaceSettingsToCloud(
  uid: string,
  state: Omit<WorkspaceCloudState, 'updatedAt'>
): Promise<void> {
  const path = `users/${uid}/settings/workspace`;
  const ref = doc(db, 'users', uid, 'settings', 'workspace');
  const safeProd = sanitizeProductionSettings(state.productionSettings);
  const safeLast =
    state.lastActivity && VALID_RESUME_TABS.has(state.lastActivity.tab)
      ? {
          tab: state.lastActivity.tab,
          ...(state.lastActivity.itemId
            ? { itemId: clampString(state.lastActivity.itemId, 128) }
            : {}),
          itemTitle: clampString(state.lastActivity.itemTitle || 'Untitled Draft', 200),
          actionLabel: clampString(state.lastActivity.actionLabel || 'Resume', 120),
          updatedAt: clampString(state.lastActivity.updatedAt || new Date().toISOString(), 60),
        }
      : null;
  const safeExports = (state.exportHistory || []).slice(0, 15).map((e) => ({
    documentId: clampString(e.documentId, 180),
    documentUrl: clampString(e.documentUrl, 500),
    title: clampString(e.title, 200),
    mode:
      e.mode === 'appended'
        ? 'appended'
        : e.mode === 'updated'
          ? 'updated'
          : 'created',
  }));

  const safeReasoningLevel: ReasoningLevel =
    state.reasoningLevel === 'LOW' ||
    state.reasoningLevel === 'MEDIUM' ||
    state.reasoningLevel === 'HIGH'
      ? state.reasoningLevel
      : state.ultraEcoMode
        ? 'LOW'
        : 'MEDIUM';

  const safeFavorites = state.carouselFavorites
    ? sanitizeCarouselFavorites(state.carouselFavorites)
    : null;

  const baseFields = {
    videosDone: clampInt(safeProd.videosDone, 0, 100000, 0),
    videoGoalTarget: clampInt(safeProd.videoGoalTarget, 1, 100000, 30),
    seriesModeEnabled: Boolean(safeProd.seriesModeEnabled),
    seriesTotal: clampInt(safeProd.seriesTotal, 1, 999, 30),
    activeStyleId: clampString(state.activeStyleId, 128),
    activeScriptId: clampString(state.activeScriptId, 128),
    activeCarouselDeckId: clampString(state.activeCarouselDeckId, 128),
    ultraEcoMode: safeReasoningLevel === 'LOW',
    reasoningLevel: safeReasoningLevel,
    browserAlertsEnabled: Boolean(state.browserAlertsEnabled),
    autoDocSyncEnabled: Boolean(state.autoDocSyncEnabled),
    autoImageSyncEnabled:
      typeof state.autoImageSyncEnabled === 'boolean' ? state.autoImageSyncEnabled : true,
    autoTagNotesEnabled:
      typeof state.autoTagNotesEnabled === 'boolean' ? state.autoTagNotesEnabled : true,
    ...(safeFavorites
      ? {
          favoriteFonts: safeFavorites.fonts,
          favoriteColorCombos: safeFavorites.colorCombos,
          favoriteStylePresets: safeFavorites.stylePresets,
        }
      : {}),
    ...(safeLast ? { lastActivity: safeLast } : {}),
    ...(safeExports.length > 0 ? { exportHistory: safeExports } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveScriptLearningToCloud(
  uid: string,
  learning: ScriptLearningInsight
): Promise<void> {
  const safeId = toSafeDocId(learning.id, 'learn');
  const path = `users/${uid}/scriptLearnings/${safeId}`;
  const ref = doc(db, 'users', uid, 'scriptLearnings', safeId);

  const cleanList = (arr: unknown, maxLen: number): string[] =>
    Array.isArray(arr)
      ? arr
          .slice(0, 8)
          .map((item) => clampString(item, maxLen).trim())
          .filter(Boolean)
      : [];

  const baseFields = {
    ...(learning.sourceScriptId
      ? { sourceScriptId: clampString(learning.sourceScriptId, 128) }
      : {}),
    title: clampString(learning.title || 'Analyzed Script', 200) || 'Analyzed Script',
    outcome: normalizePerformanceOutcome(learning.outcome),
    ...(typeof learning.views === 'number' && Number.isFinite(learning.views) && learning.views >= 0
      ? { views: clampInt(learning.views, 0, 1_000_000_000, 0) }
      : {}),
    ...(typeof learning.saves === 'number' && Number.isFinite(learning.saves) && learning.saves >= 0
      ? { saves: clampInt(learning.saves, 0, 1_000_000_000, 0) }
      : {}),
    ...(typeof learning.shares === 'number' && Number.isFinite(learning.shares) && learning.shares >= 0
      ? { shares: clampInt(learning.shares, 0, 1_000_000_000, 0) }
      : {}),
    ...(typeof learning.followersGained === 'number' &&
    Number.isFinite(learning.followersGained) &&
    learning.followersGained >= 0
      ? { followersGained: clampInt(learning.followersGained, 0, 100_000_000, 0) }
      : {}),
    ...(typeof learning.retentionRatePercent === 'number' &&
    Number.isFinite(learning.retentionRatePercent) &&
    learning.retentionRatePercent >= 0
      ? { retentionRatePercent: clampInt(learning.retentionRatePercent, 0, 100, 0) }
      : {}),
    verdictSummary: clampString(learning.verdictSummary, 1200),
    whatWorked: cleanList(learning.whatWorked, 300),
    whatDidNotWork: cleanList(learning.whatDidNotWork, 300),
    hookFormulaLearned: clampString(learning.hookFormulaLearned, 600),
    pacingPatternLearned: clampString(learning.pacingPatternLearned, 600),
    ctaAndSaveTrigger: clampString(learning.ctaAndSaveTrigger, 600),
    reusableRulesForAI: cleanList(learning.reusableRulesForAI, 300),
    activeForAI: learning.activeForAI !== false,
    analyzedAt: clampString(learning.analyzedAt || new Date().toISOString(), 60),
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteScriptLearningFromCloud(
  uid: string,
  learningId: string
): Promise<void> {
  const safeId = toSafeDocId(learningId, 'learn');
  const path = `users/${uid}/scriptLearnings/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'scriptLearnings', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveProductionBoardToCloud(
  uid: string,
  board: ProductionBoard
): Promise<void> {
  const safeId = toSafeDocId(board.id, 'board');
  const path = `users/${uid}/productionBoards/${safeId}`;
  const ref = doc(db, 'users', uid, 'productionBoards', safeId);

  const sanitized = sanitizeProductionBoardForSync(board);
  // Enforce safe Firestore 1MB payload ceiling by trimming optional image payloads only if over budget
  let finalBoard = sanitized;
  if (estimateBoardPayloadBytes(finalBoard) > BOARD_PAYLOAD_SAFE_MAX_BYTES) {
    finalBoard = {
      ...finalBoard,
      frames: finalBoard.frames.map((f) => {
        const copy = { ...f };
        delete copy.aiImageDataUrl;
        return copy;
      }),
    };
  }
  if (estimateBoardPayloadBytes(finalBoard) > BOARD_PAYLOAD_SAFE_MAX_BYTES) {
    finalBoard = {
      ...finalBoard,
      canvasItems: finalBoard.canvasItems.map((item) => {
        const copy = { ...item };
        delete copy.imageDataUrl;
        return copy;
      }),
    };
  }

  const baseFields = {
    title: clampString(finalBoard.title || 'Untitled Storyboard', 200) || 'Untitled Storyboard',
    subtitle: clampString(finalBoard.subtitle, 240),
    ...(finalBoard.linkedScriptId
      ? { linkedScriptId: clampString(finalBoard.linkedScriptId, 128) }
      : {}),
    totalDurationSeconds: clampInt(finalBoard.totalDurationSeconds, 5, 600, 40),
    aspectRatio: '9:16' as const,
    lightingPresetName: clampString(finalBoard.lightingPresetName || 'Darkroom Custom', 120),
    frames: finalBoard.frames,
    lightingNodes: finalBoard.lightingNodes,
    canvasItems: finalBoard.canvasItems,
    drawings: finalBoard.drawings,
    timelineCues: finalBoard.timelineCues,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteProductionBoardFromCloud(
  uid: string,
  boardId: string
): Promise<void> {
  const safeId = toSafeDocId(boardId, 'board');
  const path = `users/${uid}/productionBoards/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'productionBoards', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveSceneLocationToCloud(
  uid: string,
  location: SceneLocation
): Promise<void> {
  const safeId = toSafeDocId(location.id, 'loc');
  const path = `users/${uid}/sceneLocations/${safeId}`;
  const ref = doc(db, 'users', uid, 'sceneLocations', safeId);
  const sanitized = sanitizeSceneLocationForSync(location);

  const baseFields = {
    name: clampString(sanitized.name || 'Mapped Location', 140) || 'Mapped Location',
    subtitle: clampString(sanitized.subtitle, 220),
    floors: clampInt(sanitized.floors, 1, 2, 1),
    ...(typeof sanitized.isDefaultGym === 'boolean' ? { isDefaultGym: sanitized.isDefaultGym } : {}),
    ...(sanitized.referenceVideoUrl
      ? { referenceVideoUrl: clampString(sanitized.referenceVideoUrl, 300) }
      : {}),
    zones: sanitized.zones,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSceneLocationFromCloud(
  uid: string,
  locationId: string
): Promise<void> {
  const safeId = toSafeDocId(locationId, 'loc');
  const path = `users/${uid}/sceneLocations/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'sceneLocations', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveScenePlanToCloud(uid: string, plan: ScenePlan): Promise<void> {
  const safeId = toSafeDocId(plan.id, 'scene');
  const path = `users/${uid}/scenePlans/${safeId}`;
  const ref = doc(db, 'users', uid, 'scenePlans', safeId);
  const sanitized = sanitizeScenePlanForSync(plan);

  const baseFields = {
    title: clampString(sanitized.title || 'Untitled Scene Plan', 180) || 'Untitled Scene Plan',
    subtitle: clampString(sanitized.subtitle, 220),
    locationId: clampString(sanitized.locationId, 128) || 'loc-main-two-floor-gym',
    workoutPreset: sanitized.workoutPreset,
    exercises: sanitized.exercises,
    vibe: sanitized.vibe,
    targetDurationSeconds: clampInt(sanitized.targetDurationSeconds, 10, 300, 44),
    directorNotes: clampString(sanitized.directorNotes, 1200),
    visualStoryArc: clampString(sanitized.visualStoryArc, 1200),
    lightingBlueprint: clampString(sanitized.lightingBlueprint, 1200),
    shots: sanitized.shots,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteScenePlanFromCloud(uid: string, planId: string): Promise<void> {
  const safeId = toSafeDocId(planId, 'scene');
  const path = `users/${uid}/scenePlans/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'scenePlans', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveBrandProfileToCloud(uid: string, brand: BrandProfile): Promise<void> {
  const safeId = toSafeDocId(brand.id, 'brand');
  const path = `users/${uid}/brandProfiles/${safeId}`;
  const ref = doc(db, 'users', uid, 'brandProfiles', safeId);
  const clean = sanitizeBrandProfileForCloud(brand);
  const { id: _omitId, createdAt: _omitCreated, updatedAt: _omitUpdated, ...fields } = clean;
  const baseFields = {
    ...fields,
    updatedAt: serverTimestamp(),
  };
  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBrandProfileFromCloud(uid: string, brandId: string): Promise<void> {
  const safeId = toSafeDocId(brandId, 'brand');
  const path = `users/${uid}/brandProfiles/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'brandProfiles', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAiBoardToCloud(uid: string, board: AiBoard): Promise<void> {
  const safeId = toSafeDocId(board.id, 'aiboard');
  const path = `users/${uid}/aiBoards/${safeId}`;
  const ref = doc(db, 'users', uid, 'aiBoards', safeId);
  let clean = sanitizeAiBoardForCloud(board);
  // Keep well under 1MB Firestore ceiling by stripping inline images if board grows huge
  if (JSON.stringify(clean).length > 780_000) {
    clean = {
      ...clean,
      nodes: clean.nodes.map((n) => {
        const copy = { ...n };
        delete copy.imageDataUrl;
        return copy;
      }),
    };
  }
  const { id: _omitId, createdAt: _omitCreated, updatedAt: _omitUpdated, ...fields } = clean;
  const baseFields = {
    ...fields,
    updatedAt: serverTimestamp(),
  };
  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAiBoardFromCloud(uid: string, boardId: string): Promise<void> {
  const safeId = toSafeDocId(boardId, 'aiboard');
  const path = `users/${uid}/aiBoards/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'aiBoards', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveVaultItemToCloud(uid: string, item: VaultItem): Promise<void> {
  const safeId = toSafeDocId(item.id, 'vault');
  const path = `users/${uid}/vaultItems/${safeId}`;
  const ref = doc(db, 'users', uid, 'vaultItems', safeId);
  const clean = sanitizeVaultItemForCloud(item);
  const { id: _omitId, createdAt: _omitCreated, updatedAt: _omitUpdated, ...fields } = clean;
  const baseFields = {
    ...fields,
    updatedAt: serverTimestamp(),
  };
  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteVaultItemFromCloud(uid: string, itemId: string): Promise<void> {
  const safeId = toSafeDocId(itemId, 'vault');
  const path = `users/${uid}/vaultItems/${safeId}`;
  try {
    await deleteOwnerDoc(doc(db, 'users', uid, 'vaultItems', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveInstagramReelContextToCloud(
  uid: string,
  record: InstagramReelContextRecord
): Promise<void> {
  const cleanShortcode = String(record.shortcode || '').trim().slice(0, 64);
  if (!cleanShortcode) return;
  const safeId = toSafeDocId(cleanShortcode, 'reel');
  const path = `users/${uid}/instagramReels/${safeId}`;
  const ref = doc(db, 'users', uid, 'instagramReels', safeId);
  const allowedSources: readonly InstagramReelContextSource[] = [
    'linked_script',
    'video_analysis',
    'manual_summary',
    'caption',
    'none',
  ];
  const safeSource: InstagramReelContextSource = allowedSources.includes(record.contextSource)
    ? record.contextSource
    : 'none';

  const baseFields: Record<string, unknown> = {
    reelId: String(record.reelId || '').trim().slice(0, 128),
    shortcode: cleanShortcode,
    permalink: String(record.permalink || '').trim().slice(0, 500),
    caption: String(record.caption || '').slice(0, 4000),
    thumbnailUrl: String(record.thumbnailUrl || '').trim().slice(0, 1000),
    mediaUrl: String(record.mediaUrl || '').trim().slice(0, 1000),
    timestamp: String(record.timestamp || '').trim().slice(0, 60),
    customTitle: String(record.customTitle || '').trim().slice(0, 200),
    aiTopicTitle: String(record.aiTopicTitle || '').trim().slice(0, 200),
    linkedScriptId: String(record.linkedScriptId || '').trim().slice(0, 128),
    attachedAnalysisId: String(record.attachedAnalysisId || '').trim().slice(0, 128),
    attachedTranscript: String(record.attachedTranscript || '').trim().slice(0, 6000),
    attachedHookSummary: String(record.attachedHookSummary || '').trim().slice(0, 3000),
    contextSource: safeSource,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertOwnerDoc(ref, path, uid, baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToInstagramReelContexts(
  uid: string,
  onUpdate: (records: InstagramReelContextRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!uid || isFirestoreQuotaPausedToday()) {
    return () => {};
  }
  const reelsPath = `users/${uid}/instagramReels`;
  let unsub: (() => void) | null = null;
  const cleanup = () => {
    if (unsub) {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
      unsub = null;
    }
  };
  unsub = onSnapshot(
    query(collection(db, 'users', uid, 'instagramReels'), where('ownerId', '==', uid)),
    (snapshot) => {
      markSnapshotDocsKnown(reelsPath, snapshot.docs.map((d) => d.id));
      const list: InstagramReelContextRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const shortcode = String(data.shortcode || '').trim();
          if (!shortcode) return null;
          const rawSrc = String(data.contextSource || 'none');
          const contextSource: InstagramReelContextSource =
            rawSrc === 'linked_script' ||
            rawSrc === 'video_analysis' ||
            rawSrc === 'manual_summary' ||
            rawSrc === 'caption'
              ? rawSrc
              : 'none';
          return {
            reelId: String(data.reelId || ''),
            shortcode,
            permalink: String(data.permalink || ''),
            caption: String(data.caption || ''),
            thumbnailUrl: String(data.thumbnailUrl || ''),
            mediaUrl: String(data.mediaUrl || ''),
            timestamp: String(data.timestamp || ''),
            customTitle: String(data.customTitle || ''),
            aiTopicTitle: String(data.aiTopicTitle || ''),
            linkedScriptId: String(data.linkedScriptId || ''),
            attachedAnalysisId: String(data.attachedAnalysisId || ''),
            attachedTranscript: String(data.attachedTranscript || ''),
            attachedHookSummary: String(data.attachedHookSummary || ''),
            contextSource,
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .filter((item): item is InstagramReelContextRecord => Boolean(item));
      onUpdate(list);
    },
    (error) => {
      if (isFirestoreQuotaError(error)) {
        pauseFirestoreForToday();
        cleanup();
      }
      try {
        handleFirestoreError(error, OperationType.LIST, reelsPath);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
  return cleanup;
}

export function subscribeToUserCloudData(
  uid: string,
  callbacks: {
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
    onInstagramReelContexts?: (records: InstagramReelContextRecord[]) => void;
    onWorkspaceSettings: (settings: WorkspaceCloudState | null) => void;
    onError: (err: Error) => void;
  }
): () => void {
  if (isFirestoreQuotaPausedToday()) {
    callbacks.onError(
      new Error(
        'FIRESTORE_QUOTA_EXCEEDED: Firestore daily read/write quota reached for today. Switched to Local-First Mode — your edits save locally and free AI features remain fully active.'
      )
    );
    return () => {};
  }

  const unsubs: Array<() => void> = [];
  let closed = false;
  let quotaTripped = false;
  const cleanupAll = () => {
    if (closed) return;
    closed = true;
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // ignore unsubscribe cleanup errors
      }
    }
    unsubs.length = 0;
  };
  const reportListenerError = (err: Error) => {
    if (isFirestoreQuotaError(err)) {
      if (quotaTripped) return;
      quotaTripped = true;
      pauseFirestoreForToday();
      cleanupAll();
      callbacks.onError(err);
      return;
    }
    if (!closed) {
      callbacks.onError(err);
    }
  };
  const origCallbacks = callbacks;
  callbacks = {
    ...origCallbacks,
    onError: reportListenerError,
  };

  const scriptsPath = `users/${uid}/scripts`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'scripts'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(scriptsPath, snapshot.docs.map((d) => d.id));
        const list: ScriptBlueprint[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            dayNumber: Number(data.dayNumber) || 31,
            seriesTotal: Number(data.seriesTotal) || 30,
            title: String(data.title || ''),
            subtitle: String(data.subtitle || ''),
            category: String(data.category || 'Custom Production'),
            targetLength: String(data.targetLength || '~36 seconds'),
            goal: String(data.goal || ''),
            studioSetup: {
              framingAndLighting: String(data.framingAndLighting || ''),
              bRollNeeded: String(data.bRollNeeded || ''),
            },
            timeline: Array.isArray(data.timeline) ? data.timeline : [],
            textHooks: Array.isArray(data.textHooks) ? (data.textHooks as TextHookOption[]) : undefined,
            caption: String(data.caption || ''),
            source: (data.source as ScriptBlueprint['source']) || 'custom',
            ...(isValidProductionStage(data.productionStage)
              ? { productionStage: data.productionStage as ProductionStage }
              : {}),
            ...(data.performanceLog && typeof data.performanceLog === 'object'
              ? {
                  performanceLog: {
                    ...(typeof (data.performanceLog as Record<string, unknown>).views === 'number'
                      ? { views: Number((data.performanceLog as Record<string, unknown>).views) }
                      : {}),
                    ...(typeof (data.performanceLog as Record<string, unknown>).saves === 'number'
                      ? { saves: Number((data.performanceLog as Record<string, unknown>).saves) }
                      : {}),
                    ...(typeof (data.performanceLog as Record<string, unknown>).followersGained ===
                    'number'
                      ? {
                          followersGained: Number(
                            (data.performanceLog as Record<string, unknown>).followersGained
                          ),
                        }
                      : {}),
                    outcome: normalizePerformanceOutcome(
                      (data.performanceLog as Record<string, unknown>).outcome
                    ),
                    lesson: String((data.performanceLog as Record<string, unknown>).lesson || ''),
                    loggedAt: String(
                      (data.performanceLog as Record<string, unknown>).loggedAt ||
                        timestampToIso(data.updatedAt)
                    ),
                  } as ScriptPerformanceLog,
                }
              : {}),
            ...(typeof data.googleDocId === 'string' && data.googleDocId
              ? { googleDocId: String(data.googleDocId) }
              : {}),
            ...(typeof data.googleDocUrl === 'string' && data.googleDocUrl
              ? { googleDocUrl: String(data.googleDocUrl) }
              : {}),
            ...(data.googleDocSyncMode === 'dedicated' || data.googleDocSyncMode === 'appended'
              ? { googleDocSyncMode: data.googleDocSyncMode }
              : {}),
            ...(typeof data.googleDocSyncedAt === 'string' && data.googleDocSyncedAt
              ? { googleDocSyncedAt: String(data.googleDocSyncedAt) }
              : {}),
            ...(typeof data.autoDocSync === 'boolean'
              ? { autoDocSync: data.autoDocSync }
              : {}),
            ...(data.archived === true ? { archived: true } : { archived: false }),
            ...(data.archived === true && typeof data.archivedAt === 'string' && data.archivedAt
              ? { archivedAt: String(data.archivedAt) }
              : {}),
            ...(data.isFavorite === true ? { isFavorite: true } : { isFavorite: false }),
            ...(data.isFavorite === true && typeof data.favoritedAt === 'string' && data.favoritedAt
              ? { favoritedAt: String(data.favoritedAt) }
              : {}),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onScripts(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, scriptsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const stylesPath = `users/${uid}/styles`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'styles'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(stylesPath, snapshot.docs.map((d) => d.id));
        const list: StyleDNA[] = snapshot.docs.map((d) => {
          const data = d.data();
          const range = Array.isArray(data.targetWordRange) && data.targetWordRange.length === 2
            ? ([Number(data.targetWordRange[0]) || 90, Number(data.targetWordRange[1]) || 120] as [number, number])
            : ([90, 120] as [number, number]);
          return {
            id: d.id,
            name: String(data.name || 'Custom Style'),
            sourceLabel: String(data.sourceLabel || ''),
            voiceTone: String(data.voiceTone || ''),
            pacingFormula: String(data.pacingFormula || ''),
            hookPattern: String(data.hookPattern || ''),
            visualSignature: String(data.visualSignature || ''),
            captionFormula: String(data.captionFormula || ''),
            defaultFraming: String(data.defaultFraming || ''),
            targetDurationSeconds: Number(data.targetDurationSeconds) || 36,
            targetWordRange: range,
            beatStructure: Array.isArray(data.beatStructure) ? data.beatStructure : [],
            signaturePhrases: Array.isArray(data.signaturePhrases) ? data.signaturePhrases : [],
          };
        });
        callbacks.onStyles(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, stylesPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const brainstormsPath = `users/${uid}/brainstorms`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'brainstorms'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(brainstormsPath, snapshot.docs.map((d) => d.id));
        const list: BrainstormSession[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            rawThought: String(data.rawThought || ''),
            niche: String(data.niche || ''),
            targetDurationSeconds: Number(data.targetDurationSeconds) || 40,
            ...(typeof data.seriesDay === 'number' ? { seriesDay: Number(data.seriesDay) } : {}),
            ...(typeof data.seriesTotal === 'number' ? { seriesTotal: Number(data.seriesTotal) } : {}),
            questions: Array.isArray(data.questions) ? data.questions : [],
            ideas: Array.isArray(data.ideas) ? data.ideas : [],
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onBrainstorms(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, brainstormsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const chatsPath = `users/${uid}/chats`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'chats'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(chatsPath, snapshot.docs.map((d) => d.id));
        const list: ChatThread[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || 'Director Chat'),
            model: 'gemini-4-hydrogen' as ChatModelId,
            rolePreset: (data.rolePreset as DirectorRolePreset) || 'script-director',
            messages: Array.isArray(data.messages) ? data.messages : [],
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onChats(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, chatsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const tracksPath = `users/${uid}/tracks`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'tracks'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(tracksPath, snapshot.docs.map((d) => d.id));
        const list: MusicTrackRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || 'Untitled Track'),
            prompt: String(data.prompt || ''),
            model: 'gemini-4-hydrogen' as MusicModelId,
            mood: String(data.mood || ''),
            lyrics: String(data.lyrics || ''),
            ...(data.blueprint && typeof data.blueprint === 'object'
              ? {
                  blueprint: (() => {
                    const bp = data.blueprint as Record<string, unknown>;
                    const rawSets = Array.isArray(bp.synthChordSets) ? bp.synthChordSets : null;
                    const decodedMidi = rawSets
                      ? rawSets
                          .filter((s): s is { notes?: unknown } => Boolean(s) && typeof s === 'object')
                          .map((s) =>
                            Array.isArray(s.notes)
                              ? s.notes.filter((n): n is number => typeof n === 'number')
                              : []
                          )
                          .filter((c) => c.length > 0)
                      : undefined;
                    return {
                      bpm: Number(bp.bpm) || 110,
                      musicalKey: String(bp.musicalKey || ''),
                      genreStyle: String(bp.genreStyle || ''),
                      durationSeconds: Number(bp.durationSeconds) || 40,
                      instrumentLayers: Array.isArray(bp.instrumentLayers)
                        ? bp.instrumentLayers.map(String)
                        : [],
                      mixGuide: String(bp.mixGuide || ''),
                      royaltyFreeSearchTerms: Array.isArray(bp.royaltyFreeSearchTerms)
                        ? bp.royaltyFreeSearchTerms.map(String)
                        : [],
                      beatCues: Array.isArray(bp.beatCues)
                        ? (bp.beatCues as NonNullable<MusicTrackRecord['blueprint']>['beatCues'])
                        : [],
                      ...(decodedMidi && decodedMidi.length > 0
                        ? { synthChordMidi: decodedMidi }
                        : {}),
                    };
                  })(),
                }
              : {}),
            createdAt: timestampToIso(data.createdAt),
          };
        });
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onTracks(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, tracksPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const analysesPath = `users/${uid}/analyses`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'analyses'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(analysesPath, snapshot.docs.map((d) => d.id));
        const list: VideoAnalysisResult[] = snapshot.docs.map((d) => {
          const data = d.data();
          const hook = (data.hookDeconstruction as Record<string, unknown>) || {};
          const pacing = (data.pacingAndEditing as Record<string, unknown>) || {};
          return {
            id: d.id,
            fileName: String(data.fileName || 'reference-video.mp4'),
            analyzedAt: String(data.analyzedAt || timestampToIso(data.createdAt)),
            summary: String(data.summary || ''),
            estimatedDuration: String(data.estimatedDuration || ''),
            overallScoreWhyItWorked: String(data.overallScoreWhyItWorked || ''),
            hookDeconstruction: {
              visualHook: String(hook.visualHook || ''),
              spokenHook: String(hook.spokenHook || ''),
              onScreenTextStyle: String(hook.onScreenTextStyle || ''),
              audioAndSfxHook: String(hook.audioAndSfxHook || ''),
            },
            pacingAndEditing: {
              averageCutCadence: String(pacing.averageCutCadence || ''),
              bRollRatio: String(pacing.bRollRatio || ''),
              cameraAndLighting: String(pacing.cameraAndLighting || ''),
              soundDesignAndMusic: String(pacing.soundDesignAndMusic || ''),
              retentionTriggers: Array.isArray(pacing.retentionTriggers)
                ? pacing.retentionTriggers.map((t) => String(t))
                : [],
            },
            shotByShot: Array.isArray(data.shotByShot) ? data.shotByShot : [],
            brandAdaptationChecklist: Array.isArray(data.brandAdaptationChecklist)
              ? data.brandAdaptationChecklist
              : [],
            adaptedIdeas: Array.isArray(data.adaptedIdeas) ? data.adaptedIdeas : [],
          };
        });
        list.sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt));
        callbacks.onAnalyses(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, analysesPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const notesPath = `users/${uid}/notes`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'notes'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(notesPath, snapshot.docs.map((d) => d.id));
        const list: IdeaNote[] = snapshot.docs.map((d) => {
          const data = d.data();
          const cat = VALID_NOTE_CATEGORIES.includes(data.category as IdeaNoteCategory)
            ? (data.category as IdeaNoteCategory)
            : 'film-idea';
          const status = VALID_NOTE_STATUSES.includes(data.status as IdeaNoteStatus)
            ? (data.status as IdeaNoteStatus)
            : 'inbox';
          const remindRaw = typeof data.remindAt === 'string' && data.remindAt.trim() ? data.remindAt : null;
          const createdDevice = normalizeCaptureDevice(data.createdDevice);
          const hashtags = sanitizeNoteHashtags(data.hashtags);
          return {
            id: d.id,
            title: String(data.title || 'Untitled Idea'),
            content: String(data.content || ''),
            category: cat,
            status,
            priority: normalizeNotePriority(data.priority),
            ...(hashtags.length > 0 ? { hashtags } : {}),
            pinned: Boolean(data.pinned),
            remindAt: remindRaw,
            snoozeCount: Number(data.snoozeCount) || 0,
            ...(createdDevice ? { createdDevice } : {}),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onNotes(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, notesPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const calendarPath = `users/${uid}/calendarTasks`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'calendarTasks'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(calendarPath, snapshot.docs.map((d) => d.id));
        const list: CalendarPlanItem[] = snapshot.docs.map((d) => {
          const data = d.data();
          const dateKey = isValidDateKey(data.dateKey) ? data.dateKey : toLocalDateKey();
          const notes = typeof data.notes === 'string' && data.notes.trim() ? data.notes : undefined;
          const linkedScriptId =
            typeof data.linkedScriptId === 'string' && data.linkedScriptId.trim()
              ? data.linkedScriptId
              : undefined;
          const linkedNoteId =
            typeof data.linkedNoteId === 'string' && data.linkedNoteId.trim()
              ? data.linkedNoteId
              : undefined;
          return {
            id: d.id,
            dateKey,
            title: String(data.title || 'Planned Task'),
            ...(notes ? { notes } : {}),
            category: normalizeCalendarCategory(data.category),
            priority: normalizeNotePriority(data.priority),
            completed: Boolean(data.completed),
            ...(linkedScriptId ? { linkedScriptId } : {}),
            ...(linkedNoteId ? { linkedNoteId } : {}),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onCalendarTasks(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, calendarPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const carouselsPath = `users/${uid}/carousels`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'carousels'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(carouselsPath, snapshot.docs.map((d) => d.id));
        const list: CarouselDeck[] = snapshot.docs.map((d) => {
          const data = d.data();
          const rawSlides = Array.isArray(data.slides) ? data.slides : [];
          const cleanSnapshots = sanitizeDeckSnapshots(data.snapshots);
          const sanitized = sanitizeCarouselSlides(rawSlides, rawSlides.length || 7);
          const rawSlideOrder = Array.isArray(data.slideOrder)
            ? data.slideOrder.filter((id): id is string => typeof id === 'string')
            : undefined;
          const orderedSlides = applySlideOrder(sanitized, rawSlideOrder);
          return {
            id: d.id,
            title: String(data.title || 'Untitled Carousel Deck'),
            subtitle: String(data.subtitle || ''),
            formatLabel: String(data.formatLabel || 'Life → Filmmaking Lesson'),
            slides: orderedSlides,
            slideOrder: deriveSlideOrder(orderedSlides),
            caption: String(data.caption || ''),
            ...(data.aspectRatio === '4:5' ||
            data.aspectRatio === '3:4' ||
            data.aspectRatio === '16:9'
              ? { aspectRatio: data.aspectRatio as CarouselAspectRatio }
              : {}),
            ...(isValidCarouselTransition(data.slideTransition)
              ? { slideTransition: data.slideTransition }
              : {}),
            ...(isValidProductionStage(data.productionStage)
              ? { productionStage: data.productionStage as ProductionStage }
              : {}),
            ...(Boolean(data.isFavorite) ? { isFavorite: true } : {}),
            ...(typeof data.favoritedAt === 'string' && data.favoritedAt.trim()
              ? { favoritedAt: data.favoritedAt }
              : {}),
            ...(cleanSnapshots.length > 0 ? { snapshots: cleanSnapshots } : {}),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onCarousels(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, carouselsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const carouselBlueprintsPath = `users/${uid}/carouselBlueprints`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'carouselBlueprints'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(carouselBlueprintsPath, snapshot.docs.map((d) => d.id));
        const list: CarouselReferenceBlueprint[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: String(data.name || 'Reference Blueprint'),
            creatorHandle: String(data.creatorHandle || ''),
            hookFormula: String(data.hookFormula || ''),
            slidePacing: String(data.slidePacing || ''),
            lifeTeachingBalance: String(data.lifeTeachingBalance || ''),
            visualRules: String(data.visualRules || ''),
            ctaPattern: String(data.ctaPattern || ''),
            slideTemplate: Array.isArray(data.slideTemplate) ? data.slideTemplate : [],
            starterIdeas: Array.isArray(data.starterIdeas)
              ? data.starterIdeas.map((s) => String(s))
              : [],
            createdAt: timestampToIso(data.createdAt),
          };
        });
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onCarouselBlueprints(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, carouselBlueprintsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  if (callbacks.onCarouselStyleRefs) {
    const styleRefsPath = `users/${uid}/carouselStyleRefs`;
    const onStyleRefs = callbacks.onCarouselStyleRefs;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'carouselStyleRefs'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(styleRefsPath, snapshot.docs.map((d) => d.id));
          const list: CarouselStyleReference[] = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name || 'Custom Style Reference'),
              role:
                data.role === 'font' || data.role === 'visual' || data.role === 'both'
                  ? data.role
                  : 'both',
              ...(typeof data.creatorHandle === 'string' && data.creatorHandle
                ? { creatorHandle: data.creatorHandle }
                : {}),
              ...(typeof data.sourceUrl === 'string' && data.sourceUrl
                ? { sourceUrl: data.sourceUrl }
                : {}),
              isBuiltIn: false,
              tagline: String(data.tagline || ''),
              headlineFont: String(data.headlineFont || 'Montserrat'),
              accentFont: String(data.accentFont || 'Caveat'),
              bodyFont: String(data.bodyFont || 'DM Sans'),
              headlineWeight: Number(data.headlineWeight) || 700,
              headlineTransform:
                data.headlineTransform === 'uppercase' ||
                data.headlineTransform === 'lowercase' ||
                data.headlineTransform === 'none'
                  ? data.headlineTransform
                  : 'none',
              headlineLetterSpacing: Number(data.headlineLetterSpacing) || 0,
              headlineSizeRatio: Number(data.headlineSizeRatio) || 72,
              bodySizeRatio: Number(data.bodySizeRatio) || 34,
              primaryColor: String(data.primaryColor || '#FFFFFF'),
              accentColor: String(data.accentColor || '#F4A261'),
              secondaryColor: String(data.secondaryColor || '#E2E8F0'),
              defaultScrimType:
                data.defaultScrimType === 'none' ||
                data.defaultScrimType === 'bottom' ||
                data.defaultScrimType === 'top' ||
                data.defaultScrimType === 'vignette' ||
                data.defaultScrimType === 'full'
                  ? data.defaultScrimType
                  : 'bottom',
              defaultScrimOpacity: Number(data.defaultScrimOpacity ?? 0.48),
              defaultScrimColor: String(data.defaultScrimColor || '#070B0E'),
              defaultShadowStrength: Number(data.defaultShadowStrength ?? 0.62),
              defaultAlign:
                data.defaultAlign === 'left' ||
                data.defaultAlign === 'center' ||
                data.defaultAlign === 'right'
                  ? data.defaultAlign
                  : 'center',
              placementBias: String(data.placementBias || ''),
              visualRules: String(data.visualRules || ''),
              typographyNotes: String(data.typographyNotes || ''),
              createdAt: timestampToIso(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          onStyleRefs(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, styleRefsPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  const sprintsPath = `users/${uid}/sprints`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'sprints'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(sprintsPath, snapshot.docs.map((d) => d.id));
        const list: FocusSprintRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            goalLabel: String(data.goalLabel || 'Focus Sprint'),
            durationMinutes: Number(data.durationMinutes) || 25,
            completedAt: String(data.completedAt || timestampToIso(data.createdAt)),
          };
        });
        list.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
        callbacks.onSprints(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, sprintsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const scriptLearningsPath = `users/${uid}/scriptLearnings`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'scriptLearnings'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(scriptLearningsPath, snapshot.docs.map((d) => d.id));
        const list: ScriptLearningInsight[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ...(typeof data.sourceScriptId === 'string' && data.sourceScriptId
              ? { sourceScriptId: data.sourceScriptId }
              : {}),
            title: String(data.title || 'Analyzed Script'),
            outcome: normalizePerformanceOutcome(data.outcome),
            ...(typeof data.views === 'number' ? { views: Number(data.views) } : {}),
            ...(typeof data.saves === 'number' ? { saves: Number(data.saves) } : {}),
            ...(typeof data.shares === 'number' ? { shares: Number(data.shares) } : {}),
            ...(typeof data.followersGained === 'number'
              ? { followersGained: Number(data.followersGained) }
              : {}),
            ...(typeof data.retentionRatePercent === 'number'
              ? { retentionRatePercent: Number(data.retentionRatePercent) }
              : {}),
            verdictSummary: String(data.verdictSummary || ''),
            whatWorked: Array.isArray(data.whatWorked) ? data.whatWorked.map(String) : [],
            whatDidNotWork: Array.isArray(data.whatDidNotWork)
              ? data.whatDidNotWork.map(String)
              : [],
            hookFormulaLearned: String(data.hookFormulaLearned || ''),
            pacingPatternLearned: String(data.pacingPatternLearned || ''),
            ctaAndSaveTrigger: String(data.ctaAndSaveTrigger || ''),
            reusableRulesForAI: Array.isArray(data.reusableRulesForAI)
              ? data.reusableRulesForAI.map(String)
              : [],
            activeForAI: data.activeForAI !== false,
            analyzedAt: String(data.analyzedAt || timestampToIso(data.createdAt)),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt));
        callbacks.onScriptLearnings(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, scriptLearningsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const boardsPath = `users/${uid}/productionBoards`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'productionBoards'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(boardsPath, snapshot.docs.map((d) => d.id));
        const list: ProductionBoard[] = snapshot.docs.map((d) => {
          const data = d.data();
          return sanitizeProductionBoardForSync({
            id: d.id,
            title: String(data.title || 'Untitled Storyboard'),
            subtitle: String(data.subtitle || ''),
            ...(typeof data.linkedScriptId === 'string' && data.linkedScriptId
              ? { linkedScriptId: data.linkedScriptId }
              : {}),
            totalDurationSeconds: Number(data.totalDurationSeconds) || 40,
            aspectRatio: '9:16',
            lightingPresetName: String(data.lightingPresetName || 'Darkroom Custom'),
            frames: Array.isArray(data.frames) ? data.frames : [],
            lightingNodes: Array.isArray(data.lightingNodes) ? data.lightingNodes : [],
            canvasItems: Array.isArray(data.canvasItems) ? data.canvasItems : [],
            drawings: Array.isArray(data.drawings) ? data.drawings : [],
            timelineCues: Array.isArray(data.timelineCues) ? data.timelineCues : [],
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          });
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onProductionBoards(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, boardsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const sceneLocationsPath = `users/${uid}/sceneLocations`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'sceneLocations'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(sceneLocationsPath, snapshot.docs.map((d) => d.id));
        const list: SceneLocation[] = snapshot.docs.map((d) => {
          const data = d.data();
          return sanitizeSceneLocationForSync({
            id: d.id,
            name: String(data.name || 'Mapped Location'),
            subtitle: String(data.subtitle || ''),
            floors: Number(data.floors) === 2 ? 2 : 1,
            ...(typeof data.isDefaultGym === 'boolean' ? { isDefaultGym: data.isDefaultGym } : {}),
            ...(typeof data.referenceVideoUrl === 'string' && data.referenceVideoUrl
              ? { referenceVideoUrl: data.referenceVideoUrl }
              : {}),
            zones: Array.isArray(data.zones) ? data.zones : [],
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          });
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onSceneLocations(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, sceneLocationsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const scenePlansPath = `users/${uid}/scenePlans`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'scenePlans'), where('ownerId', '==', uid)),
      (snapshot) => {
        markSnapshotDocsKnown(scenePlansPath, snapshot.docs.map((d) => d.id));
        const list: ScenePlan[] = snapshot.docs.map((d) => {
          const data = d.data();
          return sanitizeScenePlanForSync({
            id: d.id,
            title: String(data.title || 'Untitled Scene Plan'),
            subtitle: String(data.subtitle || ''),
            locationId: String(data.locationId || 'loc-main-two-floor-gym'),
            workoutPreset: (data.workoutPreset as ScenePlan['workoutPreset']) || 'push',
            exercises: Array.isArray(data.exercises) ? data.exercises.map(String) : [],
            vibe: (data.vibe as ScenePlan['vibe']) || 'moody-darkroom',
            targetDurationSeconds: Number(data.targetDurationSeconds) || 44,
            directorNotes: String(data.directorNotes || ''),
            visualStoryArc: String(data.visualStoryArc || ''),
            lightingBlueprint: String(data.lightingBlueprint || ''),
            shots: Array.isArray(data.shots) ? data.shots : [],
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          });
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        callbacks.onScenePlans(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, scenePlansPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const workspacePath = `users/${uid}/settings/workspace`;
  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'settings', 'workspace'),
      (snap) => {
        if (!snap.exists()) {
          knownExistingDocPaths.delete(workspacePath);
          callbacks.onWorkspaceSettings(null);
          return;
        }
        knownExistingDocPaths.add(workspacePath);
        const data = snap.data();
        const rawLast = data.lastActivity as Record<string, unknown> | undefined;
        const parsedLast: ResumeActivityRecord | null =
          rawLast &&
          typeof rawLast === 'object' &&
          VALID_RESUME_TABS.has(rawLast.tab as ResumeActivityRecord['tab'])
            ? {
                tab: rawLast.tab as ResumeActivityRecord['tab'],
                ...(typeof rawLast.itemId === 'string' && rawLast.itemId
                  ? { itemId: rawLast.itemId }
                  : {}),
                itemTitle: String(rawLast.itemTitle || 'Untitled Draft'),
                actionLabel: String(rawLast.actionLabel || 'Resume'),
                updatedAt: String(rawLast.updatedAt || timestampToIso(data.updatedAt)),
              }
            : null;
        const rawExports = Array.isArray(data.exportHistory) ? data.exportHistory : [];
        const parsedExports: GoogleDocExportResult[] = rawExports
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((e) => ({
            documentId: String(e.documentId || ''),
            documentUrl: String(e.documentUrl || ''),
            title: String(e.title || ''),
            mode:
              e.mode === 'appended'
                ? ('appended' as const)
                : e.mode === 'updated'
                  ? ('updated' as const)
                  : ('created' as const),
          }))
          .filter((e) => e.documentId && e.documentUrl);

        const parsedReasoningLevel: ReasoningLevel | undefined =
          data.reasoningLevel === 'LOW' ||
          data.reasoningLevel === 'MEDIUM' ||
          data.reasoningLevel === 'HIGH'
            ? data.reasoningLevel
            : undefined;

        callbacks.onWorkspaceSettings({
          productionSettings: sanitizeProductionSettings({
            videosDone: Number(data.videosDone ?? 0),
            videoGoalTarget: Number(data.videoGoalTarget ?? 30),
            seriesModeEnabled: Boolean(data.seriesModeEnabled),
            seriesTotal: Number(data.seriesTotal ?? 30),
          }),
          activeStyleId: String(data.activeStyleId || ''),
          activeScriptId: String(data.activeScriptId || ''),
          activeCarouselDeckId: String(data.activeCarouselDeckId || ''),
          ultraEcoMode: typeof data.ultraEcoMode === 'boolean' ? data.ultraEcoMode : true,
          reasoningLevel: parsedReasoningLevel,
          browserAlertsEnabled: Boolean(data.browserAlertsEnabled),
          autoDocSyncEnabled: Boolean(data.autoDocSyncEnabled),
          autoImageSyncEnabled:
            typeof data.autoImageSyncEnabled === 'boolean' ? data.autoImageSyncEnabled : true,
          autoTagNotesEnabled:
            typeof data.autoTagNotesEnabled === 'boolean' ? data.autoTagNotesEnabled : true,
          carouselFavorites: sanitizeCarouselFavorites({
            fonts: data.favoriteFonts,
            colorCombos: data.favoriteColorCombos,
            stylePresets: data.favoriteStylePresets,
          }),
          lastActivity: parsedLast,
          exportHistory: parsedExports,
          updatedAt: timestampToIso(data.updatedAt),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, workspacePath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  if (callbacks.onCarouselPhotos) {
    const carouselPhotosPath = `users/${uid}/carouselPhotos`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'carouselPhotos'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(carouselPhotosPath, snapshot.docs.map((d) => d.id));
          const list: CarouselPhotoCloudRecord[] = snapshot.docs
            .map((d) => {
              const data = d.data();
              const validMime =
                data.mimeType === 'image/jpeg' || data.mimeType === 'image/png'
                  ? data.mimeType
                  : 'image/webp';
              return {
                photoId: String(data.photoId || d.id),
                fileName: String(data.fileName || 'slide-photo.webp'),
                mimeType: validMime as CarouselPhotoCloudRecord['mimeType'],
                width: Number(data.width) || 1080,
                height: Number(data.height) || 1350,
                byteSize: Number(data.byteSize) || 0,
                dataUrl: String(data.dataUrl || ''),
                updatedAt: timestampToIso(data.updatedAt),
              };
            })
            .filter((item) => item.dataUrl.startsWith('data:image/'));
          callbacks.onCarouselPhotos?.(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, carouselPhotosPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  if (callbacks.onBrandProfiles) {
    const brandProfilesPath = `users/${uid}/brandProfiles`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'brandProfiles'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(brandProfilesPath, snapshot.docs.map((d) => d.id));
          const list: BrandProfile[] = snapshot.docs.map((d) => {
            const data = d.data();
            return sanitizeBrandProfileForCloud({
              id: d.id,
              name: String(data.name || 'Brand'),
              handle: String(data.handle || ''),
              niche: String(data.niche || ''),
              avatarColor: String(data.avatarColor || '#F28C28'),
              isDefault: Boolean(data.isDefault),
              socialLinks: (data.socialLinks as BrandProfile['socialLinks']) || {
                instagram: '',
                youtube: '',
                tiktok: '',
                linkedin: '',
                website: '',
              },
              voiceSummary: String(data.voiceSummary || ''),
              toneAttributes: Array.isArray(data.toneAttributes) ? data.toneAttributes.map(String) : [],
              speakingStyle: String(data.speakingStyle || ''),
              topPhrases: Array.isArray(data.topPhrases) ? data.topPhrases.map(String) : [],
              targetAudience: String(data.targetAudience || ''),
              coreOffer: String(data.coreOffer || ''),
              avoidRules: Array.isArray(data.avoidRules) ? data.avoidRules.map(String) : [],
              sampleScripts: Array.isArray(data.sampleScripts) ? data.sampleScripts.map(String) : [],
              createdAt: timestampToIso(data.createdAt),
              updatedAt: timestampToIso(data.updatedAt),
            });
          });
          callbacks.onBrandProfiles?.(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, brandProfilesPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  if (callbacks.onAiBoards) {
    const aiBoardsPath = `users/${uid}/aiBoards`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'aiBoards'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(aiBoardsPath, snapshot.docs.map((d) => d.id));
          const list: AiBoard[] = snapshot.docs.map((d) => {
            const data = d.data();
            return sanitizeAiBoardForCloud({
              id: d.id,
              title: String(data.title || 'Untitled AI Board'),
              description: String(data.description || ''),
              brandId: String(data.brandId || 'brand-ottercrew'),
              ...(typeof data.folderId === 'string' && data.folderId ? { folderId: data.folderId } : {}),
              ...(typeof data.templateId === 'string' && data.templateId ? { templateId: data.templateId } : {}),
              nodes: Array.isArray(data.nodes) ? data.nodes : [],
              groups: Array.isArray(data.groups) ? data.groups : [],
              edges: Array.isArray(data.edges) ? data.edges : [],
              viewport: (data.viewport as AiBoard['viewport']) || { x: 40, y: 36, zoom: 0.9 },
              starred: Boolean(data.starred),
              createdAt: timestampToIso(data.createdAt),
              updatedAt: timestampToIso(data.updatedAt),
            });
          });
          list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          callbacks.onAiBoards?.(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, aiBoardsPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  if (callbacks.onVaultItems) {
    const vaultItemsPath = `users/${uid}/vaultItems`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'vaultItems'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(vaultItemsPath, snapshot.docs.map((d) => d.id));
          const list: VaultItem[] = snapshot.docs.map((d) => {
            const data = d.data();
            return sanitizeVaultItemForCloud({
              id: d.id,
              brandId: String(data.brandId || 'brand-ottercrew'),
              kind: (data.kind as VaultItem['kind']) || 'note',
              title: String(data.title || 'Saved Swipe'),
              platform: (data.platform as VaultItem['platform']) || 'other',
              ...(typeof data.sourceUrl === 'string' && data.sourceUrl ? { sourceUrl: data.sourceUrl } : {}),
              ...(typeof data.creatorHandle === 'string' && data.creatorHandle
                ? { creatorHandle: data.creatorHandle }
                : {}),
              content: String(data.content || ''),
              whyItWorks: String(data.whyItWorks || ''),
              tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
              createdAt: timestampToIso(data.createdAt),
              updatedAt: timestampToIso(data.updatedAt),
            });
          });
          list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          callbacks.onVaultItems?.(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, vaultItemsPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  if (callbacks.onInstagramReelContexts) {
    const reelsPath = `users/${uid}/instagramReels`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'instagramReels'), where('ownerId', '==', uid)),
        (snapshot) => {
          markSnapshotDocsKnown(reelsPath, snapshot.docs.map((d) => d.id));
          const list: InstagramReelContextRecord[] = snapshot.docs
            .map((d) => {
              const data = d.data();
              const shortcode = String(data.shortcode || '').trim();
              if (!shortcode) return null;
              const rawSrc = String(data.contextSource || 'none');
              const contextSource: InstagramReelContextSource =
                rawSrc === 'linked_script' ||
                rawSrc === 'video_analysis' ||
                rawSrc === 'manual_summary' ||
                rawSrc === 'caption'
                  ? rawSrc
                  : 'none';
              return {
                reelId: String(data.reelId || ''),
                shortcode,
                permalink: String(data.permalink || ''),
                caption: String(data.caption || ''),
                thumbnailUrl: String(data.thumbnailUrl || ''),
                mediaUrl: String(data.mediaUrl || ''),
                timestamp: String(data.timestamp || ''),
                customTitle: String(data.customTitle || ''),
                aiTopicTitle: String(data.aiTopicTitle || ''),
                linkedScriptId: String(data.linkedScriptId || ''),
                attachedAnalysisId: String(data.attachedAnalysisId || ''),
                attachedTranscript: String(data.attachedTranscript || ''),
                attachedHookSummary: String(data.attachedHookSummary || ''),
                contextSource,
                updatedAt: timestampToIso(data.updatedAt),
              };
            })
            .filter((item): item is InstagramReelContextRecord => Boolean(item));
          callbacks.onInstagramReelContexts?.(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, reelsPath);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  if (quotaTripped) {
    cleanupAll();
  }

  return cleanupAll;
}
