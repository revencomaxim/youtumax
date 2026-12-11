import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  carouselStageToPersistedStage,
  getPipelineItemKey,
  getPipelineStageMeta,
  normalizePipelineStage,
  PIPELINE_CAROUSEL_STAGES,
  resolveCarouselDeckStage,
  resolveScriptCarouselStage,
} from './pipelineCarouselUtils.ts';
import type { ScriptBlueprint } from '../types/script.ts';
import type { CarouselDeck } from './carouselUtils.ts';

function makeScript(overrides: Partial<ScriptBlueprint> = {}): ScriptBlueprint {
  return {
    id: 'script-1',
    dayNumber: 1,
    seriesTotal: 30,
    title: 'Test Script',
    subtitle: '',
    category: 'Educational',
    targetLength: '40s',
    goal: 'Teach hook mechanics',
    studioSetup: { framingAndLighting: '', bRollNeeded: '' },
    timeline: [],
    caption: '',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...overrides,
  };
}

function makeDeck(overrides: Partial<CarouselDeck> = {}): CarouselDeck {
  return {
    id: 'deck-1',
    title: 'Test Carousel',
    subtitle: '',
    formatLabel: 'Carousel',
    slides: [],
    slideOrder: [],
    caption: '',
    aspectRatio: '4:5',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...overrides,
  };
}

describe('pipelineCarouselUtils', () => {
  it('defines all 5 numbered stages with exact single-arrow CTA labels and zero double arrows', () => {
    assert.deepEqual(
      PIPELINE_CAROUSEL_STAGES.map((s) => `${s.numberLabel} ${s.label}`),
      ['01 Idea', '02 Scripting', '03 Ready to Film', '04 Edited', '05 Posted']
    );
    assert.equal(getPipelineStageMeta('idea').nextCtaLabel, 'Move to Scripting →');
    assert.equal(getPipelineStageMeta('scripting').nextCtaLabel, 'Mark Ready to Film →');
    assert.equal(getPipelineStageMeta('ready_to_film').nextCtaLabel, 'Mark Edited →');
    assert.equal(getPipelineStageMeta('edited').nextCtaLabel, 'Mark Posted');
    assert.equal(getPipelineStageMeta('posted').nextCtaLabel, null);

    for (const s of PIPELINE_CAROUSEL_STAGES) {
      if (s.nextCtaLabel) {
        const arrowCount = (s.nextCtaLabel.match(/→|->/g) || []).length;
        assert.ok(arrowCount <= 1, `Expected at most 1 arrow in "${s.nextCtaLabel}"`);
      }
    }
  });

  it('normalizes legacy "shot" and all status variants safely with zero data loss', () => {
    assert.equal(normalizePipelineStage('idea'), 'idea');
    assert.equal(normalizePipelineStage('  Idea  '), 'idea');
    assert.equal(normalizePipelineStage('scripting'), 'scripting');
    assert.equal(normalizePipelineStage('draft'), 'scripting');
    assert.equal(normalizePipelineStage('ready_to_film'), 'ready_to_film');
    assert.equal(normalizePipelineStage('Ready to Film'), 'ready_to_film');
    assert.equal(normalizePipelineStage('ready'), 'ready_to_film');
    assert.equal(normalizePipelineStage('scripted'), 'ready_to_film');
    assert.equal(normalizePipelineStage('shot'), 'edited');
    assert.equal(normalizePipelineStage(' SHOT '), 'edited');
    assert.equal(normalizePipelineStage('filmed'), 'edited');
    assert.equal(normalizePipelineStage('edited'), 'edited');
    assert.equal(normalizePipelineStage('posted'), 'posted');
    assert.equal(normalizePipelineStage('published'), 'posted');
    // Unknown values never disappear — safely fall back to 'idea'
    assert.equal(normalizePipelineStage('weird_legacy_val'), 'idea');
    assert.equal(normalizePipelineStage(undefined), 'idea');
    assert.equal(normalizePipelineStage(null), 'idea');
  });

  it('maps carousel target stages strictly to Firestore-allowed ProductionStage values', () => {
    const allowed = new Set(['idea', 'scripted', 'shot', 'edited', 'posted']);
    for (const s of PIPELINE_CAROUSEL_STAGES) {
      const persisted = carouselStageToPersistedStage(s.id);
      assert.ok(allowed.has(persisted), `"${persisted}" must be Firestore-rules allowed`);
    }
    assert.equal(carouselStageToPersistedStage('ready_to_film'), 'scripted');
    assert.equal(carouselStageToPersistedStage('edited'), 'edited');
    assert.equal(carouselStageToPersistedStage('posted'), 'posted');
  });

  it('resolves legacy "shot" scripts/carousels to 04 Edited and promotes Studio "Add to Pipeline" over scripting override', () => {
    const legacyShotScript = makeScript({ id: 's-shot', productionStage: 'shot' });
    assert.equal(resolveScriptCarouselStage(legacyShotScript), 'edited');

    const scriptingSet = new Set([
      getPipelineItemKey('script', 's-scripting'),
      getPipelineItemKey('script', 's-promoted'),
      getPipelineItemKey('carousel', 'd-scripting'),
    ]);

    // Item in idea + scripting override -> 02 Scripting
    const scriptingItem = makeScript({ id: 's-scripting', productionStage: 'idea' });
    assert.equal(resolveScriptCarouselStage(scriptingItem, scriptingSet), 'scripting');

    // Same item promoted via Studio "Add to Pipeline" (productionStage: 'scripted') -> 03 Ready to Film
    const promotedItem = makeScript({ id: 's-promoted', productionStage: 'scripted' });
    assert.equal(resolveScriptCarouselStage(promotedItem, scriptingSet), 'ready_to_film');

    // Carousel scripting + legacy shot
    const scriptingDeck = makeDeck({ id: 'd-scripting', productionStage: 'idea' });
    assert.equal(resolveCarouselDeckStage(scriptingDeck, scriptingSet), 'scripting');

    const legacyShotDeck = makeDeck({ id: 'd-shot', productionStage: 'shot' });
    assert.equal(resolveCarouselDeckStage(legacyShotDeck), 'edited');
  });
});
