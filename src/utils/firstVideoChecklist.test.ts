import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getFirstVideoCompletedCount,
  getFirstVideoGuideSummary,
  isFirstVideoChecklistDone,
  type FirstVideoChecklistState,
} from './firstVideoChecklist';

describe('firstVideoChecklist helpers', () => {
  it('marks active step sequentially from dna -> pin -> script -> null', () => {
    const step1Pending: FirstVideoChecklistState = {
      dnaMapped: false,
      pinnedReel: false,
      draftedScript: false,
      dismissed: false,
    };
    const s1 = getFirstVideoGuideSummary(step1Pending);
    assert.equal(s1.completedCount, 0);
    assert.equal(s1.progressPercent, 0);
    assert.equal(s1.activeStepId, 'dna');
    assert.equal(s1.steps[0].quickCtaLabel, '1. Map Creator DNA →');

    const step2Pending: FirstVideoChecklistState = {
      dnaMapped: true,
      pinnedReel: false,
      draftedScript: false,
      dismissed: false,
    };
    const s2 = getFirstVideoGuideSummary(step2Pending);
    assert.equal(s2.completedCount, 1);
    assert.equal(s2.progressPercent, 33);
    assert.equal(s2.activeStepId, 'pin');
    assert.equal(s2.steps[0].completed, true);
    assert.equal(s2.steps[0].actionLabel, 'Review DNA');
    assert.equal(s2.steps[1].isActive, true);
    assert.equal(s2.steps[1].quickCtaLabel, '2. Pin 1 Reel →');

    const step3Pending: FirstVideoChecklistState = {
      dnaMapped: true,
      pinnedReel: true,
      draftedScript: false,
      dismissed: false,
    };
    const s3 = getFirstVideoGuideSummary(step3Pending);
    assert.equal(s3.completedCount, 2);
    assert.equal(s3.progressPercent, 67);
    assert.equal(s3.activeStepId, 'script');
    assert.equal(s3.steps[2].isActive, true);
    assert.equal(s3.steps[2].actionLabel, 'Open Studio →');

    const allDone: FirstVideoChecklistState = {
      dnaMapped: true,
      pinnedReel: true,
      draftedScript: true,
      dismissed: false,
    };
    const s4 = getFirstVideoGuideSummary(allDone);
    assert.equal(s4.completedCount, 3);
    assert.equal(s4.progressPercent, 100);
    assert.equal(s4.activeStepId, null);
    assert.equal(isFirstVideoChecklistDone(allDone), true);
  });

  it('never refers to Copilot and preserves dismissed transition for returning-user resume strip', () => {
    const summary = getFirstVideoGuideSummary({
      dnaMapped: true,
      pinnedReel: false,
      draftedScript: false,
      dismissed: false,
    });
    for (const step of summary.steps) {
      assert.equal(/copilot/i.test(step.title + step.description), false);
    }
    assert.equal(
      getFirstVideoCompletedCount({
        dnaMapped: true,
        pinnedReel: false,
        draftedScript: false,
        dismissed: false,
      }),
      1
    );
    assert.equal(
      isFirstVideoChecklistDone({
        dnaMapped: true,
        pinnedReel: false,
        draftedScript: false,
        dismissed: true,
      }),
      true
    );
  });
});
