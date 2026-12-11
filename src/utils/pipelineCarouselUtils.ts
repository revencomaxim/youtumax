import type { ProductionStage, ScriptBlueprint } from '../types/script.ts';
import type { CarouselDeck } from './carouselUtils.ts';
import { getCarouselStage, getScriptStage } from './workflowUtils.ts';

export type PipelineCarouselStageId =
  | 'idea'
  | 'scripting'
  | 'ready_to_film'
  | 'edited'
  | 'posted';

export interface PipelineCarouselStageMeta {
  id: PipelineCarouselStageId;
  index: number;
  numberLabel: string;
  label: string;
  emptyHint: string;
  nextStageId: PipelineCarouselStageId | null;
  prevStageId: PipelineCarouselStageId | null;
  nextCtaLabel: string | null;
}

export const PIPELINE_CAROUSEL_STAGES: readonly PipelineCarouselStageMeta[] = [
  {
    id: 'idea',
    index: 0,
    numberLabel: '01',
    label: 'Idea',
    emptyHint: 'Capture rough hooks or concepts in Studio to start your pipeline.',
    nextStageId: 'scripting',
    prevStageId: null,
    nextCtaLabel: 'Move to Scripting →',
  },
  {
    id: 'scripting',
    index: 1,
    numberLabel: '02',
    label: 'Scripting',
    emptyHint: 'Move an idea here while you refine beats, hooks, or carousel slides.',
    nextStageId: 'ready_to_film',
    prevStageId: 'idea',
    nextCtaLabel: 'Mark Ready to Film →',
  },
  {
    id: 'ready_to_film',
    index: 2,
    numberLabel: '03',
    label: 'Ready to Film',
    emptyHint: 'Use "Add to Pipeline" in Studio to queue finished drafts for shoot day.',
    nextStageId: 'edited',
    prevStageId: 'scripting',
    nextCtaLabel: 'Mark Edited →',
  },
  {
    id: 'edited',
    index: 3,
    numberLabel: '04',
    label: 'Edited',
    emptyHint: 'Finished cuts and legacy filmed items land here until they go live.',
    nextStageId: 'posted',
    prevStageId: 'ready_to_film',
    nextCtaLabel: 'Mark Posted',
  },
  {
    id: 'posted',
    index: 4,
    numberLabel: '05',
    label: 'Posted',
    emptyHint: 'Shipped scripts and carousels will archive here once published.',
    nextStageId: null,
    prevStageId: 'edited',
    nextCtaLabel: null,
  },
];

export const PIPELINE_SCRIPTING_STORAGE_KEY = 'youtumax_pipeline_scripting_ids_v1';

/**
 * Pure normalization helper mapping all current, legacy, and whitespace/case-variant
 * pipeline statuses cleanly onto the 5-stage Shoot Board carousel:
 * - idea -> 'idea' (01 Idea)
 * - scripting / draft -> 'scripting' (02 Scripting)
 * - ready_to_film / ready / ready to film / scripted -> 'ready_to_film' (03 Ready to Film)
 * - edited / shot / filmed -> 'edited' (04 Edited — preserves all legacy "shot" items!)
 * - posted / published -> 'posted' (05 Posted)
 * - Unknown / empty -> 'idea' (zero items ever lost)
 */
export function normalizePipelineStage(rawStatus: unknown): PipelineCarouselStageId {
  const normalized = String(rawStatus ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if (!normalized || normalized === 'idea') return 'idea';
  if (normalized === 'scripting' || normalized === 'draft' || normalized === 'in_progress') {
    return 'scripting';
  }
  if (
    normalized === 'ready_to_film' ||
    normalized === 'ready' ||
    normalized === 'scripted' ||
    normalized === 'ready_to_shoot'
  ) {
    return 'ready_to_film';
  }
  if (
    normalized === 'edited' ||
    normalized === 'shot' ||
    normalized === 'filmed' ||
    normalized === 'editing'
  ) {
    return 'edited';
  }
  if (normalized === 'posted' || normalized === 'published' || normalized === 'shipped') {
    return 'posted';
  }
  return 'idea';
}

/**
 * Maps a 5-stage Carousel target back to a Firestore-rules-compliant `ProductionStage`
 * (`'idea' | 'scripted' | 'shot' | 'edited' | 'posted'`) so persistence never breaks schema checks.
 */
export function carouselStageToPersistedStage(target: PipelineCarouselStageId): ProductionStage {
  switch (target) {
    case 'idea':
      return 'idea';
    case 'scripting':
      return 'idea';
    case 'ready_to_film':
      return 'scripted';
    case 'edited':
      return 'edited';
    case 'posted':
      return 'posted';
  }
}

export function getPipelineItemKey(kind: 'script' | 'carousel', id: string): string {
  return `${kind}:${id}`;
}

export function resolveScriptCarouselStage(
  script: ScriptBlueprint,
  scriptingItemKeys?: ReadonlySet<string>
): PipelineCarouselStageId {
  const raw = script.productionStage as unknown;
  const resolved =
    raw !== undefined && raw !== null && String(raw).trim() !== ''
      ? normalizePipelineStage(raw)
      : normalizePipelineStage(getScriptStage(script));

  if (resolved === 'idea' && scriptingItemKeys?.has(getPipelineItemKey('script', script.id))) {
    return 'scripting';
  }
  return resolved;
}

export function resolveCarouselDeckStage(
  deck: CarouselDeck,
  scriptingItemKeys?: ReadonlySet<string>
): PipelineCarouselStageId {
  const raw = deck.productionStage as unknown;
  const resolved =
    raw !== undefined && raw !== null && String(raw).trim() !== ''
      ? normalizePipelineStage(raw)
      : normalizePipelineStage(getCarouselStage(deck));

  if (resolved === 'idea' && scriptingItemKeys?.has(getPipelineItemKey('carousel', deck.id))) {
    return 'scripting';
  }
  return resolved;
}

export function getPipelineStageMeta(stage: PipelineCarouselStageId): PipelineCarouselStageMeta {
  return (
    PIPELINE_CAROUSEL_STAGES.find((s) => s.id === stage) ?? PIPELINE_CAROUSEL_STAGES[0]
  );
}

export function getPipelineStageIndex(stage: PipelineCarouselStageId): number {
  const idx = PIPELINE_CAROUSEL_STAGES.findIndex((s) => s.id === stage);
  return idx >= 0 ? idx : 0;
}

export function readStoredScriptingItemKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(PIPELINE_SCRIPTING_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
  } catch {
    return new Set();
  }
}

export function writeStoredScriptingItemKeys(keys: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PIPELINE_SCRIPTING_STORAGE_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // ignore storage quota errors
  }
}
