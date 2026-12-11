import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countActiveToolsState,
  hasNonDefaultAgentConfig,
  insertComposerTriggerToken,
  shouldShowLinkedContextStrip,
  toggleAgentPopover,
} from './aiAgentUiUtils';

test('toggleAgentPopover switches mutually exclusively and closes on repeat click', () => {
  assert.equal(toggleAgentPopover(null, 'config'), 'config');
  assert.equal(toggleAgentPopover('config', 'config'), null);
  assert.equal(toggleAgentPopover('config', 'tools'), 'tools');
  assert.equal(toggleAgentPopover('tools', 'config'), 'config');
  assert.equal(toggleAgentPopover('tools', 'tools'), null);
});

test('hasNonDefaultAgentConfig returns false for defaults and true for non-default settings', () => {
  assert.equal(
    hasNonDefaultAgentConfig({
      focusPreset: 'poppy-balanced',
      activeSkillId: null,
      boardScope: 'chat_only',
      productionFormat: 'auto',
      isDiscoveryScope: false,
    }),
    false
  );

  assert.equal(
    hasNonDefaultAgentConfig({ focusPreset: 'hook-specialist' }),
    true
  );
  assert.equal(
    hasNonDefaultAgentConfig({ activeSkillId: 'skill-123' }),
    true
  );
  assert.equal(
    hasNonDefaultAgentConfig({ boardScope: 'entire_board' }),
    true
  );
  assert.equal(
    hasNonDefaultAgentConfig({ productionFormat: 'faceless-broll' }),
    true
  );
  assert.equal(
    hasNonDefaultAgentConfig({ isDiscoveryScope: true }),
    true
  );
});

test('countActiveToolsState tallies active quickMode, brainstorm, and board tool toggles', () => {
  assert.equal(countActiveToolsState({ quickMode: 'general', brainstormMode: false, activeTool: 'chat' }), 0);
  assert.equal(countActiveToolsState({ quickMode: 'director-audit', brainstormMode: false }), 1);
  assert.equal(countActiveToolsState({ quickMode: 'hook-rewrite', brainstormMode: true }), 2);
  assert.equal(countActiveToolsState({ activeTool: 'short-script' }), 1);
});

test('insertComposerTriggerToken appends @ and / cleanly with proper spacing and caret', () => {
  assert.deepEqual(insertComposerTriggerToken('', '@'), { nextDraft: '@', nextCaretPos: 1 });
  assert.deepEqual(insertComposerTriggerToken('Rewrite', '@'), {
    nextDraft: 'Rewrite @',
    nextCaretPos: 9,
  });
  assert.deepEqual(insertComposerTriggerToken('Rewrite ', '@'), {
    nextDraft: 'Rewrite @',
    nextCaretPos: 9,
  });
  assert.deepEqual(insertComposerTriggerToken('   ', '/'), { nextDraft: '/', nextCaretPos: 1 });
  assert.deepEqual(insertComposerTriggerToken('Draft hook', '/'), {
    nextDraft: 'Draft hook /',
    nextCaretPos: 12,
  });
});

test('shouldShowLinkedContextStrip returns false when nothing is linked and true otherwise', () => {
  assert.equal(shouldShowLinkedContextStrip({}), false);
  assert.equal(
    shouldShowLinkedContextStrip({
      linkedAssetsCount: 0,
      hasActiveProject: false,
      hasApprovedBrief: false,
      hasAttachment: false,
    }),
    false
  );
  assert.equal(shouldShowLinkedContextStrip({ linkedAssetsCount: 1 }), true);
  assert.equal(shouldShowLinkedContextStrip({ hasActiveProject: true }), true);
  assert.equal(shouldShowLinkedContextStrip({ hasApprovedBrief: true }), true);
  assert.equal(shouldShowLinkedContextStrip({ hasAttachment: true }), true);
  assert.equal(shouldShowLinkedContextStrip({ hasActiveToolChip: true }), true);
});
